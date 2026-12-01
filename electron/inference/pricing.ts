import type { InferenceProvider } from '../../src/shared/types';

export interface ModelPricingRate {
  inputPerM: number;
  cachedInputPerM: number;
  cacheWritePerM: number;
  outputPerM: number;
}

const PRICING_RULES: Array<{ match: RegExp; rate: ModelPricingRate }> = [
  // Anthropic
  { match: /claude.*opus/i, rate: { inputPerM: 15, cachedInputPerM: 1.5, cacheWritePerM: 18.75, outputPerM: 75 } },
  { match: /claude.*sonnet/i, rate: { inputPerM: 3, cachedInputPerM: 0.3, cacheWritePerM: 3.75, outputPerM: 15 } },
  { match: /claude.*haiku/i, rate: { inputPerM: 0.8, cachedInputPerM: 0.08, cacheWritePerM: 1.0, outputPerM: 4 } },
  // OpenAI
  { match: /^gpt-5|gpt-5\./i, rate: { inputPerM: 1.25, cachedInputPerM: 0.125, cacheWritePerM: 1.25, outputPerM: 10 } },
  { match: /^gpt-4\.1-mini/i, rate: { inputPerM: 0.4, cachedInputPerM: 0.1, cacheWritePerM: 0.4, outputPerM: 1.6 } },
  { match: /^gpt-4\.1/i, rate: { inputPerM: 2, cachedInputPerM: 0.5, cacheWritePerM: 2, outputPerM: 8 } },
  { match: /^gpt-4o-mini/i, rate: { inputPerM: 0.15, cachedInputPerM: 0.075, cacheWritePerM: 0.15, outputPerM: 0.6 } },
  { match: /^gpt-4o/i, rate: { inputPerM: 2.5, cachedInputPerM: 1.25, cacheWritePerM: 2.5, outputPerM: 10 } },
  { match: /^o3|^o4-mini/i, rate: { inputPerM: 1.1, cachedInputPerM: 0.275, cacheWritePerM: 1.1, outputPerM: 4.4 } },
  // DeepSeek
  { match: /deepseek-reasoner/i, rate: { inputPerM: 0.55, cachedInputPerM: 0.14, cacheWritePerM: 0.55, outputPerM: 2.19 } },
  { match: /deepseek-chat/i, rate: { inputPerM: 0.27, cachedInputPerM: 0.07, cacheWritePerM: 0.27, outputPerM: 1.1 } },
  // Gemini
  { match: /gemini-2\.5-pro|gemini-3.*pro/i, rate: { inputPerM: 1.25, cachedInputPerM: 0.31, cacheWritePerM: 1.25, outputPerM: 10 } },
  { match: /gemini-2\.5-flash|gemini-3.*flash|flash/i, rate: { inputPerM: 0.15, cachedInputPerM: 0.0375, cacheWritePerM: 0.15, outputPerM: 0.6 } },
  // Mistral
  { match: /devstral-small/i, rate: { inputPerM: 0.1, cachedInputPerM: 0.1, cacheWritePerM: 0.1, outputPerM: 0.3 } },
  { match: /devstral/i, rate: { inputPerM: 0.4, cachedInputPerM: 0.4, cacheWritePerM: 0.4, outputPerM: 2.0 } },
  { match: /codestral/i, rate: { inputPerM: 0.3, cachedInputPerM: 0.3, cacheWritePerM: 0.3, outputPerM: 0.9 } },
  { match: /magistral-medium/i, rate: { inputPerM: 2.0, cachedInputPerM: 2.0, cacheWritePerM: 2.0, outputPerM: 5.0 } },
  { match: /magistral-small/i, rate: { inputPerM: 0.5, cachedInputPerM: 0.5, cacheWritePerM: 0.5, outputPerM: 1.5 } },
  { match: /mistral-large/i, rate: { inputPerM: 2.0, cachedInputPerM: 2.0, cacheWritePerM: 2.0, outputPerM: 6.0 } },
  { match: /mistral-medium/i, rate: { inputPerM: 0.4, cachedInputPerM: 0.4, cacheWritePerM: 0.4, outputPerM: 2.0 } },
  { match: /mistral-small/i, rate: { inputPerM: 0.1, cachedInputPerM: 0.1, cacheWritePerM: 0.1, outputPerM: 0.3 } },
  { match: /ministral/i, rate: { inputPerM: 0.1, cachedInputPerM: 0.1, cacheWritePerM: 0.1, outputPerM: 0.1 } },
];

export function isLocalProvider(provider: InferenceProvider): boolean {
  return (
    provider === 'local' ||
    provider === 'llamacpp' ||
    provider === 'lmstudio' ||
    provider === 'vllm' ||
    provider === 'custom-local'
  );
}

export function estimateRequestCostUsd(params: {
  provider: InferenceProvider;
  model: string;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}): number {
  if (isLocalProvider(params.provider)) return 0;
  const rule = PRICING_RULES.find((r) => r.match.test(params.model));
  if (!rule) return 0;
  const { rate } = rule;
  const cost =
    (params.uncachedInputTokens * rate.inputPerM +
      params.cachedInputTokens * rate.cachedInputPerM +
      params.cacheWriteTokens * rate.cacheWritePerM +
      params.outputTokens * rate.outputPerM) /
    1_000_000;
  return Number(cost.toFixed(6));
}
