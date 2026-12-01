import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudClient, inferCloudContextLength } from '../../electron/inference/cloud-client';
import { LocalOpenAiClient } from '../../electron/inference/local-openai-client';
import { estimateRequestCostUsd, isLocalProvider } from '../../electron/inference/pricing';
import { InferenceRouter } from '../../electron/inference/router';
import { OllamaClient } from '../../electron/ollama/client';
import { VramScheduler } from '../../electron/ollama/vram-scheduler';
import { SmolCodeStore } from '../../electron/store/database';
import { SecretsManager } from '../../electron/store/secrets';
import { resolveEffectiveToolSystem } from '../../electron/tools/adaptive-tool-policy';

const servers: Server[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
});

async function startMockServer(
  handler: (
    url: string,
    method: string,
    headers: Record<string, string | string[] | undefined>,
    body: string,
  ) => { status: number; headers?: Record<string, string>; body: string },
): Promise<string> {
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const result = handler(req.url ?? '/', req.method ?? 'GET', req.headers, bodyStr);
      res.writeHead(result.status, result.headers ?? { 'Content-Type': 'application/json' });
      res.end(result.body);
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  servers.push(srv);
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
  return `http://127.0.0.1:${addr.port}`;
}

describe('Hybrid Router, Anthropic Cache, LocalOpenAI & Adaptive Policy', () => {
  it('sends Anthropic cache_control breakpoints and extracts cache_read_input_tokens telemetry', async () => {
    const client = new CloudClient();
    let seenHeaders: Record<string, string | string[] | undefined> = {};
    let seenPayload: Record<string, unknown> = {};

    const base = await startMockServer((url, _method, headers, rawBody) => {
      seenHeaders = headers;
      seenPayload = JSON.parse(rawBody) as Record<string, unknown>;
      expect(url).toBe('/messages');

      const sse = [
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: {
            usage: {
              input_tokens: 180,
              cache_creation_input_tokens: 400,
              cache_read_input_tokens: 1200,
            },
          },
        })}`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: '' },
        })}`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: 'Inspecting imports.' },
        })}`,
        `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'text', text: '' },
        })}`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'text_delta', text: 'Cache hit verified.' },
        })}`,
        `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 1 })}`,
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          usage: { output_tokens: 24 },
        })}`,
        `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}`,
      ].join('\n\n') + '\n\n';

      return { status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: sse };
    });

    const resp = await client.chatStream(
      'anthropic',
      'sk-ant-test',
      {
        model: 'claude-sonnet-4-5',
        messages: [
          { role: 'system', content: 'Zone A system instructions', cacheControl: 'ephemeral' },
          { role: 'user', content: 'Check cache' },
        ],
        options: { num_ctx: 200000, temperature: 0.2 },
      },
      { baseUrl: base, effort: 'high' },
    );

    expect(seenHeaders['x-api-key']).toBe('sk-ant-test');
    expect(Array.isArray(seenPayload.system)).toBe(true);
    const sysBlocks = seenPayload.system as Array<{ cache_control?: { type: string } }>;
    expect(sysBlocks[0].cache_control?.type).toBe('ephemeral');
    expect(resp.thinking).toContain('Inspecting imports');
    expect(resp.content).toContain('Cache hit verified');
    expect(resp.cacheStats?.cachedInputTokens).toBe(1200);
    expect(resp.cacheStats?.cacheWriteTokens).toBe(400);
    expect(resp.cacheStats?.uncachedInputTokens).toBe(180);
    expect(resp.cacheStats?.cacheSource).toBe('provider-reported');
  });

  it('streams llama.cpp LocalOpenAiClient with cache_prompt, id_slot, n_keep, and timings.cache_n', async () => {
    const localClient = new LocalOpenAiClient();
    let seenReq: Record<string, unknown> = {};

    const base = await startMockServer((url, _method, _headers, rawBody) => {
      if (url === '/v1/models') {
        return {
          status: 200,
          body: JSON.stringify({ data: [{ id: 'qwen3.5-9b-q4_k_m' }] }),
        };
      }
      expect(url).toBe('/v1/chat/completions');
      seenReq = JSON.parse(rawBody) as Record<string, unknown>;
      const sse = [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: 'Slot pinned response.' } }],
        })}`,
        `data: ${JSON.stringify({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 900, completion_tokens: 18 },
          timings: {
            cache_n: 720,
            prompt_n: 180,
            prompt_ms: 45,
            predicted_n: 18,
            predicted_ms: 120,
          },
        })}`,
        'data: [DONE]',
      ].join('\n\n') + '\n\n';
      return { status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: sse };
    });

    const models = await localClient.listModels('llamacpp', `${base}/v1`);
    expect(models[0].name).toBe('qwen3.5-9b-q4_k_m');

    const res = await localClient.chatStream(
      'llamacpp',
      {
        model: 'qwen3.5-9b-q4_k_m',
        slotId: 3,
        messages: [
          { role: 'system', content: 'Immutable Zone A' },
          { role: 'user', content: 'Say hi' },
        ],
        options: { num_ctx: 12288, num_keep: 512, temperature: 0.2 },
      },
      `${base}/v1`,
    );

    expect(seenReq.cache_prompt).toBe(true);
    expect(seenReq.id_slot).toBe(3);
    expect(seenReq.n_keep).toBe(512);
    expect(res.content).toBe('Slot pinned response.');
    expect(res.cacheStats?.cachedInputTokens).toBe(720);
    expect(res.cacheStats?.uncachedInputTokens).toBe(180);
    expect(res.cacheStats?.cacheSource).toBe('provider-reported');
  });

  it('routes scout/main/verify per HybridRoutingPolicy and selects adaptive tool system cleanly', () => {
    const store = new SmolCodeStore(':memory:');
    store.updateSettings({
      inferenceProvider: 'anthropic',
      defaultModelByProvider: {
        ...store.getSettings().defaultModelByProvider,
        anthropic: 'claude-sonnet-4-5',
        local: 'qwen3:1.7b',
      },
      hybridRouting: {
        enabled: true,
        scout: { provider: 'local', model: 'qwen3:1.7b' },
        main: { provider: 'anthropic', model: 'claude-sonnet-4-5' },
        verify: { provider: 'local', model: 'qwen3:1.7b' },
        escalateOnStall: true,
      },
    });
    const secrets = new SecretsManager(store);
    const router = new InferenceRouter(new OllamaClient('http://127.0.0.1:11434'), store, secrets);

    const scoutRoute = router.resolveRouteForRole('scout', {
      mainModel: 'claude-sonnet-4-5',
      fastModel: 'qwen3:1.7b',
    });
    const mainRoute = router.resolveRouteForRole('main', {
      mainModel: 'claude-sonnet-4-5',
      fastModel: 'qwen3:1.7b',
    });

    expect(scoutRoute.provider).toBe('local');
    expect(scoutRoute.model).toBe('qwen3:1.7b');
    expect(scoutRoute.isCloud).toBe(false);
    expect(scoutRoute.laneKey).toBe('gpu:local');
    expect(mainRoute.provider).toBe('anthropic');
    expect(mainRoute.isCloud).toBe(true);

    // Adaptive policy: <=9B local -> smolcode + compactTier, <=14B local -> smolcode + smallLocalTier, >=27B or cloud -> codemode
    expect(
      resolveEffectiveToolSystem({
        requestedMode: 'auto',
        modelName: 'qwen3.5:9b',
        provider: 'local',
        toolsCapable: true,
      }),
    ).toEqual({ toolSystem: 'smolcode', compactTier: true, smallLocalTier: true });

    expect(
      resolveEffectiveToolSystem({
        requestedMode: 'auto',
        modelName: 'qwen3:14b',
        provider: 'local',
        toolsCapable: true,
      }),
    ).toEqual({ toolSystem: 'smolcode', compactTier: false, smallLocalTier: true });

    expect(
      resolveEffectiveToolSystem({
        requestedMode: 'auto',
        modelName: 'qwen3:32b',
        provider: 'local',
        toolsCapable: true,
      }),
    ).toEqual({ toolSystem: 'codemode', compactTier: false, smallLocalTier: false });

    expect(
      resolveEffectiveToolSystem({
        requestedMode: 'auto',
        modelName: 'claude-sonnet-4-5',
        provider: 'anthropic',
        toolsCapable: true,
      }),
    ).toEqual({ toolSystem: 'codemode', compactTier: false, smallLocalTier: false });

    expect(isLocalProvider('llamacpp')).toBe(true);
    expect(isLocalProvider('openrouter')).toBe(false);
    expect(
      estimateRequestCostUsd({
        provider: 'local',
        model: 'qwen3.5:9b',
        uncachedInputTokens: 5000,
        cachedInputTokens: 2000,
        cacheWriteTokens: 0,
        outputTokens: 500,
      }),
    ).toBe(0);
    expect(
      estimateRequestCostUsd({
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        uncachedInputTokens: 1000,
        cachedInputTokens: 10000,
        cacheWriteTokens: 0,
        outputTokens: 500,
      }),
    ).toBeGreaterThan(0);

    // Accurate cloud model context windows (no artificial 200K ceiling)
    expect(inferCloudContextLength('deepseek', 'deepseek-v4-pro')).toBe(1_000_000);
    expect(inferCloudContextLength('deepseek', 'deepseek-chat')).toBe(131_072);
    expect(inferCloudContextLength('openai', 'gpt-5.6')).toBe(1_000_000);
    expect(inferCloudContextLength('anthropic', 'claude-sonnet-4-5')).toBe(200_000);
    expect(inferCloudContextLength('anthropic', 'claude-sonnet-5')).toBe(1_000_000);
    expect(inferCloudContextLength('gemini', 'gemini-2.5-pro')).toBe(1_048_576);

    const scheduler = new VramScheduler(new OllamaClient('http://127.0.0.1:11434'));
    const deepseekV4Opts = scheduler.resolveRoleOptions({
      role: 'main',
      fastModel: 'deepseek-v4-pro',
      mainModel: 'deepseek-v4-pro',
      effort: 'high',
      settings: store.getSettings(),
      modelInfo: {
        name: 'deepseek-v4-pro',
        provider: 'deepseek',
        sizeBytes: 0,
        parameterSize: 'Cloud',
        quantizationLevel: 'API',
        capabilities: { tools: true, thinking: true, vision: false },
        contextLength: 1_000_000,
      },
    });
    expect(deepseekV4Opts.options.num_ctx).toBe(1_000_000);

    store.close();
  });
});
