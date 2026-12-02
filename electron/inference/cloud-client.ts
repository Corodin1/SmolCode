import type {
  CloudProvider,
  EffortLevel,
  OllamaModelInfo,
  ProviderCacheStats,
} from '../../src/shared/types';
import {
  repairAndParseToolArgs,
  type OllamaChatMessage,
  type OllamaChatRequest,
  type OllamaChatResponse,
  type OllamaToolDef,
  type ParsedToolCall,
} from '../ollama/client';
import { estimateRequestCostUsd } from './pricing';

export const DEFAULT_CLOUD_BASE_URLS: Record<CloudProvider, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  mistral: 'https://api.mistral.ai/v1',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

export function resolveCloudBaseUrl(
  provider: CloudProvider,
  override?: string,
): string {
  const clean = (override ?? '').trim().replace(/\/+$/, '');
  return clean || DEFAULT_CLOUD_BASE_URLS[provider];
}

export interface RawCloudModelMetadata {
  context_length?: number;
  context_window?: number;
  max_model_len?: number;
  max_context_length?: number;
  input_token_limit?: number;
  max_input_tokens?: number;
  inputTokenLimit?: number;
  top_provider?: { context_length?: number };
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
  };
  supported_parameters?: string[];
  capabilities?: {
    completion_chat?: boolean;
    function_calling?: boolean;
    vision?: boolean;
  };
}

function parseExplicitContextTag(lowerId: string): number | null {
  const mMatch = lowerId.match(/(?:^|[-_/:])(\d+(?:\.\d+)?)m(?:b|[-_/:]|$)/);
  if (mMatch) {
    const val = Math.round(Number(mMatch[1]) * 1_000_000);
    if (Number.isFinite(val) && val >= 32_000) return val;
  }
  const kMatch = lowerId.match(/(?:^|[-_/:])(128|160|200|256|300|400|500|512|1000|1024)k(?:[-_/:]|$)/);
  if (kMatch) {
    const num = Number(kMatch[1]);
    if (num === 128) return 131_072;
    if (num === 256) return 262_144;
    if (num === 512) return 524_288;
    if (num === 1024) return 1_048_576;
    return num * 1000;
  }
  return null;
}

/**
 * Matches API-reported or model-family-accurate context window sizes across cloud providers.
 */
export function inferCloudContextLength(
  provider: CloudProvider,
  id: string,
  rawMeta?: RawCloudModelMetadata,
): number {
  const apiCandidates = [
    rawMeta?.inputTokenLimit,
    rawMeta?.context_length,
    rawMeta?.context_window,
    rawMeta?.max_model_len,
    rawMeta?.max_context_length,
    rawMeta?.max_input_tokens,
    rawMeta?.input_token_limit,
    rawMeta?.top_provider?.context_length,
  ];
  for (const val of apiCandidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 4096) {
      return Math.round(val);
    }
  }

  const lower = id.toLowerCase();
  const explicitTag = parseExplicitContextTag(lower);
  if (explicitTag !== null) return explicitTag;

  if (provider === 'gemini' || lower.includes('gemini/')) {
    if (lower.includes('gemma-3')) return 131_072;
    if (lower.startsWith('gemma')) return 32_768;
    return 1_048_576;
  }

  if (provider === 'anthropic' || lower.includes('anthropic/')) {
    if (/claude-(?:opus-5|sonnet-5|fable-5|5[.-])|claude-5/i.test(lower)) {
      return 1_000_000;
    }
    return 200_000;
  }

  if (provider === 'deepseek' || lower.includes('deepseek')) {
    if (/deepseek[-_/]v4|deepseek[-_/]flash/i.test(lower)) {
      return 1_000_000;
    }
    return 131_072;
  }

  if (
    provider === 'mistral' ||
    lower.includes('mistral') ||
    lower.includes('codestral') ||
    lower.includes('devstral') ||
    lower.includes('magistral')
  ) {
    if (/codestral|devstral|mistral-(?:large|medium)-25/i.test(lower)) {
      return 256_000;
    }
    return 131_072;
  }

  if (provider === 'nvidia') {
    if (/llama-4|kimi-k(?:2\.5|3)/i.test(lower)) {
      return 256_000;
    }
    return 131_072;
  }

  // OpenAI & OpenRouter fallback heuristics
  if (/gpt-(?:5\.5|5\.6|6)|gpt-4\.1/i.test(lower)) return 1_000_000;
  if (/gpt-5/i.test(lower)) return 400_000;
  if (/^(?:openai\/)?(?:o1|o3|o4)\b/i.test(lower)) return 200_000;
  return 128_000;
}

function isOpenAiReasoningModel(modelId: string): boolean {
  return /^(o1|o3|o4|gpt-5|gpt-6)([-_.]|$)/i.test(modelId.trim());
}

function isNonChatModelId(id: string): boolean {
  return /(embedding|-embed|rerank|nvclip|parakeet|canary|mistral-ocr|voxtral|whisper|tts|dall-e|moderation|realtime|audio|transcribe|sora|babbage|davinci|gpt-image|chatgpt-image|imagen|veo|aqa|robotics)/i.test(
    id,
  );
}

function scoreModelOrder(provider: CloudProvider, id: string): number {
  const lower = id.toLowerCase();
  if (provider === 'anthropic') {
    if (lower.includes('sonnet')) return 0;
    if (lower.includes('opus')) return 1;
    if (lower.includes('haiku')) return 2;
    return 6;
  }
  if (provider === 'openai') {
    if (lower.startsWith('gpt-5')) return 0;
    if (lower.startsWith('gpt-4.1')) return 1;
    if (lower.startsWith('o4') || lower.startsWith('o3')) return 2;
    if (lower.startsWith('gpt-4o')) return 3;
    if (lower.includes('codex')) return 4;
    return 10;
  }
  if (provider === 'deepseek') {
    if (lower === 'deepseek-chat') return 0;
    if (lower === 'deepseek-reasoner') return 1;
    return 5;
  }
  if (provider === 'mistral') {
    if (lower.includes('devstral')) return 0;
    if (lower.includes('codestral')) return 1;
    if (lower.includes('mistral-large')) return 2;
    if (lower.includes('magistral')) return 3;
    if (lower.includes('mistral-medium')) return 4;
    if (lower.includes('mistral-small')) return 5;
    if (lower.includes('ministral')) return 6;
    return 8;
  }
  if (provider === 'nvidia') {
    if (lower.includes('kimi')) return 0;
    if (lower.startsWith('nvidia/') && lower.includes('nemotron')) return 1;
    if (lower.includes('deepseek')) return 2;
    if (lower.includes('qwen')) return 3;
    if (lower.startsWith('meta/llama')) return 4;
    if (lower.startsWith('mistralai/')) return 5;
    return 8;
  }
  if (provider === 'openrouter') {
    if (lower === 'openrouter/free') return 0;
    if (lower.includes('nvidia/nemotron') || lower.includes('nemotron')) return 1;
    if (lower.includes('anthropic/claude')) return 2;
    if (lower.includes('openai/gpt')) return 3;
    if (lower.includes('deepseek')) return 4;
    if (lower.includes('google/gemini')) return 5;
    if (lower.includes('qwen')) return 6;
    if (lower.includes('meta-llama')) return 7;
    if (lower.includes('mistral')) return 8;
    return 10;
  }
  // gemini
  if (lower.includes('gemini-2.5-pro') || lower.includes('gemini-3')) return 0;
  if (lower.includes('gemini-2.5-flash')) return 1;
  if (lower.includes('pro')) return 2;
  if (lower.includes('flash')) return 3;
  return 8;
}

