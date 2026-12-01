import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import type {
  AppSettings,
  EffortLevel,
  OllamaModelInfo,
  VramStatus,
} from '../../src/shared/types';
import {
  parseSharedModelBillionParams,
  resolveEffectiveThinking,
} from '../../src/shared/thinking';
import type { OllamaClient } from './client';
import { getEffortProfile } from './effort-profiles';

const execFileAsync = promisify(execFile);

export type TurnPriority = 0 | 1 | 2; // 0 = foreground active, 1 = queued user, 2 = background automation

interface QueueEntry {
  threadId: string;
  laneKey: string;
  priority: TurnPriority;
  run: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export interface RoleCallOptions {
  model: string;
  think?: boolean;
  keepAlive: number;
  adaptiveNumCtx?: number;
  vramSpillDetected?: boolean;
  options: {
    num_ctx: number;
    num_keep?: number;
    temperature: number;
    num_predict?: number;
    num_gpu?: number;
    top_p?: number;
    min_p?: number;
    repeat_penalty?: number;
    presence_penalty?: number;
    num_batch?: number;
  };
}

const CTX_LADDER = [4096, 8192, 12288, 16384, 24576, 32768, 65536] as const;

/**
 * Selects the smallest 4K-aligned context bucket that satisfies prompt + generation headroom
 * without spilling KV cache / layers into slow system RAM on constrained GPUs.
 */
export function computeAdaptiveNumCtx(params: {
  requiredTokens: number;
  headroomTokens: number;
  baseEffortCtx: number;
  maxCtx: number;
  freeVramMb?: number;
  modelSizeBytes?: number;
  paramsB?: number | null;
}): number {
  const needed = Math.max(2048, params.requiredTokens + params.headroomTokens);
  // Honor the user's effort-tier budget as floor when VRAM allows (prevents mid-turn
  // KV cache reallocations as tool outputs grow) while still scaling up when needed.
  const desiredTarget = Math.min(params.maxCtx, Math.max(needed, params.baseEffortCtx));

  let vramCap = params.maxCtx;
  if (params.freeVramMb && params.freeVramMb > 0) {
    // Reserve ~600 MB desktop margin; modern GQA models (Qwen3/3.5, Llama 3, Gemma)
    // consume ~32-80 MB KV cache per 1K tokens depending on parameter scale.
    const approxParamsB = params.paramsB ?? (params.modelSizeBytes ? params.modelSizeBytes / 0.7e9 : 9);
    const mbPer1kTokens = Math.max(32, Math.round(approxParamsB * 6));
    const usableVramMb = Math.max(512, params.freeVramMb - 600);
    const maxSafeByVram = Math.floor((usableVramMb / mbPer1kTokens) * 1024);
    const alignedSafe = Math.floor(maxSafeByVram / 1024) * 1024;
    vramCap = Math.max(4096, Math.min(params.maxCtx, alignedSafe));
  }

  const ceiling = Math.min(params.maxCtx, vramCap);
  const minPromptFit = Math.min(params.maxCtx, Math.max(4096, params.requiredTokens + 512));
  const target = Math.min(
    params.maxCtx,
    Math.max(4096, Math.max(minPromptFit, Math.min(ceiling, desiredTarget))),
  );
  for (const bucket of CTX_LADDER) {
    if (bucket >= target) {
      return Math.min(params.maxCtx, bucket);
    }
  }
  return Math.max(4096, Math.min(params.maxCtx, Math.ceil(target / 1024) * 1024));
}

export function parseModelBillionParams(
  modelName: string,
  modelInfo?: OllamaModelInfo,
): number | null {
  return parseSharedModelBillionParams(modelName, modelInfo);
}

export function inferModelSamplingProfile(
  modelName: string,
  modelInfo: OllamaModelInfo | undefined,
  thinkEnabled: boolean,
  baseTemperature: number,
): {
  allowThink: boolean;
  temperature: number;
  top_p: number;
  min_p: number;
  repeat_penalty: number;
  presence_penalty?: number;
  num_batch: number;
} {
  const lower = modelName.toLowerCase();
  const paramsB = parseModelBillionParams(modelName, modelInfo);
  const isSmallLocal = paramsB !== null && paramsB <= 14.5;
  const isThinkingFamily =
    lower.includes('qwen3') || lower.includes('deepseek') || lower.includes('r1');
  const supportsThink = modelInfo?.capabilities.thinking ?? true;
  const allowThink = supportsThink && thinkEnabled;

  if (allowThink && isThinkingFamily) {
    return {
      allowThink,
      temperature: Math.max(baseTemperature, 0.25),
      top_p: 0.95,
      min_p: 0.05,
      repeat_penalty: isSmallLocal ? 1.08 : 1.06,
      presence_penalty: 0.4,
      num_batch: 512,
    };
  }

  return {
    allowThink,
    temperature: baseTemperature,
    top_p: 0.9,
    min_p: 0.05,
    repeat_penalty: isSmallLocal ? 1.1 : 1.08,
    num_batch: 512,
  };
}

export class VramScheduler {
  private queuesByLane = new Map<string, QueueEntry[]>();
  private activeByLane = new Map<string, Set<string>>();
  private cachedGpuSample: { at: number; totalMb: number; freeMb: number } | null = null;
  private queueListeners = new Set<
    (state: { activeThreadId: string | null; queuedThreadIds: string[] }) => void
  >();

