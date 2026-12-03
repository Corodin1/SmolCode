import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  extractTargetFromPartialArgs,
  formatToolActivityLabel,
} from '../../src/utils/active-status';
import type {
  AgentStreamEvent,
  ApprovalDecision,
  ApprovalRequest,
  ComposerChip,
  DiagnosticIssue,
  InferenceProvider,
  McpServerConfig,
  OllamaModelInfo,
  ProviderCacheStats,
  ProviderModelCatalogResult,
  QuestionItem,
  QuestionOption,
  StructuredPlan,
  TelemetrySnapshot,
  ThreadRecord,
  ThreadStatus,
  ToolCallLog,
  ToolSystemMode,
  TurnRecord,
  UserQuestionPrompt,
  WorkingMemoryLedger,
} from '../../src/shared/types';
import {
  buildAstRepoSkeleton,
  getSymbolNeighborhood,
  retrieveRelevantTargets,
} from '../intel/ast-repo-map';
import {
  buildAppendOnlyPriorMessages,
  buildImmutableZoneAPrefix,
  buildNonToolFallbackGuide,
  estimateTokens,
  packThreeZoneContext,
  type StepHistoryItem,
} from '../intel/context-packer';
import { DiagnosticDaemon, formatDiagnosticIssues } from '../intel/diagnostic-daemon';
import {
  extractMentionedPathsFromText,
  RepoIndexer,
  type RepoIndex,
} from '../intel/repo-indexer';
import type { TreeSitterService } from '../intel/tree-sitter-service';
import type { McpManager } from '../mcp/mcp-manager';
import { isLocalProvider } from '../inference/pricing';
import { InferenceRouter } from '../inference/router';
import {
  type OllamaChatMessage,
  type OllamaClient,
  type ParsedToolCall,
} from '../ollama/client';
import { getEffortProfile } from '../ollama/effort-profiles';
import type { TurnPriority, VramScheduler } from '../ollama/vram-scheduler';
import type { SmolCodeStore } from '../store/database';
import { SecretsManager } from '../store/secrets';
import type { SnapshotManager } from '../store/snapshots';
import {
  discoverSkills,
  formatSkillCatalogForPrompt,
  loadWorkspaceAgentsPrompt,
  normalizeSkillSlug,
  readSkillDetail,
  saveSkillFile,
} from '../tools/agents-skills';
import {
  resolveEffectiveToolSystem,
  type ResolvedToolSystem,
} from '../tools/adaptive-tool-policy';
import {
  extractCodePasteBlocks,
  StreamingCodeTagFilter,
  type ParsedCodePasteBlock,
  type TagPreviewInfo,
} from '../tools/code-paste';
import {
  normalizeHashlineEdits,
  resolveInsideWorkdir,
  runCopyFile,
  runCreateFile,
  runDeleteFile,
  runFindFiles,
  runListDir,
  runMoveFile,
  runPatchFile,
  runReadRange,
  runReadSymbol,
  runReplaceLineRange,
  runReplaceSymbolPaste,
  runRepoSearch,
  runWriteFilePaste,
} from '../tools/fs-tools';
import { commandNeedsApproval, executeSandboxedCommand } from '../tools/shell-tools';
import { runLocalImageGeneration } from '../tools/image-gen';
import {
  buildCodemodeSdkPromptGuide,
  runCodemodeScript,
} from '../tools/codemode-executor';
import {
  buildToolListForThread,
  FAST_SCOUT_SCHEMA,
  READ_ONLY_TOOL_NAMES,
} from '../tools/tool-registry';
import { runStageBVerification } from '../tools/verify-gate';
import { runObscuraLookup } from '../tools/web-tools';
import { LoopGuard, normalizeGuardPath, type LoopGuardResult } from './loop-guard';
import { coalesceRangeBatch, TurnReadCache } from './read-cache';
import { sanitizeThinkingTail, ThinkingLoopDetector } from './thinking-guard';
import {
  extractFindingsFromToolResult,
  recordLedgerFinding,
} from './working-memory';
import {
  buildHeuristicThreadTitle,
  extractFallbackToolCalls,
  isProceedApprovalPrompt,
  looksLikeDeferredActionProse,
  looksLikeProseQuestions,
  normalizeToolArguments,
  parseStructuredPlanFromProse,
  summarizeToolArgs,
} from './fallback-parsers';
import { SubagentManager } from './subagent-manager';
import { SwarmManager } from './swarm-manager';

interface ZoneACache {
  systemPrompt: string;
  prefixHash: string;
  prefixTokens: number;
  inferenceProvider: InferenceProvider;
  toolSystem: ResolvedToolSystem;
  compactTier: boolean;
  smallLocalTier: boolean;
  interactionMode: ThreadRecord['interactionMode'];
  effort: ThreadRecord['effort'];
  mainModel: string;
  agentsHash: string;
  toolsHash: string;
  mcpHash: string;
  structureVersion: number;
  skillsHash: string;
  webLookupEnabled: boolean;
  toolsCapable: boolean;
  hasActivePlan: boolean;
  enableSubagents: boolean;
}

interface ScoutPlan {
  targets: Array<{
    filePath: string;
    symbolName?: string;
    startLine?: number;
    endLine?: number;
  }>;
  searchQueries: string[];
  directAnswerPossible: boolean;
}

export class AgentOrchestrator {
  private readonly indexer: RepoIndexer;
  private readonly diagnostics = new DiagnosticDaemon();
  private readonly subagents: SubagentManager;
  private readonly swarm: SwarmManager;
  private zoneACacheByThread = new Map<string, ZoneACache>();
  private activeControllers = new Map<string, AbortController>();
  private steeringQueues = new Map<string, string[]>();
  private sessionApprovedCmds = new Map<string, Set<string>>();
  private sessionApprovedOutsideDirs = new Map<string, Set<string>>();
  private pendingApprovals = new Map<
    string,
    { threadId: string; resolve: (decision: ApprovalDecision) => void }
  >();
  private pendingQuestions = new Map<
    string,
    {
      threadId: string;
      turnId: string;
      resolve: (payload: {
        answers: string[];
        answersByQuestion?: Record<string, string[]>;
      }) => void;
    }
  >();
  private modelInfoCache = new Map<string, OllamaModelInfo>();
  private listeners = new Set<(event: AgentStreamEvent) => void>();
  private readonly router: InferenceRouter;

  constructor(
    private readonly store: SmolCodeStore,
    private readonly snapshots: SnapshotManager,
    private readonly ollama: OllamaClient,
    private readonly scheduler: VramScheduler,
    private readonly treeSitter: TreeSitterService,
    private readonly mcp?: McpManager,
    router?: InferenceRouter,
  ) {
    this.router = router ?? new InferenceRouter(ollama, store, new SecretsManager());
    this.indexer = new RepoIndexer(treeSitter, store);
    this.subagents = new SubagentManager(store, this.router, scheduler, this.indexer);
    this.swarm = new SwarmManager(store, this.router, scheduler, this.indexer, treeSitter);
    this.scheduler.onQueueChange((state) => {
      this.emit({ type: 'queue_updated', ...state });
    });
  }

  subscribe(cb: (event: AgentStreamEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.indexer.closeAllWatchers();
    this.diagnostics.disposeAll();
  }

  private emit(event: AgentStreamEvent): void {
    for (const cb of this.listeners) {
      cb(event);
    }
  }

  private setThreadStatus(threadId: string, status: ThreadStatus): void {
    this.store.updateThread(threadId, { status });
    this.emit({ type: 'thread_status', threadId, status });
  }

  async refreshModelCatalog(provider?: InferenceProvider): Promise<OllamaModelInfo[]> {
    const res = await this.fetchProviderModels(provider);
    if (res.error && res.models.length === 0) {
      throw new Error(res.error);
    }
    return res.models;
  }

  async fetchProviderModels(provider?: InferenceProvider): Promise<ProviderModelCatalogResult> {
    const res = await this.router.listModels(provider);
    this.modelInfoCache.clear();
    for (const m of res.models) {
      this.modelInfoCache.set(`${res.provider}:${m.name}`, m);
    }
    return res;
  }

  private async getModelInfo(
    modelName: string,
    provider?: InferenceProvider,
  ): Promise<OllamaModelInfo | undefined> {
    const resolvedProvider =
      provider ?? this.store.getSettings().inferenceProvider ?? 'local';
    const key = `${resolvedProvider}:${modelName}`;
    if (this.modelInfoCache.has(key)) {
      return this.modelInfoCache.get(key);
    }
    const info = await this.router.inspectModel(resolvedProvider, modelName);
    this.modelInfoCache.set(key, info);
    return info;
  }

  steerThread(threadId: string, content: string, chips?: ComposerChip[]): void {
    const note = this.formatPromptWithChips(content, chips);
    const existing = this.steeringQueues.get(threadId) ?? [];
    existing.push(note);
    this.steeringQueues.set(threadId, existing);
  }

  stopThread(threadId: string): void {
    this.activeControllers.get(threadId)?.abort();
    // Deny any waiting approval or question so promise resolves cleanly
    for (const [reqId, pending] of this.pendingApprovals) {
      if (pending.threadId === threadId) {
        this.pendingApprovals.delete(reqId);
        pending.resolve('deny');
      }
    }
    for (const [qId, pending] of this.pendingQuestions) {
      if (pending.threadId === threadId) {
        this.pendingQuestions.delete(qId);
        pending.resolve({ answers: ['(Cancelled by user)'] });
      }
    }
  }

  resolveApproval(requestId: string, decision: ApprovalDecision): void {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) return;
    this.pendingApprovals.delete(requestId);
    pending.resolve(decision);
  }

  answerQuestionPrompt(
    threadId: string,
    turnId: string,
    promptId: string,
    answers: string[],
    answersByQuestion?: Record<string, string[]>,
  ): void {
    const turns = this.store.listTurns(threadId);
    const target = turns.find((t) => t.id === turnId);
    if (target?.questionPrompt && target.questionPrompt.id === promptId) {
      this.store.updateTurn(turnId, {
        questionPrompt: {
          ...target.questionPrompt,
          answer: answers,
          ...(answersByQuestion ? { answersByQuestion } : {}),
        },
      });
    }
    const pending = this.pendingQuestions.get(promptId);
    if (pending) {
      this.pendingQuestions.delete(promptId);
      pending.resolve({ answers, answersByQuestion });
    }
  }

  async getSwarmWorktreeDiff(turnId: string, workerId: string) {
    return this.swarm.getWorktreeDiff(turnId, workerId);
  }

  async mergeSwarmWorktree(threadId: string, turnId: string, workerId: string) {
    const res = await this.swarm.mergeWorktree(turnId, workerId);
    if (res.ok) {
      this.zoneACacheByThread.delete(threadId);
    }
    return res;
  }

  async discardSwarmWorktree(turnId: string, workerId: string) {
    return this.swarm.discardWorktree(turnId, workerId);
  }

  async killSwarmWorker(turnId: string, workerId: string) {
    const ok = await this.swarm.killWorker(turnId, workerId);
    return { ok };
  }

  postSwarmMessage(input: { threadId: string; turnId: string; to: string; content: string }) {
    const res = this.swarm.postMessage({
      turnId: input.turnId,
      from: 'user',
      to: input.to || '@all',
      kind: 'user',
      content: input.content,
    });
    return { ok: res.ok };
  }

  invalidateAfterRestore(
    threadId: string,
    workdir: string,
    changedPaths: string[],
    updatedThread?: ThreadRecord,
  ): void {
    this.zoneACacheByThread.delete(threadId);
    for (const relPath of changedPaths) {
      this.indexer.markDirty(workdir, relPath, true);
    }
    if (changedPaths.length === 0) {
      this.indexer.markDirty(workdir, '.', true);
    }
    if (updatedThread) {
      this.emit({ type: 'thread_updated', thread: updatedThread });
    }
  }

  enqueuePrompt(threadId: string, content: string, chips: ComposerChip[] = []): ThreadRecord {
    const current = this.store.getThread(threadId);
    if (!current) throw new Error(`Thread not found: ${threadId}`);
    const nextQueue = [
      ...(current.queuedPrompts ?? []),
      { id: randomUUID(), content, chips, createdAt: Date.now() },
    ];
    const updated = this.store.updateThread(threadId, { queuedPrompts: nextQueue });
    this.emit({ type: 'thread_updated', thread: updated });
    return updated;
  }

  removeQueuedPrompt(threadId: string, queueId: string): ThreadRecord {
    const current = this.store.getThread(threadId);
    if (!current) throw new Error(`Thread not found: ${threadId}`);
    const nextQueue = (current.queuedPrompts ?? []).filter((q) => q.id !== queueId);
    const updated = this.store.updateThread(threadId, { queuedPrompts: nextQueue });
    this.emit({ type: 'thread_updated', thread: updated });
    return updated;
  }

  async approvePlanAndBuild(threadId: string, turnId: string): Promise<void> {
    const turns = this.store.listTurns(threadId);
    const target = turns.find((t) => t.id === turnId);
    if (target?.plan) {
      this.store.updateTurn(turnId, {
        plan: { ...target.plan, approved: true },
      });
    }
    const updated = this.store.updateThread(threadId, { interactionMode: 'build' });
    this.emit({ type: 'thread_updated', thread: updated });
    await this.runUserTurn({
      threadId,
      content: target?.plan
        ? `Implement the approved plan "${target.plan.title}" cleanly step by step, verifying your changes before finishing.`
        : 'Implement the approved plan step by step.',
    });
  }

  async compactThread(threadId: string): Promise<void> {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    const turns = this.store.listTurns(threadId);
    if (turns.length <= 1) return;

    const transcript = turns
      .map((t) => `${t.role.toUpperCase()}: ${t.content.slice(0, 500)}`)
      .join('\n\n')
      .slice(0, 8000);

    let summaryText = `Compacted ${turns.length} earlier turns. Recent context:\n${turns
      .slice(-3)
      .map((t) => `- ${t.role}: ${t.content.slice(0, 180)}`)
      .join('\n')}`;

    try {
      const settings = this.store.getSettings();
      const activeProvider = settings.inferenceProvider ?? 'local';
      const fastInfo = thread.fastModel
        ? await this.getModelInfo(thread.fastModel, activeProvider)
        : undefined;
      const opts = this.scheduler.resolveRoleOptions({
        role: 'fast',
        fastModel: thread.fastModel || thread.mainModel,
        mainModel: thread.mainModel,
        effort: thread.effort,
        settings,
        modelInfo: fastInfo,
      });
      if (opts.model) {
        const resp = await this.router.chatStream(
          activeProvider,
          {
            model: opts.model,
            think: false,
            keep_alive: opts.keepAlive,
            options: opts.options,
            messages: [
              {
                role: 'system',
                content:
                  'Summarize this coding session into a concise working-memory handoff (key goals, modified files, decisions, remaining work). Max 200 words.',
              },
              { role: 'user', content: transcript },
            ],
          },
          thread.effort,
        );
        if (resp.content.trim()) {
          summaryText = `**Compacted Thread Context**\n\n${resp.content.trim()}`;
        }
      }
    } catch {
      // Keep deterministic fallback summary
    }

    const summaryTurn: TurnRecord = {
      id: randomUUID(),
      threadId,
      role: 'assistant',
      content: summaryText,
      createdAt: Date.now(),
    };
    this.store.replaceTurnsWithCompactSummary(threadId, summaryTurn);
    this.zoneACacheByThread.delete(threadId);
    this.emit({ type: 'turn_created', threadId, turn: summaryTurn });
  }

  private requestUserApproval(req: Omit<ApprovalRequest, 'id'>): Promise<ApprovalDecision> {
    const id = randomUUID();
    const full: ApprovalRequest = { id, ...req };
    const promise = new Promise<ApprovalDecision>((resolve) => {
      this.pendingApprovals.set(id, { threadId: req.threadId, resolve });
    });
    this.setThreadStatus(req.threadId, 'awaiting_approval');
    this.emit({ type: 'approval_requested', request: full });
    return promise;
  }

  private async ensureFileWriteAllowed(params: {
    thread: ThreadRecord;
    workdir: string;
    toolName:
      | 'patch_file'
      | 'patch_hashline'
      | 'create_file'
      | 'delete_file'
      | 'move_file'
      | 'copy_file';
    targetPaths: string[];
  }): Promise<
    | { allowed: true; allowOutsideRoot: boolean }
    | { allowed: false; deniedOutput: string }
  > {
    if (params.thread.approvalPolicy === 'read-only') {
      return {
        allowed: false,
        deniedOutput: 'Blocked: thread approval policy is set to read-only.',
      };
    }

    const resolved = params.targetPaths.map((p) => resolveInsideWorkdir(params.workdir, p));
    const external = resolved.filter((r) => !r.inside);
    if (external.length === 0) {
      return { allowed: true, allowOutsideRoot: false };
    }

    if (params.thread.approvalPolicy === 'full-access') {
      return { allowed: true, allowOutsideRoot: true };
    }

    let approvedDirs = this.sessionApprovedOutsideDirs.get(params.thread.id);
    const externalDirs = Array.from(new Set(external.map((e) => dirname(e.absPath))));
    const allDirsApproved =
      approvedDirs !== undefined && externalDirs.every((dir) => approvedDirs!.has(dir));

    if (!allDirsApproved) {
      const actionLabel =
        params.toolName === 'create_file'
          ? 'Create file'
          : params.toolName === 'delete_file'
            ? 'Delete file'
            : params.toolName === 'move_file'
              ? 'Move file'
              : params.toolName === 'copy_file'
                ? 'Copy file'
                : 'Modify file';
      const decision = await this.requestUserApproval({
        threadId: params.thread.id,
        kind: 'write_outside_root',
        title: `${actionLabel} outside workspace`,
        commandOrPath: external.map((e) => e.absPath).join(' -> '),
        cwd: params.workdir,
        reason: 'Target path is outside the active workspace root.',
      });
      this.setThreadStatus(params.thread.id, 'thinking');
      if (decision === 'deny') {
        return {
          allowed: false,
          deniedOutput: `User denied ${params.toolName} outside active workspace: ${external.map((e) => e.absPath).join(', ')}`,
        };
      }
      if (decision === 'allow-session') {
        if (!approvedDirs) {
          approvedDirs = new Set<string>();
          this.sessionApprovedOutsideDirs.set(params.thread.id, approvedDirs);
        }
        for (const dir of externalDirs) {
          approvedDirs.add(dir);
        }
      }
    }

    return { allowed: true, allowOutsideRoot: true };
  }

  private formatPromptWithChips(content: string, chips?: ComposerChip[]): string {
    if (!chips || chips.length === 0) return content;
    const notes: string[] = [];
    for (const chip of chips) {
      if (chip.kind === 'comment' && chip.filePath) {
        notes.push(
          `[Inline review comment on ${chip.filePath}:${chip.startLine ?? 1}-${chip.endLine ?? chip.startLine ?? 1}]: ${chip.body ?? chip.label}`,
        );
      } else if (chip.kind === 'symbol' && chip.filePath && chip.symbolName) {
        notes.push(`[Pinned symbol: ${chip.filePath}::${chip.symbolName}]`);
      } else if (chip.kind === 'file' && chip.filePath) {
        notes.push(`[Pinned file: ${chip.filePath}]`);
      } else if (chip.kind === 'skill' && (chip.skillName || chip.label)) {
        notes.push(`[Active skill: /${(chip.skillName ?? chip.label).replace(/^\/+/, '')}]`);
      }
    }
    return notes.length > 0 ? `${content}\n\n${notes.join('\n')}` : content;
  }

