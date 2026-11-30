import { randomUUID } from 'node:crypto';
import type {
  AgentStreamEvent,
  InferenceProvider,
  OllamaModelInfo,
  SubagentRunRecord,
  ThreadRecord,
  ToolCallLog,
} from '../../src/shared/types';
import type { InferenceRouter } from '../inference/router';
import type { RepoIndexer, RepoIndex } from '../intel/repo-indexer';
import type { OllamaChatMessage } from '../ollama/client';
import type { VramScheduler } from '../ollama/vram-scheduler';
import type { SmolCodeStore } from '../store/database';
import { runFindFiles, runListDir, runReadRange, runReadSymbol, runRepoSearch } from '../tools/fs-tools';
import {
  cleanupWorktree,
  createIsolatedWorktree,
  getWorktreeDiffSummary,
} from '../tools/worktree-manager';
import { extractFallbackToolCalls, normalizeToolArguments } from './fallback-parsers';
import { LoopGuard } from './loop-guard';

export interface SubagentRequest {
  parentThread: ThreadRecord;
  parentTurnId: string;
  workdir: string;
  index: RepoIndex;
  role: 'scout' | 'verifier' | 'worker';
  task: string;
  useWorktree?: boolean;
  signal: AbortSignal;
  emit: (ev: AgentStreamEvent) => void;
  toolLogs: ToolCallLog[];
  inspectModel: (model: string, provider: InferenceProvider) => Promise<OllamaModelInfo | undefined>;
}

const SUBAGENT_TOOLS = [
  {
    type: 'function' as const,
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
    type: 'function' as const,
    function: {
      name: 'read_symbol',
      description: 'Read AST symbol body.',
      parameters: {
        type: 'object',
        properties: { filePath: { type: 'string' }, symbolName: { type: 'string' } },
        required: ['filePath', 'symbolName'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_range',
      description: 'Read line range (max 180 lines).',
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
    type: 'function' as const,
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
    type: 'function' as const,
    function: {
      name: 'find_files',
      description: 'Find files by pattern.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' }, pathPrefix: { type: 'string' } },
        required: ['pattern'],
      },
    },
  },
];

/**
 * Isolated subagent coordinator.
 * - Routes scout/verifier/worker calls via HybridRoutingPolicy.
 * - Uses provider-scoped lanes on VramScheduler (parallel on cloud/CPU, serialized on local GPU).
 * - Optionally creates an isolated git worktree when role === 'worker'.
 */
export class SubagentManager {
  constructor(
    private readonly store: SmolCodeStore,
    private readonly router: InferenceRouter,
    private readonly scheduler: VramScheduler,
    private readonly indexer: RepoIndexer,
  ) {}