type SchemaRecord = Record<string, unknown>;

const GEMINI_SCHEMA_ALLOWED_KEYS = new Set([
  'type',
  'format',
  'title',
  'description',
  'nullable',
  'enum',
  'maxItems',
  'minItems',
  'properties',
  'required',
  'minProperties',
  'maxProperties',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'example',
  'anyOf',
  'propertyOrdering',
  'items',
]);

const GEMINI_SCHEMA_HANDLED_KEYS = new Set([
  'type',
  'properties',
  'items',
  'prefixItems',
  'anyOf',
  'any_of',
  'oneOf',
  'one_of',
  'allOf',
  'const',
  'enum',
  '$ref',
  '$defs',
  'definitions',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);

function isPlainRecord(val: unknown): val is SchemaRecord {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function resolveJsonPointer(root: SchemaRecord, ref: string): SchemaRecord | undefined {
  if (!ref.startsWith('#/')) return undefined;
  const parts = ref
    .slice(2)
    .split('/')
    .map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const part of parts) {
    if (!isPlainRecord(cur)) return undefined;
    cur = cur[part];
  }
  return isPlainRecord(cur) ? cur : undefined;
}

function mergeSanitizedSchemas(base: SchemaRecord, overlay: SchemaRecord): SchemaRecord {
  const merged: SchemaRecord = { ...base, ...overlay };
  if (isPlainRecord(base.properties) && isPlainRecord(overlay.properties)) {
    merged.properties = { ...base.properties, ...overlay.properties };
  }
  if (Array.isArray(base.required) || Array.isArray(overlay.required)) {
    const reqSet = new Set<string>();
    for (const r of (base.required as unknown[]) ?? []) {
      if (typeof r === 'string') reqSet.add(r);
    }
    for (const r of (overlay.required as unknown[]) ?? []) {
      if (typeof r === 'string') reqSet.add(r);
    }
    if (reqSet.size > 0) merged.required = Array.from(reqSet);
  }
  return merged;
}

function sanitizeGeminiSchemaNode(
  schema: SchemaRecord,
  root: SchemaRecord,
  seenRefs: Set<string>,
): { schema: SchemaRecord; isNullOnly: boolean } {
  if (typeof schema.$ref === 'string') {
    const ref = schema.$ref;
    const sibling: SchemaRecord = {};
    for (const [k, v] of Object.entries(schema)) {
      if (k !== '$ref') sibling[k] = v;
    }
    const hasSiblings = Object.keys(sibling).length > 0;
    const siblingResult = hasSiblings
      ? sanitizeGeminiSchemaNode(sibling, root, seenRefs)
      : { schema: {}, isNullOnly: false };

    if (!seenRefs.has(ref)) {
      const target = resolveJsonPointer(root, ref);
      if (target) {
        const nextSeen = new Set(seenRefs);
        nextSeen.add(ref);
        const targetResult = sanitizeGeminiSchemaNode(target, root, nextSeen);
        const merged = mergeSanitizedSchemas(targetResult.schema, siblingResult.schema);
        return {
          schema: merged,
          isNullOnly: targetResult.isNullOnly && !hasSiblings,
        };
      }
    }
    if (Object.keys(siblingResult.schema).length > 0) {
      return siblingResult;
    }
    return { schema: { type: 'object' }, isNullOnly: false };
  }

  let out: SchemaRecord = {};
  let isNullOnly = false;

  if (Array.isArray(schema.allOf)) {
    for (const branch of schema.allOf) {
      if (!isPlainRecord(branch)) continue;
      const res = sanitizeGeminiSchemaNode(branch, root, seenRefs);
      out = mergeSanitizedSchemas(out, res.schema);
    }
  }

  for (const [key, val] of Object.entries(schema)) {
    if (GEMINI_SCHEMA_HANDLED_KEYS.has(key)) continue;
    if (GEMINI_SCHEMA_ALLOWED_KEYS.has(key) && val !== undefined) {
      out[key] = val;
    }
  }

  if (
    typeof schema.exclusiveMinimum === 'number' &&
    out.minimum === undefined &&
    typeof schema.minimum !== 'number'
  ) {
    out.minimum = schema.exclusiveMinimum;
  }
  if (
    typeof schema.exclusiveMaximum === 'number' &&
    out.maximum === undefined &&
    typeof schema.maximum !== 'number'
  ) {
    out.maximum = schema.exclusiveMaximum;
  }

  if (isPlainRecord(schema.properties)) {
    const cleanedProps: SchemaRecord = {};
    for (const [pk, pv] of Object.entries(schema.properties)) {
      if (isPlainRecord(pv)) {
        cleanedProps[pk] = sanitizeGeminiSchemaNode(pv, root, seenRefs).schema;
      } else if (pv === true) {
        cleanedProps[pk] = { type: 'string' };
      } else if (pv !== false) {
        cleanedProps[pk] = pv;
      }
    }
    out.properties = isPlainRecord(out.properties)
      ? { ...out.properties, ...cleanedProps }
      : cleanedProps;
  }

  const rawItems = schema.items !== undefined ? schema.items : schema.prefixItems;
  if (isPlainRecord(rawItems)) {
    out.items = sanitizeGeminiSchemaNode(rawItems, root, seenRefs).schema;
  } else if (Array.isArray(rawItems)) {
    const itemSchemas = rawItems
      .filter(isPlainRecord)
      .map((item) => sanitizeGeminiSchemaNode(item, root, seenRefs).schema);
    if (itemSchemas.length === 1) {
      out.items = itemSchemas[0];
    } else if (itemSchemas.length > 1) {
      out.items = { anyOf: itemSchemas };
    } else {
      out.items = { type: 'string' };
    }
  }

  const hasObjectOrArrayStructure = Boolean(out.properties || out.items);
  const hasUnionKeywords = Boolean(
    schema.anyOf || schema.any_of || schema.oneOf || schema.one_of,
  );

  if (Array.isArray(schema.type)) {
    const hasNull = schema.type.includes('null');
    const nonNull = schema.type.filter(
      (t): t is string => typeof t === 'string' && t !== 'null',
    );
    if (hasNull) out.nullable = true;
    if (nonNull.length === 1) {
      out.type = nonNull[0];
    } else if (nonNull.length > 1) {
      if (!out.anyOf) {
        out.anyOf = nonNull.map((t) => ({ type: t }));
      }
    } else {
      if (!hasObjectOrArrayStructure && !hasUnionKeywords) isNullOnly = true;
      out.type = 'string';
    }
  } else if (schema.type === 'null') {
    out.nullable = true;
    if (!hasObjectOrArrayStructure && !hasUnionKeywords) isNullOnly = true;
    out.type = 'string';
  } else if (typeof schema.type === 'string') {
    out.type = schema.type;
  }

  if ('const' in schema && schema.const !== undefined) {
    const c = schema.const;
    if (c === null) {
      out.nullable = true;
      if (!out.type) out.type = 'string';
      if (!hasObjectOrArrayStructure && !hasUnionKeywords) isNullOnly = true;
    } else if (typeof c === 'string') {
      if (!out.type) out.type = 'string';
      if (!Array.isArray(schema.enum)) out.enum = [c];
    } else if (typeof c === 'boolean') {
      if (!out.type) out.type = 'boolean';
    } else if (typeof c === 'number') {
      if (!out.type) out.type = Number.isInteger(c) ? 'integer' : 'number';
    }
  }

  if (Array.isArray(schema.enum)) {
    if (schema.enum.some((v) => v === null)) {
      out.nullable = true;
    }
    const nonNullEnum = schema.enum.filter((v) => v !== null && v !== undefined);
    if (nonNullEnum.length > 0) {
      if (!out.type || out.type === 'string') {
        out.type = 'string';
        out.enum = nonNullEnum.map((v) => String(v));
      } else if (nonNullEnum.every((v) => typeof v === 'string')) {
        out.enum = nonNullEnum;
      }
    }
  }

  const rawUnion = schema.anyOf ?? schema.any_of ?? schema.oneOf ?? schema.one_of;
  if (Array.isArray(rawUnion)) {
    const cleanedBranches: SchemaRecord[] = [];
    let hasNullBranch = false;
    for (const branch of rawUnion) {
      if (!isPlainRecord(branch)) continue;
      const res = sanitizeGeminiSchemaNode(branch, root, seenRefs);
      if (res.isNullOnly) {
        hasNullBranch = true;
      } else {
        cleanedBranches.push(res.schema);
      }
    }
    if (hasNullBranch) {
      out.nullable = true;
    }
    if (cleanedBranches.length === 1) {
      out = mergeSanitizedSchemas(cleanedBranches[0], out);
    } else if (cleanedBranches.length > 1) {
      out.anyOf = cleanedBranches;
    } else if (hasNullBranch && !hasObjectOrArrayStructure) {
      isNullOnly = true;
      out.type = out.type ?? 'string';
    }
  }

  if (!out.type && out.properties) {
    out.type = 'object';
  }
  if (out.type === 'array' && !out.items) {
    out.items = { type: 'string' };
  }
  if (Array.isArray(out.required) && isPlainRecord(out.properties)) {
    const propKeys = new Set(Object.keys(out.properties));
    const filteredReq = out.required.filter(
      (r): r is string => typeof r === 'string' && propKeys.has(r),
    );
    if (filteredReq.length > 0) {
      out.required = filteredReq;
    } else {
      delete out.required;
    }
  }

  return { schema: out, isNullOnly };
}

/**
 * Recursively converts a JSON Schema into Gemini's OpenAPI-subset Schema proto,
 * sanitizing combinators (`anyOf`/`oneOf`/`allOf`), `$ref`s, nullable types, and unsupported keywords.
 */
export function sanitizeGeminiSchema(
  schema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!isPlainRecord(schema)) {
    return { type: 'object', properties: {} };
  }
  return sanitizeGeminiSchemaNode(schema, schema, new Set()).schema;
}