  async searchSymbolsAndFiles(
    projectId: string,
    query: string,
  ) {
    const project = this.store.getProject(projectId);
    if (!project) return [];
    const index = await this.indexer.buildIndex(projectId, project.rootPath);
    return this.indexer.searchSuggestions(index, query, 20);
  }

  async runUserTurn(params: {
    threadId: string;
    content: string;
    chips?: ComposerChip[];
    priority?: TurnPriority;
  }): Promise<void> {
    const thread = this.store.getThread(params.threadId);
    if (!thread) throw new Error(`Thread not found: ${params.threadId}`);
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new Error(`Project not found: ${thread.projectId}`);

    const workdir = project.rootPath;

    // If the user explicitly replies "proceed" / "implement" while still in Plan Mode
    // after a plan or interview turn, promote the plan & switch cleanly to Build Mode.
    let effectiveThread = thread;
    if (effectiveThread.interactionMode === 'plan' && isProceedApprovalPrompt(params.content)) {
      const priorTurns = this.store.listTurns(thread.id);
      const proposed = this.findLatestProposedPlan(thread.id);
      const hadSubstantiveAssistant = priorTurns.some(
        (t) => t.role === 'assistant' && (t.plan || t.content.trim().length > 40),
      );
      if (proposed || hadSubstantiveAssistant) {
        if (proposed) {
          const approvedPlan: StructuredPlan = { ...proposed.plan, approved: true };
          this.store.updateTurn(proposed.turnId, { plan: approvedPlan });
          this.emit({
            type: 'plan_updated',
            threadId: thread.id,
            turnId: proposed.turnId,
            plan: approvedPlan,
          });
        }
        effectiveThread = this.store.updateThread(thread.id, { interactionMode: 'build' });
        this.emit({ type: 'thread_updated', thread: effectiveThread });
      }
    }

    // Clear draft once submitted before emitting turn_created so empty-to-active transition never restores stale draft
    const clearedThread = this.store.updateThread(thread.id, { draftText: '', draftChips: [] });
    this.emit({ type: 'thread_updated', thread: clearedThread });

    const userTurn: TurnRecord = {
      id: randomUUID(),
      threadId: thread.id,
      role: 'user',
      content: params.content,
      chips: params.chips,
      createdAt: Date.now(),
    };
    this.store.insertTurn(userTurn);
    this.emit({ type: 'turn_created', threadId: thread.id, turn: userTurn });

    const assistantTurn: TurnRecord = {
      id: randomUUID(),
      threadId: thread.id,
      role: 'assistant',
      content: '',
      thinking: '',
      toolCalls: [],
      createdAt: Math.max(Date.now(), userTurn.createdAt + 1),
    };
    this.store.insertTurn(assistantTurn);
    this.emit({ type: 'turn_created', threadId: thread.id, turn: assistantTurn });

    this.setThreadStatus(effectiveThread.id, 'queued');
    const mainRoute = this.router.resolveRouteForRole('main', effectiveThread);

    await this.scheduler.enqueueTurn(
      effectiveThread.id,
      params.priority ?? 0,
      async () => {
        await this.executeFourStageTurn({
          thread: this.store.getThread(effectiveThread.id) ?? effectiveThread,
          projectRoot: project.rootPath,
          workdir,
          userPrompt: params.content,
          chips: params.chips ?? [],
          userTurnId: userTurn.id,
          assistantTurn,
        });
      },
      mainRoute.laneKey,
    );
  }

