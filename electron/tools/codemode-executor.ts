import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import type { InteractionMode, McpServerConfig } from '../../src/shared/types';
import type { OllamaToolDef } from '../ollama/client';

export const EXECUTE_CODE_TOOL: OllamaToolDef = {
  type: 'function',
  function: {
    name: 'execute_code',
    description:
      'Execute an async TypeScript/JavaScript snippet in a sandboxed runtime with the global `smolcode` SDK to batch file reads, searches, edits, shell commands, and MCP calls in a single turn.',
    parameters: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description:
            'Async TypeScript or JavaScript body (top-level `await` supported). Use `console.log(...)` or `return` to emit concise results back.',
        },
        summary: {
          type: 'string',
          description: 'Optional short 3-8 word label describing what this script does.',
        },
      },
      required: ['code'],
    },
  },
};

export function buildCodemodeSdkPromptGuide(params: {
  interactionMode: InteractionMode;
  mcpServers?: McpServerConfig[];
  webLookupEnabled?: boolean;
  hasActivePlan?: boolean;
}): string {
  const isPlan = params.interactionMode === 'plan';
  const mcpLines: string[] = [];
  for (const srv of params.mcpServers ?? []) {
    if (!srv.enabled || !srv.tools?.length) continue;
    const safeSrv = srv.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    for (const t of srv.tools.slice(0, 12)) {
      const safeTool = t.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      mcpLines.push(`// mcp__${safeSrv}__${safeTool}: ${(t.description || t.name).slice(0, 90)}`);
    }
  }

  return [
    `## Codemode TypeScript SDK (\`execute_code\`)`,
    `Instead of calling granular file/search/edit tools one by one, write async TypeScript/JavaScript inside \`execute_code({ code, summary })\` using the global \`smolcode\` SDK.`,
    `Top-level \`await\` and \`return\` are supported. Always \`console.log\` or \`return\` only the concise facts you need.`,
    `\`\`\`ts`,
    `declare const smolcode: {`,
    `  fs: {`,
    `    listDir(dirPath?: string, maxDepth?: number): Promise<string>;`,
    `    findFiles(pattern: string, pathPrefix?: string): Promise<string>;`,
    `    repoSearch(query: string, pathPrefix?: string): Promise<string>;`,
    `    readRange(filePath: string, startLine: number, endLine: number): Promise<string>;`,
    `    readSymbol(filePath: string, symbolName: string): Promise<string>;`,
    `    batchRead(requests: Array<{ filePath: string; symbolName?: string; startLine?: number; endLine?: number }>): Promise<string[]>;`,
    ...(isPlan
      ? []
      : [
          `    patchHashline(filePath: string, edits: Array<{ op: 'replace_range' | 'insert_after' | 'insert_before' | 'delete_range'; startAnchor: string; endAnchor?: string; content?: string }>): Promise<string>;`,
          `    patchFile(filePath: string, oldText: string, newText: string): Promise<string>;`,
          `    createFile(filePath: string, content: string): Promise<string>;`,
          `    deleteFile(filePath: string): Promise<string>;`,
          `    moveFile(fromPath: string, toPath: string, overwrite?: boolean): Promise<string>;`,
          `    copyFile(fromPath: string, toPath: string, overwrite?: boolean): Promise<string>;`,
        ]),
    `  };`,
    `  intel: {`,
    `    getCallers(symbolName: string): Promise<string>;`,
    `    diagnostics(filePaths: string[]): Promise<string>;`,
    `  };`,
    ...(isPlan
      ? []
      : [
          `  agent: {`,
          `    spawn(role: 'scout' | 'verifier', task: string): Promise<string>;`,
          `  };`,
          `  swarm: {`,
          `    init(input: { title?: string; goalTitle: string; goalLine: string; threads?: Array<{ id: string; title: string; goal: string; workerNames: string[] }> }): Promise<string>;`,
          `    spawn(input: { name: string; role: 'scout' | 'researcher' | 'coder' | 'verifier' | 'reviewer'; brief: string; workspace?: 'worktree' | 'shared'; threadGroupId?: string; tasks?: string[]; wait?: boolean }): Promise<string>;`,
          `    post(to: string, content: string, kind?: 'brief' | 'update' | 'question' | 'blocker' | 'result'): Promise<string>;`,
          `    wait(workerNames?: string[]): Promise<string>;`,
          `    status(): Promise<string>;`,
          `    kill(worker: string): Promise<string>;`,
          `  };`,
        ]),
    ...(isPlan
      ? []
      : [
          `  shell: {`,
          `    run(command: string): Promise<{ exitCode: number; output: string }>;`,
          `  };`,
        ]),
    ...(params.webLookupEnabled !== false
      ? [`  web: { lookup(input: { url?: string; query?: string }): Promise<string> };`]
      : []),
    `  skills: {`,
    `    read(name: string, referencePath?: string): Promise<string>;`,
    ...(isPlan
      ? []
      : [
          `    save(input: { name: string; description: string; content: string; scope?: 'repo' | 'global'; tags?: string[] }): Promise<string>;`,
        ]),
    `  };`,
    ...(params.hasActivePlan
      ? [`  plan: { updateStep(stepId: string, status: 'pending' | 'in_progress' | 'done'): Promise<string> };`]
      : []),
    `  mcp: { call(toolName: string, args?: Record<string, unknown>): Promise<string> };`,
    `};`,
    ...(mcpLines.length > 0 ? mcpLines : []),
    `\`\`\``,
  ].join('\n');
}

