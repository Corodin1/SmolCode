import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentOrchestrator } from '../../electron/agent/orchestrator';
import { RepoIndexer } from '../../electron/intel/repo-indexer';
import { TreeSitterService } from '../../electron/intel/tree-sitter-service';
import { InferenceRouter } from '../../electron/inference/router';
import { OllamaClient } from '../../electron/ollama/client';
import { VramScheduler } from '../../electron/ollama/vram-scheduler';
import { SmolCodeStore } from '../../electron/store/database';
import { SecretsManager } from '../../electron/store/secrets';
import { SnapshotManager } from '../../electron/store/snapshots';
import { discoverSkills } from '../../electron/tools/agents-skills';
import type { AgentStreamEvent, SwarmSession } from '../../src/shared/types';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Antigravity Swarm engine & built-in /swarm skill', () => {
  it('discovers the built-in swarm skill with full Antigravity coordination protocol', () => {
    const skills = discoverSkills();
    const swarm = skills.find((s) => s.name === 'swarm');
    expect(swarm).toBeDefined();
    expect(swarm?.scope).toBe('builtin');
    expect(swarm?.content).toContain('swarm_init');
    expect(swarm?.content).toContain('swarm_spawn_worker');
    expect(swarm?.content).toContain('swarm_post_message');
    expect(swarm?.content).toContain('swarm_wait');
  });

  it('orchestrates swarm_init, sharded swarm_spawn_worker, board messages, wait, and SQLite v7 persistence', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-swarm-'));
    const blobDir = mkdtempSync(join(tmpdir(), 'smolcode-swarm-blobs-'));
    writeFileSync(join(dir, 'index.ts'), 'export const app = "smolcode";\n', 'utf8');

    let coordinatorStep = 0;
    let workerCallCount = 0;
    const workerModelsSeen: string[] = [];
    const workerSystemPrompts: string[] = [];
    const server: Server = createServer((req, res) => {
      if (req.url === '/api/show') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ capabilities: ['tools'] }));
        return;
      }
      if (req.url === '/api/chat') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.from(c)));
        req.on('end', () => {
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          const reqJson = JSON.parse(bodyStr) as {
            model: string;
            messages: Array<{ role: string; content: string }>;
          };
          const sys = reqJson.messages[0]?.content ?? '';
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });

          if (sys.includes('Swarm Worker')) {
            workerCallCount += 1;
            workerModelsSeen.push(reqJson.model);
            workerSystemPrompts.push(sys);
            if (workerCallCount % 2 === 1) {
              res.write(
                JSON.stringify({
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        function: {
                          name: 'swarm_post_message',
                          arguments: {
                            to: '@coordinator',
                            kind: 'update',
                            content: 'Inspecting index.ts right now.',
                          },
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
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        function: {
                          name: 'finish_worker',
                          arguments: { summary: 'Verified index.ts exports app="smolcode".' },
                        },
                      },
                    ],
                  },
                  done: false,
                }) + '\n',
              );
            }
          } else {
            coordinatorStep += 1;
            if (coordinatorStep === 1) {
              res.write(
                JSON.stringify({
                  message: {
                    role: 'assistant',
                    content: 'Launching swarm.',
                    tool_calls: [
                      {
                        function: {
                          name: 'swarm_init',
                          arguments: {
                            title: 'Audit Repo Swarm',
                            goalTitle: 'Audit index.ts across workers',
                            goalLine: 'Inspect exports and verify correctness.',
                            threads: [
                              {
                                id: 't-audit',
                                title: 'Codebase Audit',
                                goal: 'Verify module exports',
                                workerNames: ['auditor-1', 'auditor-2'],
                              },
                            ],
                          },
                        },
                      },
                      {
                        function: {
                          name: 'swarm_spawn_worker',
                          arguments: {
                            name: 'auditor',
                            role: 'scout',
                            brief: 'Check index.ts.',
                            workspace: 'shared',
                            threadGroupId: 't-audit',
                            tasks: ['Check exports', 'Check types'],
                          },
                        },
                      },
                    ],
                  },
                  done: false,
                }) + '\n',
              );
            } else if (coordinatorStep === 2) {
              res.write(
                JSON.stringify({
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [{ function: { name: 'swarm_wait', arguments: {} } }],
                  },
                  done: false,
                }) + '\n',
              );
            } else {
              res.write(
                JSON.stringify({
                  message: {
                    role: 'assistant',
                    content: 'Swarm finished cleanly.',
                    tool_calls: [
                      {
                        function: {
                          name: 'finish_turn',
                          arguments: { summary: 'All swarm workers verified index.ts.' },
                        },
                      },
                    ],
                  },
                  done: false,
                }) + '\n',
              );
            }
          }

          res.write(
            JSON.stringify({
              done: true,
              prompt_eval_count: 50,
              prompt_eval_duration: 5_000_000,
              eval_count: 20,
              eval_duration: 10_000_000,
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
      () => new Promise<void>((resolve) => server.close(() => resolve())),
      () => rmSync(dir, { recursive: true, force: true }),
      () => rmSync(blobDir, { recursive: true, force: true }),
    );

    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      ollamaBaseUrl: baseUrl,
      defaultMainModel: 'qwen3.5:14b',
      defaultFastModel: 'qwen3:1.7b',
      adaptiveNumCtx: false,
    });
    const ollama = new OllamaClient(baseUrl);
    const orch = new AgentOrchestrator(
      store,
      new SnapshotManager(store, blobDir),
      ollama,
      new VramScheduler(ollama),
      new TreeSitterService(),
      undefined,
      new InferenceRouter(ollama, store, new SecretsManager()),
    );

    const proj = store.upsertProject({ name: 'swarm-proj', rootPath: dir });
    const thread = store.createThread({
      projectId: proj.id,
      title: 'Swarm Test',
      interactionMode: 'build',
      mainModel: 'qwen3.5:14b',
      fastModel: 'qwen3:1.7b',
      effort: 'high',
      approvalPolicy: 'auto',
      draftText: '',
      draftChips: [],
      status: 'idle',
      unread: false,
      pinned: false,
    });

    const swarmEvents: AgentStreamEvent[] = [];
    const unsub = orch.subscribe((ev) => {
      if (
        ev.type === 'swarm_updated' ||
        ev.type === 'swarm_message' ||
        ev.type === 'swarm_worker_updated'
      ) {
        swarmEvents.push(ev);
      }
    });

    await orch.runUserTurn({ threadId: thread.id, content: '/swarm Audit index.ts in parallel' });
    unsub();

    const turns = store.listTurns(thread.id);
    const assistant = turns[turns.length - 1];
    expect(assistant.content).toContain('All swarm workers verified index.ts');
    const persistedSwarm = assistant.swarm as SwarmSession;
    expect(persistedSwarm).toBeDefined();
    expect(persistedSwarm.title).toBe('Audit Repo Swarm');
    expect(persistedSwarm.status).toBe('completed');
    expect(persistedSwarm.workers.map((w) => w.name)).toEqual(['auditor-1', 'auditor-2']);
    expect(persistedSwarm.workers.every((w) => w.status === 'done')).toBe(true);
    expect(persistedSwarm.workers.every((w) => w.model === 'qwen3.5:14b')).toBe(true);
    expect(workerModelsSeen.every((m) => m === 'qwen3.5:14b')).toBe(true);
    expect(workerSystemPrompts.some((s) => s.includes('## Repo Skeleton') && s.includes('index.ts'))).toBe(true);
    expect(persistedSwarm.messages.some((m) => m.kind === 'brief')).toBe(true);
    expect(persistedSwarm.messages.some((m) => m.kind === 'result')).toBe(true);
    expect(swarmEvents.some((e) => e.type === 'swarm_updated')).toBe(true);
    expect(swarmEvents.some((e) => e.type === 'swarm_message')).toBe(true);
    expect(swarmEvents.some((e) => e.type === 'swarm_worker_updated')).toBe(true);

    // Unused imports check helper
    expect(RepoIndexer).toBeDefined();
    orch.dispose();
    store.close();
  });
});
