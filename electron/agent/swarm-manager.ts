import { randomUUID } from 'node:crypto';
import type {
  AgentStreamEvent,
  InferenceProvider,
  OllamaModelInfo,
  SwarmBoardMessage,
  SwarmPlan,
  SwarmSession,
  SwarmThreadGroup,
  SwarmTimelineEvent,
  SwarmWorkerRecord,
  SwarmWorkerRole,
  SwarmWorkspaceMode,
  SwarmWorktreeDiffResult,
  ThreadRecord,
  ToolCallLog,
} from '../../src/shared/types';
import type { InferenceRouter } from '../inference/router';
import { isLocalProvider } from '../inference/pricing';
import { buildAstRepoSkeleton } from '../intel/ast-repo-map';
import {
  buildNonToolFallbackGuide,
  estimateMessageTokens,
  estimateTokens,
} from '../intel/context-packer';
import type { RepoIndex, RepoIndexer } from '../intel/repo-indexer';
import type { TreeSitterService } from '../intel/tree-sitter-service';
import type { OllamaChatMessage, OllamaToolDef, ParsedToolCall } from '../ollama/client';
import type { VramScheduler } from '../ollama/vram-scheduler';
import type { SmolCodeStore } from '../store/database';
import { isCompactModelTier } from '../tools/adaptive-tool-policy';
import { extractCodePasteBlocks } from '../tools/code-paste';
import {
  runCreateFile,
  runDeleteFile,
  runFindFiles,
  runListDir,
  runPatchFile,
  runReadRange,
  runReadSymbol,
  runRepoSearch,
  runReplaceLineRange,
  runReplaceSymbolPaste,
  runWriteFilePaste,
  normalizeHashlineEdits,
} from '../tools/fs-tools';
import { executeSandboxedCommand } from '../tools/shell-tools';
import {
  cleanupWorktree,
  createIsolatedWorktree,
  getWorktreeDiffSummary,
  mergeWorktreeIntoRepo,
  type WorktreeHandle,
} from '../tools/worktree-manager';
import { extractFallbackToolCalls, normalizeToolArguments, summarizeToolArgs } from './fallback-parsers';
import { LoopGuard } from './loop-guard';
import { TurnReadCache } from './read-cache';

interface SwarmRuntime {
  session: SwarmSession;
  parentThread: ThreadRecord;
  workdir: string;
  index: RepoIndex;
  parentSignal: AbortSignal;
  emit: (ev: AgentStreamEvent) => void;
  inspectModel: (model: string, provider: InferenceProvider) => Promise<OllamaModelInfo | undefined>;
  workerControllers: Map<string, AbortController>;
  workerPromises: Map<string, Promise<void>>;
  workerWorktrees: Map<string, WorktreeHandle>;
  workerPendingMessages: Map<string, string[]>;
}

const READ_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'repo_search',
      description: 'Search workspace code/symbols by pattern.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' }, pathPrefix: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_symbol',
      description: 'Read AST symbol body with line:hash anchors.',
      parameters: {
        type: 'object',
        properties: { filePath: { type: 'string' }, symbolName: { type: 'string' } },
        required: ['filePath', 'symbolName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_range',
      description: 'Read bounded line range with line:hash anchors.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
        },
        required: ['filePath', 'startLine', 'endLine'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: 'List directory tree.',
      parameters: {
        type: 'object',
        properties: { dirPath: { type: 'string' }, maxDepth: { type: 'integer' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_files',
      description: 'Find files by glob or substring pattern.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' }, pathPrefix: { type: 'string' } },
        required: ['pattern'],
      },
    },
  },
];

const WRITE_AND_SHELL_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'patch_hashline',
      description: 'Apply anchored line:hash edits to an existing file.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          edits: { type: 'array', items: { type: 'object' } },
        },
        required: ['filePath', 'edits'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'patch_file',
      description: 'Replace an exact unique substring in a file.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          oldText: { type: 'string' },
          newText: { type: 'string' },
        },
        required: ['filePath', 'oldText', 'newText'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_file',
      description: 'Create or overwrite a file with full content.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['filePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete a file inside the worker workspace.',
      parameters: {
        type: 'object',
        properties: { filePath: { type: 'string' } },
        required: ['filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a shell command (tests, build, typecheck) inside the worker workspace.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
      },
    },
  },
];

const SWARM_WORKER_COMM_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'swarm_post_message',
      description: 'Post a status update, question, or blocker onto the Shared Swarm Board.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Target like "@coordinator", "@all", or "@worker".' },
          kind: { type: 'string', enum: ['update', 'question', 'blocker', 'result'] },
          content: { type: 'string' },
        },
        required: ['to', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish_worker',
      description: 'Mark your assigned swarm task complete with a factual final summary.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
        },
        required: ['summary'],
      },
    },
  },
];

function sanitizeWorkerName(raw: string, fallback = 'worker'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  if (!cleaned || cleaned === 'all' || cleaned === 'coordinator') {
    return fallback;
  }
  return cleaned;
}

export class SwarmManager {
  private runtimes = new Map<string, SwarmRuntime>();

  constructor(
    private readonly store: SmolCodeStore,
    private readonly router: InferenceRouter,
    private readonly scheduler: VramScheduler,
    private readonly indexer: RepoIndexer,
    private readonly treeSitter: TreeSitterService,
  ) {}

  getSession(turnId: string): SwarmSession | undefined {
    return this.runtimes.get(turnId)?.session ?? this.findPersistedSession(turnId);
  }

  private findPersistedSession(turnId: string): SwarmSession | undefined {
    const row = this.store.db
      .prepare('SELECT swarm_json FROM turns WHERE id = ?')
      .get(turnId) as { swarm_json?: string | null } | undefined;
    if (!row?.swarm_json) return undefined;
    try {
      return JSON.parse(row.swarm_json) as SwarmSession;
    } catch {
      return undefined;
    }
  }

  private persistAndEmit(rt: SwarmRuntime): void {
    rt.session.updatedAt = Date.now();
    this.store.updateTurn(rt.session.turnId, { swarm: { ...rt.session } });
    rt.emit({
      type: 'swarm_updated',
      threadId: rt.session.threadId,
      turnId: rt.session.turnId,
      swarm: {
        ...rt.session,
        workers: rt.session.workers.map((w) => ({ ...w, toolCalls: [...w.toolCalls] })),
        messages: [...rt.session.messages],
        timeline: [...rt.session.timeline],
      },
    });
  }