  private async executeFourStageTurn(params: {
    thread: ThreadRecord;
    projectRoot: string;
    workdir: string;
    userPrompt: string;
    chips: ComposerChip[];
    userTurnId: string;
    assistantTurn: TurnRecord;
  }): Promise<void> {
    const { thread, workdir, assistantTurn } = params;
    const ac = new AbortController();
    this.activeControllers.set(thread.id, ac);
    const settings = this.store.getSettings();
    const profile = getEffortProfile(thread.effort);
    const readCache = new TurnReadCache();

    const ledger: WorkingMemoryLedger = {
      goal: params.userPrompt.slice(0, 220),
      inspectedSymbols: [],
      modifiedFiles: [],
      activeErrors: [],
      verifiedChecks: [],
      findings: [],
    };

    const toolLogs: ToolCallLog[] = [];
    let tokensSavedByAst = 0;
    let tokensSavedByHashline = 0;
    let tokensSavedByFolding = 0;
    let totalPromptEvalTokens = 0;
    let totalPromptEvalMs = 0;
    let totalEvalTokens = 0;
    let totalEvalMs = 0;
    let totalCachedInputTokens = 0;
    let totalCacheWriteTokens = 0;
    let totalUncachedInputTokens = 0;
    let totalEstimatedCostUsd = 0;
    let cacheSource: ProviderCacheStats['cacheSource'] = 'kv-slot-estimated';
    let scoutMs = 0;
    let verifyMs = 0;

    try {
      // Capture git-independent pre-turn shadow snapshot
      const snapshotId = this.snapshots.captureSnapshot(thread.id, workdir);
      this.store.updateTurn(assistantTurn.id, { snapshotId });

      // ================================================================
      // STAGE 1: Deterministic Prefetch & AST Repo Map (0 LLM tokens)
      // ================================================================
      const tPrefetch = Date.now();
      const mainRoute = this.router.resolveRouteForRole('main', thread);
      const scoutRoute = this.router.resolveRouteForRole('scout', thread);
      const activeProvider: InferenceProvider = mainRoute.provider;
      const scoutProvider: InferenceProvider = scoutRoute.provider;
      const requestedToolSystem: ToolSystemMode = settings.toolSystem ?? 'auto';
      const isCloudProvider = mainRoute.isCloud;

      let resolvedMainModel = mainRoute.model || thread.mainModel;
      let resolvedFastModel = scoutRoute.model || thread.fastModel;
      if (isCloudProvider) {
        const providerDefault = settings.defaultModelByProvider?.[activeProvider] ?? '';
        let catalog: OllamaModelInfo[] = [];
        try {
          catalog = await this.refreshModelCatalog(activeProvider);
        } catch {
          // Keep existing model string if transient catalog fetch fails
        }
        const inCatalog =
          catalog.length === 0 || catalog.some((m) => m.name === resolvedMainModel);
        if (!resolvedMainModel || !inCatalog) {
          resolvedMainModel =
            (providerDefault &&
            (catalog.length === 0 || catalog.some((m) => m.name === providerDefault))
              ? providerDefault
              : '') ||
            catalog[0]?.name ||
            resolvedMainModel ||
            providerDefault ||
            settings.defaultMainModel;
        }
        if (!settings.hybridRouting?.enabled) {
          resolvedFastModel = resolvedMainModel;
        }
      } else if (!resolvedMainModel || !resolvedFastModel) {
        try {
          const catalog = await this.refreshModelCatalog(activeProvider);
          const fallbackModel = catalog[0]?.name ?? '';
          resolvedMainModel = resolvedMainModel || settings.defaultMainModel || fallbackModel;
          resolvedFastModel = resolvedFastModel || settings.defaultFastModel || resolvedMainModel;
        } catch {
          resolvedMainModel = resolvedMainModel || settings.defaultMainModel;
          resolvedFastModel = resolvedFastModel || settings.defaultFastModel || resolvedMainModel;
        }
      }

      // Overlap Ollama weight/KV pre-warming with Stage 1 repo indexing
      if (activeProvider === 'local' && resolvedMainModel) {
        void this.ollama.warmupModel(resolvedMainModel, profile.numCtx);
      }

      const index = await this.indexer.buildIndex(thread.projectId, workdir);

      const seedFiles = new Set<string>(
        extractMentionedPathsFromText(params.userPrompt, index),
      );
      for (const chip of params.chips) {
        if (chip.filePath) seedFiles.add(chip.filePath);
      }

      const mcpServers = this.store.listMcpServers().filter((s) => s.enabled);
      const mcpHash = mcpServers.map((s) => `${s.id}:${s.tools?.length ?? 0}`).join('|');

      const fastModelInfo = resolvedFastModel
        ? await this.getModelInfo(resolvedFastModel, scoutProvider)
        : undefined;
      const mainModelInfo = resolvedMainModel
        ? await this.getModelInfo(resolvedMainModel, activeProvider)
        : undefined;
      const toolsCapable = mainModelInfo?.capabilities.tools !== false;
      const { toolSystem, compactTier, smallLocalTier } = resolveEffectiveToolSystem({
        requestedMode: requestedToolSystem,
        modelName: resolvedMainModel,
        provider: activeProvider,
        modelInfo: mainModelInfo,
        toolsCapable,
      });
      const isPlanMode = thread.interactionMode === 'plan';
      const loopGuard = new LoopGuard({ compactMode: smallLocalTier, planMode: isPlanMode });
      const hasSwarmSkill =
        params.chips.some(
          (c) =>
            c.kind === 'skill' &&
            (c.skillName ?? c.label).replace(/^\/+/, '').toLowerCase() === 'swarm',
        ) || /(?:^|\s)\/swarm\b/i.test(params.userPrompt);
      const explicitMultiAgentIntent =
        /\b(swarm|subagents?|parallel\s+(?:workers?|agents?|tasks?)|multi-?agent|delegate\s+to\s+workers?)\b/i.test(
          params.userPrompt,
        );
      const enableSubagents =
        !isPlanMode && (hasSwarmSkill || (!smallLocalTier && explicitMultiAgentIntent));
      const webLookupEnabled = settings.webLookupEnabled !== false;
      const activePlanEntry =
        thread.interactionMode === 'build' ? this.findLatestApprovedPlan(thread.id) : null;
      const hasActivePlan = Boolean(activePlanEntry);
      const structureVersion = this.indexer.getStructureVersion(workdir);
      const availableSkills = discoverSkills(params.projectRoot);
      const skillCatalog = formatSkillCatalogForPrompt(
        availableSkills,
        compactTier ? 600 : smallLocalTier ? 1000 : 1600,
      );
      const skillsHash = createHash('sha1').update(skillCatalog).digest('hex').slice(0, 12);
      const agentsPrompt = loadWorkspaceAgentsPrompt(params.projectRoot);
      const agentsHash = createHash('sha1').update(agentsPrompt).digest('hex').slice(0, 12);
      const inlineSkillSlugs = [...params.userPrompt.matchAll(/(?:^|\s)\/([a-z0-9][a-z0-9_-]*)/gi)]
        .map((m) => normalizeSkillSlug(m[1]))
        .filter((slug) =>
          availableSkills.some(
            (s) => s.name.toLowerCase() === slug || normalizeSkillSlug(s.name) === slug,
          ),
        );
      const hasSkillChips =
        params.chips.some((c) => c.kind === 'skill') || inlineSkillSlugs.length > 0;
      const hasImageGenSkill =
        params.chips.some(
          (c) =>
            c.kind === 'skill' &&
            (c.skillName ?? c.label).replace(/^\/+/, '').toLowerCase() === 'image-gen',
        ) || inlineSkillSlugs.includes('image-gen');

      const threadTools = buildToolListForThread(thread.interactionMode, mcpServers, {
        webLookupEnabled,
        hasActivePlan,
        userPrompt: params.userPrompt,
        hasSkillChips,
        hasImageGenSkill,
        toolSystem,
        compactTier,
        smallLocalTier,
        hasSwarmSkill,
        enableSubagents,
      });
      const toolsHash = createHash('sha1')
        .update(JSON.stringify(threadTools))
        .digest('hex')
        .slice(0, 12);

      // Build or reuse KV-Cache-Locked Zone A prefix (refreshed incrementally across turns
      // only when repo structure, mode, model, provider, tool system, AGENTS.md, skills, or toolset change).
      // Repo skeleton in Zone A stays unseeded so Turn 1..N share the exact same prefix.
      let zoneA = this.zoneACacheByThread.get(thread.id);
      let kvPrefixReused = false;
      if (
        !zoneA ||
        zoneA.inferenceProvider !== activeProvider ||
        zoneA.toolSystem !== toolSystem ||
        zoneA.compactTier !== compactTier ||
        zoneA.smallLocalTier !== smallLocalTier ||
        zoneA.interactionMode !== thread.interactionMode ||
        zoneA.effort !== thread.effort ||
        zoneA.mainModel !== resolvedMainModel ||
        zoneA.agentsHash !== agentsHash ||
        zoneA.toolsHash !== toolsHash ||
        zoneA.mcpHash !== mcpHash ||
        zoneA.structureVersion !== structureVersion ||
        zoneA.skillsHash !== skillsHash ||
        zoneA.webLookupEnabled !== webLookupEnabled ||
        zoneA.toolsCapable !== toolsCapable ||
        zoneA.hasActivePlan !== hasActivePlan ||
        zoneA.enableSubagents !== enableSubagents
      ) {
        const skeleton = buildAstRepoSkeleton(
          index,
          [],
          compactTier ? 2000 : smallLocalTier ? 2800 : 4600,
        );
        tokensSavedByAst += skeleton.estimatedTokensSaved;
        const nonToolFallbackGuide = toolsCapable
          ? undefined
          : buildNonToolFallbackGuide(threadTools);
        const codemodeGuide =
          toolSystem === 'codemode'
            ? buildCodemodeSdkPromptGuide({
                interactionMode: thread.interactionMode,
                mcpServers,
                webLookupEnabled,
                hasActivePlan,
              })
            : undefined;
        const built = buildImmutableZoneAPrefix({
          agentsPrompt,
          repoSkeleton: skeleton.skeleton,
          toolDefs: threadTools,
          interactionMode: thread.interactionMode,
          effort: thread.effort,
          nonToolFallbackGuide,
          skillCatalog,
          toolSystem,
          codemodeGuide,
          compactTier,
          smallLocalTier,
        });
        zoneA = {
          ...built,
          inferenceProvider: activeProvider,
          toolSystem,
          compactTier,
          smallLocalTier,
          interactionMode: thread.interactionMode,
          effort: thread.effort,
          mainModel: resolvedMainModel,
          agentsHash,
          toolsHash,
          mcpHash,
          structureVersion,
          skillsHash,
          webLookupEnabled,
          toolsCapable,
          hasActivePlan,
          enableSubagents,
        };
        this.zoneACacheByThread.set(thread.id, zoneA);
      } else {
        kvPrefixReused = true;
      }

      // Deterministic prefetch of explicit chip targets, skills, AND prompt-mentioned seed files
      const prefetchedSlices: string[] = [];
      const prefetchedFiles = new Set<string>();
      const prefetchedSkillNames = new Set<string>();
      const emitPrefetchTool = (
        toolName: 'read_symbol' | 'read_range' | 'read_skill',
        filePath: string | undefined,
        summary: string,
        resultPreview: string,
        durationMs: number,
      ) => {
        const entry: ToolCallLog = {
          id: randomUUID(),
          toolName,
          summary,
          argsPreview: summary,
          resultPreview: resultPreview.slice(0, 200),
          status: 'ok',
          durationMs,
          filePath,
        };
        toolLogs.push(entry);
        this.emit({
          type: 'tool_update',
          threadId: thread.id,
          turnId: assistantTurn.id,
          tool: entry,
        });
      };

      for (const chip of params.chips) {
        if (chip.kind === 'skill' && (chip.skillName || chip.label)) {
          const skName = (chip.skillName ?? chip.label).replace(/^\/+/, '');
          if (!prefetchedSkillNames.has(skName.toLowerCase())) {
            const tSk = Date.now();
            const detail = readSkillDetail(availableSkills, skName);
            if (detail.found && detail.skill) {
              prefetchedSkillNames.add(detail.skill.name.toLowerCase());
              prefetchedSlices.push(detail.output);
              ledger.inspectedSymbols.push(`skill:${detail.skill.name}`);
              emitPrefetchTool(
                'read_skill',
                undefined,
                `/${detail.skill.name}`,
                detail.output,
                Date.now() - tSk,
              );
            }
          }
        } else if (chip.kind === 'symbol' && chip.filePath && chip.symbolName) {
          const tRead = Date.now();
          try {
            const slice = runReadSymbol(index, this.indexer, chip.filePath, chip.symbolName);
            prefetchedSlices.push(slice.output);
            tokensSavedByAst += slice.tokensSavedApprox;
            ledger.inspectedSymbols.push(`${chip.filePath}::${chip.symbolName}`);
            recordLedgerFinding(
              ledger,
              extractFindingsFromToolResult({
                toolName: 'read_symbol',
                args: { filePath: chip.filePath, symbolName: chip.symbolName },
                output: slice.output,
              }),
            );
            prefetchedFiles.add(chip.filePath);
            readCache.recordSymbol({
              filePath: chip.filePath,
              symbolName: chip.symbolName,
              startLine: slice.startLine,
              endLine: slice.endLine,
              output: slice.output,
              source: 'prefetch',
              stepId: 'prefetch',
              stepNumber: 0,
            });
            emitPrefetchTool(
              'read_symbol',
              chip.filePath,
              `${chip.filePath}::${chip.symbolName}`,
              slice.output,
              Date.now() - tRead,
            );
          } catch {
            // Ignore stale symbol chip
          }
        } else if (
          (chip.kind === 'comment' || chip.kind === 'file') &&
          chip.filePath
        ) {
          const tRead = Date.now();
          try {
            const start = Math.max(1, (chip.startLine ?? 1) - 10);
            const end = (chip.endLine ?? chip.startLine ?? 1) + 25;
            const slice = runReadRange(workdir, chip.filePath, start, end);
            prefetchedSlices.push(slice.output);
            tokensSavedByAst += slice.tokensSavedApprox;
            ledger.inspectedSymbols.push(`${chip.filePath}:L${slice.startLine}-${slice.endLine}`);
            recordLedgerFinding(
              ledger,
              extractFindingsFromToolResult({
                toolName: 'read_range',
                args: { filePath: chip.filePath, startLine: slice.startLine, endLine: slice.endLine },
                output: slice.output,
              }),
            );
            prefetchedFiles.add(chip.filePath);
            readCache.recordRange({
              filePath: chip.filePath,
              startLine: slice.startLine,
              endLine: slice.endLine,
              totalLines: slice.totalLines,
              output: slice.output,
              source: 'prefetch',
              stepId: 'prefetch',
              stepNumber: 0,
            });
            emitPrefetchTool(
              'read_range',
              chip.filePath,
              `${chip.filePath} L${slice.startLine}-${slice.endLine}`,
              slice.output,
              Date.now() - tRead,
            );
          } catch {
            // Ignore missing file chip
          }
        }
      }

      for (const seedPath of [...seedFiles].slice(0, 3)) {
        if (prefetchedFiles.has(seedPath)) continue;
        const tRead = Date.now();
        try {
          const info = index.files.get(seedPath);
          const endLine = info && info.lineCount > 0 && info.lineCount <= 120 ? info.lineCount : 90;
          const slice = runReadRange(workdir, seedPath, 1, endLine);
          prefetchedSlices.push(slice.output);
          tokensSavedByAst += slice.tokensSavedApprox;
          ledger.inspectedSymbols.push(`${seedPath}:L${slice.startLine}-${slice.endLine}`);
          recordLedgerFinding(
            ledger,
            extractFindingsFromToolResult({
              toolName: 'read_range',
              args: { filePath: seedPath, startLine: slice.startLine, endLine: slice.endLine },
              output: slice.output,
            }),
          );
          prefetchedFiles.add(seedPath);
          readCache.recordRange({
            filePath: seedPath,
            startLine: slice.startLine,
            endLine: slice.endLine,
            totalLines: slice.totalLines,
            output: slice.output,
            source: 'prefetch',
            stepId: 'prefetch',
            stepNumber: 0,
          });
          emitPrefetchTool(
            'read_range',
            seedPath,
            `${seedPath} L${slice.startLine}-${slice.endLine}`,
            slice.output,
            Date.now() - tRead,
          );
        } catch {
          // Ignore unreadable seed path
        }
      }

      // Also prefetch if user typed /skill-name inline in the prompt
      const inlineSkills = params.userPrompt.matchAll(/(?:^|\s)\/([a-z0-9][a-z0-9_-]*)/gi);
      for (const m of inlineSkills) {
        const skName = m[1].toLowerCase();
        if (prefetchedSkillNames.has(skName)) continue;
        const tSk = Date.now();
        const detail = readSkillDetail(availableSkills, skName);
        if (detail.found && detail.skill) {
          prefetchedSkillNames.add(detail.skill.name.toLowerCase());
          prefetchedSlices.push(detail.output);
          ledger.inspectedSymbols.push(`skill:${detail.skill.name}`);
          emitPrefetchTool(
            'read_skill',
            undefined,
            `/${detail.skill.name}`,
            detail.output,
            Date.now() - tSk,
          );
        }
      }
      // Stage 1.5: Deterministic AST + lexical pre-retrieval (0 LLM tokens, <5ms)
      let prefetchedChars = prefetchedSlices.reduce((sum, s) => sum + s.length, 0);
      if (prefetchedFiles.size < 3 && prefetchedChars < 4800 && index.files.size > 0) {
        const autoTargets = retrieveRelevantTargets(
          index,
          params.userPrompt,
          [...seedFiles],
          3,
        );
        for (const tgt of autoTargets) {
          if (prefetchedFiles.has(tgt.filePath) || prefetchedChars >= 4800) continue;
          const tAuto = Date.now();
          try {
            if (tgt.symbolName) {
              const res = runReadSymbol(index, this.indexer, tgt.filePath, tgt.symbolName);
              if (prefetchedChars + res.output.length <= 5400) {
                prefetchedSlices.push(res.output);
                prefetchedChars += res.output.length;
                tokensSavedByAst += res.tokensSavedApprox;
                prefetchedFiles.add(tgt.filePath);
                ledger.inspectedSymbols.push(`${tgt.filePath}::${tgt.symbolName}`);
                recordLedgerFinding(
                  ledger,
                  extractFindingsFromToolResult({
                    toolName: 'read_symbol',
                    args: { filePath: tgt.filePath, symbolName: tgt.symbolName },
                    output: res.output,
                  }),
                );
                readCache.recordSymbol({
                  filePath: tgt.filePath,
                  symbolName: tgt.symbolName,
                  startLine: res.startLine,
                  endLine: res.endLine,
                  output: res.output,
                  source: 'prefetch',
                  stepId: 'prefetch',
                  stepNumber: 0,
                });
                emitPrefetchTool(
                  'read_symbol',
                  tgt.filePath,
                  `${tgt.filePath}::${tgt.symbolName}`,
                  res.output,
                  Date.now() - tAuto,
                );
              }
            } else {
              const start = Math.max(1, tgt.startLine ?? 1);
              const end = Math.min(start + 75, tgt.endLine ?? start + 75);
              const res = runReadRange(workdir, tgt.filePath, start, end);
              if (prefetchedChars + res.output.length <= 5400) {
                prefetchedSlices.push(res.output);
                prefetchedChars += res.output.length;
                tokensSavedByAst += res.tokensSavedApprox;
                prefetchedFiles.add(tgt.filePath);
                ledger.inspectedSymbols.push(`${tgt.filePath}:L${res.startLine}-${res.endLine}`);
                recordLedgerFinding(
                  ledger,
                  extractFindingsFromToolResult({
                    toolName: 'read_range',
                    args: { filePath: tgt.filePath, startLine: res.startLine, endLine: res.endLine },
                    output: res.output,
                  }),
                );
                readCache.recordRange({
                  filePath: tgt.filePath,
                  startLine: res.startLine,
                  endLine: res.endLine,
                  totalLines: res.totalLines,
                  output: res.output,
                  source: 'prefetch',
                  stepId: 'prefetch',
                  stepNumber: 0,
                });
                emitPrefetchTool(
                  'read_range',
                  tgt.filePath,
                  `${tgt.filePath} L${res.startLine}-${res.endLine}`,
                  res.output,
                  Date.now() - tAuto,
                );
              }
            }
          } catch {
            // Ignore transient read errors
          }
        }
      }

      // Stage 1.6: 1-hop dependency/caller neighborhood expansion (0 LLM tokens, Build Mode only)
      if (!isPlanMode && prefetchedChars < 4200 && prefetchedFiles.size > 0) {
        const primaryFile = [...prefetchedFiles][0];
        const neighbors = getSymbolNeighborhood(index, primaryFile, undefined, this.indexer, 2);
        for (const nb of neighbors) {
          if (prefetchedFiles.has(nb.filePath) || prefetchedChars >= 5200) continue;
          try {
            const res = nb.symbolName
              ? runReadSymbol(index, this.indexer, nb.filePath, nb.symbolName)
              : runReadRange(workdir, nb.filePath, nb.startLine ?? 1, nb.endLine ?? 50);
            if (prefetchedChars + res.output.length <= 5600) {
              prefetchedSlices.push(`[Neighbor (${nb.reason})]\n${res.output}`);
              prefetchedChars += res.output.length;
              tokensSavedByAst += res.tokensSavedApprox;
              prefetchedFiles.add(nb.filePath);
            }
          } catch {
            // Ignore transient neighbor read errors
          }
        }
      }
      const prefetchMs = Date.now() - tPrefetch;

      // ================================================================
      // STAGE 2: Fast Scout Burst (distinct fast model or hybrid scout route, Build Mode only)
      // ================================================================
      const useDistinctFastModel =
        Boolean(resolvedFastModel) &&
        (resolvedFastModel !== resolvedMainModel ||
          scoutProvider !== activeProvider ||
          settings.vramScheduleMode === 'strict-role-split');
      if (
        !isPlanMode &&
        profile.runFastScout &&
        useDistinctFastModel &&
        !hasImageGenSkill &&
        prefetchedSlices.length < 2 &&
        index.files.size > 0
      ) {
        this.setThreadStatus(thread.id, 'scouting');
        const tScout = Date.now();
        const scoutToolId = randomUUID();
        const scoutLog: ToolCallLog = {
          id: scoutToolId,
          toolName: 'fast_scout',
          summary: `Scouting symbols with ${resolvedFastModel}`,
          argsPreview: params.userPrompt.slice(0, 80),
          status: 'running',
        };
        toolLogs.push(scoutLog);
        this.emit({
          type: 'tool_update',
          threadId: thread.id,
          turnId: assistantTurn.id,
          tool: scoutLog,
        });

        try {
          const fastOpts = this.scheduler.resolveRoleOptions({
            role: 'fast',
            fastModel: resolvedFastModel,
            mainModel: resolvedMainModel,
            effort: thread.effort,
            settings,
            modelInfo: fastModelInfo,
          });
          const skeletonOnly = buildAstRepoSkeleton(index, [...seedFiles], 3600);
          tokensSavedByAst += skeletonOnly.estimatedTokensSaved;

          const scoutResp = await this.router.chatStream(
            scoutProvider,
            {
              model: fastOpts.model,
              think: fastOpts.think,
              keep_alive: fastOpts.keepAlive,
              slotId: 1,
              options: fastOpts.options,
              format: FAST_SCOUT_SCHEMA,
              signal: ac.signal,
              messages: [
                {
                  role: 'system',
                  content:
                    'Select up to 4 most relevant file/symbol slices and up to 2 short search queries for the task. Respond strictly in JSON.',
                },
                {
                  role: 'user',
                  content: `Task: ${params.userPrompt}\n\nRepo Skeleton:\n${skeletonOnly.skeleton}`,
                },
              ],
            },
            thread.effort,
          );

          totalPromptEvalTokens += scoutResp.promptEvalCount;
          totalPromptEvalMs += scoutResp.promptEvalDurationMs;
          totalEvalTokens += scoutResp.evalCount;
          totalEvalMs += scoutResp.evalDurationMs;

          const plan = JSON.parse(scoutResp.content || '{}') as Partial<ScoutPlan>;
          const loadedTargets: string[] = [];

          for (const tgt of (plan.targets ?? []).slice(0, 4)) {
            if (!tgt.filePath) continue;
            try {
              if (tgt.symbolName) {
                const res = runReadSymbol(index, this.indexer, tgt.filePath, tgt.symbolName);
                prefetchedSlices.push(res.output);
                tokensSavedByAst += res.tokensSavedApprox;
                ledger.inspectedSymbols.push(`${tgt.filePath}::${tgt.symbolName}`);
                readCache.recordSymbol({
                  filePath: tgt.filePath,
                  symbolName: tgt.symbolName,
                  startLine: res.startLine,
                  endLine: res.endLine,
                  output: res.output,
                  source: 'prefetch',
                  stepId: 'prefetch',
                  stepNumber: 0,
                });
                loadedTargets.push(`${tgt.filePath}::${tgt.symbolName}`);
              } else {
                const start = Math.max(1, tgt.startLine ?? 1);
                const end = Math.max(start, tgt.endLine ?? start + 75);
                const res = runReadRange(workdir, tgt.filePath, start, end);
                prefetchedSlices.push(res.output);
                tokensSavedByAst += res.tokensSavedApprox;
                ledger.inspectedSymbols.push(`${tgt.filePath}:L${res.startLine}-${res.endLine}`);
                readCache.recordRange({
                  filePath: tgt.filePath,
                  startLine: res.startLine,
                  endLine: res.endLine,
                  totalLines: res.totalLines,
                  output: res.output,
                  source: 'prefetch',
                  stepId: 'prefetch',
                  stepNumber: 0,
                });
                loadedTargets.push(`${tgt.filePath}:L${res.startLine}-${res.endLine}`);
              }
            } catch {
              // Ignore hallucinated scout path safely
            }
          }

          for (const q of (plan.searchQueries ?? []).slice(0, 2)) {
            if (!q.trim()) continue;
            const hits = runRepoSearch(index, q, undefined, 12);
            if (!hits.startsWith('No matches')) {
              prefetchedSlices.push(`Search "${q}":\n${hits}`);
            }
          }

          scoutLog.status = 'ok';
          scoutLog.durationMs = Date.now() - tScout;
          scoutLog.resultPreview =
            loadedTargets.length > 0
              ? `Prefetched ${loadedTargets.join(', ')}`
              : 'Skeleton triage complete';
          this.emit({
            type: 'tool_update',
            threadId: thread.id,
            turnId: assistantTurn.id,
            tool: { ...scoutLog },
          });
        } catch {
          scoutLog.status = 'ok';
          scoutLog.durationMs = Date.now() - tScout;
          scoutLog.resultPreview = 'Scout bypassed (fallback to direct search)';
          this.emit({
            type: 'tool_update',
            threadId: thread.id,
            turnId: assistantTurn.id,
            tool: { ...scoutLog },
          });
        }
        scoutMs = Date.now() - tScout;
      }

      // ================================================================
      // STAGE 3: Main Thinker Execution & Self-Verify Loop
      // ================================================================
      this.setThreadStatus(thread.id, 'thinking');
      const vramStatus = isLocalProvider(activeProvider)
        ? await this.scheduler.probeVram()
        : undefined;
      const estimatedSeedTokens =
        zoneA.prefixTokens +
        estimateTokens(params.userPrompt) +
        estimateTokens(prefetchedSlices.join('\n\n'));
      const mainOpts = this.scheduler.resolveRoleOptions({
        role: 'main',
        fastModel: resolvedFastModel,
        mainModel: resolvedMainModel,
        effort: thread.effort,
        thinkingEnabled: thread.thinkingEnabled,
        settings,
        modelInfo: mainModelInfo,
        requiredTokens: estimatedSeedTokens + 1500,
        zoneATokens: zoneA.prefixTokens,
        vramStatus,
      });

      // Append-only cross-turn history preserves byte-for-byte KV prefix across Turn 1..N
      // Order by insertion position before assistantTurn (never createdAt < comparison or .slice(0,-1),
      // which could drop the most recent assistant/plan turn on same-millisecond timestamps).
      const allTurns = this.store.listTurns(thread.id);
      const currentIdx = allTurns.findIndex((t) => t.id === assistantTurn.id);
      const priorTurns = (currentIdx >= 0 ? allTurns.slice(0, currentIdx) : allTurns).filter(
        (t) => t.id !== assistantTurn.id && t.id !== params.userTurnId,
      );
      const memoryMaxCap = isCloudProvider
        ? Math.min(48_000, Math.floor(mainOpts.options.num_ctx * 0.3))
        : Math.min(4800, Math.floor(mainOpts.options.num_ctx * 0.24));
      const memoryTokenBudget = Math.max(
        1200,
        Math.min(memoryMaxCap, Math.floor(mainOpts.options.num_ctx * 0.25)),
      );
      const priorMessages =
        priorTurns.length > 0
          ? buildAppendOnlyPriorMessages(priorTurns, memoryTokenBudget)
          : [];

      // If an approved plan exists in Build mode (or a draft plan exists in Plan mode), keep it anchored
      let activePlanNote = '';
      if (activePlanEntry) {
        const currentPlan = activePlanEntry.plan;
        const hasInProgress = currentPlan.steps.some((s) => s.status === 'in_progress');
        const firstPending = currentPlan.steps.find((s) => s.status === 'pending');
        if (!hasInProgress && firstPending) {
          this.updatePlanStepStatus(thread.id, activePlanEntry.turnId, firstPending.id, 'in_progress');
        }
        const refreshedPlan = this.findLatestApprovedPlan(thread.id)?.plan ?? currentPlan;
        activePlanNote = [
          `Active Approved Plan "${refreshedPlan.title}":`,
          ...refreshedPlan.steps.map((s) => `- [${s.status}] ${s.id}: ${s.title}`),
        ].join('\n');
      } else if (thread.interactionMode === 'plan') {
        const draftPlanEntry = this.findLatestProposedPlan(thread.id);
        if (draftPlanEntry) {
          const dp = draftPlanEntry.plan;
          activePlanNote = [
            `Current Draft Plan "${dp.title}" (revise fundamentals or finalize with propose_plan):`,
            dp.summary ? `Summary: ${dp.summary}` : '',
            dp.architecture ? `Architecture: ${dp.architecture}` : '',
            dp.stack?.length ? `Stack: ${dp.stack.join(', ')}` : '',
            dp.components?.length ? `Components: ${dp.components.join('; ')}` : '',
            dp.designNotes?.length ? `Design Notes: ${dp.designNotes.join('; ')}` : '',
            ...dp.steps.map((s) => `- [${s.status}] ${s.id}: ${s.title}`),
          ]
            .filter(Boolean)
            .join('\n');
        }
      }

      const images = params.chips
        .filter((c) => c.kind === 'image' && c.dataBase64)
        .map((c) => c.dataBase64 as string);

      const promptSections = [
        activePlanNote ? `${activePlanNote}` : '',
        activePlanNote
          ? `Current request:\n${params.userPrompt}`
          : params.userPrompt,
      ].filter(Boolean);

      const formattedUserPrompt = this.formatPromptWithChips(
        promptSections.join('\n\n'),
        params.chips,
      );

      const steps: StepHistoryItem[] = [];
      let finalAnswer = '';
      let fullThinking = '';
      let activeContextTokens = 0;
      let lastVerifiedEpoch = -1;
      let consecutiveThinkExhaustions = 0;
      let planProposedInTurn = false;
      let proposedPlanSummary: string | null = null;
      let questionAskedInTurn = false;
      let planEnforcementNudges = 0;
      let emptyResponseNudges = 0;
      let intentRecoveryNudges = 0;
      let currentActionNudge: string | undefined;
      let turnThinkOverride: boolean | undefined;
      let anyColdReload = false;
      let stepCount = 0;

      let activePriorMessages = priorMessages;
      let activePrefetchedContext = prefetchedSlices.join('\n\n');
      let currentNumCtx = mainOpts.options.num_ctx;
      const maxModelCtx = mainModelInfo?.contextLength ?? (isCloudProvider ? 131_072 : 32_768);
      const isContextOverflowError = (err: unknown): boolean => {
        const msg = err instanceof Error ? err.message : String(err);
        return /context.*(length|window|limit|exceed|full)|too many tokens|prompt is too long|exceeds.*n_ctx|n_ctx|kv.?cache|max_tokens.*exceed/i.test(
          msg,
        );
      };

      const tThink = Date.now();
      let lastTurnActivity = '';
      const emitTurnActivity = (activity: string) => {
        if (!activity || activity === lastTurnActivity) return;
        lastTurnActivity = activity;
        this.emit({
          type: 'turn_activity',
          threadId: thread.id,
          turnId: assistantTurn.id,
          activity,
        });
      };

      while (!ac.signal.aborted) {
        stepCount += 1;

        // Drain mid-turn steering notes at the message tail so prefix KV cache stays intact
        const steered = this.steeringQueues.get(thread.id);
        const steeringNotes = steered && steered.length > 0 ? [...steered] : undefined;

        if (activePlanEntry) {
          const latestPlan = this.findLatestApprovedPlan(thread.id)?.plan;
          const activeStep =
            latestPlan?.steps.find((s) => s.status === 'in_progress') ??
            latestPlan?.steps.find((s) => s.status === 'pending');
          ledger.currentStepHint = activeStep ? `${activeStep.id}: ${activeStep.title}` : undefined;
        }
        ledger.readOnlyStreak = loopGuard.getReadOnlyStreak();

        let packed = packThreeZoneContext({
          immutableSystemPrompt: zoneA.systemPrompt,
          prefixHash: zoneA.prefixHash,
          prefixTokens: zoneA.prefixTokens,
          toolDefs: threadTools,
          reserveOutputTokens: mainOpts.options.num_predict ?? 2048,
          priorMessages: activePriorMessages,
          userPrompt: formattedUserPrompt,
          prefetchedContext: activePrefetchedContext,
          images: mainModelInfo?.capabilities.vision ? images : undefined,
          ledger,
          steps,
          numCtx: currentNumCtx,
          steeringNotes,
          actionNudge: currentActionNudge,
        });

        // Dynamically scale local num_ctx upward when steps approach current bucket and model/VRAM supports it
        const neededWithHeadroom =
          packed.activeContextTokens + Math.min(profile.numPredict, 2048);
        if (
          !isCloudProvider &&
          settings.adaptiveNumCtx !== false &&
          neededWithHeadroom > currentNumCtx &&
          currentNumCtx < maxModelCtx
        ) {
          const grownOpts = this.scheduler.resolveRoleOptions({
            role: 'main',
            fastModel: resolvedFastModel,
            mainModel: resolvedMainModel,
            effort: thread.effort,
            thinkingEnabled: thread.thinkingEnabled,
            settings,
            modelInfo: mainModelInfo,
            requiredTokens: packed.activeContextTokens + 1024,
            zoneATokens: zoneA.prefixTokens,
            vramStatus,
          });
          if (grownOpts.options.num_ctx > currentNumCtx) {
            currentNumCtx = grownOpts.options.num_ctx;
            mainOpts.options.num_ctx = currentNumCtx;
            mainOpts.adaptiveNumCtx = currentNumCtx;
            packed = packThreeZoneContext({
              immutableSystemPrompt: zoneA.systemPrompt,
              prefixHash: zoneA.prefixHash,
              prefixTokens: zoneA.prefixTokens,
              toolDefs: threadTools,
              reserveOutputTokens: mainOpts.options.num_predict ?? 2048,
              priorMessages: activePriorMessages,
              userPrompt: formattedUserPrompt,
              prefetchedContext: activePrefetchedContext,
              images: mainModelInfo?.capabilities.vision ? images : undefined,
              ledger,
              steps,
              numCtx: currentNumCtx,
              steeringNotes,
              actionNudge: currentActionNudge,
            });
          }
        }

        loopGuard.invalidateFoldedReads(packed.foldedReadCalls);
        readCache.markFolded(packed.foldedReadCalls);
        activeContextTokens = packed.activeContextTokens;
        tokensSavedByFolding = packed.tokensSavedByFolding;

        let stepThinking = '';
        const livePasteLogs: ToolCallLog[] = [];
        const createTagFilter = () =>
          new StreamingCodeTagFilter(
            (proseDelta) => {
              if (proseDelta.trim()) {
                emitTurnActivity('Writing response...');
              }
              this.emit({
                type: 'content_delta',
                threadId: thread.id,
                turnId: assistantTurn.id,
                delta: proseDelta,
              });
            },
            (info: TagPreviewInfo) => {
              const summary =
                info.kind === 'replace_symbol' && info.symbolName
                  ? `${info.filePath}::${info.symbolName}`
                  : info.kind === 'replace_range' && info.startLine !== undefined
                    ? `${info.filePath} L${info.startLine}-${info.endLine ?? info.startLine}`
                    : info.filePath || 'file';
              const toolName = info.kind === 'file_write' ? 'create_file' : 'patch_file';
              emitTurnActivity(
                formatToolActivityLabel(toolName, {
                  filePath: info.filePath || undefined,
                  summary,
                }),
              );
              const entry: ToolCallLog = {
                id: randomUUID(),
                toolName,
                summary,
                argsPreview: `<${info.kind}>`,
                status: 'running',
                filePath: info.filePath || undefined,
              };
              livePasteLogs.push(entry);
              toolLogs.push(entry);
              this.emit({
                type: 'tool_update',
                threadId: thread.id,
                turnId: assistantTurn.id,
                tool: entry,
              });
            },
          );
        const mainTagFilter = createTagFilter();

        // Keep think flag consistent across all steps unless thinking exhausted or looped.
        const effectiveThink = turnThinkOverride ?? mainOpts.think;
        emitTurnActivity(effectiveThink ? 'Thinking...' : 'Working...');
        const baseStepSignal = isCloudProvider
          ? ac.signal
          : AbortSignal.any([ac.signal, AbortSignal.timeout(profile.stepTimeoutMs)]);
        const stepLoopAc = new AbortController();
        const stepSignal = AbortSignal.any([baseStepSignal, stepLoopAc.signal]);
        const thinkingLoopDetector = new ThinkingLoopDetector();
        let thinkingLoopTriggered: string | null = null;
        const emitRawContent = (delta: string) => {
          if (delta.trim()) {
            emitTurnActivity('Writing response...');
          }
          this.emit({
            type: 'content_delta',
            threadId: thread.id,
            turnId: assistantTurn.id,
            delta,
          });
        };
        const invokeChatStream = async (
          messagesToSend: OllamaChatMessage[],
          optionsOverride?: typeof mainOpts.options,
        ) =>
          this.router.chatStream(
            activeProvider,
            {
              model: mainOpts.model || resolvedMainModel,
              think: effectiveThink,
              keep_alive: mainOpts.keepAlive,
              slotId: 0,
              promptCacheKey: thread.id,
              options: optionsOverride ?? mainOpts.options,
              ...(toolsCapable ? { tools: threadTools } : {}),
              messages: messagesToSend,
              signal: stepSignal,
              onThinkingDelta: (delta) => {
                if (thinkingLoopTriggered) return;
                stepThinking += delta;
                fullThinking += delta;
                const loopCheck = thinkingLoopDetector.push(delta);
                if (loopCheck.loopDetected) {
                  thinkingLoopTriggered = loopCheck.reason ?? 'Repetitive thinking loop detected';
                  emitTurnActivity('Breaking thinking loop...');
                  stepLoopAc.abort();
                  return;
                }
                emitTurnActivity('Thinking...');
                this.emit({
                  type: 'thinking_delta',
                  threadId: thread.id,
                  turnId: assistantTurn.id,
                  delta,
                });
              },
              onContentDelta: (delta) => {
                if (toolSystem === 'codemode' || isPlanMode) {
                  emitRawContent(delta);
                } else {
                  mainTagFilter.push(delta);
                }
              },
              onToolCallProgress: ({ name, rawArgs }) => {
                const extracted = extractTargetFromPartialArgs(rawArgs);
                emitTurnActivity(
                  formatToolActivityLabel(name, {
                    filePath: extracted.filePath,
                    summary: extracted.command ?? extracted.query,
                  }),
                );
              },
            },
            thread.effort,
          );

        let resp: Awaited<ReturnType<InferenceRouter['chatStream']>>;
        try {
          resp = await invokeChatStream(packed.messages as OllamaChatMessage[]);
        } catch (streamErr) {
          if (!ac.signal.aborted && thinkingLoopTriggered) {
            resp = {
              content: '',
              thinking: sanitizeThinkingTail(stepThinking, 350),
              toolCalls: [],
              promptEvalCount: 0,
              promptEvalDurationMs: 0,
              evalCount: 0,
              evalDurationMs: 0,
              loadDurationMs: 0,
              totalDurationMs: 0,
            };
          } else {
            if (ac.signal.aborted || !isContextOverflowError(streamErr)) {
              throw streamErr;
            }
            // Automatic local/cloud context-overflow recovery: drop prior turns & prefetch, compact harder, retry
            activePriorMessages = activePriorMessages.slice(-1);
            activePrefetchedContext = '';
            const tighterBudget = Math.max(3072, Math.floor(currentNumCtx * 0.68));
            const emergencyPacked = packThreeZoneContext({
              immutableSystemPrompt: zoneA.systemPrompt,
              prefixHash: zoneA.prefixHash,
              prefixTokens: zoneA.prefixTokens,
              toolDefs: threadTools,
              reserveOutputTokens: 1536,
              priorMessages: activePriorMessages,
              userPrompt: formattedUserPrompt,
              prefetchedContext: '',
              images: mainModelInfo?.capabilities.vision ? images : undefined,
              ledger,
              steps,
              numCtx: tighterBudget,
              steeringNotes,
              actionNudge: currentActionNudge,
            });
            packed = emergencyPacked;
            stepThinking = '';
            resp = await invokeChatStream(emergencyPacked.messages as OllamaChatMessage[], {
              ...mainOpts.options,
              num_predict: Math.min(mainOpts.options.num_predict ?? 2048, 1536),
            });
          }
        }
        if (toolSystem !== 'codemode' && !isPlanMode) {
          mainTagFilter.flush();
        }

        totalPromptEvalTokens += resp.promptEvalCount;
        totalPromptEvalMs += resp.promptEvalDurationMs;
        totalEvalTokens += resp.evalCount;
        totalEvalMs += resp.evalDurationMs;
        if (resp.cacheStats) {
          totalCachedInputTokens += resp.cacheStats.cachedInputTokens;
          totalCacheWriteTokens += resp.cacheStats.cacheWriteTokens;
          totalUncachedInputTokens += resp.cacheStats.uncachedInputTokens;
          totalEstimatedCostUsd += resp.cacheStats.estimatedCostUsd;
          if (resp.cacheStats.cacheSource === 'provider-reported') {
            cacheSource = 'provider-reported';
          }
        }
        if (resp.loadDurationMs > 250 && stepCount > 1) {
          anyColdReload = true;
        }

        let effectiveContent = resp.content;
        let effectiveThinking = resp.thinking;
        let effectiveReasoningContent =
          resp.reasoningContent ??
          (activeProvider === 'deepseek' && resp.thinking ? resp.thinking : undefined);
        let toolCalls: ParsedToolCall[] =
          resp.toolCalls.length > 0
            ? resp.toolCalls
            : extractFallbackToolCalls(resp.content, resp.thinking);

        // Recovery guard: if a thinking model looped or exhausted num_predict inside <think>
        // before emitting content or tool calls, immediately nudge with think:false.
        if (
          Boolean(thinkingLoopTriggered) ||
          (toolCalls.length === 0 &&
            resp.content.trim().length === 0 &&
            resp.thinking.trim().length > 0)
        ) {
          consecutiveThinkExhaustions += 1;
          if ((Boolean(thinkingLoopTriggered) || smallLocalTier || consecutiveThinkExhaustions >= 2) && effectiveThink) {
            turnThinkOverride = false;
          }
          const nudgeTagFilter = createTagFilter();
          const nudgeSignal = isCloudProvider
            ? ac.signal
            : AbortSignal.any([
                ac.signal,
                AbortSignal.timeout(Math.min(60_000, profile.stepTimeoutMs)),
              ]);
          const cleanThinkHint = sanitizeThinkingTail(resp.thinking, 320);
          const recoveryPrompt = isPlanMode
            ? cleanThinkHint
              ? `Stop internal reasoning and finalize now based on these key notes (${cleanThinkHint}). Call \`propose_plan\` outlining the project fundamentals (or \`request_user_input\` if an essential choice is unclear). Do NOT write files or emit code blocks.`
              : `Stop internal reasoning and call \`propose_plan\` outlining the project fundamentals (or \`request_user_input\` if clarification is needed) right now. Do NOT write files or emit code blocks.`
            : toolSystem === 'codemode'
              ? `Based on your reasoning (${cleanThinkHint || 'notes'}), emit the exact \`execute_code\` tool call, \`finish_turn\`, or final answer now.`
              : `Based on your reasoning (${cleanThinkHint || 'notes'}), emit the exact tool call, code block (<file_write>/<replace_symbol>/<replace_range>), or final answer now.`;
          const nudgeResp = await this.router.chatStream(
            activeProvider,
            {
              model: mainOpts.model || resolvedMainModel,
              think: false,
              keep_alive: mainOpts.keepAlive,
              options: { ...mainOpts.options, num_predict: Math.max(2048, profile.numPredict) },
              ...(toolsCapable ? { tools: threadTools } : {}),
              messages: [
                ...(packed.messages as OllamaChatMessage[]),
                {
                  role: 'user',
                  content: recoveryPrompt,
                },
              ],
              signal: nudgeSignal,
              onContentDelta: (delta) => {
                if (toolSystem === 'codemode' || isPlanMode) {
                  emitRawContent(delta);
                } else {
                  nudgeTagFilter.push(delta);
                }
              },
            },
            thread.effort,
          );
          if (toolSystem !== 'codemode' && !isPlanMode) {
            nudgeTagFilter.flush();
          }
          totalPromptEvalTokens += nudgeResp.promptEvalCount;
          totalPromptEvalMs += nudgeResp.promptEvalDurationMs;
          totalEvalTokens += nudgeResp.evalCount;
          totalEvalMs += nudgeResp.evalDurationMs;
          effectiveContent = nudgeResp.content || resp.content;
          effectiveThinking = nudgeResp.thinking || resp.thinking;
          effectiveReasoningContent =
            nudgeResp.reasoningContent ??
            resp.reasoningContent ??
            (activeProvider === 'deepseek' ? effectiveThinking : undefined);
          toolCalls =
            nudgeResp.toolCalls.length > 0
              ? nudgeResp.toolCalls
              : extractFallbackToolCalls(nudgeResp.content, nudgeResp.thinking);
          if (toolCalls.length === 0 && !isPlanMode) {
            finalAnswer = nudgeResp.content.trim();
          }
        } else {
          consecutiveThinkExhaustions = 0;
        }

        // Extract raw code-paste blocks (<file_write>, <replace_symbol>, <replace_range>) in Build smolcode mode only
        const pasteExtraction =
          toolSystem === 'codemode' || isPlanMode
            ? { blocks: [] as ParsedCodePasteBlock[], cleanedContent: effectiveContent.trim() }
            : extractCodePasteBlocks(effectiveContent, effectiveThinking);
        const cleanedAssistantContent = pasteExtraction.cleanedContent;
        const preallocatedLogs = new Map<ParsedToolCall, ToolCallLog>();
        const pasteCalls: ParsedToolCall[] = pasteExtraction.blocks.map(
          (block: ParsedCodePasteBlock, idx: number) => {
            const name =
              block.kind === 'file_write'
                ? '__code_paste_write'
                : block.kind === 'replace_symbol'
                  ? '__code_paste_symbol'
                  : '__code_paste_range';
            const tc: ParsedToolCall = {
              name,
              arguments: {
                filePath: block.filePath,
                ...(block.symbolName ? { symbolName: block.symbolName } : {}),
                ...(block.startLine !== undefined ? { startLine: block.startLine } : {}),
                ...(block.endLine !== undefined ? { endLine: block.endLine } : {}),
                content: block.content,
              },
              ...(block.truncationError ? { parseError: block.truncationError } : {}),
            };
            const liveEntry = livePasteLogs[idx];
            if (liveEntry) {
              preallocatedLogs.set(tc, liveEntry);
            }
            return tc;
          },
        );
        const allCalls = [...pasteCalls, ...toolCalls];

        if (allCalls.length === 0) {
          // Enforce Plan Mode interactive card (propose_plan / request_user_input) before exiting
          if (thread.interactionMode === 'plan' && !planProposedInTurn && !questionAskedInTurn) {
            const proseText = cleanedAssistantContent.trim();
            if (planEnforcementNudges < 1 && proseText.length > 0 && stepCount < 5) {
              planEnforcementNudges += 1;
              steps.push({
                id: randomUUID(),
                assistantContent: proseText,
                assistantThinking: stepThinking,
                ...(effectiveReasoningContent !== undefined ? { reasoningContent: effectiveReasoningContent } : {}),
                followUpUserPrompt: looksLikeProseQuestions(proseText)
                  ? 'PLAN MODE REQUIREMENT: Do not ask clarifying questions in plain prose. Call `request_user_input` now with clickable options so the user can answer interactively.'
                  : 'PLAN MODE REQUIREMENT: Call `propose_plan({ title, summary, architecture, components, stack, designNotes, steps })` right now with the project fundamentals so the user gets the interactive "Implement plan" approval button.',
                toolCalls: [],
              });
              finalAnswer = '';
              continue;
            }
            const parsedProsePlan = parseStructuredPlanFromProse(proseText);
            if (parsedProsePlan && !looksLikeProseQuestions(proseText)) {
              const autoPlan: StructuredPlan = {
                id: randomUUID(),
                title: parsedProsePlan.title,
                summary: parsedProsePlan.summary,
                steps: parsedProsePlan.steps.map((title, idx) => ({
                  id: `step-${idx + 1}`,
                  title,
                  status: 'pending',
                })),
                approved: false,
              };
              this.store.updateTurn(assistantTurn.id, { plan: autoPlan });
              this.emit({
                type: 'plan_proposed',
                threadId: thread.id,
                turnId: assistantTurn.id,
                plan: autoPlan,
              });
              planProposedInTurn = true;
              proposedPlanSummary = `Proposed plan "${autoPlan.title}". Review and click "Implement plan" when ready.`;
            }
          }

          // Guard against deferred-action prose ("Let me inspect X...") with 0 tool calls on small models
          if (
            !finalAnswer &&
            !planProposedInTurn &&
            looksLikeDeferredActionProse(cleanedAssistantContent) &&
            intentRecoveryNudges < (isPlanMode ? 1 : 2)
          ) {
            intentRecoveryNudges += 1;
            steps.push({
              id: randomUUID(),
              assistantContent: cleanedAssistantContent.trim(),
              assistantThinking: stepThinking,
              ...(effectiveReasoningContent !== undefined ? { reasoningContent: effectiveReasoningContent } : {}),
              followUpUserPrompt:
                thread.interactionMode === 'plan'
                  ? 'Do not narrate next steps in prose. Outline the project fundamentals now with `propose_plan` (or call `read_range`/`request_user_input`).'
                  : 'You described your next step in prose without calling a tool. Emit the actual tool call now (e.g. read_range, patch_file, create_file, run_command, or finish_turn).',
              toolCalls: [],
            });
            finalAnswer = '';
            continue;
          }

          // Guard against premature empty exit after tool steps without a response
          if (!finalAnswer && !planProposedInTurn && !cleanedAssistantContent.trim() && emptyResponseNudges < 1) {
            emptyResponseNudges += 1;
            steps.push({
              id: randomUUID(),
              assistantContent: sanitizeThinkingTail(effectiveThinking, 350),
              assistantThinking: stepThinking,
              ...(effectiveReasoningContent !== undefined ? { reasoningContent: effectiveReasoningContent } : {}),
              followUpUserPrompt:
                thread.interactionMode === 'plan'
                  ? 'You paused without calling `propose_plan` or `request_user_input`. Outline the project fundamentals and call `propose_plan` now.'
                  : 'You paused without emitting tool calls or a summary. Continue executing any needed file edits/checks, or explain your findings and call `finish_turn`.',
              toolCalls: [],
            });
            continue;
          }

          if (!finalAnswer) {
            finalAnswer =
              cleanedAssistantContent.trim() ||
              proposedPlanSummary ||
              '';
          }
          // Run Stage B verification automatically if files were modified since last verify
          const currentEpoch = loopGuard.getMutationEpoch();
          if (
            ledger.modifiedFiles.length > 0 &&
            lastVerifiedEpoch !== currentEpoch &&
            profile.verifyDepth !== 'syntax'
          ) {
            lastVerifiedEpoch = currentEpoch;
            const verifyRes = await this.runAndRecordStageB({
              thread,
              workdir,
              assistantTurnId: assistantTurn.id,
              depth: profile.verifyDepth,
              timeoutMs: profile.verifyTimeoutMs,
              modifiedFiles: ledger.modifiedFiles,
              ledger,
              loopGuard,
              toolLogs,
              steps,
              assistantContent: cleanedAssistantContent,
              reasoningContent: effectiveReasoningContent,
              signal: ac.signal,
              onVerifyTime: (ms) => {
                verifyMs += ms;
              },
            });
            if (!verifyRes.passed) {
              if (verifyRes.haltReason) {
                finalAnswer = verifyRes.haltReason;
                break;
              }
              // Loop back so the model repairs the detected errors
              finalAnswer = '';
              continue;
            }
          }
          if (activePlanEntry) {
            this.completeActivePlanSteps(thread.id);
          }
          break;
        }

        const stepItem: StepHistoryItem = {
          id: randomUUID(),
          assistantContent: cleanedAssistantContent,
          assistantThinking: stepThinking,
          ...(effectiveReasoningContent !== undefined ? { reasoningContent: effectiveReasoningContent } : {}),
          toolCalls: [],
        };

        let finishRequested: { summary: string } | null = null;
        let stepHadError = false;
        const stepStartMutationEpoch = loopGuard.getMutationEpoch();

        // Normalize arguments before LoopGuard & execution
        const normalizedCalls = allCalls.map((tc) => {
          const normalized = {
            ...tc,
            arguments: normalizeToolArguments(tc.name, tc.arguments),
          };
          const pre = preallocatedLogs.get(tc);
          if (pre) preallocatedLogs.set(normalized, pre);
          return normalized;
        });

        // Partition consecutive safe read-only calls into parallel batches while preserving
        // deterministic ordering in toolLogs and stepItem.toolCalls.
        let cursor = 0;
        while (cursor < normalizedCalls.length && !finalAnswer) {
          const isParallelBatch =
            READ_ONLY_TOOL_NAMES.has(normalizedCalls[cursor].name) &&
            !normalizedCalls[cursor].parseError;

          if (isParallelBatch) {
            const batch: ParsedToolCall[] = [];
            while (
              cursor < normalizedCalls.length &&
              READ_ONLY_TOOL_NAMES.has(normalizedCalls[cursor].name) &&
              !normalizedCalls[cursor].parseError
            ) {
              batch.push(normalizedCalls[cursor]);
              cursor += 1;
            }

            const batchPlan = coalesceRangeBatch(batch);
            const prepared = batch.map((tc, idx) => {
              const merged = batchPlan.mergedRanges.get(idx);
              const effectiveArgs = merged ? { ...tc.arguments, ...merged } : tc.arguments;
              const logEntry: ToolCallLog = {
                id: randomUUID(),
                toolName: tc.name,
                summary: summarizeToolArgs(tc.name, effectiveArgs),
                argsPreview: JSON.stringify(effectiveArgs).slice(0, 140),
                status: 'running',
                filePath:
                  typeof effectiveArgs.filePath === 'string'
                    ? effectiveArgs.filePath
                    : undefined,
              };
              toolLogs.push(logEntry);
              this.emit({
                type: 'tool_update',
                threadId: thread.id,
                turnId: assistantTurn.id,
                tool: logEntry,
              });
              return { tc, effectiveArgs, logEntry, startedAt: Date.now(), idx };
            });

            type BatchItem = (typeof prepared)[number];
            type BatchOutcome =
              | { kind: 'guard'; item: BatchItem; guard: LoopGuardResult }
              | {
                  kind: 'cached';
                  item: BatchItem;
                  output: string;
                  isReadOnlySlice: boolean;
                  summary?: string;
                }
              | {
                  kind: 'ok';
                  item: BatchItem;
                  execResult: Awaited<ReturnType<AgentOrchestrator['executeTool']>>;
                }
              | { kind: 'err'; item: BatchItem; error: unknown };

            const batchResults: BatchOutcome[] = new Array(prepared.length);
            const lanes = new Map<string, BatchItem[]>();
            for (const item of prepared) {
              const isFileSlice =
                item.tc.name === 'read_range' || item.tc.name === 'read_symbol';
              const rawPath =
                isFileSlice && typeof item.effectiveArgs.filePath === 'string'
                  ? normalizeGuardPath(item.effectiveArgs.filePath)
                  : '';
              const laneKey = rawPath ? `file:${rawPath}` : `idx:${item.idx}`;
              const lane = lanes.get(laneKey) ?? [];
              lane.push(item);
              lanes.set(laneKey, lane);
            }

            const runBatchItem = async (item: BatchItem): Promise<BatchOutcome> => {
              const { tc, effectiveArgs, logEntry, idx } = item;
              const primaryIdx = batchPlan.mergedInto.get(idx);
              if (primaryIdx !== undefined) {
                const primaryItem = prepared[primaryIdx];
                return {
                  kind: 'cached',
                  item,
                  output: `Merged with parallel read_range(${primaryItem.logEntry.summary}) in this step; use those line:hash anchors directly.`,
                  isReadOnlySlice: false,
                };
              }

              const filePath =
                typeof effectiveArgs.filePath === 'string' ? effectiveArgs.filePath : '';

              if ((tc.name === 'read_range' || tc.name === 'read_symbol') && filePath) {
                const lookup =
                  tc.name === 'read_range'
                    ? readCache.lookupRange(
                        filePath,
                        Number(effectiveArgs.startLine ?? 1),
                        Number(effectiveArgs.endLine ?? Number(effectiveArgs.startLine ?? 1) + 60),
                        { stepId: stepItem.id, stepNumber: stepCount },
                      )
                    : readCache.lookupSymbol(filePath, String(effectiveArgs.symbolName ?? ''), {
                        stepId: stepItem.id,
                        stepNumber: stepCount,
                      });

                if (lookup.hit === 'folded_cached') {
                  return {
                    kind: 'cached',
                    item,
                    output: lookup.output,
                    isReadOnlySlice: true,
                    summary:
                      tc.name === 'read_range'
                        ? `${filePath} L${lookup.coveredStart}-${lookup.coveredEnd}`
                        : undefined,
                  };
                }
                if (lookup.hit === 'in_context') {
                  const guard = loopGuard.recordInContextReadHit(
                    tc.name,
                    filePath,
                    lookup.pointer,
                  );
                  if (guard.action === 'pivot' || guard.action === 'escalate') {
                    return { kind: 'guard', item, guard };
                  }
                  return {
                    kind: 'cached',
                    item,
                    output: lookup.pointer,
                    isReadOnlySlice: false,
                  };
                }
              }

              const guard = loopGuard.recordToolAttempt(tc.name, effectiveArgs);
              if (guard.action === 'pivot' || guard.action === 'escalate') {
                return { kind: 'guard', item, guard };
              }
              if (guard.action === 'dedup') {
                return {
                  kind: 'cached',
                  item,
                  output: guard.reason ?? 'Already inspected in this unchanged workspace state.',
                  isReadOnlySlice: false,
                };
              }

              try {
                const execResult = await this.executeTool({
                  thread,
                  assistantTurnId: assistantTurn.id,
                  projectRoot: params.projectRoot,
                  workdir,
                  index,
                  mcpServers,
                  toolName: tc.name,
                  args: effectiveArgs,
                  ledger,
                  loopGuard,
                  readCache,
                  stepId: stepItem.id,
                  stepNumber: stepCount,
                  logEntry,
                  signal: ac.signal,
                });
                return { kind: 'ok', item, execResult };
              } catch (error) {
                return { kind: 'err', item, error };
              }
            };

            await Promise.all(
              [...lanes.values()].map(async (laneItems) => {
                for (const item of laneItems) {
                  batchResults[item.idx] = await runBatchItem(item);
                }
              }),
            );

            for (let idx = 0; idx < batchResults.length; idx++) {
              const res = batchResults[idx];
              const { tc, effectiveArgs, logEntry, startedAt } = res.item;
              if (res.kind === 'cached') {
                if (res.summary) logEntry.summary = res.summary;
                logEntry.status = 'ok';
                logEntry.durationMs = Date.now() - startedAt;
                logEntry.resultPreview = res.output.slice(0, 200);
                this.emit({
                  type: 'tool_update',
                  threadId: thread.id,
                  turnId: assistantTurn.id,
                  tool: { ...logEntry },
                });
                stepItem.toolCalls.push({
                  ...(tc.id ? { callId: tc.id } : {}),
                  ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                  name: tc.name,
                  arguments: effectiveArgs,
                  result: res.output,
                  isReadOnlySlice: res.isReadOnlySlice,
                });
              } else if (res.kind === 'guard') {
                const { guard } = res;
                stepHadError = true;
                logEntry.status = 'error';
                logEntry.resultPreview = guard.reason;
                logEntry.durationMs = Date.now() - startedAt;
                this.emit({
                  type: 'tool_update',
                  threadId: thread.id,
                  turnId: assistantTurn.id,
                  tool: { ...logEntry },
                });
                if (guard.action === 'escalate' && guard.reason) {
                  stepItem.followUpUserPrompt = guard.reason;
                }
                stepItem.toolCalls.push({
                  ...(tc.id ? { callId: tc.id } : {}),
                  ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                  name: tc.name,
                  arguments: effectiveArgs,
                  result: guard.reason ?? 'Try a different approach.',
                });
              } else if (res.kind === 'err') {
                stepHadError = true;
                const errMsg =
                  res.error instanceof Error ? res.error.message : String(res.error);
                logEntry.status = 'error';
                logEntry.durationMs = Date.now() - startedAt;
                logEntry.resultPreview = errMsg.slice(0, 200);
                ledger.activeErrors = [errMsg.slice(0, 400)];
                this.emit({
                  type: 'tool_update',
                  threadId: thread.id,
                  turnId: assistantTurn.id,
                  tool: { ...logEntry },
                });
                const outcomeCheck = loopGuard.recordOutcome(
                  `${tc.name}:${typeof effectiveArgs.filePath === 'string' ? effectiveArgs.filePath : ''}`,
                  true,
                  errMsg,
                );
                const retryNote =
                  outcomeCheck.action !== 'allow' && outcomeCheck.reason
                    ? `\n\n[${outcomeCheck.reason}]`
                    : '';
                if (outcomeCheck.action === 'escalate' && outcomeCheck.reason) {
                  stepItem.followUpUserPrompt = outcomeCheck.reason;
                }
                recordLedgerFinding(
                  ledger,
                  extractFindingsFromToolResult({
                    toolName: tc.name,
                    args: effectiveArgs,
                    output: errMsg,
                    isError: true,
                  }),
                );
                stepItem.toolCalls.push({
                  ...(tc.id ? { callId: tc.id } : {}),
                  ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                  name: tc.name,
                  arguments: effectiveArgs,
                  result: `Tool error: ${errMsg}${retryNote}`,
                });
              } else {
                const { execResult } = res;
                if (execResult.isError || execResult.denied) stepHadError = true;
                logEntry.status = execResult.denied
                  ? 'denied'
                  : execResult.isError
                    ? 'error'
                    : 'ok';
                logEntry.durationMs = Date.now() - startedAt;
                logEntry.resultPreview = execResult.output.slice(0, 200);
                logEntry.filePath = execResult.filePath ?? logEntry.filePath;
                tokensSavedByAst += execResult.tokensSavedByAst ?? 0;
                this.emit({
                  type: 'tool_update',
                  threadId: thread.id,
                  turnId: assistantTurn.id,
                  tool: { ...logEntry },
                });
                const outcomeCheck = loopGuard.recordOutcome(
                  `${tc.name}:${execResult.filePath ?? ''}`,
                  Boolean(execResult.isError),
                  execResult.output,
                );
                const retryNote =
                  outcomeCheck.action !== 'allow' && outcomeCheck.reason
                    ? `\n\n[${outcomeCheck.reason}]`
                    : '';
                if (outcomeCheck.action === 'escalate' && outcomeCheck.reason) {
                  stepItem.followUpUserPrompt = outcomeCheck.reason;
                }
                recordLedgerFinding(
                  ledger,
                  extractFindingsFromToolResult({
                    toolName: tc.name,
                    args: effectiveArgs,
                    output: execResult.output,
                    isError: Boolean(execResult.isError),
                  }),
                );
                stepItem.toolCalls.push({
                  ...(tc.id ? { callId: tc.id } : {}),
                  ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                  name: tc.name,
                  arguments: effectiveArgs,
                  result: `${execResult.output}${retryNote}`,
                  isReadOnlySlice: execResult.isReadOnlySlice,
                });
              }
            }
            continue;
          }

          const tc = normalizedCalls[cursor];
          cursor += 1;

          // Surface malformed JSON tool arguments or truncated code-paste tags clearly
          if (tc.parseError) {
            stepHadError = true;
            const existingLog = preallocatedLogs.get(tc);
            const logEntry: ToolCallLog = existingLog ?? {
              id: randomUUID(),
              toolName: tc.name.startsWith('__code_paste_') ? 'patch_file' : tc.name,
              summary: summarizeToolArgs(tc.name, tc.arguments),
              argsPreview: tc.parseError.slice(0, 140),
              resultPreview: tc.parseError.slice(0, 200),
              status: 'error',
              durationMs: 0,
            };
            logEntry.summary = existingLog
              ? logEntry.summary
              : tc.name.startsWith('__code_paste_')
                ? summarizeToolArgs(tc.name, tc.arguments)
                : 'Malformed JSON arguments';
            logEntry.argsPreview = tc.parseError.slice(0, 140);
            logEntry.resultPreview = tc.parseError.slice(0, 200);
            logEntry.status = 'error';
            logEntry.durationMs = 0;
            if (!existingLog) {
              toolLogs.push(logEntry);
            }
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });
            const outcomeCheck = loopGuard.recordOutcome(`json:${tc.name}`, true, tc.parseError);
            const retryNote =
              outcomeCheck.action !== 'allow' && outcomeCheck.reason
                ? `\n\n[${outcomeCheck.reason}]`
                : '';
            if (outcomeCheck.action === 'escalate' && outcomeCheck.reason) {
              stepItem.followUpUserPrompt = outcomeCheck.reason;
            }
            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: `${
                tc.name.startsWith('__code_paste_')
                  ? tc.parseError
                  : `Tool argument JSON parse error for "${tc.name}": ${tc.parseError}. Re-emit valid JSON matching the tool schema.`
              }${retryNote}`,
            });
            continue;
          }