  constructor(private readonly client: OllamaClient) {}

  private getLaneConcurrency(laneKey: string): number {
    if (laneKey.startsWith('cloud:')) {
      return Math.max(2, Math.min(6, os.availableParallelism()));
    }
    if (laneKey === 'cpu:fast') {
      return 2;
    }
    return 1;
  }

  onQueueChange(
    cb: (state: { activeThreadId: string | null; queuedThreadIds: string[] }) => void,
  ): () => void {
    this.queueListeners.add(cb);
    return () => this.queueListeners.delete(cb);
  }

  private emitQueueState(): void {
    const state = this.getQueueState();
    for (const cb of this.queueListeners) {
      cb(state);
    }
  }

  getQueueState(): { activeThreadId: string | null; queuedThreadIds: string[] } {
    let activeThreadId: string | null = null;
    const localActive = this.activeByLane.get('gpu:local');
    if (localActive && localActive.size > 0) {
      activeThreadId = [...localActive][0] ?? null;
    } else {
      for (const activeSet of this.activeByLane.values()) {
        if (activeSet.size > 0) {
          activeThreadId = [...activeSet][0] ?? null;
          break;
        }
      }
    }
    const queuedThreadIds: string[] = [];
    for (const laneQueue of this.queuesByLane.values()) {
      for (const item of laneQueue) {
        queuedThreadIds.push(item.threadId);
      }
    }
    return { activeThreadId, queuedThreadIds };
  }

