import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentOrchestrator } from '../../electron/agent/orchestrator';
import { lineHash } from '../../electron/intel/hashline';
import { TreeSitterService } from '../../electron/intel/tree-sitter-service';
import { InferenceRouter } from '../../electron/inference/router';
import { OllamaClient } from '../../electron/ollama/client';
import { VramScheduler } from '../../electron/ollama/vram-scheduler';
import { SmolCodeStore } from '../../electron/store/database';
import { SecretsManager } from '../../electron/store/secrets';
import { SnapshotManager } from '../../electron/store/snapshots';
import { runCodemodeScript } from '../../electron/tools/codemode-executor';
import { buildToolListForThread } from '../../electron/tools/tool-registry';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Codemode Sandboxed TypeScript SDK', () => {
  it('strips TypeScript types, chains async SDK calls, and blocks Node globals', async () => {
    const calls: Array<{ toolName: string; args: Record<string, unknown> }> = [];
    const res = await runCodemodeScript({
      code: `
        interface Target { path: string; start: number; end: number; }
        const target: Target = { path: 'src/math.ts', start: 1, end: 5 };
        const leakCheck = {
          hasProcess: typeof process !== 'undefined',
          hasRequire: typeof require !== 'undefined',
          hasFetch: typeof fetch !== 'undefined',
        };
        const content: string = await smolcode.fs.readRange(target.path, target.start, target.end);
        const copiedMsg: string = await smolcode.fs.copyFile(target.path, 'src/math.copy.ts');
        console.log('read ok:', content);
        return { leakCheck, len: content.length, copiedMsg };
      `,
      dispatchTool: async (toolName, args) => {
        calls.push({ toolName, args });
        if (toolName === 'copy_file') {
          return { output: 'Copied src/math.ts -> src/math.copy.ts.' };
        }
        return { output: '1:ab|export const x = 1;' };
      },
    });

    expect(res.isError).toBe(false);
    expect(res.callsExecuted).toBe(2);
    expect(calls[0]).toEqual({
      toolName: 'read_range',
      args: { filePath: 'src/math.ts', startLine: 1, endLine: 5 },
    });
    expect(calls[1]).toEqual({
      toolName: 'copy_file',
      args: { fromPath: 'src/math.ts', toPath: 'src/math.copy.ts', overwrite: false },
    });
    expect(res.output).toContain('read ok: 1:ab|export const x = 1;');
    expect(res.output).toContain('"hasProcess": false');
    expect(res.output).toContain('"hasRequire": false');
    expect(res.output).toContain('"hasFetch": false');
  });

  it('scopes buildToolListForThread to execute_code when toolSystem is codemode', () => {
    const buildTools = buildToolListForThread('build', [], { toolSystem: 'codemode' });
    expect(buildTools.map((t) => t.function.name)).toEqual([
      'execute_code',
      'request_user_input',
      'finish_turn',
    ]);

    const planTools = buildToolListForThread('plan', [], {
      toolSystem: 'codemode',
      enableSubagents: true,
    });
    expect(planTools.map((t) => t.function.name)).toEqual([
      'execute_code',
      'request_user_input',
      'propose_plan',
      'finish_turn',
    ]);
  });

  it('blocks file mutations and shell commands inside codemode when readOnly is true', async () => {
    const resWrite = await runCodemodeScript({
      code: "await smolcode.fs.createFile('src/new.ts', 'export const x = 1;');",
      readOnly: true,
      dispatchTool: async () => ({ output: 'should not run' }),
    });
    expect(resWrite.isError).toBe(true);
    expect(resWrite.denied).toBe(true);
    expect(resWrite.output).toContain('Plan Mode is active');

    const resShell = await runCodemodeScript({
      code: "await smolcode.shell.run('echo hi');",
      readOnly: true,
      dispatchTool: async () => ({ output: 'should not run' }),
    });
    expect(resShell.isError).toBe(true);
    expect(resShell.denied).toBe(true);
    expect(resShell.output).toContain('Plan Mode is active');
  });

  it('runs an end-to-end cloud OpenAI + Codemode turn in AgentOrchestrator', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-codemode-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-codemode-blobs-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    const targetFile = join(dir, 'src/calc.ts');
    writeFileSync(
      targetFile,
      'export function mul(a: number, b: number) {\n  return a + b;\n}\n',
      'utf8',
    );
    const bugHash = lineHash('  return a + b;');

    let stepIdx = 0;
    const srv: Server = createServer((req, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-4.1' }] }));
        return;
      }
      if (req.url === '/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
          stepIdx += 1;
          const parsedReq = JSON.parse(body) as {
            tools?: Array<{ function: { name: string } }>;
            messages?: Array<{ role: string; content: string }>;
          };
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });

          if (stepIdx === 1) {
            expect(parsedReq.tools?.some((t) => t.function.name === 'execute_code')).toBe(true);
            const code = [
              `const slice: string = await smolcode.fs.readRange('src/calc.ts', 1, 3);`,
              `await smolcode.fs.patchHashline('src/calc.ts', [{ op: 'replace_range', startAnchor: '2:${bugHash}', endAnchor: '2:${bugHash}', content: '  return a * b;' }]);`,
              `return slice.length;`,
            ].join('\n');
            res.end(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_exec_1',
                          function: { name: 'execute_code', arguments: JSON.stringify({ code, summary: 'Read & fix mul' }) },
                        },
                      ],
                    },
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            );
            return;
          }

          if (stepIdx === 2) {
            res.end(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_finish_1',
                          function: {
                            name: 'finish_turn',
                            arguments: JSON.stringify({ summary: 'Fixed mul() in src/calc.ts via Codemode.' }),
                          },
                        },
                      ],
                    },
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            );
            return;
          }

          // Title generation
          res.end(
            `data: ${JSON.stringify({
              choices: [{ delta: { content: 'Fix mul operator' } }],
            })}\n\ndata: [DONE]\n\n`,
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const ollama = new OllamaClient('http://127.0.0.1:1');
    const router = new InferenceRouter(ollama, store, secrets);
    router.setProviderApiKey('openai', 'sk-test-123456');
    store.updateSettings({
      inferenceProvider: 'openai',
      toolSystem: 'codemode',
      cloudBaseUrls: { openai: baseUrl },
      defaultMainModel: 'gpt-4.1',
      defaultModelByProvider: { openai: 'gpt-4.1' },
    });

    const snapshots = new SnapshotManager(store, blobDir);
    const scheduler = new VramScheduler(ollama);
    const treeSitter = new TreeSitterService();
    const orchestrator = new AgentOrchestrator(
      store,
      snapshots,
      ollama,
      scheduler,
      treeSitter,
      undefined,
      router,
    );

    const emittedTools: string[] = [];
    orchestrator.subscribe((ev) => {
      if (ev.type === 'tool_update' && ev.tool.status === 'ok') {
        emittedTools.push(ev.tool.toolName);
      }
    });

    const project = store.upsertProject({ name: 'calc', rootPath: dir });
    const thread = store.createThread({
      projectId: project.id,
      title: 'New thread',
      interactionMode: 'build',
      mainModel: 'gpt-4.1',
      fastModel: 'gpt-4.1',
      effort: 'low',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      queuedPrompts: [],
      status: 'idle',
      unread: false,
      pinned: false,
      archived: false,
    });

    cleanups.push(async () => {
      orchestrator.dispose();
      store.close();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
      rmSync(blobDir, { recursive: true, force: true });
    });

    await orchestrator.runUserTurn({
      threadId: thread.id,
      content: 'Fix mul in src/calc.ts',
    });

    const updatedText = readFileSync(targetFile, 'utf8');
    expect(updatedText).toContain('return a * b;');
    expect(emittedTools).toContain('read_range');
    expect(emittedTools).toContain('patch_hashline');
    expect(emittedTools).toContain('execute_code');
    expect(emittedTools).toContain('finish_turn');
    vi.restoreAllMocks();
  });

  it('surfaces non-user abort/timeout errors instead of falsely reporting Turn stopped by user', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-ds-err-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-ds-err-blobs-'));
    const srv: Server = createServer((req, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'deepseek-chat' }] }));
        return;
      }
      if (req.url === '/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(
          `data: ${JSON.stringify({
            error: { message: 'Request aborted upstream due to capacity' },
          })}\n\n`,
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const ollama = new OllamaClient('http://127.0.0.1:1');
    const router = new InferenceRouter(ollama, store, secrets);
    router.setProviderApiKey('deepseek', 'sk-ds-test');
    store.updateSettings({
      inferenceProvider: 'deepseek',
      cloudBaseUrls: { deepseek: baseUrl },
      defaultMainModel: 'deepseek-chat',
      defaultModelByProvider: { deepseek: 'deepseek-chat' },
    });

    const snapshots = new SnapshotManager(store, blobDir);
    const scheduler = new VramScheduler(ollama);
    const treeSitter = new TreeSitterService();
    const orchestrator = new AgentOrchestrator(
      store,
      snapshots,
      ollama,
      scheduler,
      treeSitter,
      undefined,
      router,
    );

    const project = store.upsertProject({ name: 'ds-err', rootPath: dir });
    const thread = store.createThread({
      projectId: project.id,
      title: 'New thread',
      interactionMode: 'build',
      mainModel: 'deepseek-chat',
      fastModel: 'deepseek-chat',
      effort: 'low',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      queuedPrompts: [],
      status: 'idle',
      unread: false,
      pinned: false,
      archived: false,
    });

    cleanups.push(async () => {
      orchestrator.dispose();
      store.close();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
      rmSync(blobDir, { recursive: true, force: true });
    });

    await orchestrator.runUserTurn({
      threadId: thread.id,
      content: 'Analyze files',
    });

    const turns = store.listTurns(thread.id);
    const assistantTurn = turns.find((t) => t.role === 'assistant');
    expect(assistantTurn?.content).not.toBe('Turn stopped by user.');
    expect(assistantTurn?.content).toContain('Request aborted upstream due to capacity');
    expect(store.getThread(thread.id)?.status).toBe('error');
  });
});