  private pushTimeline(
    rt: SwarmRuntime,
    kind: SwarmTimelineEvent['kind'],
    actor: string,
    summary: string,
    detail?: string,
  ): void {
    rt.session.timeline.push({
      id: randomUUID(),
      timestamp: Date.now(),
      kind,
      actor,
      summary,
      ...(detail ? { detail } : {}),
    });
    if (rt.session.timeline.length > 200) {
      rt.session.timeline = rt.session.timeline.slice(-200);
    }
  }

  ensureRuntime(params: {
    parentThread: ThreadRecord;
    parentTurnId: string;
    workdir: string;
    index: RepoIndex;
    signal: AbortSignal;
    emit: (ev: AgentStreamEvent) => void;
    inspectModel: (model: string, provider: InferenceProvider) => Promise<OllamaModelInfo | undefined>;
  }): SwarmRuntime {
    const existing = this.runtimes.get(params.parentTurnId);
    if (existing) {
      existing.parentSignal = params.signal;
      existing.emit = params.emit;
      return existing;
    }
    const persisted = this.findPersistedSession(params.parentTurnId);
    const now = Date.now();
    const session: SwarmSession = persisted ?? {
      id: randomUUID(),
      threadId: params.parentThread.id,
      turnId: params.parentTurnId,
      title: 'Agent Swarm',
      status: 'running',
      workers: [],
      messages: [],
      timeline: [],
      createdAt: now,
      updatedAt: now,
    };
    const rt: SwarmRuntime = {
      session,
      parentThread: params.parentThread,
      workdir: params.workdir,
      index: params.index,
      parentSignal: params.signal,
      emit: params.emit,
      inspectModel: params.inspectModel,
      workerControllers: new Map(),
      workerPromises: new Map(),
      workerWorktrees: new Map(),
      workerPendingMessages: new Map(),
    };
    this.runtimes.set(params.parentTurnId, rt);
    return rt;
  }

  initSwarm(params: {
    parentThread: ThreadRecord;
    parentTurnId: string;
    workdir: string;
    index: RepoIndex;
    signal: AbortSignal;
    emit: (ev: AgentStreamEvent) => void;
    inspectModel: (model: string, provider: InferenceProvider) => Promise<OllamaModelInfo | undefined>;
    title?: string;
    goalTitle: string;
    goalLine: string;
    threads?: SwarmThreadGroup[];
    tasks?: Record<string, string>;
  }): SwarmSession {
    const rt = this.ensureRuntime(params);
    if (params.title?.trim()) {
      rt.session.title = params.title.trim();
    }
    const existingPlan = rt.session.plan;
    const plan: SwarmPlan = {
      goalTitle: params.goalTitle.trim() || existingPlan?.goalTitle || rt.session.title,
      goalLine: params.goalLine.trim() || existingPlan?.goalLine || '',
      threads:
        params.threads && params.threads.length > 0
          ? params.threads.slice(0, 6)
          : existingPlan?.threads ?? [],
      tasks: { ...(existingPlan?.tasks ?? {}), ...(params.tasks ?? {}) },
    };
    rt.session.plan = plan;
    rt.session.status = 'running';
    this.pushTimeline(rt, 'init', 'coordinator', `Initialized swarm: ${plan.goalTitle}`, plan.goalLine);
    this.persistAndEmit(rt);
    return rt.session;
  }

