import type {
  EffortLevel,
  InferenceProvider,
  OllamaModelInfo,
} from './types';

export function isLocalInferenceProvider(provider: InferenceProvider): boolean {
  return (
    provider === 'local' ||
    provider === 'llamacpp' ||
    provider === 'lmstudio' ||
    provider === 'vllm' ||
    provider === 'custom-local'
  );
}

/**
 * Extracts approximate parameter count in billions (e.g., 9 for "9.0B", 1.7 for "1.7B",
 * 0.5 for "500M") from model metadata or model name tags.
 */
export function parseSharedModelBillionParams(
  modelName: string,
  modelInfo?: Pick<OllamaModelInfo, 'parameterSize'>,
): number | null {
  const paramStr = modelInfo?.parameterSize ?? '';
  const match =
    paramStr.match(/(\d+(?:\.\d+)?)\s*([bm])/i) ??
    modelName.match(/[:-](\d+(?:\.\d+)?)\s*([bm])\b/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return match[2].toLowerCase() === 'm' ? num / 1000 : num;
}

/**
 * True for compact local models (<= 9.5B) that need tight prompts, minimal tool schemas,
 * and conservative thinking defaults.
 */
export function isCompactLocalModel(
  modelName: string,
  provider: InferenceProvider,
  modelInfo?: Pick<OllamaModelInfo, 'parameterSize'>,
): boolean {
  if (!isLocalInferenceProvider(provider)) return false;
  const paramsB = parseSharedModelBillionParams(modelName, modelInfo);
  if (paramsB !== null) {
    return paramsB <= 9.5;
  }
  return /\b(0\.5|1\.5|1\.7|2|3|4|7|8|9)b\b/i.test(modelName);
}

/**
 * True for <= 14.5B local models (4B-14B) that benefit from direct JSON tools,
 * pruned Swarm/MCP schemas, and tail-anchored working memory.
 */
export function isSmallLocalModel(
  modelName: string,
  provider: InferenceProvider,
  modelInfo?: Pick<OllamaModelInfo, 'parameterSize'>,
): boolean {
  if (!isLocalInferenceProvider(provider)) return false;
  const paramsB = parseSharedModelBillionParams(modelName, modelInfo);
  if (paramsB !== null) {
    return paramsB <= 14.5;
  }
  return /\b(0\.5|1\.5|1\.7|2|3|4|7|8|9|10|11|12|13|14)b\b/i.test(modelName);
}

export interface EffectiveThinkingResolution {
  supported: boolean;
  enabled: boolean;
  isAutoDefault: boolean;
}

/**
 * Resolves whether native thinking tokens should be enabled for a turn, shared between
 * the Composer "Thinking" pill and backend inference options.
 * - Unsupported models always resolve to enabled=false.
 * - Explicit thread toggle (true/false) overrides auto policy when supported.
 * - Auto policy (undefined) defaults OFF for effort==='low' or <=9.5B local models,
 *   and ON for >9.5B local or cloud models when effort !== 'low'.
 */
export function resolveEffectiveThinking(params: {
  threadThinkingEnabled?: boolean;
  effort: EffortLevel;
  modelName: string;
  provider: InferenceProvider;
  modelInfo?: Pick<OllamaModelInfo, 'parameterSize' | 'capabilities'>;
}): EffectiveThinkingResolution {
  const supported = params.modelInfo?.capabilities.thinking ?? true;
  if (!supported) {
    return { supported: false, enabled: false, isAutoDefault: false };
  }

  if (params.threadThinkingEnabled !== undefined) {
    return {
      supported: true,
      enabled: params.threadThinkingEnabled,
      isAutoDefault: false,
    };
  }

  const compact = isCompactLocalModel(params.modelName, params.provider, params.modelInfo);
  const autoEnabled = params.effort !== 'low' && !compact;
  return {
    supported: true,
    enabled: autoEnabled,
    isAutoDefault: true,
  };
}
