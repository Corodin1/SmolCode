import type { InferenceProvider, OllamaModelInfo, ToolSystemMode } from '../../src/shared/types';
import {
  isCompactLocalModel,
  isSmallLocalModel,
  parseSharedModelBillionParams,
} from '../../src/shared/thinking';
import { isLocalProvider } from '../inference/pricing';

export type ResolvedToolSystem = 'smolcode' | 'codemode';

/**
 * Determines whether a model benefits from compact Zone A rules and minimal JSON tools
 * (typically <= 9.5B local quantizations).
 */
export function isCompactModelTier(
  modelName: string,
  provider: InferenceProvider,
  modelInfo?: OllamaModelInfo,
): boolean {
  return isCompactLocalModel(modelName, provider, modelInfo);
}

/**
 * Determines whether a local model is <= 14.5B and should use streamlined JSON tools,
 * pruned Swarm/MCP schemas, and tail-anchored working memory by default.
 */
export function isSmallLocalModelTier(
  modelName: string,
  provider: InferenceProvider,
  modelInfo?: OllamaModelInfo,
): boolean {
  return isSmallLocalModel(modelName, provider, modelInfo);
}

export function resolveEffectiveToolSystem(params: {
  requestedMode: ToolSystemMode;
  modelName: string;
  provider: InferenceProvider;
  modelInfo?: OllamaModelInfo;
  toolsCapable: boolean;
}): { toolSystem: ResolvedToolSystem; compactTier: boolean; smallLocalTier: boolean } {
  const compactTier = isCompactModelTier(
    params.modelName,
    params.provider,
    params.modelInfo,
  );
  const smallLocalTier = isSmallLocalModelTier(
    params.modelName,
    params.provider,
    params.modelInfo,
  );

  if (!params.toolsCapable) {
    return { toolSystem: 'smolcode', compactTier: true, smallLocalTier: true };
  }

  if (params.requestedMode === 'smolcode' || params.requestedMode === 'codemode') {
    return { toolSystem: params.requestedMode, compactTier, smallLocalTier };
  }

  // 'auto': Use Codemode TS SDK for frontier cloud models and >=27B tool-capable local models;
  // use direct JSON tools + line:hash / patch_file / paste tags for <=14B local models.
  if (!isLocalProvider(params.provider)) {
    return { toolSystem: 'codemode', compactTier: false, smallLocalTier: false };
  }

  const paramsB = parseSharedModelBillionParams(params.modelName, params.modelInfo);
  if (paramsB !== null && paramsB >= 27) {
    return { toolSystem: 'codemode', compactTier: false, smallLocalTier: false };
  }

  return { toolSystem: 'smolcode', compactTier, smallLocalTier };
}