  async spawnWorkers(params: {
    parentThread: ThreadRecord;
    parentTurnId: string;
    workdir: string;
    index: RepoIndex;
    signal: AbortSignal;
    emit: (ev: AgentStreamEvent) => void;
    inspectModel: (model: string, provider: InferenceProvider) => Promise<OllamaModelInfo | undefined>;
    name: string;
    role: SwarmWorkerRole;
    brief: string;
    workspaceMode: SwarmWorkspaceMode;
    threadGroupId?: string;
    tasks?: string[];
    wait?: boolean;
  }): Promise<{ workers: SwarmWorkerRecord[]; output: string }> {
    const rt = this.ensureRuntime(params);
    const baseName = sanitizeWorkerName(params.name, params.role);
    const slices =
      params.tasks && params.tasks.length > 0
        ? params.tasks.map((slice, i) => ({
            workerName: sanitizeWorkerName(`${baseName}-${i + 1}`, `${baseName}-${i + 1}`),
            workerBrief: `${params.brief}\n\nAssigned slice (${i + 1}/${params.tasks!.length}):\n${slice}`,
          }))
        : [{ workerName: baseName, workerBrief: params.brief }];

    const spawned: SwarmWorkerRecord[] = [];

    for (const slice of slices) {
      // Ensure unique worker name within session
      let uniqueName = slice.workerName;
      let suffix = 2;
      while (rt.session.workers.some((w) => w.name === uniqueName)) {
        uniqueName = `${slice.workerName}-${suffix}`;
        suffix += 1;
      }

      // Default all tool-using swarm workers to the main tool-calling model so local
      // LLMs avoid weak 1.5B scout loops and keep VRAM weights hot without reloads.
      const settings = this.store.getSettings();
      const policy = settings.hybridRouting;
      const desiredSlot =
        params.role === 'verifier'
          ? 'verify'
          : params.role === 'scout' || params.role === 'researcher'
            ? 'scout'
            : 'main';
      const useHybridSlot = Boolean(policy?.enabled && policy[desiredSlot]?.model);
      const route = this.router.resolveRouteForRole(
        useHybridSlot ? desiredSlot : 'main',
        params.parentThread,
      );
      const modelName =
        route.model || params.parentThread.mainModel || params.parentThread.fastModel;

      const workerId = randomUUID();
      const useWorktree = params.workspaceMode === 'worktree';
      const wtHandle = useWorktree
        ? await createIsolatedWorktree(params.workdir, params.parentThread.id, `${uniqueName}-${workerId.slice(0, 6)}`)
        : null;
      if (wtHandle) {
        rt.workerWorktrees.set(workerId, wtHandle);
      }

      const now = Date.now();
      const worker: SwarmWorkerRecord = {
        id: workerId,
        name: uniqueName,
        role: params.role,
        brief: slice.workerBrief,
        workspaceMode: wtHandle?.isGitWorktree ? 'worktree' : params.workspaceMode,
        model: modelName,
        provider: route.provider,
        status: 'queued',
        ...(params.threadGroupId ? { threadGroupId: params.threadGroupId } : {}),
        ...(wtHandle?.isGitWorktree
          ? {
              worktreePath: wtHandle.worktreePath,
              worktreeBranch: wtHandle.branchName,
              mergeStatus: 'pending',
            }
          : {}),
        tokensUsed: 0,
        durationMs: 0,
        stepsCompleted: 0,
        currentAction: 'Queued on scheduler...',
        toolCalls: [],
        createdAt: now,
        updatedAt: now,
      };
      rt.session.workers.push(worker);

      // Update plan task/thread mappings automatically if missing
      if (!rt.session.plan) {
        rt.session.plan = {
          goalTitle: rt.session.title,
          goalLine: params.brief.slice(0, 100),
          threads: [],
          tasks: {},
        };
      }
      rt.session.plan.tasks[uniqueName] = slice.workerBrief.slice(0, 80);
      if (params.threadGroupId) {
        const grp = rt.session.plan.threads.find((t) => t.id === params.threadGroupId);
        if (grp && !grp.workerNames.includes(uniqueName)) {
          grp.workerNames.push(uniqueName);
        }
      } else if (rt.session.plan.threads.length === 0) {
        rt.session.plan.threads.push({
          id: 't-main',
          title: 'Active Swarm Tasks',
          goal: rt.session.plan.goalLine || 'Execute assigned worker deliverables.',
          workerNames: [uniqueName],
        });
      } else {
        const first = rt.session.plan.threads[0];
        if (!rt.session.plan.threads.some((t) => t.workerNames.includes(uniqueName))) {
          first.workerNames.push(uniqueName);
        }
      }

      const briefMsg: SwarmBoardMessage = {
        id: randomUUID(),
        timestamp: now,
        from: 'coordinator',
        to: `@${uniqueName}`,
        kind: 'brief',
        content: slice.workerBrief,
        workerId,
      };
      rt.session.messages.push(briefMsg);
      this.pushTimeline(
        rt,
        'spawn',
        uniqueName,
        `Spawned ${params.role} "${uniqueName}" (${wtHandle?.isGitWorktree ? `worktree ${wtHandle.branchName}` : 'shared'})`,
      );

      spawned.push(worker);
      const workerPromise = this.launchWorker(rt, worker, wtHandle, route.provider, route.laneKey);
      rt.workerPromises.set(worker.id, workerPromise);
    }

    this.persistAndEmit(rt);

    if (params.wait) {
      return {
        workers: spawned,
        output: await this.waitForWorkers(params.parentTurnId, spawned.map((w) => w.name)),
      };
    }

    const lines = spawned.map(
      (w) =>
        `- @${w.name} (${w.role}, ${w.provider}/${w.model || 'default'}, ${w.worktreeBranch ? `worktree: ${w.worktreeBranch}` : 'shared'}): queued`,
    );
    return {
      workers: spawned,
      output: `Spawned ${spawned.length} swarm worker(s):\n${lines.join('\n')}\nCall swarm_wait when ready to collect their results.`,
    };
  }

