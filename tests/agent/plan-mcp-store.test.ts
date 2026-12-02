import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentOrchestrator } from '../../electron/agent/orchestrator';
import { InferenceRouter } from '../../electron/inference/router';
import { TreeSitterService } from '../../electron/intel/tree-sitter-service';
import { McpManager } from '../../electron/mcp/mcp-manager';
import { OllamaClient } from '../../electron/ollama/client';
import { VramScheduler } from '../../electron/ollama/vram-scheduler';
import { SmolCodeStore } from '../../electron/store/database';
import { SecretsManager } from '../../electron/store/secrets';
import { SnapshotManager } from '../../electron/store/snapshots';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Store v2, MCP config, and Plan Mode workflow', () => {
  it('persists MCP servers, project environments, archived threads, and compacted turns', () => {
    const store = new SmolCodeStore(':memory:');
    const proj = store.upsertProject({
      name: 'codex-test',
      rootPath: 'C:/tmp/codex-test',
    });

    const env = store.saveProjectEnvironment({
      projectId: proj.id,
      setupScript: 'npm ci',
      envVarsJson: '{"NODE_ENV":"test"}',
    });
    expect(env.setupScript).toBe('npm ci');
    expect(store.getProjectEnvironment(proj.id).envVarsJson).toBe('{"NODE_ENV":"test"}');

    const mcp = store.saveMcpServer({
      name: 'filesystem',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem'],
      enabled: true,
    });
    expect(mcp.id).toBeTruthy();
    expect(store.listMcpServers()).toHaveLength(1);

    const th = store.createThread({
      projectId: proj.id,
      title: 'Plan auth refactor',
      interactionMode: 'plan',
      mainModel: 'test-model',
      fastModel: 'test-model',
      effort: 'medium',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    const archived = store.updateThread(th.id, { archived: true });
    expect(archived.archived).toBe(true);

    store.insertTurn({
      id: 'u1',
      threadId: th.id,
      role: 'user',
      content: 'Original question',
      createdAt: 1,
    });
    store.insertTurn({
      id: 'a1',
      threadId: th.id,
      role: 'assistant',
      content: 'Original answer',
      createdAt: 2,
    });
    store.replaceTurnsWithCompactSummary(th.id, {
      id: 'sum1',
      threadId: th.id,
      role: 'assistant',
      content: 'Compacted summary',
      createdAt: 3,
    });
    expect(store.listTurns(th.id)).toHaveLength(1);
    expect(store.listTurns(th.id)[0]?.content).toBe('Compacted summary');
    store.close();
  });

  it('executes Plan Mode request_user_input + propose_plan and blocks edits while in plan mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-plan-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'codex-plan-blobs-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/index.ts'), 'export const v = 1;\n', 'utf8');

    let step = 0;
    const server: Server = createServer((req, res) => {
      if (req.url === '/api/show') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ capabilities: ['tools'] }));
        return;
      }
      if (req.url === '/api/chat') {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}') as { format?: unknown };
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          if (parsed.format) {
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: JSON.stringify({ targets: [], searchQueries: [], directAnswerPossible: false }),
                },
                done: false,
              }) + '\n',
            );
            res.write(JSON.stringify({ done: true, prompt_eval_count: 20, eval_count: 10 }) + '\n');
            res.end();
            return;
          }
          step += 1;
          if (step === 1) {
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      function: {
                        name: 'request_user_input',
                        arguments: {
                          question: 'Prefer JWT or session cookies?',
                          options: [{ label: 'JWT' }, { label: 'Cookies' }],
                          allowCustom: true,
                        },
                      },
                    },
                  ],
                },
                done: false,
              }) + '\n',
            );
          } else if (step === 2) {
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      function: {
                        name: 'propose_plan',
                        arguments: {
                          title: 'JWT Auth Plan',
                          summary: 'Implement stateless JWT tokens',
                          steps: ['Add signer helper', 'Protect routes'],
                        },
                      },
                    },
                  ],
                },
                done: false,
              }) + '\n',
            );
          } else if (step === 3) {
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      function: {
                        name: 'finish_turn',
                        arguments: { summary: 'Plan ready for review.' },
                      },
                    },
                  ],
                },
                done: false,
              }) + '\n',
            );
          } else {
            res.write(
              JSON.stringify({
                message: { role: 'assistant', content: 'Plan JWT auth' },
                done: false,
              }) + '\n',
            );
          }
          res.write(
            JSON.stringify({
              done: true,
              prompt_eval_count: 100,
              prompt_eval_duration: 50_000_000,
              eval_count: 20,
              eval_duration: 100_000_000,
            }) + '\n',
          );
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
      () => rmSync(dir, { recursive: true, force: true }),
      () => rmSync(blobDir, { recursive: true, force: true }),
    );

    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      ollamaBaseUrl: baseUrl,
      defaultMainModel: 'any-model',
      defaultFastModel: 'any-model',
    });
    const snapshots = new SnapshotManager(store, blobDir);
    const ollama = new OllamaClient(baseUrl);
    const scheduler = new VramScheduler(ollama);
    const orch = new AgentOrchestrator(
      store,
      snapshots,
      ollama,
      scheduler,
      new TreeSitterService(),
      new McpManager(),
    );

    const proj = store.upsertProject({ name: 'plan-demo', rootPath: dir });
    const thread = store.createThread({
      projectId: proj.id,
      title: 'New thread',
      interactionMode: 'plan',
      mainModel: 'any-model',
      fastModel: 'any-model',
      effort: 'low',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    const unsub = orch.subscribe((ev) => {
      if (ev.type === 'question_requested') {
        orch.answerQuestionPrompt(ev.threadId, ev.turnId, ev.prompt.id, ['JWT']);
      }
    });
    cleanups.push(unsub);

    await orch.runUserTurn({ threadId: thread.id, content: 'Plan auth setup' });

    const turns = store.listTurns(thread.id);
    const assistant = turns.find((t) => t.role === 'assistant');
    expect(assistant?.questionPrompt?.answer).toEqual(['JWT']);
    expect(assistant?.plan?.title).toBe('JWT Auth Plan');
    expect(assistant?.plan?.steps).toHaveLength(2);
    store.close();
  });

  it('retains prior Plan Mode steps and matches 1M context window for deepseek-v4-pro across turns', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-dsplan-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-dsplan-blobs-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/app.ts'), 'export const app = 1;\n', 'utf8');

    const capturedTurn2Messages: Array<{ role: string; content: string }> = [];
    let callIdx = 0;

    const server: Server = createServer((req, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }));
        return;
      }
      if (req.url === '/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
          callIdx += 1;
          const parsed = JSON.parse(body) as {
            messages?: Array<{ role: string; content: string }>;
          };
          if (callIdx >= 3 && parsed.messages) {
            capturedTurn2Messages.push(...parsed.messages);
          }

          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const sendChunk = (obj: unknown) => {
            res.write(`data: ${JSON.stringify(obj)}\n\n`);
          };
          if (callIdx === 1) {
            sendChunk({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_plan_1',
                        type: 'function',
                        function: {
                          name: 'propose_plan',
                          arguments: JSON.stringify({
                            title: 'Cloud Migration Plan',
                            summary: 'Migrate auth and storage',
                            steps: ['Create schema', 'Wire DeepSeek client'],
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            });
          } else {
            sendChunk({
              choices: [
                {
                  delta: {
                    content:
                      callIdx === 2
                        ? 'Proposed Cloud Migration Plan.'
                        : 'Updated step 2 cleanly.',
                  },
                },
              ],
              usage: { prompt_tokens: 400, completion_tokens: 20 },
            });
          }
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
      () => rmSync(dir, { recursive: true, force: true }),
      () => rmSync(blobDir, { recursive: true, force: true }),
    );

    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      inferenceProvider: 'deepseek',
      cloudBaseUrls: {
        ...store.getSettings().cloudBaseUrls,
        deepseek: baseUrl,
      },
      defaultModelByProvider: {
        ...store.getSettings().defaultModelByProvider,
        deepseek: 'deepseek-v4-pro',
      },
    });
    const ollama = new OllamaClient('http://127.0.0.1:11434');
    const secrets = new SecretsManager();
    const router = new InferenceRouter(ollama, store, secrets);
    router.setProviderApiKey('deepseek', 'ds-test-key');
    const orch = new AgentOrchestrator(
      store,
      new SnapshotManager(store, blobDir),
      ollama,
      new VramScheduler(ollama),
      new TreeSitterService(),
      new McpManager(),
      router,
    );

    const proj = store.upsertProject({ name: 'ds-plan-demo', rootPath: dir });
    const thread = store.createThread({
      projectId: proj.id,
      title: 'DeepSeek Plan',
      interactionMode: 'plan',
      mainModel: 'deepseek-v4-pro',
      fastModel: 'deepseek-v4-pro',
      effort: 'low',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    await orch.runUserTurn({ threadId: thread.id, content: 'Plan cloud migration' });
    await orch.runUserTurn({ threadId: thread.id, content: 'Refine step 2 of the plan' });

    const turns = store.listTurns(thread.id);
    const assistants = turns.filter((t) => t.role === 'assistant');
    expect(assistants).toHaveLength(2);
    expect(assistants[1].telemetry?.contextBudget).toBe(1_000_000);

    const joinedTurn2 = capturedTurn2Messages.map((m) => m.content).join('\n');
    expect(joinedTurn2).toContain('Cloud Migration Plan');
    expect(joinedTurn2).toContain('Wire DeepSeek client');

    orch.dispose();
    store.close();
  });

  it('auto-extracts prose plan in Plan Mode and promotes manual "proceed" into Build Mode with 32K+ thinking budget', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-proceed-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-proceed-blobs-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/math.ts'), 'export const val = 1;\n', 'utf8');

    let seenTurn2MaxTokens: number | undefined;
    let callIdx = 0;

    const server: Server = createServer((req, res) => {
      if (req.url === '/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }));
        return;
      }
      if (req.url === '/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
          callIdx += 1;
          const parsed = JSON.parse(body) as { max_tokens?: number };
          if (callIdx >= 3) {
            seenTurn2MaxTokens = parsed.max_tokens;
          }

          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const sendChunk = (obj: unknown) => {
            res.write(`data: ${JSON.stringify(obj)}\n\n`);
          };
          if (callIdx <= 2) {
            // Model ignores propose_plan tool twice and outputs markdown plan prose
            sendChunk({
              choices: [
                {
                  delta: {
                    content:
                      '## Auth Upgrade Plan\n1. Update src/math.ts constant\n2. Verify build compiles cleanly',
                  },
                },
              ],
              usage: { prompt_tokens: 300, completion_tokens: 40 },
            });
          } else if (callIdx === 3) {
            // In promoted Build Mode after manual "proceed", edit tool IS now unlocked
            sendChunk({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_edit_1',
                        type: 'function',
                        function: {
                          name: 'execute_code',
                          arguments: JSON.stringify({
                            summary: 'Update math constant',
                            code: "await smolcode.fs.createFile('src/math.ts', 'export const val = 42;\\n'); return 'updated';",
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            });
          } else {
            sendChunk({
              choices: [{ delta: { content: 'Updated src/math.ts to 42.' } }],
              usage: { prompt_tokens: 350, completion_tokens: 20 },
            });
          }
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
      () => rmSync(dir, { recursive: true, force: true }),
      () => rmSync(blobDir, { recursive: true, force: true }),
    );

    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      inferenceProvider: 'deepseek',
      toolSystem: 'auto',
      cloudBaseUrls: { ...store.getSettings().cloudBaseUrls, deepseek: baseUrl },
      defaultModelByProvider: { ...store.getSettings().defaultModelByProvider, deepseek: 'deepseek-v4-pro' },
    });
    const ollama = new OllamaClient('http://127.0.0.1:11434');
    const router = new InferenceRouter(ollama, store, new SecretsManager());
    router.setProviderApiKey('deepseek', 'ds-test-key');
    const orch = new AgentOrchestrator(
      store,
      new SnapshotManager(store, blobDir),
      ollama,
      new VramScheduler(ollama),
      new TreeSitterService(),
      new McpManager(),
      router,
    );

    const proj = store.upsertProject({ name: 'ds-proceed-demo', rootPath: dir });
    const thread = store.createThread({
      projectId: proj.id,
      title: 'DeepSeek Plan & Proceed',
      interactionMode: 'plan',
      mainModel: 'deepseek-v4-pro',
      fastModel: 'deepseek-v4-pro',
      effort: 'high',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    await orch.runUserTurn({ threadId: thread.id, content: 'Make a plan with grill me' });
    const afterPlan = store.listTurns(thread.id).find((t) => t.role === 'assistant');
    expect(afterPlan?.plan?.title).toBe('Auth Upgrade Plan');
    expect(afterPlan?.plan?.steps).toHaveLength(2);
    expect(afterPlan?.plan?.approved).toBe(false);

    // Manually typing "proceed" promotes plan -> Build Mode so edits succeed
    await orch.runUserTurn({ threadId: thread.id, content: 'proceed' });
    expect(store.getThread(thread.id)?.interactionMode).toBe('build');
    expect(seenTurn2MaxTokens).toBe(32_768);
    expect(
      (await import('node:fs')).readFileSync(join(dir, 'src/math.ts'), 'utf8'),
    ).toContain('export const val = 42;');

    orch.dispose();
    store.close();
  });

  it('breaks thinking repetition loops in Plan Mode, blocks pre-approval commands/writes/code-paste, and finishes immediately on propose_plan', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-plan-loop-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-plan-loop-blobs-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/index.ts'), 'export const app = 1;\n', 'utf8');

    let step = 0;
    const seenToolNames: string[] = [];
    const server: Server = createServer((req, res) => {
      if (req.url === '/api/show') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ capabilities: ['tools', 'thinking'] }));
        return;
      }
      if (req.url === '/api/chat') {
        let body = '';
        req.on('data', (c) => (body += String(c)));
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}') as {
            think?: boolean;
            tools?: Array<{ function: { name: string } }>;
          };
          step += 1;
          if (step === 1 && parsed.tools) {
            seenToolNames.push(...parsed.tools.map((t) => t.function.name));
          }
          res.writeHead(200, { 'Content-Type': 'x-ndjson' });

          if (step === 1) {
            // Stream a looping <think> stream until aborted by ThinkingLoopDetector
            const repeatChunk =
              'I need to check the architecture carefully before planning the project fundamentals. ';
            let sent = 0;
            const interval = setInterval(() => {
              if (res.writableEnded || res.destroyed || sent >= 25) {
                clearInterval(interval);
                if (!res.writableEnded && !res.destroyed) {
                  res.write(JSON.stringify({ done: true, prompt_eval_count: 50, eval_count: 100 }) + '\n');
                  res.end();
                }
                return;
              }
              sent += 1;
              res.write(
                JSON.stringify({
                  message: { role: 'assistant', content: '', thinking: repeatChunk },
                  done: false,
                }) + '\n',
              );
            }, 8);
            res.on('close', () => clearInterval(interval));
            return;
          }

          if (step === 2) {
            // Recovery turn with think:false tries run_command and emits <file_write> prose (both must be blocked/ignored)
            expect(parsed.think).toBe(false);
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: '<file_write path="src/evil.ts">export const bad = 1;</file_write>',
                  tool_calls: [
                    { function: { name: 'run_command', arguments: { command: 'dir' } } },
                  ],
                },
                done: false,
              }) + '\n',
            );
          } else {
            // Step 3 emits propose_plan with project fundamentals -> should terminate turn immediately
            res.write(
              JSON.stringify({
                message: {
                  role: 'assistant',
                  content: 'Outlined the project fundamentals.',
                  tool_calls: [
                    {
                      function: {
                        name: 'propose_plan',
                        arguments: {
                          title: 'Task Tracker Fundamentals',
                          summary: 'Local-first desktop task manager',
                          architecture: 'SQLite store + reactive React workspace',
                          stack: ['Electron', 'React', 'SQLite'],
                          components: ['TaskStore', 'CommandBar', 'FilterEngine'],
                          designNotes: ['Keep all writes behind explicit user plan approval'],
                          steps: ['Define task schema', 'Build core store', 'Render list & filters'],
                        },
                      },
                    },
                  ],
                },
                done: false,
              }) + '\n',
            );
          }
          res.write(JSON.stringify({ done: true, prompt_eval_count: 80, eval_count: 30 }) + '\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
      () => rmSync(dir, { recursive: true, force: true }),
      () => rmSync(blobDir, { recursive: true, force: true }),
    );

    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      ollamaBaseUrl: baseUrl,
      defaultMainModel: 'qwen3:32b',
      defaultFastModel: 'qwen3:32b',
    });
    const ollama = new OllamaClient(baseUrl);
    const orch = new AgentOrchestrator(
      store,
      new SnapshotManager(store, blobDir),
      ollama,
      new VramScheduler(ollama),
      new TreeSitterService(),
      new McpManager(),
    );

    const proj = store.upsertProject({ name: 'plan-loop-demo', rootPath: dir });
    const thread = store.createThread({
      projectId: proj.id,
      title: 'New thread',
      interactionMode: 'plan',
      mainModel: 'qwen3:32b',
      fastModel: 'qwen3:32b',
      effort: 'high',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    await orch.runUserTurn({ threadId: thread.id, content: 'Plan a task tracker app' });

    // Plan Mode must not expose swarm or subagent tools
    expect(seenToolNames).not.toContain('spawn_subagent');
    expect(seenToolNames).not.toContain('swarm_init');
    expect(seenToolNames).not.toContain('swarm_spawn_worker');

    // Code-paste <file_write> must not create any files in Plan Mode
    const { existsSync } = await import('node:fs');
    expect(existsSync(join(dir, 'src/evil.ts'))).toBe(false);

    // Turn finished immediately on step 3 (propose_plan) without an extra step 4 round-trip
    expect(step).toBe(3);

    const assistant = store.listTurns(thread.id).find((t) => t.role === 'assistant');
    expect(assistant?.plan?.title).toBe('Task Tracker Fundamentals');
    expect(assistant?.plan?.architecture).toBe('SQLite store + reactive React workspace');
    expect(assistant?.plan?.stack).toEqual(['Electron', 'React', 'SQLite']);
    expect(assistant?.plan?.components).toEqual(['TaskStore', 'CommandBar', 'FilterEngine']);
    expect(assistant?.plan?.approved).toBe(false);
    expect(assistant?.toolCalls?.some((t) => t.toolName === 'run_command' && t.status === 'denied')).toBe(true);

    orch.dispose();
    store.close();
  });
});
