import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudClient, sanitizeGeminiSchema } from '../../electron/inference/cloud-client';
import { InferenceRouter } from '../../electron/inference/router';
import { OllamaClient } from '../../electron/ollama/client';
import { SmolCodeStore } from '../../electron/store/database';
import { SecretsManager } from '../../electron/store/secrets';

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

describe('CloudClient, SecretsManager & InferenceRouter', () => {
  it('fetches and filters chat/coding models for OpenAI, DeepSeek, and Gemini', async () => {
    const client = new CloudClient();

    const openaiBase = await startMockServer((url, _m, headers) => {
      expect(headers.authorization).toBe('Bearer sk-test-openai');
      expect(url).toBe('/models');
      return {
        status: 200,
        body: JSON.stringify({
          data: [
            { id: 'text-embedding-3-large' },
            { id: 'whisper-1' },
            { id: 'gpt-4o-mini' },
            { id: 'o3-mini' },
            { id: 'dall-e-3' },
          ],
        }),
      };
    });
    const openaiModels = await client.listModels('openai', 'sk-test-openai', openaiBase);
    expect(openaiModels.map((m) => m.name)).toEqual(['o3-mini', 'gpt-4o-mini']);
    expect(openaiModels[0].capabilities.thinking).toBe(true);

    const deepseekBase = await startMockServer((url, _m, headers) => {
      expect(headers.authorization).toBe('Bearer sk-test-ds');
      expect(url).toBe('/models');
      return {
        status: 200,
        body: JSON.stringify({
          data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }],
        }),
      };
    });
    const dsModels = await client.listModels('deepseek', 'sk-test-ds', deepseekBase);
    expect(dsModels.map((m) => m.name)).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(dsModels[1].capabilities.thinking).toBe(true);

    const geminiBase = await startMockServer((url) => {
      expect(url).toContain('key=gm-test-key');
      return {
        status: 200,
        body: JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-pro',
              displayName: 'Gemini 2.5 Pro',
              inputTokenLimit: 1048576,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
      };
    });
    const geminiModels = await client.listModels('gemini', 'gm-test-key', geminiBase);
    expect(geminiModels).toHaveLength(1);
    expect(geminiModels[0].name).toBe('gemini-2.5-pro');
    expect(geminiModels[0].contextLength).toBe(1048576);
    expect(geminiModels[0].capabilities.thinking).toBe(true);
  });

  it('streams OpenAI/DeepSeek SSE tool calls & reasoning_content and Gemini functionCall SSE', async () => {
    const client = new CloudClient();

    const dsBase = await startMockServer((url, _m, _h, rawBody) => {
      expect(url).toBe('/chat/completions');
      const reqBody = JSON.parse(rawBody) as { model: string; tools?: unknown[] };
      expect(reqBody.model).toBe('deepseek-reasoner');
      expect(reqBody.tools).toHaveLength(1);
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Checking file...' } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'Running tool.' } }] })}`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_1', function: { name: 'execute_code', arguments: '{"code":' } },
                ],
              },
            },
          ],
        })}`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '"return 42;"}' } }],
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 35 },
        })}`,
        'data: [DONE]',
      ].join('\n\n');
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: sse,
      };
    });

    let streamedThinking = '';
    let streamedContent = '';
    const dsResp = await client.chatStream(
      'deepseek',
      'sk-ds',
      {
        model: 'deepseek-reasoner',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'execute_code',
              description: 'Run TS',
              parameters: { type: 'object', properties: { code: { type: 'string' } } },
            },
          },
        ],
        onThinkingDelta: (d) => {
          streamedThinking += d;
        },
        onContentDelta: (d) => {
          streamedContent += d;
        },
      },
      { baseUrl: dsBase, effort: 'high' },
    );

    expect(streamedThinking).toBe('Checking file...');
    expect(streamedContent).toBe('Running tool.');
    expect(dsResp.reasoningContent).toBe('Checking file...');
    expect(dsResp.toolCalls).toEqual([
      { id: 'call_1', name: 'execute_code', arguments: { code: 'return 42;' } },
    ]);
    expect(dsResp.promptEvalCount).toBe(120);
    expect(dsResp.evalCount).toBe(35);

    const geminiBase = await startMockServer((url, _m, _h, rawBody) => {
      expect(url).toContain('/models/gemini-2.5-pro:streamGenerateContent');
      const body = JSON.parse(rawBody) as {
        systemInstruction?: { parts: Array<{ text: string }> };
        tools?: Array<{ functionDeclarations: Array<{ parameters: Record<string, unknown> }> }>;
      };
      expect(body.systemInstruction?.parts[0].text).toBe('Be concise.');
      expect(body.tools?.[0].functionDeclarations[0].parameters).not.toHaveProperty('additionalProperties');
      const sse = [
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Thinking...', thought: true }] } }],
        })}`,
        `data: ${JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: { name: 'execute_code', args: { code: 'return 7;' } },
                    thoughtSignature: 'sig_abc',
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 },
        })}`,
      ].join('\n\n');
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: sse,
      };
    });

    const gmResp = await client.chatStream(
      'gemini',
      'gm-key',
      {
        model: 'gemini-2.5-pro',
        think: true,
        messages: [
          { role: 'system', content: 'Be concise.' },
          { role: 'user', content: 'run' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'execute_code',
              description: 'Run TS',
              parameters: {
                type: 'object',
                additionalProperties: false,
                properties: { code: { type: 'string' } },
              },
            },
          },
        ],
      },
      { baseUrl: geminiBase, effort: 'medium' },
    );

    expect(gmResp.thinking).toBe('Thinking...');
    expect(gmResp.toolCalls).toEqual([
      {
        id: 'gemini_call_0',
        name: 'execute_code',
        arguments: { code: 'return 7;' },
        thoughtSignature: 'sig_abc',
      },
    ]);
    expect(sanitizeGeminiSchema({ $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', additionalProperties: false, properties: { a: { type: 'string', default: 'x' } } })).toEqual({
      type: 'object',
      properties: { a: { type: 'string' } },
    });
  });

  it('persists masked API keys in SQLite v5 provider_secrets and routes active provider catalog', async () => {
    const openaiBase = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({ data: [{ id: 'gpt-4.1' }, { id: 'o4-mini' }] }),
    }));

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const ollama = new OllamaClient('http://127.0.0.1:1');
    const router = new InferenceRouter(ollama, store, secrets);

    const statusBefore = router.getProviderStatuses();
    expect(statusBefore.every((s) => !s.hasKey)).toBe(true);

    const saved = router.setProviderApiKey('openai', 'sk-proj-1234567890abcd');
    expect(saved.hasKey).toBe(true);
    expect(saved.maskedHint).toBe('sk-p••••abcd');

    store.updateSettings({
      inferenceProvider: 'openai',
      cloudBaseUrls: { openai: openaiBase },
    });

    const catalog = await router.listModels();
    expect(catalog.provider).toBe('openai');
    expect(catalog.models.map((m) => m.name)).toEqual(['gpt-4.1', 'o4-mini']);

    const cleared = router.clearProviderApiKey('openai');
    expect(cleared.hasKey).toBe(false);
    const afterClear = await router.listModels('openai');
    expect(afterClear.models).toEqual([]);
    expect(afterClear.error).toMatch(/No API key configured/i);

    store.close();
  });

  it('aligns tool_call_id for synthetic/unmatched assistant tool_calls so DeepSeek never 400s', async () => {
    const client = new CloudClient();
    let sentMessages: Array<Record<string, unknown>> = [];

    const dsBase = await startMockServer((_url, _m, _h, rawBody) => {
      const body = JSON.parse(rawBody) as { messages: Array<Record<string, unknown>> };
      sentMessages = body.messages;
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'All aligned.' } }] })}\n\ndata: [DONE]\n\n`,
      };
    });

    const resp = await client.chatStream(
      'deepseek',
      'sk-ds-test',
      {
        model: 'deepseek-chat',
        messages: [
          { role: 'user', content: 'fix tests' },
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              { function: { name: '__code_paste_write', arguments: { filePath: 'a.py' } } },
              { id: 'call_real_2', function: { name: 'run_command', arguments: { command: 'pytest' } } },
            ],
          },
          { role: 'tool', tool_name: '__code_paste_write', content: 'ok' },
          { role: 'tool', tool_name: 'run_command', tool_call_id: 'call_real_2', content: 'passed' },
        ],
      },
      { baseUrl: dsBase },
    );

    expect(resp.content).toBe('All aligned.');
    const assistantMsg = sentMessages[1] as {
      tool_calls: Array<{ id: string }>;
    };
    const tool1 = sentMessages[2] as { role: string; tool_call_id: string };
    const tool2 = sentMessages[3] as { role: string; tool_call_id: string };
    expect(tool1.role).toBe('tool');
    expect(tool1.tool_call_id).toBe(assistantMsg.tool_calls[0].id);
    expect(tool2.tool_call_id).toBe('call_real_2');
  });

  it('sends DeepSeek thinking toggle and preserves reasoning_content across multi-turn tool calls', async () => {
    const client = new CloudClient();
    let capturedBody: Record<string, unknown> = {};

    const dsBase = await startMockServer((_url, _m, _h, rawBody) => {
      capturedBody = JSON.parse(rawBody) as Record<string, unknown>;
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Step 2 thought', content: 'Done.' } }] })}\n\ndata: [DONE]\n\n`,
      };
    });

    await client.chatStream(
      'deepseek',
      'sk-ds-test',
      {
        model: 'deepseek-chat',
        think: true,
        messages: [
          { role: 'user', content: 'inspect bug' },
          {
            role: 'assistant',
            content: '',
            reasoning_content: 'Need to read foo.ts first.',
            tool_calls: [{ id: 'call_a', function: { name: 'read_range', arguments: { filePath: 'foo.ts' } } }],
          },
          { role: 'tool', tool_call_id: 'call_a', content: '1: const x = 1;' },
          {
            role: 'assistant',
            content: '',
            // Missing reasoning_content (e.g. from synthetic/empty step) should fall back to '' when thinking is active
            tool_calls: [{ id: 'call_b', function: { name: 'verify_gate', arguments: {} } }],
          },
          { role: 'tool', tool_call_id: 'call_b', content: 'failed' },
        ],
      },
      { baseUrl: dsBase },
    );

    expect(capturedBody.thinking).toEqual({ type: 'enabled' });
    const msgs = capturedBody.messages as Array<Record<string, unknown>>;
    expect(msgs[1].reasoning_content).toBe('Need to read foo.ts first.');
    expect(msgs[3].reasoning_content).toBe('');
  });

  it('sanitizes nested anyOf/oneOf/allOf/$ref schemas and omits empty parameters for Gemini', async () => {
    const cleaned = sanitizeGeminiSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: {
        Node: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', default: 'n1' },
            next: { $ref: '#/$defs/Node' },
          },
          required: ['id', 'ghostField'],
        },
      },
      type: 'object',
      additionalProperties: false,
      properties: {
        payload: {
          anyOf: [
            {
              type: 'object',
              additionalProperties: false,
              properties: { count: { type: 'integer', exclusiveMinimum: 1 } },
              required: ['count'],
            },
            { type: 'string', const: 'auto' },
          ],
        },
        optionalObj: {
          anyOf: [
            {
              type: 'object',
              additionalProperties: false,
              properties: { enabled: { type: 'boolean', default: true } },
            },
            { type: 'null' },
          ],
          description: 'Optional config',
        },
        variant: {
          oneOf: [
            { type: 'object', additionalProperties: false, properties: { a: { type: 'string' } } },
            { type: 'array', prefixItems: [{ type: 'string', default: 'x' }] },
          ],
        },
        merged: {
          allOf: [
            { $ref: '#/$defs/Node' },
            { properties: { label: { type: ['string', 'null'] } }, required: ['label'] },
          ],
        },
      },
    });

    expect(cleaned).toEqual({
      type: 'object',
      properties: {
        payload: {
          anyOf: [
            {
              type: 'object',
              properties: { count: { type: 'integer', minimum: 1 } },
              required: ['count'],
            },
            { type: 'string', enum: ['auto'] },
          ],
        },
        optionalObj: {
          type: 'object',
          properties: { enabled: { type: 'boolean' } },
          nullable: true,
          description: 'Optional config',
        },
        variant: {
          anyOf: [
            { type: 'object', properties: { a: { type: 'string' } } },
            { type: 'array', items: { type: 'string' } },
          ],
        },
        merged: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            next: { type: 'object' },
            label: { type: 'string', nullable: true },
          },
          required: ['id', 'label'],
        },
      },
    });

    const client = new CloudClient();
    let sentDecls: Array<Record<string, unknown>> = [];
    const geminiBase = await startMockServer((_url, _m, _h, rawBody) => {
      const body = JSON.parse(rawBody) as {
        tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>;
      };
      sentDecls = body.tools?.[0].functionDeclarations ?? [];
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })}\n\n`,
      };
    });

    await client.chatStream(
      'gemini',
      'gm-key',
      {
        model: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'no_args_tool',
              description: 'No args',
              parameters: { type: 'object', properties: {} },
            },
          },
          {
            type: 'function',
            function: {
              name: 'union_tool',
              description: 'Union param',
              parameters: {
                type: 'object',
                properties: {
                  value: {
                    anyOf: [
                      { type: 'object', additionalProperties: false, properties: { k: { type: 'string' } } },
                      { type: 'string' },
                    ],
                  },
                },
              },
            },
          },
        ],
      },
      { baseUrl: geminiBase },
    );

    expect(sentDecls).toHaveLength(2);
    expect(sentDecls[0]).not.toHaveProperty('parameters');
    expect(JSON.stringify(sentDecls[1])).not.toContain('additionalProperties');
  });

  it('supports Mistral AI model discovery, API key routing, strict 9-char tool_call_id normalization, and Magistral thinking chunks', async () => {
    const client = new CloudClient();
    let capturedChatBody: Record<string, unknown> = {};

    const mistralBase = await startMockServer((url, _m, headers, rawBody) => {
      expect(headers.authorization).toBe('Bearer mistral-secret-1234');
      if (url === '/models') {
        return {
          status: 200,
          body: JSON.stringify({
            data: [
              { id: 'mistral-embed', capabilities: { completion_chat: false } },
              { id: 'mistral-ocr-latest', capabilities: { completion_chat: false } },
              {
                id: 'mistral-large-latest',
                max_context_length: 131072,
                capabilities: { completion_chat: true, function_calling: true, vision: true },
              },
              {
                id: 'devstral-small-2505',
                max_context_length: 128000,
                capabilities: { completion_chat: true, function_calling: true, vision: false },
              },
              {
                id: 'magistral-medium-2506',
                capabilities: { completion_chat: true, function_calling: true, vision: true },
              },
            ],
          }),
        };
      }

      expect(url).toBe('/chat/completions');
      capturedChatBody = JSON.parse(rawBody) as Record<string, unknown>;
      const sse = [
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: [
                  { type: 'thinking', thinking: [{ type: 'text', text: 'Plan edit...' }] },
                  { type: 'text', text: 'Done.' },
                ],
              },
            },
          ],
        })}`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'AbC123xYz',
                    function: { name: 'read_range', arguments: '{"filePath":"src/a.ts"}' },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 90, completion_tokens: 25 },
        })}`,
        'data: [DONE]',
      ].join('\n\n');
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: sse,
      };
    });

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const ollama = new OllamaClient('http://127.0.0.1:1');
    const router = new InferenceRouter(ollama, store, secrets, client);

    const saved = router.setProviderApiKey('mistral', 'mistral-secret-1234');
    expect(saved.hasKey).toBe(true);
    expect(saved.maskedHint).toBe('mist••••1234');

    store.updateSettings({
      inferenceProvider: 'mistral',
      cloudBaseUrls: { mistral: mistralBase },
    });

    const catalog = await router.listModels('mistral');
    expect(catalog.provider).toBe('mistral');
    expect(catalog.models.map((m) => m.name)).toEqual([
      'devstral-small-2505',
      'mistral-large-latest',
      'magistral-medium-2506',
    ]);
    expect(catalog.models[0].contextLength).toBe(128000);
    expect(catalog.models[2].capabilities.thinking).toBe(true);
    expect(catalog.models[1].capabilities.vision).toBe(true);

    let streamedThinking = '';
    let streamedContent = '';
    const resp = await router.chatStream('mistral', {
      model: 'devstral-small-2505',
      messages: [
        { role: 'user', content: 'inspect' },
        {
          role: 'assistant',
          content: '',
          reasoning_content: 'Prior DeepSeek thought from thread history',
          tool_calls: [
            { id: 'call_non_9_char_id', function: { name: 'list_dir', arguments: {} } },
            { id: 'x9K2mPqR1', function: { name: 'read_range', arguments: { filePath: 'a.ts' } } },
          ],
        },
        { role: 'tool', tool_call_id: 'call_non_9_char_id', content: 'src/' },
        { role: 'tool', tool_call_id: 'x9K2mPqR1', content: 'const x = 1;' },
      ],
      onThinkingDelta: (d) => {
        streamedThinking += d;
      },
      onContentDelta: (d) => {
        streamedContent += d;
      },
    });

    expect(capturedChatBody).not.toHaveProperty('stream_options');
    const sentMessages = capturedChatBody.messages as Array<Record<string, unknown>>;
    const assistantMsg = sentMessages[1] as {
      content: unknown;
      reasoning_content?: unknown;
      tool_calls: Array<{ id: string }>;
    };
    expect(assistantMsg.content).toBe('');
    expect(assistantMsg).not.toHaveProperty('reasoning_content');
    expect(assistantMsg.tool_calls[0].id).toMatch(/^[a-zA-Z0-9]{9}$/);
    expect(assistantMsg.tool_calls[1].id).toBe('x9K2mPqR1');
    expect((sentMessages[2] as { tool_call_id: string }).tool_call_id).toBe(
      assistantMsg.tool_calls[0].id,
    );
    expect((sentMessages[3] as { tool_call_id: string }).tool_call_id).toBe('x9K2mPqR1');

    expect(streamedThinking).toBe('Plan edit...');
    expect(streamedContent).toBe('Done.');
    expect(resp.thinking).toBe('Plan edit...');
    expect(resp.content).toBe('Done.');
    expect(resp.toolCalls).toEqual([
      { id: 'AbC123xYz', name: 'read_range', arguments: { filePath: 'src/a.ts' } },
    ]);

    store.close();
  });

  it('supports NVIDIA NIM API keys, model discovery filtering, and streaming chat completions', async () => {
    const client = new CloudClient();
    let capturedChatBody: Record<string, unknown> = {};

    const nimBase = await startMockServer((url, _m, headers, rawBody) => {
      expect(headers.authorization).toBe('Bearer nvapi-test-key-5678');
      if (url === '/models') {
        return {
          status: 200,
          body: JSON.stringify({
            data: [
              { id: 'nvidia/nv-embedqa-e5-v5' },
              { id: 'nvidia/llama-3.2-nv-rerankqa-1b-v2' },
              { id: 'nvidia/parakeet-ctc-1.1b' },
              { id: 'meta/llama-3.3-70b-instruct' },
              { id: 'deepseek-ai/deepseek-r1' },
              { id: 'nvidia/llama-3.1-nemotron-ultra-253b-v1' },
              { id: 'moonshotai/kimi-k3.1-pro' },
            ],
          }),
        };
      }

      expect(url).toBe('/chat/completions');
      capturedChatBody = JSON.parse(rawBody) as Record<string, unknown>;
      const sse = [
        `data: ${JSON.stringify({
          choices: [{ delta: { reasoning_content: 'Tracing NIM call...' } }],
        })}`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: 'Checking file.',
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_nim_1',
                    function: { name: 'list_dir', arguments: '{"dirPath":"."}' },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 64, completion_tokens: 18 },
        })}`,
        'data: [DONE]',
      ].join('\n\n');
      return {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: sse,
      };
    });

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const ollama = new OllamaClient('http://127.0.0.1:1');
    const router = new InferenceRouter(ollama, store, secrets, client);

    const saved = router.setProviderApiKey('nvidia', 'nvapi-test-key-5678');
    expect(saved.hasKey).toBe(true);
    expect(saved.maskedHint).toBe('nvap••••5678');

    store.updateSettings({
      inferenceProvider: 'nvidia',
      cloudBaseUrls: { nvidia: nimBase },
    });

    const catalog = await router.listModels('nvidia');
    expect(catalog.provider).toBe('nvidia');
    expect(catalog.models.map((m) => m.name)).toEqual([
      'moonshotai/kimi-k3.1-pro',
      'nvidia/llama-3.1-nemotron-ultra-253b-v1',
      'deepseek-ai/deepseek-r1',
      'meta/llama-3.3-70b-instruct',
    ]);
    expect(catalog.models[0].capabilities.thinking).toBe(true);
    expect(catalog.models[0].contextLength).toBe(256000);
    expect(catalog.models[1].capabilities.thinking).toBe(true);
    expect(catalog.models[1].contextLength).toBe(131072);
    expect(catalog.models[2].capabilities.thinking).toBe(true);

    const resp = await router.chatStream('nvidia', {
      model: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',
      options: { num_predict: 65536 },
      messages: [
        { role: 'user', content: 'list root' },
        {
          role: 'assistant',
          content: '',
          reasoning_content: 'Should not be forwarded to NIM',
          tool_calls: [{ id: 'call_prev', function: { name: 'list_dir', arguments: {} } }],
        },
        { role: 'tool', tool_call_id: 'call_prev', content: 'src/' },
      ],
    });

    expect(capturedChatBody.max_tokens).toBe(16384);
    expect(capturedChatBody.stream_options).toEqual({ include_usage: true });
    const sentMsgs = capturedChatBody.messages as Array<Record<string, unknown>>;
    expect(sentMsgs[1]).not.toHaveProperty('reasoning_content');
    expect(resp.thinking).toBe('Tracing NIM call...');
    expect(resp.content).toBe('Checking file.');
    expect(resp.toolCalls).toEqual([
      { id: 'call_nim_1', name: 'list_dir', arguments: { dirPath: '.' } },
    ]);
    expect(resp.promptEvalCount).toBe(64);
    expect(resp.evalCount).toBe(18);

    store.close();
  });

  it('splits inline <think> tags across chunks and returns immediately on [DONE] even if socket stays open', async () => {
    const client = new CloudClient();
    const openSockets: Array<{ end: () => void }> = [];

    const sseServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      openSockets.push(res);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<thi' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'nk>Deep plan' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ning</thi' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'nk>Final answer.' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      // Intentionally do NOT call res.end() to verify [DONE] does not stall waiting for EOF
    });
    await new Promise<void>((resolve) => sseServer.listen(0, '127.0.0.1', () => resolve()));
    servers.push(sseServer);
    const addr = sseServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');

    let streamedThinking = '';
    let streamedContent = '';
    try {
      const resp = await client.chatStream(
        'nvidia',
        'nvapi-test',
        {
          model: 'moonshotai/kimi-k3.1-pro',
          messages: [{ role: 'user', content: 'hi' }],
          onThinkingDelta: (d) => {
            streamedThinking += d;
          },
          onContentDelta: (d) => {
            streamedContent += d;
          },
        },
        { baseUrl: `http://127.0.0.1:${addr.port}` },
      );

      expect(streamedThinking).toBe('Deep planning');
      expect(streamedContent).toBe('Final answer.');
      expect(resp.thinking).toBe('Deep planning');
      expect(resp.content).toBe('Final answer.');
    } finally {
      for (const s of openSockets) s.end();
    }
  });

  it('lists all OpenRouter models without 150-cap truncation, tags free models, detects accountTier via /key, and streams tool progress', async () => {
    const mockModels: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 180; i += 1) {
      mockModels.push({
        id: `vendor-${String(i).padStart(3, '0')}/chat-${i}`,
        context_length: 128_000,
        pricing: { prompt: '0.000001', completion: '0.000002' },
        supported_parameters: ['tools'],
      });
    }
    mockModels.push(
      {
        id: 'nvidia/nemotron-3-super-120b-a12b:free',
        context_length: 131_072,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools', 'reasoning'],
      },
      {
        id: 'nvidia/llama-3.1-nemotron-70b-instruct',
        context_length: 131_072,
        pricing: { prompt: '0.0000005', completion: '0.0000008' },
        supported_parameters: ['tools'],
      },
      {
        id: 'openrouter/free',
        context_length: 128_000,
        pricing: { prompt: '0', completion: '0' },
      },
    );

    let freeTierFlag = true;
    let limitRemaining: number | null = null;
    const orBase = await startMockServer((url) => {
      if (url === '/models') {
        return {
          status: 200,
          body: JSON.stringify({ data: mockModels }),
        };
      }
      if (url === '/key') {
        return {
          status: 200,
          body: JSON.stringify({
            data: {
              is_free_tier: freeTierFlag,
              limit_remaining: limitRemaining,
            },
          }),
        };
      }
      if (url === '/chat/completions') {
        const sse = [
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: 'call_or_1', function: { name: 'patch_hashline', arguments: '{"filePath":"src/' } },
                  ],
                },
              },
            ],
          })}`,
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: 'App.tsx"}' } }],
                },
              },
            ],
          })}`,
          'data: [DONE]',
        ].join('\n\n');
        return {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
          body: sse,
        };
      }
      return { status: 404, body: '{}' };
    });

    const store = new SmolCodeStore(':memory:');
    const secrets = new SecretsManager();
    const router = new InferenceRouter(new OllamaClient('http://127.0.0.1:1'), store, secrets);
    router.setProviderApiKey('openrouter', 'sk-or-test-key');
    store.updateSettings({
      inferenceProvider: 'openrouter',
      cloudBaseUrls: { openrouter: orBase },
    });

    const freeCatalog = await router.listModels('openrouter');
    expect(freeCatalog.models.length).toBe(183);
    expect(freeCatalog.accountTier).toBe('free');
    const nemotronFree = freeCatalog.models.find(
      (m) => m.name === 'nvidia/nemotron-3-super-120b-a12b:free',
    );
    expect(nemotronFree).toBeDefined();
    expect(nemotronFree?.isFree).toBe(true);
    expect(nemotronFree?.capabilities.thinking).toBe(true);
    expect(
      freeCatalog.models.some((m) => m.name === 'nvidia/llama-3.1-nemotron-70b-instruct'),
    ).toBe(true);

    freeTierFlag = false;
    limitRemaining = 25;
    const paidCatalog = await router.listModels('openrouter');
    expect(paidCatalog.accountTier).toBe('paid');

    const client = new CloudClient();
    const progressEvents: Array<{ name: string; rawArgs: string }> = [];
    await client.chatStream(
      'openrouter',
      'sk-or-test-key',
      {
        model: 'nvidia/nemotron-3-super-120b-a12b:free',
        messages: [{ role: 'user', content: 'edit App.tsx' }],
        onToolCallProgress: (info) => progressEvents.push(info),
      },
      { baseUrl: orBase },
    );
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
    expect(progressEvents.at(-1)).toEqual({
      name: 'patch_hashline',
      rawArgs: '{"filePath":"src/App.tsx"}',
    });

    store.close();
  });
});