  private async launchWorker(
    rt: SwarmRuntime,
    worker: SwarmWorkerRecord,
    wtHandle: WorktreeHandle | null,
    provider: InferenceProvider,
    laneKey: string,
  ): Promise<void> {
    const startedAt = Date.now();
    const workerAc = new AbortController();
    rt.workerControllers.set(worker.id, workerAc);
    const onParentAbort = () => workerAc.abort();
    if (rt.parentSignal.aborted) {
      workerAc.abort();
    } else {
      rt.parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    const effectiveWorkdir = wtHandle?.worktreePath ?? rt.workdir;
    const canWrite =
      worker.role === 'coder' ||
      (worker.workspaceMode === 'worktree' && Boolean(wtHandle?.isGitWorktree));
    const canRunShell = canWrite || worker.role === 'verifier';

    const tools: OllamaToolDef[] = [
      ...READ_TOOLS,
      ...(canWrite ? WRITE_AND_SHELL_TOOLS : []),
      ...(!canWrite && canRunShell
        ? [WRITE_AND_SHELL_TOOLS.find((t) => t.function.name === 'run_command')!]
        : []),
      ...SWARM_WORKER_COMM_TOOLS,
    ];

    const emitWorker = () => {
      worker.updatedAt = Date.now();
      worker.durationMs = Date.now() - startedAt;
      rt.emit({
        type: 'swarm_worker_updated',
        threadId: rt.session.threadId,
        turnId: rt.session.turnId,
        worker: { ...worker, toolCalls: [...worker.toolCalls] },
      });
    };

    try {
      const workerLane = laneKey === 'gpu:local' ? 'gpu:swarm' : laneKey;
      await this.scheduler.enqueueTurn(
        `${rt.session.threadId}:swarm:${worker.name}:${worker.id.slice(0, 6)}`,
        1,
        async () => {
          if (workerAc.signal.aborted) {
            worker.status = 'killed';
            return;
          }
          worker.status = 'working';
          worker.currentAction = 'Initializing worker context...';
          emitWorker();

          const modelInfo = worker.model
            ? await rt.inspectModel(worker.model, provider)
            : undefined;
          const settings = this.store.getSettings();
          const sharesMainModel = worker.model === rt.parentThread.mainModel;
          const isLocal = isLocalProvider(provider);
          const compactTier = isCompactModelTier(worker.model, provider, modelInfo);
          const toolsCapable = modelInfo?.capabilities.tools !== false;
          const repoSkeleton = buildAstRepoSkeleton(
            rt.index,
            [],
            compactTier ? 1600 : 2800,
          ).skeleton;
          const osShellRule =
            process.platform === 'win32'
              ? `Host OS: Windows (run_command uses cmd.exe, NOT bash; never run ls/cat/grep/head/tail/sleep/rm or standalone cd/pwd — working dir is already "${effectiveWorkdir}").`
              : `Host OS: ${process.platform} (working dir is already "${effectiveWorkdir}"; never run standalone cd/pwd).`;

          const systemLines = [
            `You are Swarm Worker "@${worker.name}" (role: ${worker.role}) inside "${effectiveWorkdir}".`,
            osShellRule,
            `Workspace mode: ${wtHandle?.isGitWorktree ? `Isolated git worktree (${wtHandle.branchName}). Edit files and run checks freely.` : canWrite ? `Shared workspace (${effectiveWorkdir}). Edit carefully only within your brief.` : `Read-only inspection. Use repo_search, read_symbol, read_range, list_dir, find_files.`}`,
            canWrite
              ? `Prefer patch_hashline (line:hash anchors) or <file_write>/<replace_symbol>/<replace_range> with complete code.`
              : '',
            `Use swarm_post_message(to="@coordinator", kind="update"|"blocker"|"result", content=...) for key updates, then call finish_worker({ summary }) with exact file paths and line numbers when done.`,
            repoSkeleton ? `\n## Repo Skeleton\n${repoSkeleton}` : '',
            !toolsCapable ? `\n${buildNonToolFallbackGuide(tools)}` : '',
          ].filter(Boolean);
          const systemPrompt = systemLines.join('\n');
          const systemTokens = estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(tools));

          const opts = this.scheduler.resolveRoleOptions({
            role: sharesMainModel || worker.role === 'coder' ? 'main' : 'fast',
            fastModel: worker.model,
            mainModel: worker.model,
            effort: sharesMainModel ? rt.parentThread.effort : worker.role === 'coder' ? 'high' : 'medium',
            settings,
            modelInfo,
            requiredTokens: systemTokens + estimateTokens(worker.brief) + 2048,
            zoneATokens: systemTokens,
          });

          const messages: OllamaChatMessage[] = [
            { role: 'system', content: systemPrompt, cacheControl: 'ephemeral' },
            { role: 'user', content: worker.brief },
          ];

          const guard = new LoopGuard();
          const readCache = new TurnReadCache();
          const toolSchemaTokens = estimateTokens(JSON.stringify(tools));
          let step = 0;
          let finalSummary = '';
          let emptyResponseNudges = 0;
          let consecutiveThinkExhaustions = 0;
          let workerThinkOverride: boolean | undefined;

          const isContextOverflowError = (err: unknown): boolean => {
            const msg = err instanceof Error ? err.message : String(err);
            return /context.*(length|window|limit|exceed|full)|too many tokens|prompt is too long|exceeds.*n_ctx|n_ctx|kv.?cache|max_tokens.*exceed/i.test(
              msg,
            );
          };

          const compactMessagesToFit = (budgetTokens: number) => {
            const reserveOut = Math.min(opts.options.num_predict ?? 1536, Math.floor(budgetTokens * 0.35));
            const hardPromptBudget = Math.max(1024, budgetTokens - reserveOut - toolSchemaTokens);
            const countTokens = () =>
              messages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);
            let est = countTokens();
            // 1. Trim older tool outputs
            for (let mi = 2; mi < messages.length - 3 && est > hardPromptBudget; mi++) {
              if (messages[mi].role === 'tool' && messages[mi].content.length > 260) {
                const prev = estimateMessageTokens(messages[mi]);
                messages[mi] = {
                  ...messages[mi],
                  content: `${messages[mi].content.slice(0, 180)}\n...[trimmed for worker context]`,
                };
                est -= Math.max(0, prev - estimateMessageTokens(messages[mi]));
              }
            }
            // 2. Compact bulky assistant tool_call payloads in older steps
            for (let mi = 2; mi < messages.length - 2 && est > hardPromptBudget; mi++) {
              const m = messages[mi];
              if (m.role !== 'assistant' || !m.tool_calls?.length) continue;
              const prev = estimateMessageTokens(m);
              messages[mi] = {
                ...m,
                content: m.content.slice(0, 240),
                tool_calls: m.tool_calls.map((tc) => ({
                  ...tc,
                  function: {
                    ...tc.function,
                    arguments:
                      typeof tc.function.arguments === 'string' && tc.function.arguments.length > 400
                        ? '{"_compacted":true}'
                        : tc.function.arguments,
                  },
                })),
              };
              est -= Math.max(0, prev - estimateMessageTokens(messages[mi]));
            }
            // 3. Last resort: trim even latest tool output if needed
            for (let mi = 2; mi < messages.length && est > hardPromptBudget; mi++) {
              if (messages[mi].role === 'tool' && messages[mi].content.length > 400) {
                const excess = Math.max(200, (est - hardPromptBudget) * 3 + 150);
                const keep = Math.max(240, messages[mi].content.length - excess);
                if (keep < messages[mi].content.length) {
                  const prev = estimateMessageTokens(messages[mi]);
                  messages[mi] = {
                    ...messages[mi],
                    content: `${messages[mi].content.slice(0, keep)}\n...[truncated to fit local num_ctx]`,
                  };
                  est -= Math.max(0, prev - estimateMessageTokens(messages[mi]));
                }
              }
            }
          };

          while (!workerAc.signal.aborted) {
            step += 1;

            // Drain any board messages directed to this worker
            const pendingMsgs = rt.workerPendingMessages.get(worker.name);
            if (pendingMsgs && pendingMsgs.length > 0) {
              const drained = pendingMsgs.splice(0, pendingMsgs.length);
              messages.push({
                role: 'user',
                content: `[Swarm Board Messages for @${worker.name}]:\n${drained.join('\n')}`,
              });
            }

            compactMessagesToFit(opts.options.num_ctx || (isLocal ? 12288 : 32768));

            worker.currentAction = `Step ${step}: reasoning...`;
            emitWorker();

            const effectiveThink = workerThinkOverride ?? opts.think;
            const callWorkerLlm = (thinkOverride?: boolean, numPredictCap?: number) =>
              this.router.chatStream(
                provider,
                {
                  model: opts.model || worker.model,
                  think: thinkOverride ?? effectiveThink,
                  keep_alive: opts.keepAlive,
                  ...(sharesMainModel ? { slotId: 0 } : {}),
                  options: {
                    ...opts.options,
                    num_predict: numPredictCap ?? Math.max(1536, opts.options.num_predict ?? 2048),
                  },
                  ...(toolsCapable ? { tools } : {}),
                  messages,
                  signal: workerAc.signal,
                  onContentDelta: (delta) => {
                    worker.liveContent = `${worker.liveContent ?? ''}${delta}`.slice(-4000);
                  },
                },
                worker.role === 'coder' ? 'high' : 'medium',
              );

            let resp: Awaited<ReturnType<InferenceRouter['chatStream']>>;
            try {
              resp = await callWorkerLlm();
            } catch (streamErr) {
              if (workerAc.signal.aborted || !isContextOverflowError(streamErr)) {
                throw streamErr;
              }
              compactMessagesToFit(Math.max(3072, Math.floor((opts.options.num_ctx || 8192) * 0.65)));
              resp = await callWorkerLlm(false, 1024);
            }

            worker.tokensUsed += resp.promptEvalCount + resp.evalCount;
            worker.stepsCompleted = step;

            let effectiveContent = resp.content;
            let effectiveThinking = resp.thinking;
            let effectiveReasoning =
              resp.reasoningContent ??
              (provider === 'deepseek' && resp.thinking ? resp.thinking : undefined);
            let calls: ParsedToolCall[] =
              resp.toolCalls.length > 0
                ? resp.toolCalls
                : extractFallbackToolCalls(resp.content, resp.thinking);

            // Recovery guard for local thinking models exhausting num_predict inside <think>
            if (
              calls.length === 0 &&
              effectiveContent.trim().length === 0 &&
              effectiveThinking.trim().length > 0
            ) {
              consecutiveThinkExhaustions += 1;
              if (consecutiveThinkExhaustions >= 2 && effectiveThink) {
                workerThinkOverride = false;
              }
              const nudgeResp = await this.router.chatStream(
                provider,
                {
                  model: opts.model || worker.model,
                  think: false,
                  keep_alive: opts.keepAlive,
                  options: { ...opts.options, num_predict: 1536 },
                  ...(toolsCapable ? { tools } : {}),
                  messages: [
                    ...messages,
                    {
                      role: 'user',
                      content: `Based on your reasoning (${effectiveThinking.slice(-500)}), emit the exact tool call or finish_worker({ summary }) now.`,
                    },
                  ],
                  signal: workerAc.signal,
                },
                'medium',
              );
              worker.tokensUsed += nudgeResp.promptEvalCount + nudgeResp.evalCount;
              effectiveContent = nudgeResp.content || effectiveContent;
              effectiveThinking = nudgeResp.thinking || effectiveThinking;
              effectiveReasoning =
                nudgeResp.reasoningContent ??
                effectiveReasoning ??
                (provider === 'deepseek' ? effectiveThinking : undefined);
              calls =
                nudgeResp.toolCalls.length > 0
                  ? nudgeResp.toolCalls
                  : extractFallbackToolCalls(nudgeResp.content, nudgeResp.thinking);
            } else {
              consecutiveThinkExhaustions = 0;
            }

            const pasteExtraction = canWrite
              ? extractCodePasteBlocks(effectiveContent, effectiveThinking)
              : { blocks: [], cleanedContent: effectiveContent.trim() };
            const pasteCalls: ParsedToolCall[] = pasteExtraction.blocks.map((block) => ({
              name:
                block.kind === 'file_write'
                  ? '__code_paste_write'
                  : block.kind === 'replace_symbol'
                    ? '__code_paste_symbol'
                    : '__code_paste_range',
              arguments: {
                filePath: block.filePath,
                ...(block.symbolName ? { symbolName: block.symbolName } : {}),
                ...(block.startLine !== undefined ? { startLine: block.startLine } : {}),
                ...(block.endLine !== undefined ? { endLine: block.endLine } : {}),
                content: block.content,
              },
              ...(block.truncationError ? { parseError: block.truncationError } : {}),
            }));
            const allCalls = [...pasteCalls, ...calls];

            if (allCalls.length === 0) {
              const prose = pasteExtraction.cleanedContent.trim();
              if (step === 1 && emptyResponseNudges < 1) {
                emptyResponseNudges += 1;
                messages.push({
                  role: 'assistant',
                  content: prose,
                  ...(effectiveReasoning !== undefined ? { reasoning_content: effectiveReasoning } : {}),
                });
                messages.push({
                  role: 'user',
                  content:
                    'You have not called any tools yet. Inspect the files directly with repo_search/read_range/read_symbol, make required edits if you are a coder, or call finish_worker({ summary }) once verified.',
                });
                continue;
              }
              finalSummary = prose || 'Completed assigned brief.';
              break;
            }

            messages.push({
              role: 'assistant',
              content: pasteExtraction.cleanedContent,
              ...(effectiveReasoning !== undefined ? { reasoning_content: effectiveReasoning } : {}),
              tool_calls: allCalls.map((c, idx) => ({
                id: c.id || `sw_${worker.id.slice(0, 6)}_${step}_${idx}`,
                function: { name: c.name, arguments: c.arguments },
              })),
            });

            let workerFinished = false;
            for (let idx = 0; idx < allCalls.length; idx++) {
              const tc = allCalls[idx];
              const args = normalizeToolArguments(tc.name, tc.arguments);
              const callId = tc.id || `sw_${worker.id.slice(0, 6)}_${step}_${idx}`;
              const t0 = Date.now();
              const logEntry: ToolCallLog = {
                id: randomUUID(),
                toolName: tc.name.startsWith('__code_paste_') ? 'patch_file' : tc.name,
                summary: summarizeToolArgs(tc.name, args),
                argsPreview: JSON.stringify(args).slice(0, 120),
                status: 'running',
                filePath: typeof args.filePath === 'string' ? args.filePath : undefined,
              };
              worker.toolCalls.push(logEntry);
              worker.currentAction = `${logEntry.toolName}: ${logEntry.summary}`;
              emitWorker();

              if (tc.parseError) {
                const outcome = guard.recordOutcome(`sw:json:${tc.name}`, true, tc.parseError);
                const retryNote =
                  outcome.action !== 'allow' && outcome.reason ? `\n\n[${outcome.reason}]` : '';
                logEntry.status = 'error';
                logEntry.durationMs = 0;
                logEntry.resultPreview = tc.parseError.slice(0, 200);
                emitWorker();
                messages.push({
                  role: 'tool',
                  tool_name: tc.name,
                  tool_call_id: callId,
                  content: `Invalid tool arguments: ${tc.parseError}${retryNote}`,
                });
                continue;
              }

              // Read-cache deduplication for repeated read_range / read_symbol
              const argFilePath = typeof args.filePath === 'string' ? args.filePath : '';
              if ((tc.name === 'read_range' || tc.name === 'read_symbol') && argFilePath) {
                const lookup =
                  tc.name === 'read_range'
                    ? readCache.lookupRange(
                        argFilePath,
                        Number(args.startLine ?? 1),
                        Number(args.endLine ?? Number(args.startLine ?? 1) + 80),
                        { stepId: `sw-${step}`, stepNumber: step },
                      )
                    : readCache.lookupSymbol(argFilePath, String(args.symbolName ?? ''), {
                        stepId: `sw-${step}`,
                        stepNumber: step,
                      });
                if (lookup.hit === 'in_context') {
                  const cacheGuard = guard.recordInContextReadHit(tc.name, argFilePath, lookup.pointer);
                  logEntry.status = cacheGuard.action === 'dedup' ? 'ok' : 'error';
                  logEntry.durationMs = Date.now() - t0;
                  logEntry.resultPreview = (cacheGuard.reason ?? lookup.pointer).slice(0, 200);
                  emitWorker();
                  messages.push({
                    role: 'tool',
                    tool_name: tc.name,
                    tool_call_id: callId,
                    content: cacheGuard.reason ?? lookup.pointer,
                  });
                  continue;
                }
              }

              const attempt = guard.recordToolAttempt(tc.name, args);
              let outText: string;
              let isErr = false;

              if (attempt.action === 'pivot' || attempt.action === 'escalate') {
                outText = attempt.reason ?? 'Try a different approach.';
                isErr = true;
              } else if (attempt.action === 'dedup') {
                outText = attempt.reason ?? 'Already inspected in this unchanged workspace state.';
              } else {
                try {
                  if (tc.name === 'repo_search') {
                    const q = String(args.query ?? '');
                    const cands = this.indexer.queryTrigramCandidates(rt.index.projectId, q);
                    outText = runRepoSearch(
                      rt.index,
                      q,
                      args.pathPrefix ? String(args.pathPrefix) : undefined,
                      20,
                      (rel) => this.indexer.getCachedFileLines(effectiveWorkdir, rel),
                      cands,
                    );
                  } else if (tc.name === 'read_symbol') {
                    const symRes = runReadSymbol(
                      rt.index,
                      this.indexer,
                      argFilePath,
                      String(args.symbolName ?? ''),
                    );
                    outText = symRes.output;
                    readCache.recordSymbol({
                      filePath: argFilePath,
                      symbolName: String(args.symbolName ?? ''),
                      startLine: symRes.startLine,
                      endLine: symRes.endLine,
                      output: symRes.output,
                      source: 'tool',
                      stepId: `sw-${step}`,
                      stepNumber: step,
                    });
                  } else if (tc.name === 'read_range') {
                    const rangeRes = runReadRange(
                      effectiveWorkdir,
                      argFilePath,
                      Number(args.startLine ?? 1),
                      Number(args.endLine ?? 120),
                    );
                    outText = rangeRes.output;
                    readCache.recordRange({
                      filePath: argFilePath,
                      startLine: rangeRes.startLine,
                      endLine: rangeRes.endLine,
                      totalLines: rangeRes.totalLines,
                      output: rangeRes.output,
                      source: 'tool',
                      stepId: `sw-${step}`,
                      stepNumber: step,
                    });
                  } else if (tc.name === 'list_dir') {
                    outText = runListDir(
                      effectiveWorkdir,
                      String(args.dirPath ?? '.'),
                      Number(args.maxDepth ?? 3),
                    );
                  } else if (tc.name === 'find_files') {
                    outText = runFindFiles(
                      effectiveWorkdir,
                      String(args.pattern ?? '*'),
                      args.pathPrefix ? String(args.pathPrefix) : undefined,
                    );
                  } else if (tc.name === '__code_paste_write' && canWrite) {
                    const res = await runWriteFilePaste({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      content: String(args.content ?? ''),
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Wrote ${argFilePath}`);
                    }
                  } else if (tc.name === '__code_paste_symbol' && canWrite) {
                    const res = await runReplaceSymbolPaste({
                      workdir: effectiveWorkdir,
                      index: rt.index,
                      indexer: this.indexer,
                      filePath: argFilePath,
                      symbolName: String(args.symbolName ?? ''),
                      content: String(args.content ?? ''),
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Updated ${argFilePath}::${String(args.symbolName ?? '')}`);
                    }
                  } else if (tc.name === '__code_paste_range' && canWrite) {
                    const res = await runReplaceLineRange({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      startLine: Number(args.startLine ?? 1),
                      endLine: Number(args.endLine ?? 1),
                      content: String(args.content ?? ''),
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Patched ${argFilePath}`);
                    }
                  } else if (tc.name === 'patch_hashline' && canWrite) {
                    const edits = normalizeHashlineEdits(
                      Array.isArray(args.edits) ? args.edits : [],
                    );
                    const res = await runPatchFile({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      edits,
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Patched ${argFilePath}`);
                    }
                  } else if (tc.name === 'patch_file' && canWrite) {
                    const res = await runPatchFile({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      oldText: String(args.oldText ?? ''),
                      newText: String(args.newText ?? ''),
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Patched ${argFilePath}`);
                    }
                  } else if (tc.name === 'create_file' && canWrite) {
                    const res = await runCreateFile({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      content: String(args.content ?? ''),
                      treeSitter: this.treeSitter,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    });
                    outText = res.output;
                    isErr = !res.ok;
                    if (res.ok) {
                      guard.invalidateOnMutation(argFilePath);
                      readCache.invalidate(argFilePath);
                      this.pushTimeline(rt, 'edit', worker.name, `Wrote ${argFilePath}`);
                    }
                  } else if (tc.name === 'delete_file' && canWrite) {
                    outText = runDeleteFile({
                      workdir: effectiveWorkdir,
                      filePath: argFilePath,
                      readOnly: rt.parentThread.approvalPolicy === 'read-only',
                    }).output;
                    guard.invalidateOnMutation(argFilePath);
                    readCache.invalidate(argFilePath);
                    this.pushTimeline(rt, 'edit', worker.name, `Deleted ${argFilePath}`);
                  } else if (tc.name === 'run_command' && canRunShell) {
                    const cmd = String(args.command ?? '');
                    const res = await executeSandboxedCommand({
                      command: cmd,
                      cwd: effectiveWorkdir,
                      timeoutMs: 60_000,
                      signal: workerAc.signal,
                    });
                    outText = res.output;
                    isErr = res.exitCode !== 0;
                    this.pushTimeline(rt, 'verify', worker.name, `Ran: ${cmd.slice(0, 60)}`);
                  } else if (tc.name === 'swarm_post_message') {
                    const msgTo = String(args.to ?? '@coordinator');
                    const msgKind = (args.kind as SwarmBoardMessage['kind']) || 'update';
                    const msgContent = String(args.content ?? '').trim();
                    this.postBoardMessageInternal(rt, worker.name, msgTo, msgKind, msgContent, worker.id);
                    outText = `Posted message to ${msgTo} on Shared Swarm Board.`;
                  } else if (tc.name === 'finish_worker') {
                    finalSummary = String(args.summary ?? '').trim() || 'Task completed.';
                    outText = 'Worker finished.';
                    workerFinished = true;
                  } else {
                    isErr = true;
                    outText = `Tool "${tc.name}" is unavailable for role="${worker.role}" (${worker.workspaceMode}).`;
                  }
                } catch (err) {
                  isErr = true;
                  outText = `Error: ${err instanceof Error ? err.message : String(err)}`;
                }
              }

              const outcome = guard.recordOutcome(`sw:${tc.name}`, isErr, outText);
              const retryNote =
                outcome.action !== 'allow' && outcome.reason ? `\n\n[${outcome.reason}]` : '';
              logEntry.status = isErr ? 'error' : 'ok';
              logEntry.durationMs = Date.now() - t0;
              logEntry.resultPreview = outText.slice(0, 200);
              emitWorker();

              messages.push({
                role: 'tool',
                tool_name: tc.name,
                tool_call_id: callId,
                content: `${outText.slice(0, 6500)}${retryNote}`,
              });
            }

            if (workerFinished) break;
          }

          if (workerAc.signal.aborted) {
            worker.status = 'killed';
            worker.currentAction = 'Stopped';
            return;
          }

          if (wtHandle?.isGitWorktree) {
            const diff = await getWorktreeDiffSummary(wtHandle);
            worker.modifiedFiles = diff.changedFiles;
            if (diff.changedFiles.length === 0) {
              worker.mergeStatus = undefined;
              await cleanupWorktree(wtHandle);
              rt.workerWorktrees.delete(worker.id);
            }
          }

          worker.status = 'done';
          worker.summary = finalSummary || 'Completed assigned task.';
          worker.currentAction = 'Completed';
          this.postBoardMessageInternal(
            rt,
            worker.name,
            '@coordinator',
            'result',
            worker.summary,
            worker.id,
          );
          this.pushTimeline(rt, 'done', worker.name, `Finished (${worker.tokensUsed} tok)`);
        },
        workerLane,
      );
    } catch (err) {
      if (workerAc.signal.aborted) {
        worker.status = 'killed';
        worker.currentAction = 'Stopped';
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        worker.status = 'error';
        worker.summary = msg;
        worker.currentAction = `Error: ${msg.slice(0, 80)}`;
        this.postBoardMessageInternal(rt, worker.name, '@coordinator', 'blocker', msg, worker.id);
        this.pushTimeline(rt, 'error', worker.name, msg.slice(0, 120));
      }
    } finally {
      rt.parentSignal.removeEventListener('abort', onParentAbort);
      rt.workerControllers.delete(worker.id);
      emitWorker();
      this.persistAndEmit(rt);
    }
  }

  private postBoardMessageInternal(
    rt: SwarmRuntime,
    from: string,
    to: string,
    kind: SwarmBoardMessage['kind'],
    content: string,
    workerId?: string,
  ): SwarmBoardMessage {
    const msg: SwarmBoardMessage = {
      id: randomUUID(),
      timestamp: Date.now(),
      from,
      to,
      kind,
      content,
      ...(workerId ? { workerId } : {}),
    };
    rt.session.messages.push(msg);

    // Deliver to targeted active workers' inbox
    const cleanTarget = to.trim().replace(/^@+/, '').toLowerCase();
    for (const w of rt.session.workers) {
      if (w.status === 'working' || w.status === 'queued' || w.status === 'waiting') {
        if (cleanTarget === 'all' || cleanTarget === w.name.toLowerCase()) {
          const q = rt.workerPendingMessages.get(w.name) ?? [];
          q.push(`From ${from} (${kind}): ${content}`);
          rt.workerPendingMessages.set(w.name, q);
        }
      }
    }

    if (kind === 'blocker' || kind === 'question' || kind === 'user') {
      this.pushTimeline(rt, 'message', from, `${from} → ${to}: ${content.slice(0, 80)}`);
    }

    rt.emit({
      type: 'swarm_message',
      threadId: rt.session.threadId,
      turnId: rt.session.turnId,
      message: msg,
    });
    this.persistAndEmit(rt);
    return msg;
  }

  postMessage(params: {
    turnId: string;
    from: string;
    to: string;
    kind: SwarmBoardMessage['kind'];
    content: string;
  }): { ok: boolean; output: string } {
    const rt = this.runtimes.get(params.turnId);
    if (!rt) {
      return { ok: false, output: 'No active swarm session in this turn. Call swarm_init first.' };
    }
    this.postBoardMessageInternal(rt, params.from, params.to, params.kind, params.content);
    return { ok: true, output: `Posted board message to ${params.to}.` };
  }

  async waitForWorkers(turnId: string, workerNames?: string[]): Promise<string> {
    const rt = this.runtimes.get(turnId);
    if (!rt) return 'No active swarm session found.';

    const targets =
      workerNames && workerNames.length > 0
        ? rt.session.workers.filter((w) =>
            workerNames.some((n) => sanitizeWorkerName(n) === w.name),
          )
        : rt.session.workers;

    await Promise.all(
      targets.map((w) => rt.workerPromises.get(w.id) ?? Promise.resolve()),
    );

    const anyRunning = rt.session.workers.some(
      (w) => w.status === 'queued' || w.status === 'working' || w.status === 'waiting',
    );
    if (!anyRunning) {
      rt.session.status = rt.parentSignal.aborted ? 'aborted' : 'completed';
      this.persistAndEmit(rt);
    }

    const report = targets.map((w) => {
      const files =
        w.modifiedFiles && w.modifiedFiles.length > 0
          ? `\n  Modified (worktree ${w.worktreeBranch}): ${w.modifiedFiles.join(', ')}`
          : '';
      return `### @${w.name} [${w.role} · ${w.status} · ${w.tokensUsed} tok · ${w.durationMs}ms]${files}\n${w.summary || '(no summary)'}`;
    });
    return report.join('\n\n') || 'No matching workers.';
  }

  getStatusSummary(turnId: string): string {
    const session = this.getSession(turnId);
    if (!session) return 'No swarm session active in this turn.';
    const workers = session.workers
      .map(
        (w) =>
          `- @${w.name} (${w.role}): ${w.status}${w.currentAction ? ` — ${w.currentAction}` : ''}`,
      )
      .join('\n');
    const recentMsgs = session.messages
      .slice(-6)
      .map((m) => `- [${m.kind}] ${m.from} → ${m.to}: ${m.content.slice(0, 140)}`)
      .join('\n');
    return `Swarm "${session.title}" (${session.status}):\nWorkers:\n${workers || '(none)'}\n\nRecent Board Posts:\n${recentMsgs || '(none)'}`;
  }

  async killWorker(turnId: string, workerIdOrName: string): Promise<boolean> {
    const rt = this.runtimes.get(turnId);
    if (!rt) return false;
    const target = rt.session.workers.find(
      (w) => w.id === workerIdOrName || w.name === sanitizeWorkerName(workerIdOrName),
    );
    if (!target) return false;
    rt.workerControllers.get(target.id)?.abort();
    target.status = 'killed';
    target.currentAction = 'Killed';
    const wt = rt.workerWorktrees.get(target.id);
    if (wt) {
      await cleanupWorktree(wt);
      rt.workerWorktrees.delete(target.id);
      target.mergeStatus = 'discarded';
    }
    this.pushTimeline(rt, 'kill', target.name, `Killed worker @${target.name}`);
    this.persistAndEmit(rt);
    return true;
  }

  finalizeTurnSwarm(turnId: string, aborted: boolean): void {
    const rt = this.runtimes.get(turnId);
    if (!rt) return;
    for (const ctrl of rt.workerControllers.values()) {
      ctrl.abort();
    }
    for (const w of rt.session.workers) {
      if (w.status === 'queued' || w.status === 'working' || w.status === 'waiting') {
        w.status = aborted ? 'killed' : 'done';
      }
    }
    rt.session.status = aborted ? 'aborted' : 'completed';
    this.persistAndEmit(rt);
  }

  async getWorktreeDiff(turnId: string, workerId: string): Promise<SwarmWorktreeDiffResult> {
    const rt = this.runtimes.get(turnId);
    const wt = rt?.workerWorktrees.get(workerId);
    const session = rt?.session ?? this.findPersistedSession(turnId);
    const worker = session?.workers.find((w) => w.id === workerId);
    if (wt) {
      const diff = await getWorktreeDiffSummary(wt);
      return { ...diff, worktreeBranch: wt.branchName };
    }
    if (worker?.worktreePath && worker.worktreeBranch) {
      const project = this.store.getProject(
        this.store.getThread(session!.threadId)?.projectId ?? '',
      );
      if (project) {
        const diff = await getWorktreeDiffSummary({
          id: worker.id,
          repoRoot: project.rootPath,
          worktreePath: worker.worktreePath,
          branchName: worker.worktreeBranch,
          isGitWorktree: true,
        });
        return { ...diff, worktreeBranch: worker.worktreeBranch };
      }
    }
    return { changedFiles: worker?.modifiedFiles ?? [], patchText: '' };
  }

  async mergeWorktree(
    turnId: string,
    workerId: string,
  ): Promise<{ ok: boolean; mergedFiles: string[]; error?: string }> {
    const rt = this.runtimes.get(turnId);
    const session = rt?.session ?? this.findPersistedSession(turnId);
    const worker = session?.workers.find((w) => w.id === workerId);
    if (!session || !worker) {
      return { ok: false, mergedFiles: [], error: 'Worker not found.' };
    }
    let handle = rt?.workerWorktrees.get(workerId);
    if (!handle && worker.worktreePath && worker.worktreeBranch) {
      const thread = this.store.getThread(session.threadId);
      const project = thread ? this.store.getProject(thread.projectId) : null;
      if (project) {
        handle = {
          id: worker.id,
          repoRoot: project.rootPath,
          worktreePath: worker.worktreePath,
          branchName: worker.worktreeBranch,
          isGitWorktree: true,
        };
      }
    }
    if (!handle) {
      return { ok: false, mergedFiles: [], error: 'No isolated worktree handle available.' };
    }
    const res = await mergeWorktreeIntoRepo(handle);
    if (res.ok) {
      worker.mergeStatus = 'merged';
      worker.mergeError = undefined;
      rt?.workerWorktrees.delete(workerId);
      if (rt) {
        for (const rel of res.mergedFiles) {
          this.indexer.markDirty(rt.workdir, rel, true);
        }
        this.pushTimeline(
          rt,
          'merge',
          worker.name,
          `Merged ${res.mergedFiles.length} file(s) from ${handle.branchName}`,
        );
        this.persistAndEmit(rt);
      } else {
        this.store.updateTurn(turnId, { swarm: session });
      }
    } else {
      worker.mergeStatus = 'conflict';
      worker.mergeError = res.error;
      if (rt) this.persistAndEmit(rt);
      else this.store.updateTurn(turnId, { swarm: session });
    }
    return res;
  }

  async discardWorktree(turnId: string, workerId: string): Promise<{ ok: boolean }> {
    const rt = this.runtimes.get(turnId);
    const session = rt?.session ?? this.findPersistedSession(turnId);
    const worker = session?.workers.find((w) => w.id === workerId);
    if (!session || !worker) return { ok: false };
    let handle = rt?.workerWorktrees.get(workerId);
    if (!handle && worker.worktreePath && worker.worktreeBranch) {
      const thread = this.store.getThread(session.threadId);
      const project = thread ? this.store.getProject(thread.projectId) : null;
      if (project) {
        handle = {
          id: worker.id,
          repoRoot: project.rootPath,
          worktreePath: worker.worktreePath,
          branchName: worker.worktreeBranch,
          isGitWorktree: true,
        };
      }
    }
    if (handle) {
      await cleanupWorktree(handle);
    }
    worker.mergeStatus = 'discarded';
    rt?.workerWorktrees.delete(workerId);
    if (rt) {
      this.pushTimeline(rt, 'discard', worker.name, `Discarded worktree for @${worker.name}`);
      this.persistAndEmit(rt);
    } else {
      this.store.updateTurn(turnId, { swarm: session });
    }
    return { ok: true };
  }
}
