import type {
  LocalOpenAiPreset,
  OllamaModelInfo,
  ProviderCacheStats,
} from '../../src/shared/types';
import {
  repairAndParseToolArgs,
  type OllamaChatMessage,
  type OllamaChatRequest,
  type OllamaChatResponse,
  type ParsedToolCall,
} from '../ollama/client';

export const DEFAULT_LOCAL_SERVER_URLS: Record<LocalOpenAiPreset, string> = {
  llamacpp: 'http://127.0.0.1:8080/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  vllm: 'http://127.0.0.1:8000/v1',
  'custom-local': 'http://127.0.0.1:8080/v1',
};

export function isLocalOpenAiPreset(provider: string): provider is LocalOpenAiPreset {
  return (
    provider === 'llamacpp' ||
    provider === 'lmstudio' ||
    provider === 'vllm' ||
    provider === 'custom-local'
  );
}

export function resolveLocalServerBaseUrl(
  preset: LocalOpenAiPreset,
  override?: string,
): string {
  const clean = (override ?? '').trim().replace(/\/+$/, '');
  return clean || DEFAULT_LOCAL_SERVER_URLS[preset];
}

function toOpenAiLocalMessage(m: OllamaChatMessage): Record<string, unknown> {
  if (m.role === 'tool') {
    return {
      role: 'tool',
      tool_call_id: m.tool_call_id || m.tool_name || 'call_0',
      content: m.content,
    };
  }
  if (m.role === 'assistant') {
    const toolCalls = m.tool_calls?.map((tc, i) => ({
      id: tc.id || `call_${i}`,
      type: 'function',
      function: {
        name: tc.function.name,
        arguments:
          typeof tc.function.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function.arguments ?? {}),
      },
    }));
    return {
      role: 'assistant',
      content: m.content || (toolCalls?.length ? null : ''),
      ...(m.reasoning_content !== undefined ? { reasoning_content: m.reasoning_content } : {}),
      ...(toolCalls && toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    };
  }
  if (m.role === 'user' && m.images && m.images.length > 0) {
    return {
      role: 'user',
      content: [
        { type: 'text', text: m.content },
        ...m.images.map((b64) => ({
          type: 'image_url',
          image_url: {
            url: b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`,
          },
        })),
      ],
    };
  }
  return { role: m.role, content: m.content };
}

/**
 * Adapter for local OpenAI-compatible inference servers (llama.cpp server, LM Studio, vLLM)
 * with explicit `cache_prompt`, `id_slot` pinning, and `timings.cache_n` telemetry extraction.
 */
export class LocalOpenAiClient {
  async listModels(
    preset: LocalOpenAiPreset,
    baseUrlOverride?: string,
  ): Promise<OllamaModelInfo[]> {
    const base = resolveLocalServerBaseUrl(preset, baseUrlOverride);
    const res = await fetch(`${base}/models`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      throw new Error(`${preset} /models failed (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id: string; max_model_len?: number; context_length?: number }>;
    };
    return (json.data ?? [])
      .filter((m) => Boolean(m.id))
      .map((m): OllamaModelInfo => {
        const lower = m.id.toLowerCase();
        const isThinking = /r1|reasoner|qwen3|qwq|thinking/i.test(lower);
        return {
          name: m.id,
          displayName: m.id,
          provider: preset,
          sizeBytes: 0,
          parameterSize: 'Local Server',
          quantizationLevel: preset,
          capabilities: {
            tools: true,
            thinking: isThinking,
            vision: /vl|vision|llava|pixtral|gemma-3/i.test(lower),
          },
          contextLength: m.max_model_len ?? m.context_length ?? 32_768,
        };
      });
  }

  async chatStream(
    preset: LocalOpenAiPreset,
    req: OllamaChatRequest,
    baseUrlOverride?: string,
  ): Promise<OllamaChatResponse> {
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;
    const base = resolveLocalServerBaseUrl(preset, baseUrlOverride);

    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map(toOpenAiLocalMessage),
      stream: true,
      stream_options: { include_usage: true },
    };

    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools;
    }
    if (req.options?.temperature !== undefined) {
      body.temperature = req.options.temperature;
    }
    if (req.options?.top_p !== undefined) {
      body.top_p = req.options.top_p;
    }
    if (req.options?.repeat_penalty !== undefined) {
      body.repeat_penalty = req.options.repeat_penalty;
    }
    if (req.options?.presence_penalty !== undefined) {
      body.presence_penalty = req.options.presence_penalty;
    }
    if (req.options?.num_predict) {
      body.max_tokens = req.options.num_predict;
    }
    if (req.format === 'json' || (req.format && typeof req.format === 'object')) {
      body.response_format = { type: 'json_object' };
    }

    // llama.cpp server specific KV slot & prompt cache pinning
    if (preset === 'llamacpp' || preset === 'custom-local') {
      body.cache_prompt = true;
      if (req.slotId !== undefined) {
        body.id_slot = req.slotId;
      }
      if (req.options?.num_keep) {
        body.n_keep = req.options.num_keep;
      }
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`${preset} /chat/completions failed (${res.status}): ${errText.slice(0, 240)}`);
    }
    if (!res.body) {
      throw new Error(`${preset} /chat/completions returned empty response body`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let content = '';
    let thinking = '';
    let promptEvalCount = 0;
    let evalCount = 0;
    let cachedTokens = 0;
    let promptMsOverride: number | null = null;
    let evalMsOverride: number | null = null;

    const toolAccum = new Map<number, { id: string; name: string; rawArgs: string }>();

    const handlePayload = (payload: string) => {
      if (!payload || payload === '[DONE]') return;
      let chunk: {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
        timings?: {
          cache_n?: number;
          prompt_n?: number;
          prompt_ms?: number;
          predicted_n?: number;
          predicted_ms?: number;
        };
      };
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }

      if (chunk.usage) {
        promptEvalCount = chunk.usage.prompt_tokens ?? promptEvalCount;
        evalCount = chunk.usage.completion_tokens ?? evalCount;
        cachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens ?? cachedTokens;
      }
      if (chunk.timings) {
        if (typeof chunk.timings.cache_n === 'number') {
          cachedTokens = Math.max(cachedTokens, chunk.timings.cache_n);
        }
        if (typeof chunk.timings.prompt_n === 'number' && promptEvalCount === 0) {
          promptEvalCount = chunk.timings.prompt_n + (chunk.timings.cache_n ?? 0);
        }
        if (typeof chunk.timings.predicted_n === 'number' && evalCount === 0) {
          evalCount = chunk.timings.predicted_n;
        }
        if (typeof chunk.timings.prompt_ms === 'number') {
          promptMsOverride = Math.round(chunk.timings.prompt_ms);
        }
        if (typeof chunk.timings.predicted_ms === 'number') {
          evalMsOverride = Math.round(chunk.timings.predicted_ms);
        }
      }

      const delta = chunk.choices?.[0]?.delta;
      if (!delta) return;

      const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
      if (reasoningDelta) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        thinking += reasoningDelta;
        req.onThinkingDelta?.(reasoningDelta);
      }
      if (delta.content) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        content += delta.content;
        req.onContentDelta?.(delta.content);
      }
      if (delta.tool_calls) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const existing = toolAccum.get(idx) ?? {
            id: tc.id || `call_${idx}`,
            name: '',
            rawArgs: '',
          };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name += tc.function.name;
          if (tc.function?.arguments) existing.rawArgs += tc.function.arguments;
          toolAccum.set(idx, existing);
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      let nl = sseBuffer.indexOf('\n');
      while (nl !== -1) {
        const line = sseBuffer.slice(0, nl).trim();
        sseBuffer = sseBuffer.slice(nl + 1);
        if (line.startsWith('data:')) {
          handlePayload(line.slice(5).trim());
        }
        nl = sseBuffer.indexOf('\n');
      }
    }
    sseBuffer += decoder.decode();
    for (const rem of sseBuffer.split(/\r?\n/)) {
      const trimmed = rem.trim();
      if (trimmed.startsWith('data:')) {
        handlePayload(trimmed.slice(5).trim());
      }
    }

    const toolCalls: ParsedToolCall[] = [...toolAccum.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, entry]) => {
        const parsed = repairAndParseToolArgs(entry.rawArgs);
        return {
          id: entry.id,
          name: entry.name.trim(),
          arguments: parsed.args,
          ...(parsed.parseError ? { parseError: parsed.parseError } : {}),
        };
      })
      .filter((tc) => tc.name.length > 0);

    const totalMs = Math.max(1, Date.now() - startedAt);
    const ttftMs = promptMsOverride ?? (firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs);
    const genMs = evalMsOverride ?? Math.max(1, totalMs - ttftMs);

    const cacheStats: ProviderCacheStats | undefined =
      cachedTokens > 0 || promptEvalCount > 0
        ? {
            cachedInputTokens: cachedTokens,
            cacheWriteTokens: 0,
            uncachedInputTokens: Math.max(0, promptEvalCount - cachedTokens),
            estimatedCostUsd: 0,
            cacheSource: cachedTokens > 0 ? 'provider-reported' : 'kv-slot-estimated',
          }
        : undefined;

    return {
      content,
      thinking,
      ...(thinking ? { reasoningContent: thinking } : {}),
      toolCalls,
      promptEvalCount,
      promptEvalDurationMs: ttftMs,
      evalCount,
      evalDurationMs: genMs,
      loadDurationMs: 0,
      totalDurationMs: totalMs,
      ...(cacheStats ? { cacheStats } : {}),
    };
  }
}