  async runSubagent(req: SubagentRequest): Promise<{
    run: SubagentRunRecord;
    output: string;
    isError: boolean;
  }> {
    const startedAt = Date.now();
    const runId = randomUUID();
    const settings = this.store.getSettings();
    const policy = settings.hybridRouting;
    const desiredSlot = req.role === 'verifier' ? 'verify' : req.role === 'scout' ? 'scout' : 'main';
    const useHybridSlot = Boolean(policy?.enabled && policy[desiredSlot]?.model);
    const route = this.router.resolveRouteForRole(
      useHybridSlot ? desiredSlot : 'main',
      req.parentThread,
    );
    const modelName = route.model || req.parentThread.mainModel || req.parentThread.fastModel;
    const sharesMainModel = modelName === req.parentThread.mainModel;

    const worktreeHandle =
      req.role === 'worker' && (req.useWorktree ?? settings.useWorktreeIsolation)
        ? await createIsolatedWorktree(req.workdir, req.parentThread.id, runId)
        : null;
    const effectiveWorkdir = worktreeHandle?.worktreePath ?? req.workdir;

    const runRecord: SubagentRunRecord = {
      id: runId,
      parentTurnId: req.parentTurnId,
      role: req.role,
      model: modelName,
      provider: route.provider,
      ...(worktreeHandle?.isGitWorktree
        ? {
            worktreePath: worktreeHandle.worktreePath,
            worktreeBranch: worktreeHandle.branchName,
          }
        : {}),
      status: 'running',
      summary: `${req.role}: ${req.task.slice(0, 72)}`,
      tokensUsed: 0,
      durationMs: 0,
    };

    const logEntry: ToolCallLog = {
      id: randomUUID(),
      toolName: 'spawn_subagent',
      summary: `${req.role} (${modelName || route.provider})`,
      argsPreview: req.task.slice(0, 120),
      status: 'running',
      subagentRun: { ...runRecord },
    };
    req.toolLogs.push(logEntry);
    req.emit({
      type: 'tool_update',
      threadId: req.parentThread.id,
      turnId: req.parentTurnId,
      tool: { ...logEntry },
    });

    try {
      let summaryOut = '';
      let tokensUsed = 0;

      await this.scheduler.enqueueTurn(
        `${req.parentThread.id}:sub:${runId.slice(0, 6)}`,
        1,
        async () => {
          const modelInfo = modelName
            ? await req.inspectModel(modelName, route.provider)
            : undefined;
          const opts = this.scheduler.resolveRoleOptions({
            role: sharesMainModel || req.role === 'worker' ? 'main' : 'fast',
            fastModel: modelName,
            mainModel: modelName,
            effort: sharesMainModel ? req.parentThread.effort : 'low',
            settings,
            modelInfo,
            requiredTokens: 4096,
          });

          const messages: OllamaChatMessage[] = [
            {
              role: 'system',
              content: [
                `You are a focused ${req.role} subagent working inside "${effectiveWorkdir}".`,
                `Use read-only tools to inspect the codebase and return a concise, factual report with exact file paths, symbol names, and line numbers.`,
                `Take as many tool steps as needed until you have verified facts; if a tool fails repeatedly, try a different search or file inspection approach. Do not invent facts.`,
              ].join('\n'),
            },
            {
              role: 'user',
              content: req.task,
            },
          ];

          const guard = new LoopGuard();
          let step = 0;
          while (!req.signal.aborted) {
            step += 1;
            const resp = await this.router.chatStream(
              route.provider,
              {
                model: opts.model || modelName,
                think: false,
                keep_alive: opts.keepAlive,
                options: { ...opts.options, num_predict: 1200 },
                tools: SUBAGENT_TOOLS,
                messages,
                signal: req.signal,
              },
              'low',
            );
            tokensUsed += resp.promptEvalCount + resp.evalCount;
            const calls =
              resp.toolCalls.length > 0
                ? resp.toolCalls
                : extractFallbackToolCalls(resp.content, resp.thinking);

            if (calls.length === 0) {
              summaryOut = resp.content.trim();
              break;
            }

            const reasoningPayload = resp.reasoningContent ?? (resp.thinking || undefined);
            messages.push({
              role: 'assistant',
              content: resp.content,
              ...(reasoningPayload !== undefined ? { reasoning_content: reasoningPayload } : {}),
              tool_calls: calls.map((c, idx) => ({
                id: c.id || `sub_${step}_${idx}`,
                function: { name: c.name, arguments: c.arguments },
              })),
            });

            for (let idx = 0; idx < calls.length; idx++) {
              const tc = calls[idx];
              const args = normalizeToolArguments(tc.name, tc.arguments);
              const attempt = guard.recordToolAttempt(tc.name, args);
              let outText: string;
              let isErr = false;
              if (attempt.action === 'pivot' || attempt.action === 'escalate') {
                outText = attempt.reason ?? 'Try a different approach.';
                isErr = true;
              } else {
                try {
                  if (tc.name === 'repo_search') {
                    const q = String(args.query ?? '');
                    const cands = this.indexer.queryTrigramCandidates(req.index.projectId, q);
                    outText = runRepoSearch(
                      req.index,
                      q,
                      args.pathPrefix ? String(args.pathPrefix) : undefined,
                      20,
                      (rel) => this.indexer.getCachedFileLines(effectiveWorkdir, rel),
                      cands,
                    );
                  } else if (tc.name === 'read_symbol') {
                    outText = runReadSymbol(
                      req.index,
                      this.indexer,
                      String(args.filePath ?? ''),
                      String(args.symbolName ?? ''),
                    ).output;
                  } else if (tc.name === 'read_range') {
                    outText = runReadRange(
                      effectiveWorkdir,
                      String(args.filePath ?? ''),
                      Number(args.startLine ?? 1),
                      Number(args.endLine ?? 80),
                    ).output;
                  } else if (tc.name === 'list_dir') {
                    outText = runListDir(
                      effectiveWorkdir,
                      String(args.dirPath ?? '.'),
                      Number(args.maxDepth ?? 2),
                    );
                  } else if (tc.name === 'find_files') {
                    outText = runFindFiles(
                      effectiveWorkdir,
                      String(args.pattern ?? '*'),
                      args.pathPrefix ? String(args.pathPrefix) : undefined,
                    );
                  } else {
                    outText = `Subagent tool "${tc.name}" unavailable.`;
                    isErr = true;
                  }
                } catch (err) {
                  isErr = true;
                  outText = `Error: ${err instanceof Error ? err.message : String(err)}`;
                }
              }
              const outcome = guard.recordOutcome(`sub:${tc.name}`, isErr, outText);
              const extraHint =
                outcome.action !== 'allow' && outcome.reason ? `\n\n[${outcome.reason}]` : '';
              messages.push({
                role: 'tool',
                tool_name: tc.name,
                tool_call_id: tc.id || `sub_${step}_${idx}`,
                content: `${outText.slice(0, 6000)}${extraHint}`,
              });
            }
          }
        },
        route.laneKey === 'gpu:local' ? 'gpu:subagent' : route.laneKey,
      );

      let worktreeNote = '';
      if (worktreeHandle?.isGitWorktree) {
        const diff = await getWorktreeDiffSummary(worktreeHandle);
        runRecord.modifiedFiles = diff.changedFiles;
        if (diff.changedFiles.length === 0) {
          await cleanupWorktree(worktreeHandle);
        } else {
          worktreeNote = `\n\n[Worktree ${worktreeHandle.branchName}]: ${diff.changedFiles.join(', ')}`;
        }
      }

      runRecord.status = 'ok';
      runRecord.tokensUsed = tokensUsed;
      runRecord.durationMs = Date.now() - startedAt;
      runRecord.summary = (summaryOut || 'Completed inspection.').slice(0, 260);

      logEntry.status = 'ok';
      logEntry.durationMs = runRecord.durationMs;
      logEntry.resultPreview = runRecord.summary.slice(0, 200);
      logEntry.subagentRun = { ...runRecord };
      req.emit({
        type: 'tool_update',
        threadId: req.parentThread.id,
        turnId: req.parentTurnId,
        tool: { ...logEntry },
      });

      return {
        run: runRecord,
        output: `${summaryOut || 'Subagent completed with no output.'}${worktreeNote}`,
        isError: false,
      };
    } catch (err) {
      if (worktreeHandle?.isGitWorktree) {
        await cleanupWorktree(worktreeHandle);
      }
      const msg = err instanceof Error ? err.message : String(err);
      runRecord.status = 'error';
      runRecord.durationMs = Date.now() - startedAt;
      runRecord.summary = msg.slice(0, 200);
      logEntry.status = 'error';
      logEntry.durationMs = runRecord.durationMs;
      logEntry.resultPreview = msg.slice(0, 200);
      logEntry.subagentRun = { ...runRecord };
      req.emit({
        type: 'tool_update',
        threadId: req.parentThread.id,
        turnId: req.parentTurnId,
        tool: { ...logEntry },
      });
      return {
        run: runRecord,
        output: `Subagent failed: ${msg}`,
        isError: true,
      };
    }
  }
}