export interface CodemodeDispatchResult {
  output: string;
  isError?: boolean;
  denied?: boolean;
  isCommandOutput?: boolean;
  exitCode?: number;
}

export interface RunCodemodeScriptParams {
  code: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  readOnly?: boolean;
  dispatchTool: (
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<CodemodeDispatchResult>;
}

export interface RunCodemodeScriptResult {
  output: string;
  isError: boolean;
  denied?: boolean;
  callsExecuted: number;
}

function formatSandboxValue(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === undefined) return '';
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export async function runCodemodeScript(
  params: RunCodemodeScriptParams,
): Promise<RunCodemodeScriptResult> {
  const rawCode = params.code ?? '';
  if (!rawCode.trim()) {
    return {
      output: 'Codemode error: empty `code` argument.',
      isError: true,
      callsExecuted: 0,
    };
  }

  const wrappedTs = `(async () => {\n${rawCode}\n})()`;
  let wrappedSource: string;
  try {
    wrappedSource = stripTypeScriptTypes(wrappedTs, { mode: 'strip' });
  } catch (err) {
    return {
      output: `Codemode TypeScript syntax error: ${err instanceof Error ? err.message : String(err)}`,
      isError: true,
      callsExecuted: 0,
    };
  }

  const logs: string[] = [];
  let totalLogChars = 0;
  const pushLog = (level: 'log' | 'warn' | 'error', args: unknown[]) => {
    const line = args.map((a) => (typeof a === 'string' ? a : formatSandboxValue(a))).join(' ');
    const prefix = level === 'log' ? '' : `[${level}] `;
    const entry = `${prefix}${line}`;
    if (totalLogChars < 16_000) {
      logs.push(entry);
      totalLogChars += entry.length;
    }
  };

  let callsExecuted = 0;
  let wasDenied = false;

  const PLAN_BLOCKED_SDK_TOOLS = new Set([
    'patch_hashline',
    'patch_file',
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
  ]);

  const invoke = async (
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<CodemodeDispatchResult> => {
    if (params.signal?.aborted) {
      throw new Error('Execution aborted by user.');
    }
    if (params.readOnly && PLAN_BLOCKED_SDK_TOOLS.has(toolName)) {
      wasDenied = true;
      throw new Error(
        `Plan Mode is active (read-only). "${toolName}" is blocked until you accept the plan.`,
      );
    }
    callsExecuted += 1;
    const res = await params.dispatchTool(toolName, args);
    if (res.denied) {
      wasDenied = true;
      throw new Error(res.output || `Tool "${toolName}" was denied.`);
    }
    if (res.isError && !res.isCommandOutput) {
      throw new Error(res.output || `Tool "${toolName}" failed.`);
    }
    return res;
  };

  const smolcodeSdk = Object.freeze({
    fs: Object.freeze({
      listDir: async (dirPath = '.', maxDepth = 2) =>
        (await invoke('list_dir', { dirPath, maxDepth })).output,
      findFiles: async (pattern: string, pathPrefix?: string) =>
        (await invoke('find_files', { pattern, ...(pathPrefix ? { pathPrefix } : {}) })).output,
      repoSearch: async (query: string, pathPrefix?: string) =>
        (await invoke('repo_search', { query, ...(pathPrefix ? { pathPrefix } : {}) })).output,
      readRange: async (filePath: string, startLine: number, endLine: number) =>
        (await invoke('read_range', { filePath, startLine, endLine })).output,
      readSymbol: async (filePath: string, symbolName: string) =>
        (await invoke('read_symbol', { filePath, symbolName })).output,
      batchRead: async (
        requests: Array<{
          filePath: string;
          symbolName?: string;
          startLine?: number;
          endLine?: number;
        }>,
      ) =>
        Promise.all(
          requests.slice(0, 12).map(async (r) =>
            r.symbolName
              ? (await invoke('read_symbol', { filePath: r.filePath, symbolName: r.symbolName }))
                  .output
              : (
                  await invoke('read_range', {
                    filePath: r.filePath,
                    startLine: r.startLine ?? 1,
                    endLine: r.endLine ?? (r.startLine ?? 1) + 80,
                  })
                ).output,
          ),
        ),
      patchHashline: async (
        filePath: string,
        edits: Array<Record<string, unknown>>,
      ) => (await invoke('patch_hashline', { filePath, edits })).output,
      patchFile: async (filePath: string, oldText: string, newText: string) =>
        (await invoke('patch_file', { filePath, oldText, newText })).output,
      createFile: async (filePath: string, content: string) =>
        (await invoke('create_file', { filePath, content })).output,
      deleteFile: async (filePath: string) =>
        (await invoke('delete_file', { filePath })).output,
      moveFile: async (fromPath: string, toPath: string, overwrite = false) =>
        (await invoke('move_file', { fromPath, toPath, overwrite })).output,
      copyFile: async (fromPath: string, toPath: string, overwrite = false) =>
        (await invoke('copy_file', { fromPath, toPath, overwrite })).output,
    }),
    shell: Object.freeze({
      run: async (command: string) => {
        const res = await invoke('run_command', { command });
        return {
          exitCode: res.exitCode ?? (res.isError ? 1 : 0),
          output: res.output,
        };
      },
    }),
    web: Object.freeze({
      lookup: async (input: { url?: string; query?: string }) =>
        (await invoke('web_lookup', input as Record<string, unknown>)).output,
    }),
    skills: Object.freeze({
      read: async (name: string, referencePath?: string) =>
        (
          await invoke('read_skill', {
            name,
            ...(referencePath ? { referencePath } : {}),
          })
        ).output,
      save: async (input: Record<string, unknown>) =>
        (await invoke('save_skill', input)).output,
    }),
    plan: Object.freeze({
      updateStep: async (stepId: string, status: 'pending' | 'in_progress' | 'done') =>
        (await invoke('update_plan_step', { stepId, status })).output,
    }),
    mcp: Object.freeze({
      call: async (toolName: string, args: Record<string, unknown> = {}) =>
        (await invoke(toolName, args)).output,
    }),
    intel: Object.freeze({
      getCallers: async (symbolName: string) =>
        (await invoke('get_callers', { symbolName })).output,
      diagnostics: async (filePaths: string[]) =>
        (await invoke('check_diagnostics', { filePaths })).output,
    }),
    agent: Object.freeze({
      spawn: async (role: 'scout' | 'verifier', task: string) =>
        (await invoke('spawn_subagent', { role, task })).output,
    }),
    swarm: Object.freeze({
      init: async (input: Record<string, unknown>) =>
        (await invoke('swarm_init', input)).output,
      spawn: async (input: Record<string, unknown>) =>
        (await invoke('swarm_spawn_worker', input)).output,
      post: async (to: string, content: string, kind = 'update') =>
        (await invoke('swarm_post_message', { to, content, kind })).output,
      wait: async (workerNames?: string[]) =>
        (await invoke('swarm_wait', workerNames ? { workerNames } : {})).output,
      status: async () => (await invoke('swarm_status', {})).output,
      kill: async (worker: string) =>
        (await invoke('swarm_kill_worker', { worker })).output,
    }),
  });

  const sandboxConsole = Object.freeze({
    log: (...args: unknown[]) => pushLog('log', args),
    info: (...args: unknown[]) => pushLog('log', args),
    warn: (...args: unknown[]) => pushLog('warn', args),
    error: (...args: unknown[]) => pushLog('error', args),
  });

  const sandboxGlobals: Record<string, unknown> = {
    smolcode: smolcodeSdk,
    console: sandboxConsole,
    JSON,
    Math,
    Date,
    RegExp,
    Promise,
    Array,
    Object,
    Map,
    Set,
    URL,
    URLSearchParams,
    Error,
    TypeError,
    RangeError,
    Number,
    String,
    Boolean,
  };

  const context = vm.createContext(sandboxGlobals, {
    codeGeneration: { strings: false, wasm: false },
  });

  const timeoutMs = params.timeoutMs ?? 45_000;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  try {
    const script = new vm.Script(wrappedSource, {
      filename: 'codemode-script.js',
    });
    const execPromise = Promise.resolve(
      script.runInContext(context, { timeout: Math.min(10_000, timeoutMs) }),
    );

    const racePromise = new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Codemode script timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      if (params.signal) {
        if (params.signal.aborted) {
          reject(new Error('Codemode execution aborted.'));
          return;
        }
        onAbort = () => reject(new Error('Codemode execution aborted.'));
        params.signal.addEventListener('abort', onAbort, { once: true });
      }
      execPromise.then(resolve, reject);
    });

    const returnValue = await racePromise;
    const parts: string[] = [];
    if (logs.length > 0) {
      parts.push(`Logs:\n${logs.join('\n')}`);
    }
    if (returnValue !== undefined) {
      parts.push(`Return:\n${formatSandboxValue(returnValue).slice(0, 12_000)}`);
    }
    if (parts.length === 0) {
      parts.push(`Executed cleanly (${callsExecuted} SDK call${callsExecuted === 1 ? '' : 's'}).`);
    }
    return {
      output: parts.join('\n\n'),
      isError: false,
      callsExecuted,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const partialLogs = logs.length > 0 ? `\n\nLogs before error:\n${logs.join('\n')}` : '';
    return {
      output: `Codemode error: ${errMsg}${partialLogs}`,
      isError: true,
      denied: wasDenied,
      callsExecuted,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort && params.signal) {
      params.signal.removeEventListener('abort', onAbort);
    }
  }
}