  enqueueTurn(
    threadId: string,
    priority: TurnPriority,
    run: () => Promise<void>,
    laneKey = 'gpu:local',
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const laneQueue = this.queuesByLane.get(laneKey) ?? [];
      laneQueue.push({ threadId, laneKey, priority, run, resolve, reject });
      laneQueue.sort((a, b) => a.priority - b.priority);
      this.queuesByLane.set(laneKey, laneQueue);
      this.emitQueueState();
      void this.drainLane(laneKey);
    });
  }

  private async drainLane(laneKey: string): Promise<void> {
    const laneQueue = this.queuesByLane.get(laneKey);
    if (!laneQueue || laneQueue.length === 0) return;

    const activeSet = this.activeByLane.get(laneKey) ?? new Set<string>();
    const maxConc = this.getLaneConcurrency(laneKey);
    if (activeSet.size >= maxConc) return;

    const next = laneQueue.shift();
    if (!next) return;

    activeSet.add(next.threadId);
    this.activeByLane.set(laneKey, activeSet);
    this.emitQueueState();

    try {
      await next.run();
      next.resolve();
    } catch (err) {
      next.reject(err);
    } finally {
      activeSet.delete(next.threadId);
      if (activeSet.size === 0) {
        this.activeByLane.delete(laneKey);
      }
      this.emitQueueState();
      void this.drainLane(laneKey);
    }
  }

  async probeVram(): Promise<VramStatus> {
    const loadedModels = await this.client.listRunningModels();
    const now = Date.now();
    if (this.cachedGpuSample && now - this.cachedGpuSample.at < 2000) {
      return {
        totalMb: this.cachedGpuSample.totalMb,
        freeMb: this.cachedGpuSample.freeMb,
        loadedModels,
      };
    }

    let totalMb = 0;
    let freeMb = 0;
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        ['--query-gpu=memory.total,memory.free', '--format=csv,noheader,nounits'],
        { timeout: 1500 },
      );
      const firstLine = stdout.trim().split(/\r?\n/)[0];
      if (firstLine) {
        const [tStr, fStr] = firstLine.split(',').map((s) => s.trim());
        totalMb = Number(tStr) || 0;
        freeMb = Number(fStr) || 0;
      }
    } catch {
      // Non-NVIDIA or nvidia-smi unavailable
    }

    this.cachedGpuSample = { at: now, totalMb, freeMb };
    return { totalMb, freeMb, loadedModels };
  }

  resolveRoleOptions(params: {
    role: 'fast' | 'main';
    fastModel: string;
    mainModel: string;
    effort: EffortLevel;
    thinkingEnabled?: boolean;
    settings: AppSettings;
    modelInfo?: OllamaModelInfo;
    requiredTokens?: number;
    zoneATokens?: number;
    vramStatus?: VramStatus;
  }): RoleCallOptions {
    const profile = getEffortProfile(params.effort);
    const sameModel = params.fastModel === params.mainModel;
    const supportsThink = params.modelInfo?.capabilities.thinking ?? true;
    const provider = params.modelInfo?.provider ?? params.settings.inferenceProvider ?? 'local';
    const isLocalOllama = provider === 'local';
    const isLocalOpenAi =
      provider === 'llamacpp' ||
      provider === 'lmstudio' ||
      provider === 'vllm' ||
      provider === 'custom-local';
    const isCloud = !isLocalOllama && !isLocalOpenAi;
    const maxCtx = params.modelInfo?.contextLength ?? (isCloud ? 131_072 : profile.numCtx);

    const thinkingResolution = resolveEffectiveThinking({
      threadThinkingEnabled: params.thinkingEnabled,
      effort: params.effort,
      modelName: params.role === 'fast' ? params.fastModel || params.mainModel : params.mainModel,
      provider,
      modelInfo: params.modelInfo,
    });

    if (isCloud) {
      const cloudCtx = maxCtx;
      const isCloudThinking = thinkingResolution.enabled;
      const rawPredict = isCloudThinking
        ? params.effort === 'xhigh'
          ? 65_536
          : 32_768
        : Math.max(8192, profile.numPredict);
      const cloudPredict = Math.min(rawPredict, Math.max(8192, Math.floor(cloudCtx * 0.5)));
      return {
        model: params.role === 'fast' ? params.fastModel || params.mainModel : params.mainModel,
        think: supportsThink ? thinkingResolution.enabled : false,
        keepAlive: -1,
        options: {
          num_ctx: cloudCtx,
          temperature: params.role === 'fast' ? 0.1 : profile.temperature,
          num_predict: params.role === 'fast' ? 1024 : cloudPredict,
        },
      };
    }

    const useAdaptive = params.settings.adaptiveNumCtx !== false;
    const loadedMatch = params.vramStatus?.loadedModels.find(
      (m) => m.name === (params.role === 'fast' ? params.fastModel : params.mainModel),
    );
    const vramSpillDetected = Boolean(
      loadedMatch && loadedMatch.sizeBytes > 0 && loadedMatch.sizeVramBytes < loadedMatch.sizeBytes * 0.92,
    );

    if (params.role === 'fast') {
      const pinCpu =
        !sameModel &&
        (params.settings.pinFastToCpu ||
          params.settings.vramScheduleMode === 'cpu-pin-fast');

      // When Fast and Main share the same model, keep num_ctx identical so Ollama
      // never evicts/reloads the weights or invalidates KV cache between stages.
      const baseMainCtx = useAdaptive && params.requiredTokens
        ? computeAdaptiveNumCtx({
            requiredTokens: params.requiredTokens,
            headroomTokens: profile.numPredict,
            baseEffortCtx: profile.numCtx,
            maxCtx,
            freeVramMb: params.vramStatus?.freeMb,
            modelSizeBytes: params.modelInfo?.sizeBytes,
            paramsB: parseModelBillionParams(params.mainModel, params.modelInfo),
          })
        : Math.min(profile.numCtx, maxCtx);

      const fastNumCtx = sameModel
        ? baseMainCtx
        : Math.min(6144, maxCtx);

      return {
        model: params.fastModel,
        think: supportsThink ? false : undefined,
        keepAlive: -1,
        adaptiveNumCtx: fastNumCtx,
        vramSpillDetected,
        options: {
          num_ctx: fastNumCtx,
          ...(params.zoneATokens ? { num_keep: Math.min(params.zoneATokens, fastNumCtx - 512) } : {}),
          temperature: 0.1,
          top_p: 0.9,
          repeat_penalty: 1.08,
          num_batch: 512,
          num_predict: 512,
          ...(pinCpu ? { num_gpu: 0 } : {}),
        },
      };
    }

    const sampling = inferModelSamplingProfile(
      params.mainModel,
      params.modelInfo,
      thinkingResolution.enabled,
      profile.temperature,
    );
    const effectiveThink = sampling.allowThink;
    const adaptiveCtx =
      useAdaptive && params.requiredTokens
        ? computeAdaptiveNumCtx({
            requiredTokens: params.requiredTokens,
            headroomTokens: profile.numPredict,
            baseEffortCtx: profile.numCtx,
            maxCtx,
            freeVramMb: params.vramStatus?.freeMb,
            modelSizeBytes: params.modelInfo?.sizeBytes,
            paramsB: parseModelBillionParams(params.mainModel, params.modelInfo),
          })
        : Math.min(profile.numCtx, maxCtx);

    return {
      model: params.mainModel,
      think: supportsThink ? effectiveThink : undefined,
      keepAlive: -1,
      adaptiveNumCtx: adaptiveCtx,
      vramSpillDetected,
      options: {
        num_ctx: adaptiveCtx,
        ...(params.zoneATokens ? { num_keep: Math.min(params.zoneATokens, adaptiveCtx - 512) } : {}),
        temperature: sampling.temperature,
        top_p: sampling.top_p,
        min_p: sampling.min_p,
        repeat_penalty: sampling.repeat_penalty,
        ...(sampling.presence_penalty !== undefined
          ? { presence_penalty: sampling.presence_penalty }
          : {}),
        num_batch: sampling.num_batch,
        num_predict: profile.numPredict,
      },
    };
  }
}