          const guard = loopGuard.recordToolAttempt(tc.name, tc.arguments);
          const preLog = preallocatedLogs.get(tc);
          const displayToolName =
            tc.name === '__code_paste_write'
              ? 'create_file'
              : tc.name.startsWith('__code_paste_')
                ? 'patch_file'
                : tc.name;
          const logEntry: ToolCallLog = preLog ?? {
            id: randomUUID(),
            toolName: displayToolName,
            summary: summarizeToolArgs(tc.name, tc.arguments),
            argsPreview: JSON.stringify(tc.arguments).slice(0, 140),
            status: 'running',
            filePath:
              typeof tc.arguments.filePath === 'string'
                ? tc.arguments.filePath
                : undefined,
          };
          if (!preLog) {
            toolLogs.push(logEntry);
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: logEntry,
            });
          }

          const tTool = Date.now();

          if (guard.action === 'dedup') {
            logEntry.status = 'ok';
            logEntry.resultPreview = guard.reason;
            logEntry.durationMs = Date.now() - tTool;
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });
            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: guard.reason ?? 'Already inspected in this unchanged workspace state.',
            });
            continue;
          }

          if (guard.action === 'pivot' || guard.action === 'escalate') {
            stepHadError = true;
            logEntry.status = 'error';
            logEntry.resultPreview = guard.reason;
            logEntry.durationMs = Date.now() - tTool;
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });
            if (guard.action === 'escalate' && guard.reason) {
              stepItem.followUpUserPrompt = guard.reason;
            }
            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: guard.reason ?? 'Try a different approach.',
            });
            continue;
          }

          const PRE_ACCEPTANCE_BLOCKED_TOOLS = new Set([
            'patch_file',
            'patch_hashline',
            'create_file',
            'delete_file',
            'move_file',
            'copy_file',
            'run_command',
            'save_skill',
            'generate_image',
            'spawn_subagent',
            'swarm_init',
            'swarm_spawn_worker',
            'swarm_post_message',
            'swarm_wait',
            'swarm_kill_worker',
            'execute_code',
          ]);

          if (
            planProposedInTurn &&
            (PRE_ACCEPTANCE_BLOCKED_TOOLS.has(tc.name) || tc.name.startsWith('__code_paste_'))
          ) {
            const blockedMsg =
              'Plan proposed — waiting for user acceptance before preparing or modifying files.';
            logEntry.status = 'denied';
            logEntry.durationMs = Date.now() - tTool;
            logEntry.resultPreview = blockedMsg;
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });
            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: blockedMsg,
            });
            continue;
          }

          try {
            const execResult = await this.executeTool({
              thread,
              assistantTurnId: assistantTurn.id,
              projectRoot: params.projectRoot,
              workdir,
              index,
              mcpServers,
              toolName: tc.name,
              args: tc.arguments,
              ledger,
              loopGuard,
              readCache,
              stepId: stepItem.id,
              stepNumber: stepCount,
              logEntry,
              signal: ac.signal,
              toolLogs,
              onTokensSaved: (astDelta, hashDelta) => {
                tokensSavedByAst += astDelta;
                tokensSavedByHashline += hashDelta;
              },
            });

            if (execResult.isError || execResult.denied) stepHadError = true;
            if (tc.name === '__code_paste_write' && !execResult.isError && !execResult.denied) {
              logEntry.toolName = execResult.output.startsWith('Wrote ') ? 'patch_file' : 'create_file';
            }
            logEntry.status = execResult.denied ? 'denied' : execResult.isError ? 'error' : 'ok';
            logEntry.durationMs = Date.now() - tTool;
            logEntry.resultPreview = execResult.output.slice(0, 200);
            logEntry.filePath = execResult.filePath;
            logEntry.linesAdded = execResult.linesAdded;
            logEntry.linesRemoved = execResult.linesRemoved;

            tokensSavedByAst += execResult.tokensSavedByAst ?? 0;
            tokensSavedByHashline += execResult.tokensSavedByHashline ?? 0;

            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });

            const outcomeCheck = loopGuard.recordOutcome(
              `${tc.name}:${execResult.filePath ?? ''}`,
              Boolean(execResult.isError),
              execResult.output,
            );
            const retryNote =
              outcomeCheck.action !== 'allow' && outcomeCheck.reason
                ? `\n\n[${outcomeCheck.reason}]`
                : '';
            if (outcomeCheck.action === 'escalate' && outcomeCheck.reason) {
              stepItem.followUpUserPrompt = outcomeCheck.reason;
            }

            if (tc.name === 'propose_plan' && !execResult.isError) {
              planProposedInTurn = true;
              const planTitle = String(tc.arguments.title ?? 'Project Plan').trim();
              proposedPlanSummary = `Proposed plan "${planTitle}". Review the outline and click "Implement plan" when ready.`;
            }
            if (tc.name === 'request_user_input') {
              questionAskedInTurn = true;
            }
            if (tc.name === 'finish_turn') {
              finishRequested = {
                summary: String(tc.arguments.summary ?? 'Completed.'),
              };
            }

            recordLedgerFinding(
              ledger,
              extractFindingsFromToolResult({
                toolName: tc.name,
                args: tc.arguments,
                output: execResult.output,
                isError: Boolean(execResult.isError),
              }),
            );

            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: `${execResult.output}${retryNote}`,
              isReadOnlySlice: execResult.isReadOnlySlice,
              isCommandOutput: execResult.isCommandOutput,
              exitCode: execResult.exitCode,
            });
          } catch (error) {
            stepHadError = true;
            const errMsg = error instanceof Error ? error.message : String(error);
            logEntry.status = 'error';
            logEntry.durationMs = Date.now() - tTool;
            logEntry.resultPreview = errMsg.slice(0, 200);
            ledger.activeErrors = [errMsg.slice(0, 400)];
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurn.id,
              tool: { ...logEntry },
            });
            const outcomeCheck = loopGuard.recordOutcome(
              `${tc.name}:${typeof tc.arguments.filePath === 'string' ? tc.arguments.filePath : ''}`,
              true,
              errMsg,
            );
            const retryNote =
              outcomeCheck.action !== 'allow' && outcomeCheck.reason
                ? `\n\n[${outcomeCheck.reason}]`
                : '';
            if (outcomeCheck.action === 'escalate' && outcomeCheck.reason) {
              stepItem.followUpUserPrompt = outcomeCheck.reason;
            }
            stepItem.toolCalls.push({
              ...(tc.id ? { callId: tc.id } : {}),
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              name: tc.name,
              arguments: tc.arguments,
              result: `Tool error: ${errMsg}${retryNote}`,
            });
          }
        }

        steps.push(stepItem);

        const hadStepMutation = loopGuard.getMutationEpoch() > stepStartMutationEpoch;
        const spinCheck = loopGuard.recordStepProgress({
          toolNames: stepItem.toolCalls.map((t) => t.name),
          hadMutation: hadStepMutation,
          hadPlanOrQuestion: stepItem.toolCalls.some(
            (t) => t.name === 'propose_plan' || t.name === 'request_user_input',
          ),
          hadFinish: Boolean(finishRequested),
          inspectedFiles: ledger.inspectedSymbols,
        });
        currentActionNudge = spinCheck.action === 'nudge' ? spinCheck.reason : undefined;
        ledger.readOnlyStreak = spinCheck.streak;
        if (stepItem.toolCalls.length > 0) {
          intentRecoveryNudges = 0;
        }

        if (planProposedInTurn) {
          finalAnswer =
            finishRequested?.summary ||
            cleanedAssistantContent.trim() ||
            proposedPlanSummary ||
            'Plan proposed for review. Click "Implement plan" when ready.';
          break;
        }

        if (finalAnswer) break;

        if (isPlanMode && stepCount >= 6 && !questionAskedInTurn) {
          const fallbackPlanText = cleanedAssistantContent.trim() || finishRequested?.summary || '';
          const parsedCapPlan = parseStructuredPlanFromProse(fallbackPlanText);
          if (parsedCapPlan && !looksLikeProseQuestions(fallbackPlanText)) {
            const autoPlan: StructuredPlan = {
              id: randomUUID(),
              title: parsedCapPlan.title,
              summary: parsedCapPlan.summary,
              steps: parsedCapPlan.steps.map((title, idx) => ({
                id: `step-${idx + 1}`,
                title,
                status: 'pending',
              })),
              approved: false,
            };
            this.store.updateTurn(assistantTurn.id, { plan: autoPlan });
            this.emit({
              type: 'plan_proposed',
              threadId: thread.id,
              turnId: assistantTurn.id,
              plan: autoPlan,
            });
            finalAnswer =
              fallbackPlanText ||
              `Proposed plan "${autoPlan.title}". Review and click "Implement plan" when ready.`;
          } else {
            finalAnswer =
              fallbackPlanText ||
              sanitizeThinkingTail(fullThinking, 500) ||
              'Plan Mode stopped after reaching the inspection limit. Share any extra constraints or ask me to propose the plan.';
          }
          break;
        }

        if (finishRequested && !stepHadError) {
          if (
            thread.interactionMode === 'plan' &&
            !planProposedInTurn &&
            !questionAskedInTurn
          ) {
            const combinedText = [cleanedAssistantContent, finishRequested.summary]
              .filter(Boolean)
              .join('\n');
            if (planEnforcementNudges < 1) {
              planEnforcementNudges += 1;
              stepItem.followUpUserPrompt =
                'PLAN MODE REQUIREMENT: Call `propose_plan({ title, summary, architecture, components, stack, designNotes, steps })` (or `request_user_input` if clarifying) before `finish_turn` so the user gets the interactive Approve button.';
              continue;
            }
            const parsedFinishPlan = parseStructuredPlanFromProse(combinedText);
            if (parsedFinishPlan && !looksLikeProseQuestions(combinedText)) {
              const autoPlan: StructuredPlan = {
                id: randomUUID(),
                title: parsedFinishPlan.title,
                summary: parsedFinishPlan.summary,
                steps: parsedFinishPlan.steps.map((title, idx) => ({
                  id: `step-${idx + 1}`,
                  title,
                  status: 'pending',
                })),
                approved: false,
              };
              this.store.updateTurn(assistantTurn.id, { plan: autoPlan });
              this.emit({
                type: 'plan_proposed',
                threadId: thread.id,
                turnId: assistantTurn.id,
                plan: autoPlan,
              });
              planProposedInTurn = true;
            }
          }
          const currentEpoch = loopGuard.getMutationEpoch();
          if (
            ledger.modifiedFiles.length > 0 &&
            lastVerifiedEpoch !== currentEpoch &&
            profile.verifyDepth !== 'syntax'
          ) {
            lastVerifiedEpoch = currentEpoch;
            const verifyRes = await this.runAndRecordStageB({
              thread,
              workdir,
              assistantTurnId: assistantTurn.id,
              depth: profile.verifyDepth,
              timeoutMs: profile.verifyTimeoutMs,
              modifiedFiles: ledger.modifiedFiles,
              ledger,
              loopGuard,
              toolLogs,
              steps,
              assistantContent: finishRequested.summary,
              reasoningContent: effectiveReasoningContent,
              signal: ac.signal,
              onVerifyTime: (ms) => {
                verifyMs += ms;
              },
            });
            if (!verifyRes.passed) {
              if (verifyRes.haltReason) {
                finalAnswer = verifyRes.haltReason;
                break;
              }
              continue;
            }
          }
          if (activePlanEntry) {
            this.completeActivePlanSteps(thread.id);
          }
          finalAnswer = finishRequested.summary;
          break;
        }
      }

      const thinkMs = Date.now() - tThink;

      if (!finalAnswer) {
        if (ac.signal.aborted) {
          finalAnswer = 'Turn stopped by user.';
        } else {
          const lastProseStep = [...steps]
            .reverse()
            .find((s) => s.assistantContent.trim().length > 0)
            ?.assistantContent.trim();
          const thinkTail = sanitizeThinkingTail(fullThinking, 900);
          finalAnswer =
            lastProseStep ||
            thinkTail ||
            `Completed ${stepCount} steps. Modified: ${ledger.modifiedFiles.join(', ') || 'none'}.`;
        }
      }

      // ================================================================
      // STAGE 4: Post-Turn Fast Wrap (Thread Title + Telemetry)
      // ================================================================
      let threadTitle: string | undefined;
      if (thread.title === 'New thread') {
        if (!useDistinctFastModel && !isCloudProvider) {
          // Single-model local setup: derive heuristic title locally to avoid evicting Main's KV cache
          threadTitle = buildHeuristicThreadTitle(params.userPrompt);
        } else {
          threadTitle = await this.generateThreadTitle(
            resolvedFastModel,
            resolvedMainModel,
            thread.effort,
            params.userPrompt,
            settings,
            fastModelInfo,
          );
        }
        this.store.updateThread(thread.id, { title: threadTitle });
      }

      const evalPerSec =
        totalEvalMs > 0 ? Number(((totalEvalTokens / totalEvalMs) * 1000).toFixed(1)) : 0;
      const effectivePrefixReused = (kvPrefixReused || stepCount > 1) && !anyColdReload;
      const reportedHitRate =
        cacheSource === 'provider-reported' && totalPromptEvalTokens > 0
          ? Number(Math.min(0.99, totalCachedInputTokens / totalPromptEvalTokens).toFixed(2))
          : null;
      const kvCacheHitRate =
        reportedHitRate ??
        (effectivePrefixReused
          ? Math.min(0.98, Number((zoneA.prefixTokens / Math.max(1, activeContextTokens)).toFixed(2)))
          : 0);
      const subagentCount = toolLogs.filter((t) => Boolean(t.subagentRun)).length;

      const telemetry: TelemetrySnapshot = {
        kvCacheHitRate,
        kvPrefixReused: effectivePrefixReused || totalCachedInputTokens > 0,
        kvPrefixTokens: zoneA.prefixTokens,
        promptEvalTokens: totalPromptEvalTokens,
        promptEvalMs: totalPromptEvalMs,
        evalTokens: totalEvalTokens,
        evalTokensPerSec: evalPerSec,
        tokensSavedByAst,
        tokensSavedByHashline,
        tokensSavedByFolding,
        activeContextTokens: activeContextTokens || estimateTokens(zoneA.systemPrompt),
        contextBudget: mainOpts.options.num_ctx,
        adaptiveNumCtx: mainOpts.adaptiveNumCtx,
        vramSpillDetected: mainOpts.vramSpillDetected,
        diagnosticsMs: verifyMs || undefined,
        subagentCount: subagentCount || undefined,
        cacheStats: {
          cachedInputTokens: totalCachedInputTokens,
          cacheWriteTokens: totalCacheWriteTokens,
          uncachedInputTokens: totalUncachedInputTokens,
          estimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
          cacheSource,
        },
        stageTimingsMs: {
          prefetch: prefetchMs,
          scout: scoutMs,
          think: thinkMs,
          verify: verifyMs,
        },
        fastModelUsed: resolvedFastModel,
        mainModelUsed: resolvedMainModel,
      };

      const persistedTurn = this.store.listTurns(thread.id).find((t) => t.id === assistantTurn.id);
      this.swarm.finalizeTurnSwarm(assistantTurn.id, ac.signal.aborted);
      const latestSwarm = this.swarm.getSession(assistantTurn.id) ?? persistedTurn?.swarm;
      const completedTurn: TurnRecord = {
        ...assistantTurn,
        ...(persistedTurn?.plan ? { plan: persistedTurn.plan } : {}),
        ...(persistedTurn?.questionPrompt ? { questionPrompt: persistedTurn.questionPrompt } : {}),
        ...(persistedTurn?.generatedImages ? { generatedImages: persistedTurn.generatedImages } : {}),
        ...(latestSwarm ? { swarm: latestSwarm } : {}),
        content: finalAnswer,
        thinking: fullThinking || undefined,
        toolCalls: toolLogs,
        ledger,
        telemetry,
      };

      this.store.updateTurn(assistantTurn.id, completedTurn);
      this.store.updateThread(thread.id, { status: 'idle', unread: true });
      this.emit({
        type: 'turn_completed',
        threadId: thread.id,
        turn: completedTurn,
        threadTitle,
      });

      // Drain next queued follow-up prompt if any remain and run was not aborted
      if (!ac.signal.aborted) {
        const latestThread = this.store.getThread(thread.id);
        const queue = latestThread?.queuedPrompts ?? [];
        if (queue.length > 0) {
          const [nextItem, ...rest] = queue;
          const drained = this.store.updateThread(thread.id, { queuedPrompts: rest });
          this.emit({ type: 'thread_updated', thread: drained });
          setImmediate(() => {
            void this.runUserTurn({
              threadId: thread.id,
              content: nextItem.content,
              chips: nextItem.chips,
            });
          });
        }
      }
    } catch (error) {
      this.swarm.finalizeTurnSwarm(assistantTurn.id, ac.signal.aborted);
      const msg = error instanceof Error ? error.message : String(error);
      const isUserAbort = ac.signal.aborted;
      const finalMsg = isUserAbort
        ? 'Turn stopped by user.'
        : `Error: ${msg || 'Inference request failed.'}`;
      this.store.updateTurn(assistantTurn.id, {
        content: finalMsg,
        toolCalls: toolLogs,
        ledger,
      });
      this.store.updateThread(thread.id, {
        status: isUserAbort ? 'idle' : 'error',
      });
      this.emit({
        type: 'turn_error',
        threadId: thread.id,
        turnId: assistantTurn.id,
        message: finalMsg,
      });
    } finally {
      this.activeControllers.delete(thread.id);
      this.steeringQueues.delete(thread.id);
    }
  }

  private findLatestApprovedPlan(
    threadId: string,
  ): { turnId: string; plan: StructuredPlan } | null {
    const turns = this.store.listTurns(threadId);
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.plan?.approved) {
        return { turnId: t.id, plan: t.plan };
      }
    }
    return null;
  }

  private findLatestProposedPlan(
    threadId: string,
  ): { turnId: string; plan: StructuredPlan } | null {
    const turns = this.store.listTurns(threadId);
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.plan && !t.plan.approved) {
        return { turnId: t.id, plan: t.plan };
      }
    }
    return null;
  }

  private updatePlanStepStatus(
    threadId: string,
    turnId: string,
    stepId: string,
    status: 'pending' | 'in_progress' | 'done',
  ): StructuredPlan | null {
    const turns = this.store.listTurns(threadId);
    const target = turns.find((t) => t.id === turnId);
    if (!target?.plan) return null;

    const normTarget = stepId.trim().toLowerCase();
    let matched = false;
    const nextSteps = target.plan.steps.map((s, idx) => {
      const isMatch =
        s.id.toLowerCase() === normTarget ||
        `step-${idx + 1}` === normTarget ||
        String(idx + 1) === normTarget ||
        s.title.toLowerCase() === normTarget;
      if (isMatch) {
        matched = true;
        return { ...s, status };
      }
      return s;
    });

    if (!matched) return null;
    const nextPlan: StructuredPlan = { ...target.plan, steps: nextSteps };
    this.store.updateTurn(turnId, { plan: nextPlan });
    this.emit({ type: 'plan_updated', threadId, turnId, plan: nextPlan });
    return nextPlan;
  }

  private completeActivePlanSteps(threadId: string): void {
    const active = this.findLatestApprovedPlan(threadId);
    if (!active) return;
    const hasUnfinished = active.plan.steps.some((s) => s.status !== 'done');
    if (!hasUnfinished) return;
    const nextPlan: StructuredPlan = {
      ...active.plan,
      steps: active.plan.steps.map((s) => ({ ...s, status: 'done' })),
    };
    this.store.updateTurn(active.turnId, { plan: nextPlan });
    this.emit({ type: 'plan_updated', threadId, turnId: active.turnId, plan: nextPlan });
  }

  private async runAndRecordStageB(params: {
    thread: ThreadRecord;
    workdir: string;
    assistantTurnId: string;
    depth: ReturnType<typeof getEffortProfile>['verifyDepth'];
    timeoutMs: number;
    modifiedFiles: string[];
    ledger: WorkingMemoryLedger;
    loopGuard: LoopGuard;
    toolLogs: ToolCallLog[];
    steps: StepHistoryItem[];
    assistantContent: string;
    reasoningContent?: string;
    signal: AbortSignal;
    onVerifyTime: (ms: number) => void;
  }): Promise<{ passed: boolean; haltReason?: string }> {
    this.setThreadStatus(params.thread.id, 'verifying');
    const t0 = Date.now();
    const logId = randomUUID();
    const verifyLog: ToolCallLog = {
      id: logId,
      toolName: 'verify_gate',
      summary: `Running ${params.depth} checks`,
      argsPreview: params.modifiedFiles.join(', '),
      status: 'running',
    };
    params.toolLogs.push(verifyLog);
    this.emit({
      type: 'tool_update',
      threadId: params.thread.id,
      turnId: params.assistantTurnId,
      tool: verifyLog,
    });

    const settings = this.store.getSettings();
    const results = await runStageBVerification(
      params.workdir,
      params.depth,
      params.modifiedFiles,
      params.signal,
      params.timeoutMs,
      settings.useDiagnosticDaemon !== false ? this.diagnostics : undefined,
    );
    const elapsed = Date.now() - t0;
    params.onVerifyTime(elapsed);

    const failed = results.find((r) => !r.ok);
    verifyLog.durationMs = elapsed;
    verifyLog.status = failed ? 'error' : 'ok';
    verifyLog.resultPreview = failed
      ? `${failed.label} failed`
      : results.map((r) => `${r.label} passed`).join(', ') || 'Syntax verified';
    verifyLog.liveOutput = failed ? failed.digest : undefined;

    this.emit({
      type: 'tool_update',
      threadId: params.thread.id,
      turnId: params.assistantTurnId,
      tool: { ...verifyLog },
    });

    this.setThreadStatus(params.thread.id, 'thinking');

    if (!failed) {
      for (const r of results) {
        params.ledger.verifiedChecks.push(`${r.label} ✓`);
        params.loopGuard.recordOutcome(`verify_gate:${r.label}`, false);
      }
      params.ledger.activeErrors = [];
      return { passed: true };
    }

    const outcomeCheck = params.loopGuard.recordOutcome(
      `verify_gate:${failed.label}`,
      true,
      failed.digest,
    );
    const retryHint =
      outcomeCheck.action !== 'allow' && outcomeCheck.reason
        ? `\n\n[${outcomeCheck.reason}]`
        : '';
    params.ledger.activeErrors = [failed.digest];
    params.steps.push({
      id: randomUUID(),
      assistantContent: params.assistantContent,
      ...(params.reasoningContent !== undefined ? { reasoningContent: params.reasoningContent } : {}),
      ...(outcomeCheck.action === 'escalate' && outcomeCheck.reason
        ? { followUpUserPrompt: outcomeCheck.reason }
        : {}),
      toolCalls: [
        {
          name: 'verify_gate',
          arguments: { check: failed.label },
          result: `Verification failed (${failed.label}). Fix these errors:\n${failed.digest}${retryHint}`,
          isCommandOutput: true,
          exitCode: 1,
        },
      ],
    });
    return { passed: false };
  }

  private async recordDiskMutation(params: {
    workdir: string;
    index: RepoIndex;
    ledger: WorkingMemoryLedger;
    loopGuard: LoopGuard;
    readCache: TurnReadCache;
    relPath: string;
    absPath: string;
    inside: boolean;
    structural: boolean;
    trackChurn: boolean;
  }): Promise<DiagnosticIssue[]> {
    if (params.inside && !params.ledger.modifiedFiles.includes(params.relPath)) {
      params.ledger.modifiedFiles.push(params.relPath);
    }
    params.loopGuard.invalidateOnMutation(params.relPath);
    params.readCache.invalidate(params.relPath);
    if (params.trackChurn) {
      params.loopGuard.recordAppliedEdit(params.relPath);
    }
    if (params.inside && existsSync(params.absPath)) {
      this.indexer.markDirty(params.workdir, params.relPath, params.structural);
      const nextText = readFileSync(params.absPath, 'utf8');
      const parsed = await this.treeSitter.extractSymbolsAndImports(params.relPath, nextText);
      const lineCount = nextText.split(/\r?\n/).length;
      params.index.files.set(params.relPath, {
        relPath: params.relPath,
        mtimeMs: Date.now(),
        symbols: parsed.symbols,
        imports: parsed.imports,
        lineCount,
      });
      this.indexer.trigramIndex.indexFile(
        params.index.projectId,
        params.relPath,
        nextText,
        Date.now(),
        lineCount,
      );
      if (parsed.references) {
        this.store.replaceFileSymbolRefs(
          params.index.projectId,
          params.relPath,
          parsed.references.map((r) => ({
            projectId: params.index.projectId,
            fromFile: params.relPath,
            fromSymbol: r.fromSymbol,
            toSymbol: r.toSymbol,
            toFile: null,
            refKind: r.refKind,
            line: r.line,
          })),
        );
      }
      const settings = this.store.getSettings();
      if (settings.useDiagnosticDaemon !== false) {
        this.diagnostics.notifyFileChanged(params.workdir, params.relPath, nextText);
        const diag = this.diagnostics.checkFiles(params.workdir, [params.relPath], 6);
        return diag.issues.filter((i) => i.severity === 'error');
      }
    }
    return [];
  }

  private async executeTool(params: {
    thread: ThreadRecord;
    assistantTurnId: string;
    projectRoot: string;
    workdir: string;
    index: RepoIndex;
    mcpServers: McpServerConfig[];
    toolName: string;
    args: Record<string, unknown>;
    ledger: WorkingMemoryLedger;
    loopGuard: LoopGuard;
    readCache: TurnReadCache;
    stepId: string;
    stepNumber: number;
    logEntry: ToolCallLog;
    signal: AbortSignal;
    toolLogs?: ToolCallLog[];
    onTokensSaved?: (astDelta: number, hashDelta: number) => void;
  }): Promise<{
    output: string;
    isError?: boolean;
    denied?: boolean;
    isReadOnlySlice?: boolean;
    isCommandOutput?: boolean;
    exitCode?: number;
    filePath?: string;
    linesAdded?: number;
    linesRemoved?: number;
    tokensSavedByAst?: number;
    tokensSavedByHashline?: number;
  }> {
    const {
      thread,
      assistantTurnId,
      projectRoot,
      workdir,
      index,
      mcpServers,
      toolName,
      args,
      ledger,
      loopGuard,
      readCache,
      stepId,
      stepNumber,
      logEntry,
    } = params;

    if (toolName === 'execute_code') {
      const code = String(args.code ?? '');
      const result = await runCodemodeScript({
        code,
        signal: params.signal,
        readOnly: thread.interactionMode === 'plan',
        dispatchTool: async (rawInnerName, rawInnerArgs) => {
          const innerName = rawInnerName.trim();
          const innerArgs = normalizeToolArguments(innerName, rawInnerArgs);
          const innerLog: ToolCallLog = {
            id: randomUUID(),
            toolName: innerName,
            summary: summarizeToolArgs(innerName, innerArgs),
            argsPreview: JSON.stringify(innerArgs).slice(0, 140),
            status: 'running',
            filePath: typeof innerArgs.filePath === 'string' ? innerArgs.filePath : undefined,
          };
          params.toolLogs?.push(innerLog);
          this.emit({
            type: 'tool_update',
            threadId: thread.id,
            turnId: assistantTurnId,
            tool: innerLog,
          });
          const tInner = Date.now();
          const guard = loopGuard.recordToolAttempt(innerName, innerArgs);
          if (guard.action === 'pivot' || guard.action === 'escalate') {
            innerLog.status = 'error';
            innerLog.durationMs = Date.now() - tInner;
            innerLog.resultPreview = guard.reason;
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurnId,
              tool: { ...innerLog },
            });
            return { output: guard.reason ?? 'Stopped by LoopGuard.', isError: true };
          }
          try {
            const innerRes = await this.executeTool({
              ...params,
              toolName: innerName,
              args: innerArgs,
              logEntry: innerLog,
            });
            innerLog.status = innerRes.denied ? 'denied' : innerRes.isError ? 'error' : 'ok';
            innerLog.durationMs = Date.now() - tInner;
            innerLog.resultPreview = innerRes.output.slice(0, 200);
            innerLog.filePath = innerRes.filePath ?? innerLog.filePath;
            innerLog.linesAdded = innerRes.linesAdded;
            innerLog.linesRemoved = innerRes.linesRemoved;
            params.onTokensSaved?.(
              innerRes.tokensSavedByAst ?? 0,
              innerRes.tokensSavedByHashline ?? 0,
            );
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurnId,
              tool: { ...innerLog },
            });
            loopGuard.recordOutcome(
              `${innerName}:${innerRes.filePath ?? ''}`,
              Boolean(innerRes.isError),
              innerRes.output,
            );
            return innerRes;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            innerLog.status = 'error';
            innerLog.durationMs = Date.now() - tInner;
            innerLog.resultPreview = msg.slice(0, 200);
            this.emit({
              type: 'tool_update',
              threadId: thread.id,
              turnId: assistantTurnId,
              tool: { ...innerLog },
            });
            loopGuard.recordOutcome(
              `${innerName}:${typeof innerArgs.filePath === 'string' ? innerArgs.filePath : ''}`,
              true,
              msg,
            );
            return { output: msg, isError: true };
          }
        },
      });
      logEntry.liveOutput = result.output;
      return {
        output: result.output,
        isError: result.isError,
        denied: result.denied,
      };
    }

    if (toolName === 'propose_plan') {
      const rawSteps = Array.isArray(args.steps) ? args.steps : [];
      const toStringList = (val: unknown): string[] | undefined => {
        if (!Array.isArray(val)) return undefined;
        const list = val.map((item) => String(item ?? '').trim()).filter(Boolean);
        return list.length > 0 ? list : undefined;
      };
      const architecture =
        typeof args.architecture === 'string' && args.architecture.trim()
          ? args.architecture.trim()
          : undefined;
      const components = toStringList(args.components);
      const stack = toStringList(args.stack);
      const designNotes = toStringList(args.designNotes);
      const plan: StructuredPlan = {
        id: randomUUID(),
        title: String(args.title ?? 'Implementation Plan'),
        summary: String(args.summary ?? ''),
        ...(architecture ? { architecture } : {}),
        ...(components ? { components } : {}),
        ...(stack ? { stack } : {}),
        ...(designNotes ? { designNotes } : {}),
        steps: rawSteps.map((st, idx) => ({
          id: `step-${idx + 1}`,
          title: typeof st === 'string' ? st : String((st as { title?: string })?.title ?? ''),
          status: 'pending',
        })),
        approved: false,
      };
      this.store.updateTurn(assistantTurnId, { plan });
      this.emit({
        type: 'plan_proposed',
        threadId: thread.id,
        turnId: assistantTurnId,
        plan,
      });
      return {
        output: `Plan "${plan.title}" (${plan.steps.length} steps) published to the user for review.`,
      };
    }

    if (toolName === 'update_plan_step') {
      const stepId = String(args.stepId ?? '');
      const rawStatus = String(args.status ?? 'in_progress');
      const status: 'pending' | 'in_progress' | 'done' =
        rawStatus === 'done' || rawStatus === 'pending' ? rawStatus : 'in_progress';
      const active = this.findLatestApprovedPlan(thread.id);
      if (!active) {
        return { output: 'No active approved plan in this thread.', isError: true };
      }
      const updated = this.updatePlanStepStatus(thread.id, active.turnId, stepId, status);
      if (!updated) {
        return {
          output: `Plan step "${stepId}" not found. Available steps: ${active.plan.steps.map((s) => s.id).join(', ')}`,
          isError: true,
        };
      }
      return {
        output: `Updated ${stepId} -> ${status}.`,
      };
    }

    if (toolName === 'request_user_input') {
      const parseOptions = (raw: unknown): QuestionOption[] =>
        (Array.isArray(raw) ? raw : []).map((opt) =>
          typeof opt === 'string'
            ? { label: opt }
            : {
                label: String((opt as { label?: string }).label ?? 'Option'),
                description: (opt as { description?: string }).description,
              },
        );
      const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
      const normalizedQuestions: QuestionItem[] =
        rawQuestions.length > 0
          ? rawQuestions.map((q, idx) => {
              const item = (q ?? {}) as {
                id?: unknown;
                question?: unknown;
                options?: unknown;
                allowCustom?: unknown;
                multiSelect?: unknown;
              };
              return {
                id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `q-${idx + 1}`,
                question: String(item.question ?? 'Please clarify how to proceed:'),
                options: parseOptions(item.options),
                allowCustom: item.allowCustom !== false,
                multiSelect: Boolean(item.multiSelect),
              };
            })
          : [
              {
                id: 'q-1',
                question: String(args.question ?? 'Please clarify how to proceed:'),
                options: parseOptions(args.options),
                allowCustom: args.allowCustom !== false,
                multiSelect: Boolean(args.multiSelect),
              },
            ];
      const primary = normalizedQuestions[0];
      const promptId = randomUUID();
      const questionPrompt: UserQuestionPrompt = {
        id: promptId,
        question: primary.question,
        options: primary.options,
        allowCustom: primary.allowCustom,
        multiSelect: primary.multiSelect,
        questions: normalizedQuestions,
      };
      this.store.updateTurn(assistantTurnId, { questionPrompt });
      const answerPromise = new Promise<{
        answers: string[];
        answersByQuestion?: Record<string, string[]>;
      }>((resolve) => {
        this.pendingQuestions.set(promptId, {
          threadId: thread.id,
          turnId: assistantTurnId,
          resolve,
        });
      });
      this.setThreadStatus(thread.id, 'awaiting_input');
      this.emit({
        type: 'question_requested',
        threadId: thread.id,
        turnId: assistantTurnId,
        prompt: questionPrompt,
      });
      const response = await answerPromise;
      this.setThreadStatus(thread.id, 'thinking');
      if (response.answersByQuestion && normalizedQuestions.length > 1) {
        const formatted = normalizedQuestions
          .map((q, i) => {
            const picked = response.answersByQuestion?.[q.id] ?? [];
            return `- Q${i + 1} (${q.question}): ${picked.join(', ') || '(Skipped)'}`;
          })
          .join('\n');
        return {
          output: `User answered:\n${formatted}`,
        };
      }
      return {
        output: `User answered: ${response.answers.join(', ')}`,
      };
    }

    if (
      thread.interactionMode === 'plan' &&
      (toolName === 'patch_file' ||
        toolName === 'patch_hashline' ||
        toolName === 'create_file' ||
        toolName === 'delete_file' ||
        toolName === 'move_file' ||
        toolName === 'copy_file' ||
        toolName === 'save_skill' ||
        toolName === 'generate_image' ||
        toolName.startsWith('__code_paste_'))
    ) {
      return {
        output:
          'Plan Mode is active (read-only). Do not modify files or skills yet — use propose_plan to present your plan for approval.',
        denied: true,
        isError: true,
      };
    }

    if (toolName === 'read_skill') {
      const skillName = String(args.name ?? '');
      const referencePath = args.referencePath ? String(args.referencePath) : undefined;
      const skills = discoverSkills(projectRoot);
      const detail = readSkillDetail(skills, skillName, referencePath);
      if (detail.found && detail.skill) {
        ledger.inspectedSymbols.push(`skill:${detail.skill.name}`);
      }
      return {
        output: detail.output,
        isError: !detail.found,
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'save_skill') {
      if (thread.approvalPolicy === 'read-only') {
        return {
          output: 'Blocked: thread approval policy is set to read-only.',
          denied: true,
          isError: true,
        };
      }
      const rawScope = String(args.scope ?? 'repo');
      const scope: 'repo' | 'global' = rawScope === 'global' ? 'global' : 'repo';
      const name = String(args.name ?? '');
      const description = String(args.description ?? '');
      const content = String(args.content ?? '');
      const tags = Array.isArray(args.tags) ? args.tags.map((t) => String(t)) : undefined;
      const companionFiles = Array.isArray(args.companionFiles)
        ? args.companionFiles
            .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
            .map((f) => ({ path: String(f.path ?? ''), content: String(f.content ?? '') }))
            .filter((f) => f.path)
        : undefined;

      if (!name.trim() || !content.trim()) {
        return { output: 'save_skill requires non-empty name and content.', isError: true };
      }

      if (scope === 'global' && thread.approvalPolicy === 'auto') {
        const decision = await this.requestUserApproval({
          threadId: thread.id,
          kind: 'save_global_skill',
          title: `Save global skill /${name}`,
          commandOrPath: `~/.smolcode/skills/${name}/SKILL.md`,
          cwd: projectRoot,
          reason: 'Global skills write outside the active workspace (~/.smolcode/skills).',
        });
        this.setThreadStatus(thread.id, 'thinking');
        if (decision === 'deny') {
          return {
            output: `User denied saving global skill "${name}".`,
            denied: true,
            isError: true,
          };
        }
      }

      const saved = saveSkillFile({
        projectRoot,
        scope,
        name,
        description,
        content,
        tags,
        companionFiles,
      });
      loopGuard.invalidateOnMutation(saved.sourcePath);
      readCache.invalidate(saved.sourcePath);
      const updatedSkills = discoverSkills(projectRoot);
      this.emit({
        type: 'skills_updated',
        projectId: thread.projectId,
        skills: updatedSkills,
      });

      const relToRoot =
        scope === 'repo' && saved.sourcePath.startsWith(projectRoot)
          ? saved.sourcePath.slice(projectRoot.length + 1).replace(/\\/g, '/')
          : saved.sourcePath;
      if (scope === 'repo' && !ledger.modifiedFiles.includes(relToRoot)) {
        ledger.modifiedFiles.push(relToRoot);
      }

      return {
        output: `Saved ${scope} skill "/${saved.name}" at ${saved.sourcePath}. Users can invoke it with /${saved.name}.`,
        filePath: scope === 'repo' ? relToRoot : undefined,
        linesAdded: content.split(/\r?\n/).length,
      };
    }

    if (toolName.startsWith('mcp__') && this.mcp) {
      const parts = toolName.split('__');
      const serverSlug = parts[1] ?? '';
      const rawToolSlug = parts.slice(2).join('__');
      const server = mcpServers.find(
        (s) => s.enabled && s.name.replace(/[^a-zA-Z0-9_-]/g, '_') === serverSlug,
      );
      const matchedTool = server?.tools?.find(
        (t) => t.name.replace(/[^a-zA-Z0-9_-]/g, '_') === rawToolSlug,
      );
      if (!server || !matchedTool) {
        return { output: `MCP tool not available: ${toolName}`, isError: true };
      }
      if (thread.approvalPolicy === 'read-only') {
        const decision = await this.requestUserApproval({
          threadId: thread.id,
          kind: 'mcp_tool',
          title: `Call MCP tool ${server.name}/${matchedTool.name}`,
          commandOrPath: JSON.stringify(args),
          cwd: workdir,
          reason: `Thread policy is read-only.`,
        });
        this.setThreadStatus(thread.id, 'thinking');
        if (decision === 'deny') {
          return { output: `User denied MCP tool ${matchedTool.name}`, denied: true, isError: true };
        }
      }
      const res = await this.mcp.callTool(server, matchedTool.name, args);
      return { output: res.output, isError: res.isError };
    }

    if (toolName === 'list_dir') {
      const dirPath = String(args.dirPath ?? '.');
      const maxDepth = args.maxDepth !== undefined ? Number(args.maxDepth) : 2;
      return {
        output: runListDir(workdir, dirPath, maxDepth),
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'find_files') {
      const pattern = String(args.pattern ?? '*');
      const pathPrefix = args.pathPrefix ? String(args.pathPrefix) : undefined;
      return {
        output: runFindFiles(workdir, pattern, pathPrefix),
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'web_lookup') {
      const settings = this.store.getSettings();
      if (settings.webLookupEnabled === false) {
        return {
          output: 'Web lookup is disabled in Settings -> General.',
          denied: true,
          isError: true,
        };
      }
      const res = await runObscuraLookup({
        url: args.url ? String(args.url) : undefined,
        query: args.query ? String(args.query) : undefined,
        signal: params.signal,
      });
      return {
        output: res.output,
        isError: res.isError,
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'generate_image') {
      const settings = this.store.getSettings();
      const saveToRelPath = args.saveToRelPath ? String(args.saveToRelPath).trim() : '';
      if (saveToRelPath && thread.approvalPolicy === 'read-only') {
        return {
          output: 'Blocked: thread approval policy is read-only; cannot write generated image into workspace.',
          denied: true,
          isError: true,
        };
      }
      if (saveToRelPath) {
        const resolvedTarget = resolveInsideWorkdir(workdir, saveToRelPath);
        if (!resolvedTarget.inside) {
          return {
            output: `Refusing to save generated image outside workspace: ${saveToRelPath}`,
            denied: true,
            isError: true,
          };
        }
      }

      const result = await runLocalImageGeneration({
        threadId: thread.id,
        turnId: assistantTurnId,
        prompt: String(args.prompt ?? ''),
        negativePrompt: args.negativePrompt ? String(args.negativePrompt) : undefined,
        size: args.size ? String(args.size) : settings.imageGenDefaultSize,
        steps: args.steps !== undefined ? Number(args.steps) : undefined,
        seed: args.seed !== undefined ? Number(args.seed) : undefined,
        settings,
        signal: params.signal,
        beforeGenerate: async (backend, targetModel) => {
          const running = await this.ollama.listRunningModels();
          for (const loaded of running) {
            if (backend === 'ollama' && loaded.name === targetModel) continue;
            await this.ollama.unloadModel(loaded.name);
          }
        },
      });

      if (!result.ok || !result.image) {
        return {
          output: result.error || 'Local image generation failed.',
          isError: true,
        };
      }

      const currentTurn = this.store
        .listTurns(thread.id)
        .find((t) => t.id === assistantTurnId);
      const nextImages = [...(currentTurn?.generatedImages ?? []), result.image];
      this.store.updateTurn(assistantTurnId, { generatedImages: nextImages });
      this.emit({
        type: 'image_generated',
        threadId: thread.id,
        turnId: assistantTurnId,
        image: result.image,
      });

      let savedRel: string | undefined;
      if (saveToRelPath) {
        const resolvedTarget = resolveInsideWorkdir(workdir, saveToRelPath);
        if (resolvedTarget.inside) {
          mkdirSync(dirname(resolvedTarget.absPath), { recursive: true });
          copyFileSync(result.image.filePath, resolvedTarget.absPath);
          savedRel = resolvedTarget.relPath;
          loopGuard.invalidateOnMutation(resolvedTarget.relPath);
          readCache.invalidate(resolvedTarget.relPath);
          this.indexer.markDirty(workdir, resolvedTarget.relPath, false);
          if (!ledger.modifiedFiles.includes(resolvedTarget.relPath)) {
            ledger.modifiedFiles.push(resolvedTarget.relPath);
          }
        }
      }

      return {
        output: [
          `Generated ${result.image.width}x${result.image.height} image via ${result.image.backend} (${result.image.model}) in ${(result.image.durationMs / 1000).toFixed(1)}s.`,
          `Seed: ${result.image.seed}, Steps: ${result.image.steps}.`,
          savedRel ? `Saved to workspace: ${savedRel}.` : 'Rendered inline in thread.',
        ].join(' '),
        filePath: savedRel,
      };
    }

    if (toolName === 'repo_search') {
      const query = String(args.query ?? '');
      const pathPrefix = args.pathPrefix ? String(args.pathPrefix) : undefined;
      const trigramCandidates = this.indexer.queryTrigramCandidates(index.projectId, query);
      return {
        output: runRepoSearch(
          index,
          query,
          pathPrefix,
          30,
          (relPath) => this.indexer.getCachedFileLines(workdir, relPath),
          trigramCandidates,
        ),
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'get_callers') {
      const symbolName = String(args.symbolName ?? '').trim();
      if (!symbolName) return { output: 'symbolName is required.', isError: true };
      const refs = this.indexer.queryCallers(index.projectId, symbolName, 25);
      if (refs.length === 0) {
        return { output: `No indexed references found for "${symbolName}".`, isReadOnlySlice: true };
      }
      return {
        output: refs
          .map((r) => `${r.fromFile}:${r.line} (${r.refKind} inside ${r.fromSymbol})`)
          .join('\n'),
        isReadOnlySlice: true,
      };
    }

    if (toolName === 'check_diagnostics') {
      const filePaths = Array.isArray(args.filePaths)
        ? args.filePaths.map((f) => String(f))
        : ledger.modifiedFiles;
      const diag = this.diagnostics.checkFiles(workdir, filePaths);
      logEntry.diagnostics = diag.issues;
      if (!diag.available) {
        return { output: 'TypeScript diagnostic daemon unavailable in this workspace.', isReadOnlySlice: true };
      }
      return {
        output:
          diag.issues.length === 0
            ? `0 errors (${diag.durationMs}ms)`
            : formatDiagnosticIssues(diag.issues),
        isReadOnlySlice: true,
      };
    }

    if (
      thread.interactionMode === 'plan' &&
      (toolName === 'spawn_subagent' ||
        toolName === 'swarm_init' ||
        toolName === 'swarm_spawn_worker' ||
        toolName === 'swarm_post_message' ||
        toolName === 'swarm_wait' ||
        toolName === 'swarm_status' ||
        toolName === 'swarm_kill_worker')
    ) {
      return {
        output:
          'Plan Mode is active (read-only). Subagents and Swarm workers are disabled until you accept the plan.',
        denied: true,
        isError: true,
      };
    }

    if (toolName === 'spawn_subagent') {
      const rawRole = String(args.role ?? 'scout');
      const role: 'scout' | 'verifier' | 'worker' =
        rawRole === 'verifier' ? 'verifier' : rawRole === 'worker' ? 'worker' : 'scout';
      const task = String(args.task ?? '').trim();
      if (!task) return { output: 'spawn_subagent requires a non-empty task.', isError: true };
      const res = await this.subagents.runSubagent({
        parentThread: thread,
        parentTurnId: assistantTurnId,
        workdir,
        index,
        role,
        task,
        signal: params.signal,
        emit: (ev) => this.emit(ev),
        toolLogs: params.toolLogs ?? [],
        inspectModel: (m, p) => this.getModelInfo(m, p),
      });
      return {
        output: res.output,
        isError: res.isError,
        isReadOnlySlice: role !== 'worker',
      };
    }

    if (toolName === 'swarm_init') {
      const session = this.swarm.initSwarm({
        parentThread: thread,
        parentTurnId: assistantTurnId,
        workdir,
        index,
        signal: params.signal,
        emit: (ev) => this.emit(ev),
        inspectModel: (m, p) => this.getModelInfo(m, p),
        title: typeof args.title === 'string' ? args.title : undefined,
        goalTitle: String(args.goalTitle ?? args.title ?? 'Swarm Execution'),
        goalLine: String(args.goalLine ?? ''),
        threads: Array.isArray(args.threads)
          ? (args.threads as Array<{ id: string; title: string; goal: string; workerNames: string[] }>)
          : undefined,
        tasks:
          args.tasks && typeof args.tasks === 'object' && !Array.isArray(args.tasks)
            ? (args.tasks as Record<string, string>)
            : undefined,
      });
      return {
        output: `Swarm "${session.title}" initialized (${session.plan?.threads.length ?? 0} threads).`,
      };
    }

    if (toolName === 'swarm_spawn_worker') {
      const name = String(args.name ?? 'worker').trim();
      const rawRole = String(args.role ?? 'scout');
      const role = (
        ['scout', 'researcher', 'coder', 'verifier', 'reviewer'].includes(rawRole)
          ? rawRole
          : 'scout'
      ) as 'scout' | 'researcher' | 'coder' | 'verifier' | 'reviewer';
      const brief = String(args.brief ?? '').trim();
      if (!brief) return { output: 'swarm_spawn_worker requires a non-empty brief.', isError: true };
      const workspaceMode =
        args.workspace === 'worktree' || (args.workspace !== 'shared' && role === 'coder')
          ? 'worktree'
          : 'shared';
      const seedFiles = Array.isArray(args.seedFiles)
        ? args.seedFiles.map((f) => String(f)).filter(Boolean)
        : undefined;
      const tasks = Array.isArray(args.tasks)
        ? args.tasks.map((t) => String(t)).filter(Boolean)
        : undefined;
      const res = await this.swarm.spawnWorkers({
        parentThread: thread,
        parentTurnId: assistantTurnId,
        workdir,
        index,
        signal: params.signal,
        emit: (ev) => this.emit(ev),
        inspectModel: (m, p) => this.getModelInfo(m, p),
        name,
        role,
        brief,
        workspaceMode,
        threadGroupId: typeof args.threadGroupId === 'string' ? args.threadGroupId : undefined,
        seedFiles,
        tasks,
        wait: Boolean(args.wait),
      });
      return { output: res.output };
    }

    if (toolName === 'swarm_post_message') {
      const to = String(args.to ?? '@all');
      const kind = (['brief', 'update', 'question', 'blocker', 'result'].includes(String(args.kind))
        ? String(args.kind)
        : 'update') as 'brief' | 'update' | 'question' | 'blocker' | 'result';
      const content = String(args.content ?? '').trim();
      if (!content) return { output: 'swarm_post_message requires content.', isError: true };
      const res = this.swarm.postMessage({
        turnId: assistantTurnId,
        from: 'coordinator',
        to,
        kind,
        content,
      });
      return { output: res.output, isError: !res.ok };
    }

    if (toolName === 'swarm_wait') {
      const workerNames = Array.isArray(args.workerNames)
        ? args.workerNames.map((n) => String(n)).filter(Boolean)
        : undefined;
      const summary = await this.swarm.waitForWorkers(assistantTurnId, workerNames);
      return { output: summary };
    }

    if (toolName === 'swarm_status') {
      return { output: this.swarm.getStatusSummary(assistantTurnId), isReadOnlySlice: true };
    }

    if (toolName === 'swarm_kill_worker') {
      const target = String(args.worker ?? '').trim();
      if (!target) return { output: 'swarm_kill_worker requires worker name or id.', isError: true };
      const ok = await this.swarm.killWorker(assistantTurnId, target);
      return {
        output: ok ? `Stopped worker "${target}".` : `Worker "${target}" not found.`,
        isError: !ok,
      };
    }

    if (toolName === 'read_symbol') {
      const filePath = String(args.filePath ?? '');
      const symbolName = String(args.symbolName ?? '');
      const res = runReadSymbol(index, this.indexer, filePath, symbolName);
      ledger.inspectedSymbols.push(`${filePath}::${symbolName}`);
      loopGuard.recordReadRefresh(filePath);
      readCache.recordSymbol({
        filePath,
        symbolName,
        startLine: res.startLine,
        endLine: res.endLine,
        output: res.output,
        source: 'tool',
        stepId,
        stepNumber,
      });
      return {
        output: res.output,
        isReadOnlySlice: true,
        filePath,
        tokensSavedByAst: res.tokensSavedApprox,
      };
    }

    if (toolName === 'read_range') {
      const filePath = String(args.filePath ?? '');
      const startLine = Number(args.startLine ?? 1);
      const endLine = Number(args.endLine ?? startLine + 60);
      const res = runReadRange(workdir, filePath, startLine, endLine);
      ledger.inspectedSymbols.push(`${filePath}:L${res.startLine}-${res.endLine}`);
      loopGuard.recordReadRefresh(filePath);
      readCache.recordRange({
        filePath,
        startLine: res.startLine,
        endLine: res.endLine,
        totalLines: res.totalLines,
        output: res.output,
        source: 'tool',
        stepId,
        stepNumber,
      });
      logEntry.summary = `${filePath} L${res.startLine}-${res.endLine}`;
      return {
        output: res.output,
        isReadOnlySlice: true,
        filePath,
        tokensSavedByAst: res.tokensSavedApprox,
      };
    }

    if (toolName === '__code_paste_write') {
      const filePath = String(args.filePath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName: 'create_file',
        targetPaths: [filePath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const res = await runWriteFilePaste({
        workdir,
        filePath,
        content: String(args.content ?? ''),
        treeSitter: this.treeSitter,
        readOnly: thread.approvalPolicy === 'read-only',
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      ledger.activeErrors = res.syntaxOk ? [] : [res.output];
      let diagSuffix = '';
      if (res.ok) {
        const diags = await this.recordDiskMutation({
          workdir,
          index,
          ledger,
          loopGuard,
          readCache,
          relPath: res.relPath,
          absPath: res.absPath,
          inside: res.inside,
          structural: !res.existed,
          trackChurn: true,
        });
        if (diags.length > 0) {
          logEntry.diagnostics = diags;
          diagSuffix = `\nTypeScript diagnostics:\n${formatDiagnosticIssues(diags)}`;
        }
      }
      return {
        output: `${res.output}${diagSuffix}`,
        isError: !res.syntaxOk,
        filePath: res.relPath,
        linesAdded: res.linesAdded,
        linesRemoved: res.linesRemoved,
      };
    }

    if (toolName === '__code_paste_symbol' || toolName === '__code_paste_range') {
      const filePath = String(args.filePath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName: 'patch_file',
        targetPaths: [filePath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const res =
        toolName === '__code_paste_symbol'
          ? await runReplaceSymbolPaste({
              workdir,
              index,
              indexer: this.indexer,
              filePath,
              symbolName: String(args.symbolName ?? ''),
              content: String(args.content ?? ''),
              treeSitter: this.treeSitter,
              readOnly: thread.approvalPolicy === 'read-only',
              allowOutsideRoot: gate.allowOutsideRoot,
            })
          : await runReplaceLineRange({
              workdir,
              filePath,
              startLine: Number(args.startLine ?? 1),
              endLine: Number(args.endLine ?? args.startLine ?? 1),
              content: String(args.content ?? ''),
              treeSitter: this.treeSitter,
              readOnly: thread.approvalPolicy === 'read-only',
              allowOutsideRoot: gate.allowOutsideRoot,
            });
      ledger.activeErrors = res.syntaxOk ? [] : [res.output];
      let diagSuffix = '';
      if (res.ok) {
        const diags = await this.recordDiskMutation({
          workdir,
          index,
          ledger,
          loopGuard,
          readCache,
          relPath: res.relPath,
          absPath: res.absPath,
          inside: res.inside,
          structural: false,
          trackChurn: true,
        });
        if (diags.length > 0) {
          logEntry.diagnostics = diags;
          diagSuffix = `\nTypeScript diagnostics:\n${formatDiagnosticIssues(diags)}`;
        }
      }
      return {
        output: `${res.output}${diagSuffix}`,
        isError: !res.syntaxOk,
        filePath: res.relPath,
        linesAdded: res.linesAdded,
        linesRemoved: res.linesRemoved,
      };
    }

    if (toolName === 'patch_file' || toolName === 'patch_hashline') {
      const filePath = String(args.filePath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName,
        targetPaths: [filePath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      let oldText = args.oldText !== undefined ? String(args.oldText) : undefined;
      let newText = args.newText !== undefined ? String(args.newText) : undefined;
      const rawEdits = Array.isArray(args.edits) ? args.edits : undefined;
      if (
        oldText === undefined &&
        newText === undefined &&
        rawEdits &&
        rawEdits.length === 1 &&
        rawEdits[0] &&
        typeof rawEdits[0] === 'object'
      ) {
        const first = rawEdits[0] as Record<string, unknown>;
        const rawOld = first.oldText ?? first.old_text ?? first.old ?? first.search;
        const rawNew = first.newText ?? first.new_text ?? first.new ?? first.replace;
        if (rawOld !== undefined && rawNew !== undefined) {
          oldText = String(rawOld);
          newText = String(rawNew);
        }
      }
      const edits = rawEdits ? normalizeHashlineEdits(rawEdits) : undefined;
      const res = await runPatchFile({
        workdir,
        filePath,
        oldText,
        newText,
        edits,
        treeSitter: this.treeSitter,
        readOnly: thread.approvalPolicy === 'read-only',
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      ledger.activeErrors = res.syntaxOk ? [] : [res.output];
      let diagSuffix = '';
      if (res.ok) {
        const diags = await this.recordDiskMutation({
          workdir,
          index,
          ledger,
          loopGuard,
          readCache,
          relPath: res.relPath,
          absPath: res.absPath,
          inside: res.inside,
          structural: false,
          trackChurn: true,
        });
        if (diags.length > 0) {
          logEntry.diagnostics = diags;
          diagSuffix = `\nTypeScript diagnostics:\n${formatDiagnosticIssues(diags)}`;
        }
      }
      return {
        output: `${res.output}${diagSuffix}`,
        isError: !res.syntaxOk,
        filePath: res.relPath,
        linesAdded: res.linesAdded,
        linesRemoved: res.linesRemoved,
        tokensSavedByHashline: res.tokensSavedByHashline,
      };
    }

    if (toolName === 'create_file') {
      const filePath = String(args.filePath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName,
        targetPaths: [filePath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const content = String(args.content ?? '');
      const res = await runCreateFile({
        workdir,
        filePath,
        content,
        treeSitter: this.treeSitter,
        readOnly: thread.approvalPolicy === 'read-only',
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      ledger.activeErrors = res.syntaxOk ? [] : [res.output];
      let diagSuffix = '';
      if (res.ok) {
        const diags = await this.recordDiskMutation({
          workdir,
          index,
          ledger,
          loopGuard,
          readCache,
          relPath: res.relPath,
          absPath: res.absPath,
          inside: res.inside,
          structural: true,
          trackChurn: false,
        });
        if (diags.length > 0) {
          logEntry.diagnostics = diags;
          diagSuffix = `\nTypeScript diagnostics:\n${formatDiagnosticIssues(diags)}`;
        }
      }
      return {
        output: `${res.output}${diagSuffix}`,
        isError: !res.syntaxOk,
        filePath: res.relPath,
        linesAdded: res.linesAdded,
      };
    }

    if (toolName === 'delete_file') {
      const filePath = String(args.filePath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName,
        targetPaths: [filePath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const res = runDeleteFile({
        workdir,
        filePath,
        readOnly: thread.approvalPolicy === 'read-only',
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      if (res.inside && !ledger.modifiedFiles.includes(res.relPath)) {
        ledger.modifiedFiles.push(res.relPath);
      }
      loopGuard.invalidateOnMutation(res.relPath);
      readCache.invalidate(res.relPath);
      if (res.inside) {
        this.indexer.markDirty(workdir, res.relPath, true);
        index.files.delete(res.relPath);
      }
      return {
        output: res.output,
        filePath: res.relPath,
        linesRemoved: res.linesRemoved,
      };
    }

    if (toolName === 'move_file') {
      const fromPath = String(args.fromPath ?? '');
      const toPath = String(args.toPath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName,
        targetPaths: [fromPath, toPath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const overwrite = Boolean(args.overwrite);
      const res = runMoveFile({
        workdir,
        fromPath,
        toPath,
        readOnly: thread.approvalPolicy === 'read-only',
        overwrite,
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      if (res.toInside && !ledger.modifiedFiles.includes(res.toRel)) {
        ledger.modifiedFiles.push(res.toRel);
      }
      loopGuard.invalidateOnMutation(res.toRel);
      readCache.invalidate(res.fromRel);
      readCache.invalidate(res.toRel);
      const movedEntry = res.fromInside ? index.files.get(res.fromRel) : undefined;
      if (res.fromInside) {
        this.indexer.markDirty(workdir, res.fromRel, true);
        index.files.delete(res.fromRel);
      }
      if (res.toInside) {
        this.indexer.markDirty(workdir, res.toRel, true);
        if (movedEntry) {
          index.files.set(res.toRel, { ...movedEntry, relPath: res.toRel, mtimeMs: Date.now() });
        }
      }
      return {
        output: res.output,
        filePath: res.toRel,
      };
    }

    if (toolName === 'copy_file') {
      const fromPath = String(args.fromPath ?? '');
      const toPath = String(args.toPath ?? '');
      const gate = await this.ensureFileWriteAllowed({
        thread,
        workdir,
        toolName,
        targetPaths: [fromPath, toPath],
      });
      if (!gate.allowed) {
        return { output: gate.deniedOutput, denied: true, isError: true };
      }
      const overwrite = Boolean(args.overwrite);
      const res = runCopyFile({
        workdir,
        fromPath,
        toPath,
        readOnly: thread.approvalPolicy === 'read-only',
        overwrite,
        allowOutsideRoot: gate.allowOutsideRoot,
      });
      if (res.toInside && !res.isDirectory && !ledger.modifiedFiles.includes(res.toRel)) {
        ledger.modifiedFiles.push(res.toRel);
      }
      loopGuard.invalidateOnMutation(res.toRel);
      readCache.invalidate(res.toRel);
      const copiedEntry =
        res.fromInside && !res.isDirectory ? index.files.get(res.fromRel) : undefined;
      if (res.toInside) {
        this.indexer.markDirty(workdir, res.toRel, true);
        if (copiedEntry) {
          index.files.set(res.toRel, { ...copiedEntry, relPath: res.toRel, mtimeMs: Date.now() });
        }
      }
      return {
        output: res.output,
        filePath: res.toRel,
      };
    }

    if (toolName === 'run_command') {
      const command = String(args.command ?? '');
      if (thread.interactionMode === 'plan') {
        return {
          output: `Plan Mode is active (read-only). Shell commands and preparation scripts are blocked until you accept the plan. Blocked: ${command}`,
          denied: true,
          isError: true,
        };
      }
      let sessionSet = this.sessionApprovedCmds.get(thread.id);
      if (!sessionSet) {
        sessionSet = new Set<string>();
        this.sessionApprovedCmds.set(thread.id, sessionSet);
      }
      const gate = commandNeedsApproval(command, thread.approvalPolicy, sessionSet);

      if (gate === 'deny') {
        return {
          output: `Command blocked by read-only approval policy: ${command}`,
          denied: true,
          isError: true,
        };
      }

      if (gate === 'ask') {
        const decision = await this.requestUserApproval({
          threadId: thread.id,
          kind: 'command',
          title: 'Run shell command',
          commandOrPath: command,
          cwd: workdir,
          reason: `Thread approval policy is "${thread.approvalPolicy}".`,
        });
        this.setThreadStatus(thread.id, 'thinking');
        if (decision === 'deny') {
          return {
            output: `User denied command execution: ${command}`,
            denied: true,
            isError: true,
          };
        }
        if (decision === 'allow-session') {
          sessionSet.add(command.trim());
        }
      }

      const cmdRes = await executeSandboxedCommand({
        command,
        cwd: workdir,
        signal: params.signal,
        onOutputChunk: (liveText) => {
          logEntry.liveOutput = liveText;
          this.emit({
            type: 'tool_update',
            threadId: thread.id,
            turnId: assistantTurnId,
            tool: { ...logEntry },
          });
        },
      });
      logEntry.liveOutput = cmdRes.output;
      if (cmdRes.exitCode === 0) {
        ledger.verifiedChecks.push(command.slice(0, 48));
      } else {
        ledger.activeErrors = [cmdRes.output.slice(0, 400)];
      }
      return {
        output: cmdRes.output,
        isError: cmdRes.exitCode !== 0,
        isCommandOutput: true,
        exitCode: cmdRes.exitCode,
      };
    }

    if (toolName === 'finish_turn') {
      return { output: String(args.summary ?? 'Done.') };
    }

    return { output: `Unknown tool: ${toolName}`, isError: true };
  }

  private async generateThreadTitle(
    fastModel: string,
    mainModel: string,
    effort: ThreadRecord['effort'],
    prompt: string,
    settings: ReturnType<SmolCodeStore['getSettings']>,
    fastModelInfo?: OllamaModelInfo,
  ): Promise<string> {
    const fallback = prompt.trim().replace(/\s+/g, ' ').slice(0, 44) || 'New thread';
    if (!fastModel && !mainModel) return fallback;
    try {
      const opts = this.scheduler.resolveRoleOptions({
        role: 'fast',
        fastModel: fastModel || mainModel,
        mainModel: mainModel || fastModel,
        effort,
        settings,
        modelInfo: fastModelInfo,
      });
      const activeProvider = settings.inferenceProvider ?? 'local';
      const resp = await this.router.chatStream(
        activeProvider,
        {
          model: opts.model,
          think: opts.think,
          keep_alive: opts.keepAlive,
          options: opts.options,
          messages: [
            {
              role: 'system',
              content:
                'Output ONLY a 3 to 6 word title for this coding task. No quotes, no markdown, no punctuation.',
            },
            { role: 'user', content: prompt.slice(0, 300) },
          ],
        },
        effort,
      );
      const cleaned = resp.content.trim().replace(/^["'`]|["'`]$/g, '').slice(0, 56);
      return cleaned || fallback;
    } catch {
      return fallback;
    }
  }
}
