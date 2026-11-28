import type { InferenceProvider, OllamaModelInfo, ToolSystemMode } from '../../src/shared/types';
import { isLocalProvider } from '../inference/pricing';
import { parseModelBillionParams } from '../ollama/vram-scheduler';

export type ResolvedToolSystem = 'smolcode' | 'codemode';

/**
 * Determines whether a model benefits from compact Zone A rules and minimal JSON tools
 * (typically <= 9B local quantizations) vs Codemode TS SDK batching (>= 14B local or cloud).
 */
export function isCompactModelTier(
  modelName: string,
  provider: InferenceProvider,
  modelInfo?: OllamaModelInfo,
): boolean {
  if (!isLocalProvider(provider)) return false;
  const paramsB = parseModelBillionParams(modelName, modelInfo);
  if (paramsB !== null) {
    return paramsB <= 9.5;
  }
  return /\b(0\.5|1\.5|1\.7|2|3|4|7|8|9)b\b/i.test(modelName);
}

export function resolveEffectiveToolSystem(params: {
  requestedMode: ToolSystemMode;
  modelName: string;
  provider: InferenceProvider;
  modelInfo?: OllamaModelInfo;
  toolsCapable: boolean;
}): { toolSystem: ResolvedToolSystem; compactTier: boolean } {
  const compactTier = isCompactModelTier(
    params.modelName,
    params.provider,
    params.modelInfo,
  );

  if (!params.toolsCapable) {
    return { toolSystem: 'smolcode', compactTier: true };
  }

  if (params.requestedMode === 'smolcode' || params.requestedMode === 'codemode') {
    return { toolSystem: params.requestedMode, compactTier };
  }

  // 'auto': Use Codemode TS SDK for frontier cloud models and >=14B tool-capable local models;
  // use tight JSON + line:hash + streaming paste tags for <=9B local models.
  if (!isLocalProvider(params.provider)) {
    return { toolSystem: 'codemode', compactTier: false };
  }

  const paramsB = parseModelBillionParams(params.modelName, params.modelInfo);
  if (paramsB !== null && paramsB >= 13.5) {
    return { toolSystem: 'codemode', compactTier: false };
  }

  return { toolSystem: 'smolcode', compactTier };
}