async function parseErrorResponse(res: Response, label: string): Promise<Error> {
  let detail: string;
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof json.error === 'string') detail = json.error;
      else if (json.error?.message) detail = json.error.message;
      else if (json.message) detail = json.message;
      else detail = text.slice(0, 240);
    } catch {
      detail = text.slice(0, 240);
    }
  } catch {
    detail = res.statusText;
  }
  return new Error(`${label} failed (${res.status}): ${detail || res.statusText}`);
}

interface StreamWatchdog {
  signal: AbortSignal;
  touch: () => void;
  timedOut: () => boolean;
  timeoutError: () => Error;
  dispose: () => void;
}

/**
 * Activity-resetting idle watchdog for cloud SSE streams.
 * Resets on response headers and every received chunk (including SSE keep-alive comments),
 * so long-running DeepSeek/Gemini reasoning turns aren't killed mid-stream by wall-clock timers.
 */
function createStreamWatchdog(
  parentSignal: AbortSignal | undefined,
  idleTimeoutMs: number,
  label: string,
): StreamWatchdog {
  const controller = new AbortController();
  let didTimeout = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      didTimeout = true;
      controller.abort(
        new Error(
          `${label} stalled with no stream data for ${Math.round(idleTimeoutMs / 1000)}s.`,
        ),
      );
    }, idleTimeoutMs);
  };

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  arm();

  return {
    signal: controller.signal,
    touch: () => {
      if (!didTimeout && !controller.signal.aborted) {
        arm();
      }
    },
    timedOut: () => didTimeout,
    timeoutError: () =>
      new Error(
        `${label} stalled with no stream data for ${Math.round(idleTimeoutMs / 1000)}s.`,
      ),
    dispose: () => {
      if (timer) clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

/**
 * Splits inline `<think>...</think>` spans inside streamed `delta.content` chunks
 * into separate thinking vs. answer callbacks with minimal buffering.
 */
function createThinkTagSplitter(
  onThinking: (text: string) => void,
  onContent: (text: string) => void,
): { push: (chunk: string) => void; flush: () => void } {
  let inThink = false;
  let pending = '';

  const trailingTagPrefixLen = (buf: string, tag: string): number => {
    const maxLen = Math.min(buf.length, tag.length - 1);
    for (let len = maxLen; len > 0; len--) {
      if (tag.startsWith(buf.slice(-len))) {
        return len;
      }
    }
    return 0;
  };

  const drain = (isEnd: boolean) => {
    while (pending.length > 0) {
      const targetTag = inThink ? '</think>' : '<think>';
      const idx = pending.indexOf(targetTag);
      if (idx !== -1) {
        const before = pending.slice(0, idx);
        if (before) {
          if (inThink) onThinking(before);
          else onContent(before);
        }
        pending = pending.slice(idx + targetTag.length);
        inThink = !inThink;
        continue;
      }
      if (isEnd) {
        if (inThink) onThinking(pending);
        else onContent(pending);
        pending = '';
        break;
      }
      const holdLen = trailingTagPrefixLen(pending, targetTag);
      const emit = pending.slice(0, pending.length - holdLen);
      if (emit) {
        if (inThink) onThinking(emit);
        else onContent(emit);
      }
      pending = holdLen > 0 ? pending.slice(-holdLen) : '';
      break;
    }
  };

  return {
    push: (chunk: string) => {
      if (!chunk) return;
      pending += chunk;
      drain(false);
    },
    flush: () => {
      drain(true);
    },
  };
}

export class CloudClient {
  async listModels(
    provider: CloudProvider,
    apiKey: string,
    baseUrlOverride?: string,
  ): Promise<OllamaModelInfo[]> {
    const key = apiKey.trim();
    if (!key) {
      throw new Error(`No API key configured for ${provider}.`);
    }
    const base = resolveCloudBaseUrl(provider, baseUrlOverride);

    if (provider === 'gemini') {
      const url = `${base}/models?key=${encodeURIComponent(key)}&pageSize=100`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        throw await parseErrorResponse(res, 'Gemini /models');
      }
      const data = (await res.json()) as {
        models?: Array<{
          name: string;
          displayName?: string;
          inputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const filtered = (data.models ?? [])
        .filter((m) => {
          const id = m.name.replace(/^models\//, '');
          const supportsGen = (m.supportedGenerationMethods ?? []).includes('generateContent');
          return supportsGen && !isNonChatModelId(id);
        })
        .map((m): OllamaModelInfo => {
          const id = m.name.replace(/^models\//, '');
          const isThinking = /gemini-2\.5|gemini-3|thinking/i.test(id);
          return {
            name: id,
            displayName: m.displayName || id,
            provider: 'gemini',
            sizeBytes: 0,
            parameterSize: 'Cloud',
            quantizationLevel: 'API',
            capabilities: {
              tools: !id.toLowerCase().startsWith('gemma'),
              thinking: isThinking,
              vision: true,
            },
            contextLength: inferCloudContextLength('gemini', id, m),
          };
        });
      filtered.sort(
        (a, b) =>
          scoreModelOrder('gemini', a.name) - scoreModelOrder('gemini', b.name) ||
          a.name.localeCompare(b.name),
      );
      return filtered;
    }

    if (provider === 'anthropic') {
      const res = await fetch(`${base}/models`, {
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw await parseErrorResponse(res, 'Anthropic /models');
      }
      const data = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string } & RawCloudModelMetadata>;
      };
      const items = (data.data ?? [])
        .filter((m) => Boolean(m.id))
        .map((m): OllamaModelInfo => ({
          name: m.id,
          displayName: m.display_name || m.id,
          provider: 'anthropic',
          sizeBytes: 0,
          parameterSize: 'Cloud',
          quantizationLevel: 'API',
          capabilities: {
            tools: true,
            thinking: /claude-(3-7|sonnet-4|opus-4|4|5)/i.test(m.id),
            vision: true,
          },
          contextLength: inferCloudContextLength('anthropic', m.id, m),
        }));
      items.sort(
        (a, b) =>
          scoreModelOrder('anthropic', a.name) - scoreModelOrder('anthropic', b.name) ||
          a.name.localeCompare(b.name),
      );
      return items;
    }

    // OpenAI, DeepSeek, Mistral, NVIDIA NIM, and OpenRouter share /models with Bearer auth
    const res = await fetch(`${base}/models`, {
      headers: {
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw await parseErrorResponse(res, `${provider} /models`);
    }
    const data = (await res.json()) as {
      data?: Array<{ id: string } & RawCloudModelMetadata>;
    };
    const items = (data.data ?? [])
      .filter((m) => {
        if (!m.id || m.capabilities?.completion_chat === false) return false;
        if (
          provider === 'openrouter' &&
          Array.isArray(m.architecture?.output_modalities) &&
          m.architecture.output_modalities.length > 0 &&
          !m.architecture.output_modalities.includes('text')
        ) {
          return false;
        }
        return !isNonChatModelId(m.id);
      })
      .map((m): OllamaModelInfo => {
        const id = m.id;
        const lower = id.toLowerCase();
        const supportedParams = Array.isArray(m.supported_parameters)
          ? m.supported_parameters
          : null;
        const promptCost = m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) : NaN;
        const completionCost =
          m.pricing?.completion !== undefined ? Number(m.pricing.completion) : NaN;
        const isFree =
          provider === 'openrouter' &&
          (lower.endsWith(':free') ||
            lower === 'openrouter/free' ||
            (Number.isFinite(promptCost) &&
              Number.isFinite(completionCost) &&
              promptCost === 0 &&
              completionCost === 0));
        const isThinking =
          provider === 'deepseek'
            ? lower.includes('reasoner') || lower.includes('r1') || lower.includes('v4')
            : provider === 'mistral'
              ? /magistral|reasoning/i.test(lower)
              : provider === 'nvidia'
                ? /(deepseek-r1|deepseek-v3\.2|qwq|qwen3|kimi|thinking|reasoning|nemotron.*(?:ultra|super)|gpt-oss)/i.test(
                    lower,
                  )
                : provider === 'openrouter'
                  ? Boolean(
                      supportedParams?.includes('reasoning') ||
                        supportedParams?.includes('include_reasoning') ||
                        /(claude|reasoner|r1|v4|o3|o4|gpt-5|gpt-6|thinking|nemotron|qwq|qwen3)/i.test(
                          lower,
                        ),
                    )
                  : isOpenAiReasoningModel(id);
        return {
          name: id,
          displayName: id,
          provider,
          sizeBytes: 0,
          parameterSize: isFree ? 'Free' : 'Cloud',
          quantizationLevel: 'API',
          ...(provider === 'openrouter' ? { isFree } : {}),
          capabilities: {
            tools:
              provider === 'openrouter' && supportedParams
                ? supportedParams.includes('tools')
                : (m.capabilities?.function_calling ?? true),
            thinking: isThinking,
            vision:
              (provider === 'openrouter' &&
                (Array.isArray(m.architecture?.input_modalities)
                  ? m.architecture.input_modalities.includes('image')
                  : true)) ||
              (provider === 'mistral' &&
                (m.capabilities?.vision ??
                  /(pixtral|mistral-large|mistral-medium|mistral-small|magistral|ministral)/i.test(
                    lower,
                  ))) ||
              (provider === 'nvidia' &&
                /(vision|vl|neva|vila|pixtral|llama-3\.2.*vision|llama-4|nemotron.*vl|gemma-3)/i.test(
                  lower,
                )) ||
              (provider === 'openai' &&
                /(gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3|o4|vision)/i.test(lower)),
          },
          contextLength: inferCloudContextLength(provider, id, m),
        };
      });

    items.sort(
      (a, b) =>
        Number(Boolean(b.isFree)) - Number(Boolean(a.isFree)) ||
        scoreModelOrder(provider, a.name) - scoreModelOrder(provider, b.name) ||
        a.name.localeCompare(b.name),
    );
    return provider === 'openrouter' ? items : items.slice(0, 250);
  }

  async fetchOpenRouterAccountTier(
    apiKey: string,
    baseUrlOverride?: string,
  ): Promise<'free' | 'paid' | undefined> {
    const key = apiKey.trim();
    if (!key) return undefined;
    const base = resolveCloudBaseUrl('openrouter', baseUrlOverride);
    try {
      const res = await fetch(`${base}/key`, {
        headers: {
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) return undefined;
      const json = (await res.json()) as {
        data?: {
          is_free_tier?: boolean;
          limit_remaining?: number | null;
        };
      };
      const info = json.data;
      if (!info) return undefined;
      if (typeof info.limit_remaining === 'number' && info.limit_remaining > 0) {
        return 'paid';
      }
      if (info.is_free_tier === true) return 'free';
      if (info.is_free_tier === false) return 'paid';
      return undefined;
    } catch {
      return undefined;
    }
  }

  async chatStream(
    provider: CloudProvider,
    apiKey: string,
    req: OllamaChatRequest,
    opts?: { baseUrl?: string; effort?: EffortLevel },
  ): Promise<OllamaChatResponse> {
    const key = apiKey.trim();
    if (!key) {
      throw new Error(`No API key configured for ${provider}.`);
    }
    const base = resolveCloudBaseUrl(provider, opts?.baseUrl);

    if (provider === 'anthropic') {
      return this.streamAnthropic(base, key, req, opts?.effort);
    }
    if (provider === 'gemini') {
      return this.streamGemini(base, key, req, opts?.effort);
    }
    return this.streamOpenAiCompatible(provider, base, key, req, opts?.effort);
  }

  private async streamOpenAiCompatible(
    provider: 'openai' | 'deepseek' | 'mistral' | 'nvidia' | 'openrouter',
    base: string,
    apiKey: string,
    req: OllamaChatRequest,
    effort?: EffortLevel,
  ): Promise<OllamaChatResponse> {
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;

    const isDeepSeekThinking =
      provider === 'deepseek' &&
      (req.think === true ||
        (req.think !== false && /reasoner|r1|v4/i.test(req.model)));
    const formattedMessages = this.formatOpenAiMessages(req.messages, {
      ensureReasoningOnToolCalls: isDeepSeekThinking,
      includeReasoningInMessages:
        provider === 'deepseek' || provider === 'openrouter',
      strictAlphanumericToolIds: provider === 'mistral',
      emptyAssistantContent: provider === 'mistral' ? '' : null,
    });
    const isReasoning =
      provider === 'openai' && isOpenAiReasoningModel(req.model);

    const body: Record<string, unknown> = {
      model: req.model,
      messages: formattedMessages,
      stream: true,
    };

    if (provider === 'deepseek' && req.think !== undefined) {
      body.thinking = { type: req.think ? 'enabled' : 'disabled' };
    }

    if (
      provider === 'openai' ||
      provider === 'openrouter' ||
      provider === 'deepseek' ||
      provider === 'nvidia'
    ) {
      body.stream_options = { include_usage: true };
    }
    if (provider === 'openai' && req.promptCacheKey) {
      body.prompt_cache_key = req.promptCacheKey;
    }

    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.function.name,
          description: t.function.description,
          parameters: t.function.parameters,
        },
      }));
    }

    if (req.format === 'json' || (req.format && typeof req.format === 'object')) {
      body.response_format = { type: 'json_object' };
    }

    if (isReasoning) {
      if (effort) {
        body.reasoning_effort = effort === 'xhigh' ? 'high' : effort;
      }
      if (req.options?.num_predict) {
        body.max_completion_tokens = req.options.num_predict;
      }
    } else {
      if (req.options?.temperature !== undefined) {
        body.temperature = req.options.temperature;
      }
      if (req.options?.num_predict) {
        const lowerModel = req.model.toLowerCase();
        const isLegacyDeepSeekChat =
          provider === 'deepseek' &&
          !lowerModel.includes('reasoner') &&
          !lowerModel.includes('r1') &&
          !lowerModel.includes('v4');
        body.max_tokens = isLegacyDeepSeekChat
          ? Math.min(req.options.num_predict, 8192)
          : provider === 'nvidia'
            ? Math.min(req.options.num_predict, 16_384)
            : req.options.num_predict;
      }
    }

    const idleTimeoutMs = provider === 'nvidia' ? 300_000 : 180_000;
    const watchdog = createStreamWatchdog(
      req.signal,
      idleTimeoutMs,
      `${provider} /chat/completions`,
    );

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = 'https://smolcode.dev';
        headers['X-Title'] = 'SmolCode';
      }
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: watchdog.signal,
      });

      watchdog.touch();

      if (!res.ok) {
        throw await parseErrorResponse(res, `${provider} /chat/completions`);
      }
      if (!res.body) {
        throw new Error(`${provider} /chat/completions returned empty response body`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let rawBodyBuffer = '';
      let sawSseData = false;
      let sawDone = false;
      let content = '';
      let thinking = '';
      let promptEvalCount = 0;
      let evalCount = 0;
      let cachedInputTokens = 0;

      const emitThinking = (delta: string) => {
        if (!delta) return;
        if (firstTokenAt === null) firstTokenAt = Date.now();
        thinking += delta;
        req.onThinkingDelta?.(delta);
      };
      const emitContent = (delta: string) => {
        if (!delta) return;
        if (firstTokenAt === null) firstTokenAt = Date.now();
        content += delta;
        req.onContentDelta?.(delta);
      };
      const thinkSplitter = createThinkTagSplitter(emitThinking, emitContent);

      const toolAccum = new Map<
        number,
        { id: string; name: string; rawArgs: string }
      >();

      const handleDataPayload = (payload: string) => {
        if (!payload) return;
        sawSseData = true;
        if (payload === '[DONE]') {
          sawDone = true;
          return;
        }
        let chunk: {
          error?: { message?: string } | string;
          choices?: Array<{
            delta?: {
              content?:
                | string
                | Array<{
                    type?: string;
                    text?: string;
                    thinking?: Array<{ type?: string; text?: string }>;
                  }>
                | null;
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
            prompt_cache_hit_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
          };
        };
        try {
          chunk = JSON.parse(payload);
        } catch {
          return;
        }

        if (chunk.error) {
          const errMsg =
            typeof chunk.error === 'string'
              ? chunk.error
              : chunk.error.message || JSON.stringify(chunk.error);
          throw new Error(`${provider} stream error: ${errMsg}`);
        }

        if (chunk.usage) {
          promptEvalCount = chunk.usage.prompt_tokens ?? promptEvalCount;
          evalCount = chunk.usage.completion_tokens ?? evalCount;
          const hit =
            chunk.usage.prompt_cache_hit_tokens ??
            chunk.usage.prompt_tokens_details?.cached_tokens;
          if (typeof hit === 'number') {
            cachedInputTokens = Math.max(cachedInputTokens, hit);
          }
        }

        const delta = chunk.choices?.[0]?.delta;
        if (!delta) return;

        const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
        if (reasoningDelta) {
          emitThinking(reasoningDelta);
        }
        if (typeof delta.content === 'string' && delta.content) {
          thinkSplitter.push(delta.content);
        } else if (Array.isArray(delta.content)) {
          for (const part of delta.content) {
            if (part?.type === 'thinking' && Array.isArray(part.thinking)) {
              for (const tp of part.thinking) {
                if (tp?.text) {
                  emitThinking(tp.text);
                }
              }
            } else if (part?.type === 'text' && part.text) {
              thinkSplitter.push(part.text);
            }
          }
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
            if (existing.name) {
              req.onToolCallProgress?.({ name: existing.name, rawArgs: existing.rawArgs });
            }
          }
        }
      };

      while (!sawDone) {
        const { value, done } = await reader.read();
        if (done) break;
        watchdog.touch();
        const decoded = decoder.decode(value, { stream: true });
        if (!sawSseData && rawBodyBuffer.length < 262_144) {
          rawBodyBuffer += decoded;
        }
        sseBuffer += decoded;
        let nl = sseBuffer.indexOf('\n');
        while (nl !== -1) {
          const line = sseBuffer.slice(0, nl).trim();
          sseBuffer = sseBuffer.slice(nl + 1);
          if (line.startsWith('data:')) {
            handleDataPayload(line.slice(5).trim());
            if (sawDone) break;
          }
          nl = sseBuffer.indexOf('\n');
        }
      }
      if (sawDone) {
        await reader.cancel().catch(() => {});
      } else {
        const tailDecoded = decoder.decode();
        if (!sawSseData && rawBodyBuffer.length < 262_144) {
          rawBodyBuffer += tailDecoded;
        }
        sseBuffer += tailDecoded;
        for (const rem of sseBuffer.split(/\r?\n/)) {
          const trimmed = rem.trim();
          if (trimmed.startsWith('data:')) {
            handleDataPayload(trimmed.slice(5).trim());
          }
        }
      }

      if (!sawSseData && rawBodyBuffer.trim().startsWith('{')) {
        try {
          const nonStream = JSON.parse(rawBodyBuffer) as {
            error?: { message?: string } | string;
            choices?: Array<{
              message?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
                tool_calls?: Array<{
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              prompt_cache_hit_tokens?: number;
              prompt_tokens_details?: { cached_tokens?: number };
            };
          };
          if (nonStream.error) {
            const errMsg =
              typeof nonStream.error === 'string'
                ? nonStream.error
                : nonStream.error.message || JSON.stringify(nonStream.error);
            throw new Error(`${provider} error: ${errMsg}`);
          }
          if (nonStream.usage) {
            promptEvalCount = nonStream.usage.prompt_tokens ?? promptEvalCount;
            evalCount = nonStream.usage.completion_tokens ?? evalCount;
            const hit =
              nonStream.usage.prompt_cache_hit_tokens ??
              nonStream.usage.prompt_tokens_details?.cached_tokens;
            if (typeof hit === 'number') {
              cachedInputTokens = Math.max(cachedInputTokens, hit);
            }
          }
          const msg = nonStream.choices?.[0]?.message;
          if (msg) {
            const r = msg.reasoning_content ?? msg.reasoning;
            if (r) emitThinking(r);
            if (msg.content) thinkSplitter.push(msg.content);
            msg.tool_calls?.forEach((tc, idx) => {
              toolAccum.set(idx, {
                id: tc.id || `call_${idx}`,
                name: tc.function?.name ?? '',
                rawArgs: tc.function?.arguments ?? '',
              });
            });
          }
        } catch (parseErr) {
          if (parseErr instanceof Error && parseErr.message.startsWith(`${provider} error:`)) {
            throw parseErr;
          }
        }
      }

      thinkSplitter.flush();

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
      const ttftMs = firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs;
      const genMs = Math.max(1, totalMs - ttftMs);
      const uncachedInputTokens = Math.max(0, promptEvalCount - cachedInputTokens);
      const cacheStats: ProviderCacheStats | undefined =
        promptEvalCount > 0 || cachedInputTokens > 0
          ? {
              cachedInputTokens,
              cacheWriteTokens: 0,
              uncachedInputTokens,
              estimatedCostUsd: estimateRequestCostUsd({
                provider,
                model: req.model,
                uncachedInputTokens,
                cachedInputTokens,
                cacheWriteTokens: 0,
                outputTokens: evalCount,
              }),
              cacheSource: 'provider-reported',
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
    } catch (err) {
      if (watchdog.timedOut()) {
        throw watchdog.timeoutError();
      }
      throw err;
    } finally {
      watchdog.dispose();
    }
  }

  private formatOpenAiMessages(
    messages: OllamaChatMessage[],
    opts?: {
      ensureReasoningOnToolCalls?: boolean;
      includeReasoningInMessages?: boolean;
      strictAlphanumericToolIds?: boolean;
      emptyAssistantContent?: '' | null;
    },
  ): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    let pendingToolIds: string[] = [];
    const toolIdMap = new Map<string, string>();
    let mistralSeq = 0;

    const normalizeToolId = (rawId: string): string => {
      if (!opts?.strictAlphanumericToolIds) return rawId;
      if (/^[a-zA-Z0-9]{9}$/.test(rawId)) return rawId;
      const existing = toolIdMap.get(rawId);
      if (existing) return existing;
      mistralSeq += 1;
      const generated = `mc${mistralSeq.toString(36).padStart(7, '0')}`.slice(0, 9);
      toolIdMap.set(rawId, generated);
      return generated;
    };

    const flushPendingToolCalls = () => {
      while (pendingToolIds.length > 0) {
        const missingId = pendingToolIds.shift()!;
        out.push({
          role: 'tool',
          tool_call_id: missingId,
          content: '[No tool output recorded]',
        });
      }
    };

    for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
      const m = messages[msgIdx];
      if (m.role === 'tool') {
        if (pendingToolIds.length === 0) {
          continue;
        }
        const candidateId = m.tool_call_id
          ? normalizeToolId(m.tool_call_id)
          : undefined;
        const matchedIdx = candidateId ? pendingToolIds.indexOf(candidateId) : -1;
        const resolvedId =
          matchedIdx !== -1
            ? pendingToolIds.splice(matchedIdx, 1)[0]
            : pendingToolIds.shift()!;
        out.push({
          role: 'tool',
          tool_call_id: resolvedId,
          content: m.content,
        });
        continue;
      }

      flushPendingToolCalls();

      if (m.role === 'assistant') {
        const toolCalls = m.tool_calls?.map((tc, i) => ({
          id: normalizeToolId(tc.id || `call_${msgIdx}_${i}`),
          type: 'function',
          function: {
            name: tc.function.name,
            arguments:
              typeof tc.function.arguments === 'string'
                ? tc.function.arguments
                : JSON.stringify(tc.function.arguments ?? {}),
          },
        }));
        if (toolCalls && toolCalls.length > 0) {
          pendingToolIds = toolCalls.map((tc) => tc.id);
        }
        const hasToolCalls = Boolean(toolCalls && toolCalls.length > 0);
        const includeReasoning = opts?.includeReasoningInMessages ?? true;
        const reasoningField = !includeReasoning
          ? {}
          : m.reasoning_content !== undefined
            ? { reasoning_content: m.reasoning_content }
            : hasToolCalls && opts?.ensureReasoningOnToolCalls
              ? { reasoning_content: '' }
              : {};
        const emptyContent =
          opts?.emptyAssistantContent !== undefined
            ? opts.emptyAssistantContent
            : hasToolCalls
              ? null
              : '';
        out.push({
          role: 'assistant',
          content: m.content || emptyContent,
          ...reasoningField,
          ...(hasToolCalls ? { tool_calls: toolCalls } : {}),
        });
        continue;
      }

      out.push(this.toOpenAiMessage(m));
    }

    flushPendingToolCalls();
    return out;
  }

  private toOpenAiMessage(m: OllamaChatMessage): Record<string, unknown> {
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
        ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}),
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
    return {
      role: m.role,
      content: m.content,
    };
  }

  private async streamAnthropic(
    base: string,
    apiKey: string,
    req: OllamaChatRequest,
    effort?: EffortLevel,
  ): Promise<OllamaChatResponse> {
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;

    const systemBlocks: Array<Record<string, unknown>> = [];
    const messages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];

    for (const msg of req.messages) {
      if (msg.role === 'system') {
        if (msg.content.trim()) {
          systemBlocks.push({
            type: 'text',
            text: msg.content,
            cache_control: { type: 'ephemeral' },
          });
        }
        continue;
      }

      if (msg.role === 'user') {
        const blocks: Array<Record<string, unknown>> = [
          {
            type: 'text',
            text: msg.content,
            ...(msg.cacheControl ? { cache_control: { type: msg.cacheControl } } : {}),
          },
        ];
        for (const img of msg.images ?? []) {
          const clean = img.replace(/^data:[^;]+;base64,/, '');
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: clean },
          });
        }
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'user') {
          prev.content.push(...blocks);
        } else {
          messages.push({ role: 'user', content: blocks });
        }
        continue;
      }

      if (msg.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (msg.content) {
          blocks.push({ type: 'text', text: msg.content });
        }
        for (let i = 0; i < (msg.tool_calls?.length ?? 0); i++) {
          const tc = msg.tool_calls![i];
          const parsedArgs =
            typeof tc.function.arguments === 'string'
              ? repairAndParseToolArgs(tc.function.arguments).args
              : tc.function.arguments ?? {};
          blocks.push({
            type: 'tool_use',
            id: tc.id || `toolu_${i}`,
            name: tc.function.name,
            input: parsedArgs,
          });
        }
        if (blocks.length === 0) blocks.push({ type: 'text', text: '' });
        messages.push({ role: 'assistant', content: blocks });
        continue;
      }

      if (msg.role === 'tool') {
        const toolResultBlock: Record<string, unknown> = {
          type: 'tool_result',
          tool_use_id: msg.tool_call_id || msg.tool_name || 'toolu_0',
          content: msg.content,
          ...(msg.cacheControl ? { cache_control: { type: msg.cacheControl } } : {}),
        };
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'user') {
          prev.content.push(toolResultBlock);
        } else {
          messages.push({ role: 'user', content: [toolResultBlock] });
        }
      }
    }

    const body: Record<string, unknown> = {
      model: req.model,
      messages,
      max_tokens: req.options?.num_predict ?? 8192,
      stream: true,
    };
    if (systemBlocks.length > 0) {
      body.system = systemBlocks;
    }
    if (req.tools && req.tools.length > 0) {
      body.tools = req.tools.map((t, idx) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
        ...(idx === req.tools!.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      }));
    }
    if (req.think && /claude-(3-7|sonnet-4|opus-4|4)/i.test(req.model)) {
      const budget = effort === 'xhigh' ? 8192 : effort === 'high' ? 4096 : 2048;
      body.thinking = { type: 'enabled', budget_tokens: budget };
    } else if (req.options?.temperature !== undefined) {
      body.temperature = req.options.temperature;
    }

    const watchdog = createStreamWatchdog(req.signal, 120_000, 'Anthropic /v1/messages');

    try {
      const res = await fetch(`${base}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: watchdog.signal,
      });
      watchdog.touch();
      if (!res.ok) {
        throw await parseErrorResponse(res, 'Anthropic /v1/messages');
      }
      if (!res.body) {
        throw new Error('Anthropic /v1/messages returned empty response body');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let content = '';
      let thinking = '';
      let uncachedInputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      let evalCount = 0;

      const blockAccum = new Map<
        number,
        { type: string; id?: string; name?: string; rawJson: string }
      >();

      const handlePayload = (payload: string) => {
        if (!payload || payload === '[DONE]') return;
        let ev: {
          type?: string;
          index?: number;
          error?: { message?: string };
          message?: {
            usage?: {
              input_tokens?: number;
              cache_read_input_tokens?: number;
              cache_creation_input_tokens?: number;
              output_tokens?: number;
            };
          };
          usage?: {
            input_tokens?: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
            output_tokens?: number;
          };
          content_block?: { type?: string; id?: string; name?: string };
          delta?: {
            type?: string;
            text?: string;
            thinking?: string;
            partial_json?: string;
          };
        };
        try {
          ev = JSON.parse(payload);
        } catch {
          return;
        }
        if (ev.error) {
          throw new Error(`Anthropic stream error: ${ev.error.message || JSON.stringify(ev.error)}`);
        }
        if (ev.message?.usage) {
          uncachedInputTokens = ev.message.usage.input_tokens ?? uncachedInputTokens;
          cacheReadTokens = ev.message.usage.cache_read_input_tokens ?? cacheReadTokens;
          cacheWriteTokens = ev.message.usage.cache_creation_input_tokens ?? cacheWriteTokens;
          evalCount = ev.message.usage.output_tokens ?? evalCount;
        }
        if (ev.usage) {
          evalCount = ev.usage.output_tokens ?? evalCount;
          if (typeof ev.usage.cache_read_input_tokens === 'number') {
            cacheReadTokens = ev.usage.cache_read_input_tokens;
          }
          if (typeof ev.usage.cache_creation_input_tokens === 'number') {
            cacheWriteTokens = ev.usage.cache_creation_input_tokens;
          }
        }
        if (ev.type === 'content_block_start' && ev.index !== undefined && ev.content_block) {
          blockAccum.set(ev.index, {
            type: ev.content_block.type ?? 'text',
            id: ev.content_block.id,
            name: ev.content_block.name,
            rawJson: '',
          });
          if (ev.content_block.type === 'tool_use' && ev.content_block.name) {
            req.onToolCallProgress?.({ name: ev.content_block.name, rawArgs: '' });
          }
        }
        if (ev.type === 'content_block_delta' && ev.delta) {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          if (ev.delta.type === 'thinking_delta' && ev.delta.thinking) {
            thinking += ev.delta.thinking;
            req.onThinkingDelta?.(ev.delta.thinking);
          } else if (ev.delta.type === 'text_delta' && ev.delta.text) {
            content += ev.delta.text;
            req.onContentDelta?.(ev.delta.text);
          } else if (ev.delta.type === 'input_json_delta' && ev.delta.partial_json && ev.index !== undefined) {
            const b = blockAccum.get(ev.index);
            if (b) {
              b.rawJson += ev.delta.partial_json;
              if (b.type === 'tool_use' && b.name) {
                req.onToolCallProgress?.({ name: b.name, rawArgs: b.rawJson });
              }
            }
          }
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        watchdog.touch();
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

      const toolCalls: ParsedToolCall[] = [...blockAccum.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, b]) => b.type === 'tool_use' && b.name)
        .map(([, b], idx) => {
          const parsed = repairAndParseToolArgs(b.rawJson);
          return {
            id: b.id || `toolu_${idx}`,
            name: b.name!,
            arguments: parsed.args,
            ...(parsed.parseError ? { parseError: parsed.parseError } : {}),
          };
        });

      const promptEvalCount = uncachedInputTokens + cacheReadTokens + cacheWriteTokens;
      const totalMs = Math.max(1, Date.now() - startedAt);
      const ttftMs = firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs;
      const genMs = Math.max(1, totalMs - ttftMs);

      const cacheStats: ProviderCacheStats = {
        cachedInputTokens: cacheReadTokens,
        cacheWriteTokens,
        uncachedInputTokens,
        estimatedCostUsd: estimateRequestCostUsd({
          provider: 'anthropic',
          model: req.model,
          uncachedInputTokens,
          cachedInputTokens: cacheReadTokens,
          cacheWriteTokens,
          outputTokens: evalCount,
        }),
        cacheSource: 'provider-reported',
      };

      return {
        content,
        thinking,
        toolCalls,
        promptEvalCount,
        promptEvalDurationMs: ttftMs,
        evalCount,
        evalDurationMs: genMs,
        loadDurationMs: 0,
        totalDurationMs: totalMs,
        cacheStats,
      };
    } catch (err) {
      if (watchdog.timedOut()) throw watchdog.timeoutError();
      throw err;
    } finally {
      watchdog.dispose();
    }
  }

  private async streamGemini(
    base: string,
    apiKey: string,
    req: OllamaChatRequest,
    effort?: EffortLevel,
  ): Promise<OllamaChatResponse> {
    const startedAt = Date.now();
    let firstTokenAt: number | null = null;

    const systemParts: Array<{ text: string }> = [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

    for (const msg of req.messages) {
      if (msg.role === 'system') {
        if (msg.content.trim()) {
          systemParts.push({ text: msg.content });
        }
        continue;
      }

      if (msg.role === 'user') {
        const parts: Array<Record<string, unknown>> = [{ text: msg.content }];
        for (const img of msg.images ?? []) {
          const clean = img.replace(/^data:[^;]+;base64,/, '');
          parts.push({
            inlineData: {
              mimeType: 'image/png',
              data: clean,
            },
          });
        }
        const prev = contents[contents.length - 1];
        if (prev && prev.role === 'user') {
          prev.parts.push(...parts);
        } else {
          contents.push({ role: 'user', parts });
        }
        continue;
      }

      if (msg.role === 'assistant') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content) {
          parts.push({ text: msg.content });
        }
        for (const tc of msg.tool_calls ?? []) {
          const parsedArgs =
            typeof tc.function.arguments === 'string'
              ? repairAndParseToolArgs(tc.function.arguments).args
              : tc.function.arguments ?? {};
          parts.push({
            functionCall: {
              name: tc.function.name,
              args: parsedArgs,
            },
            ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
          });
        }
        if (parts.length === 0) {
          parts.push({ text: '' });
        }
        contents.push({ role: 'model', parts });
        continue;
      }

      if (msg.role === 'tool') {
        const part: Record<string, unknown> = {
          functionResponse: {
            name: msg.tool_name || 'tool',
            response: {
              result: msg.content,
            },
          },
        };
        const prev = contents[contents.length - 1];
        if (prev && prev.role === 'user') {
          prev.parts.push(part);
        } else {
          contents.push({ role: 'user', parts: [part] });
        }
      }
    }

    const generationConfig: Record<string, unknown> = {};
    if (req.options?.temperature !== undefined) {
      generationConfig.temperature = req.options.temperature;
    }
    if (req.options?.num_predict) {
      generationConfig.maxOutputTokens = req.options.num_predict;
    }
    if (req.format === 'json' || (req.format && typeof req.format === 'object')) {
      generationConfig.responseMimeType = 'application/json';
    }
    if (/gemini-2\.5|gemini-3/i.test(req.model)) {
      if (req.think === false) {
        if (/flash/i.test(req.model)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
      } else if (req.think) {
        const budget =
          effort === 'xhigh' ? 8192 : effort === 'high' ? 4096 : 2048;
        generationConfig.thinkingConfig = {
          includeThoughts: true,
          thinkingBudget: budget,
        };
      }
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig,
    };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: systemParts };
    }
    if (req.tools && req.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: req.tools.map((t: OllamaToolDef) => {
            const parameters = sanitizeGeminiSchema(t.function.parameters);
            const hasProps =
              isPlainRecord(parameters.properties) &&
              Object.keys(parameters.properties).length > 0;
            const decl: Record<string, unknown> = {
              name: t.function.name,
              description: t.function.description,
            };
            if (parameters.type !== 'object' || hasProps || parameters.anyOf) {
              decl.parameters = parameters;
            }
            return decl;
          }),
        },
      ];
    }

    const modelPath = encodeURIComponent(req.model.replace(/^models\//, ''));
    const url = `${base}/models/${modelPath}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const watchdog = createStreamWatchdog(
      req.signal,
      120_000,
      'Gemini streamGenerateContent',
    );

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: watchdog.signal,
      });

      watchdog.touch();

      if (!res.ok) {
        throw await parseErrorResponse(res, 'Gemini streamGenerateContent');
      }
      if (!res.body) {
        throw new Error('Gemini streamGenerateContent returned empty response body');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let content = '';
      let thinking = '';
      const toolCalls: ParsedToolCall[] = [];
      let promptEvalCount = 0;
      let evalCount = 0;
      let cachedInputTokens = 0;

      const handlePayload = (payload: string) => {
        if (!payload || payload === '[DONE]') return;
        let chunk: {
          error?: { message?: string } | string;
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                thought?: boolean;
                thoughtSignature?: string;
                functionCall?: {
                  name?: string;
                  args?: Record<string, unknown>;
                };
              }>;
            };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            cachedContentTokenCount?: number;
          };
        };
        try {
          chunk = JSON.parse(payload);
        } catch {
          return;
        }

        if (chunk.error) {
          const errMsg =
            typeof chunk.error === 'string'
              ? chunk.error
              : chunk.error.message || JSON.stringify(chunk.error);
          throw new Error(`Gemini stream error: ${errMsg}`);
        }

        if (chunk.usageMetadata) {
          promptEvalCount = chunk.usageMetadata.promptTokenCount ?? promptEvalCount;
          evalCount = chunk.usageMetadata.candidatesTokenCount ?? evalCount;
          cachedInputTokens = chunk.usageMetadata.cachedContentTokenCount ?? cachedInputTokens;
        }

        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.text) {
            if (firstTokenAt === null) firstTokenAt = Date.now();
            if (part.thought) {
              thinking += part.text;
              req.onThinkingDelta?.(part.text);
            } else {
              content += part.text;
              req.onContentDelta?.(part.text);
            }
          }
          if (part.functionCall?.name) {
            if (firstTokenAt === null) firstTokenAt = Date.now();
            req.onToolCallProgress?.({
              name: part.functionCall.name,
              rawArgs: JSON.stringify(part.functionCall.args ?? {}),
            });
            toolCalls.push({
              id: `gemini_call_${toolCalls.length}`,
              name: part.functionCall.name,
              arguments: part.functionCall.args ?? {},
              ...(part.thoughtSignature
                ? { thoughtSignature: part.thoughtSignature }
                : {}),
            });
          }
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        watchdog.touch();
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

      const totalMs = Math.max(1, Date.now() - startedAt);
      const ttftMs = firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs;
      const genMs = Math.max(1, totalMs - ttftMs);
      const uncachedInputTokens = Math.max(0, promptEvalCount - cachedInputTokens);
      const cacheStats: ProviderCacheStats | undefined =
        promptEvalCount > 0 || cachedInputTokens > 0
          ? {
              cachedInputTokens,
              cacheWriteTokens: 0,
              uncachedInputTokens,
              estimatedCostUsd: estimateRequestCostUsd({
                provider: 'gemini',
                model: req.model,
                uncachedInputTokens,
                cachedInputTokens,
                cacheWriteTokens: 0,
                outputTokens: evalCount,
              }),
              cacheSource: 'provider-reported',
            }
          : undefined;

      return {
        content,
        thinking,
        toolCalls,
        promptEvalCount,
        promptEvalDurationMs: ttftMs,
        evalCount,
        evalDurationMs: genMs,
        loadDurationMs: 0,
        totalDurationMs: totalMs,
        ...(cacheStats ? { cacheStats } : {}),
      };
    } catch (err) {
      if (watchdog.timedOut()) {
        throw watchdog.timeoutError();
      }
      throw err;
    } finally {
      watchdog.dispose();
    }
  }
}
