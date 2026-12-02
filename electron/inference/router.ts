import type {
  CloudProvider,
  EffortLevel,
  InferenceProvider,
  OllamaModelInfo,
  ProviderKeyStatus,
  ProviderModelCatalogResult,
  ThreadRecord,
} from '../../src/shared/types';
import type {
  OllamaChatRequest,
  OllamaChatResponse,
  OllamaClient,
} from '../ollama/client';
import type { SmolCodeStore } from '../store/database';
import type { SecretsManager } from '../store/secrets';
import { CloudClient, inferCloudContextLength } from './cloud-client';
import { isLocalOpenAiPreset, LocalOpenAiClient } from './local-openai-client';
import { isLocalProvider } from './pricing';

const CLOUD_PROVIDERS: CloudProvider[] = [
  'anthropic',
  'deepseek',
  'gemini',
  'mistral',
  'nvidia',
  'openai',
  'openrouter',
];

export interface ResolvedRoleRoute {
  provider: InferenceProvider;
  model: string;
  laneKey: string;
  isCloud: boolean;
}

export class InferenceRouter {
  private readonly cloud: CloudClient;
  private readonly localOpenAi: LocalOpenAiClient;
  private modelCache = new Map<string, OllamaModelInfo>();

  constructor(
    private readonly ollama: OllamaClient,
    private readonly store: SmolCodeStore,
    private readonly secrets: SecretsManager,
    cloudClient?: CloudClient,
    localOpenAiClient?: LocalOpenAiClient,
  ) {
    this.cloud = cloudClient ?? new CloudClient();
    this.localOpenAi = localOpenAiClient ?? new LocalOpenAiClient();
  }

  clearModelCache(): void {
    this.modelCache.clear();
  }

  resolveRouteForRole(
    role: 'scout' | 'main' | 'verify',
    thread: Pick<ThreadRecord, 'mainModel' | 'fastModel'>,
  ): ResolvedRoleRoute {
    const settings = this.store.getSettings();
    const policy = settings.hybridRouting;
    const defaultProvider: InferenceProvider = settings.inferenceProvider ?? 'local';

    let provider = defaultProvider;
    let model =
      role === 'main'
        ? thread.mainModel || settings.defaultMainModel
        : thread.fastModel || thread.mainModel || settings.defaultFastModel || settings.defaultMainModel;

    if (policy?.enabled) {
      const slot = policy[role];
      if (slot?.provider) provider = slot.provider;
      if (slot?.model) model = slot.model;
    }

    const isCloud = !isLocalProvider(provider);
    const laneKey = isCloud
      ? `cloud:${provider}`
      : role !== 'main' && settings.pinFastToCpu && model !== thread.mainModel
        ? 'cpu:fast'
        : 'gpu:local';

    return { provider, model, laneKey, isCloud };
  }

  getProviderStatuses(): ProviderKeyStatus[] {
    const settings = this.store.getSettings();
    const metas = new Map(
      this.store.listProviderSecretMeta().map((m) => [m.provider, m]),
    );
    return CLOUD_PROVIDERS.map((provider) => {
      const meta = metas.get(provider);
      return {
        provider,
        hasKey: Boolean(meta),
        maskedHint: meta?.maskedHint,
        baseUrl: settings.cloudBaseUrls?.[provider] ?? '',
      };
    });
  }

  setProviderApiKey(provider: CloudProvider, rawKey: string): ProviderKeyStatus {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      return this.clearProviderApiKey(provider);
    }
    const encrypted = this.secrets.encrypt(trimmed);
    const maskedHint = this.secrets.maskKey(trimmed);
    this.store.upsertProviderSecret(provider, encrypted, maskedHint);
    this.modelCache.clear();
    const settings = this.store.getSettings();
    return {
      provider,
      hasKey: true,
      maskedHint,
      baseUrl: settings.cloudBaseUrls?.[provider] ?? '',
    };
  }

  clearProviderApiKey(provider: CloudProvider): ProviderKeyStatus {
    this.store.deleteProviderSecret(provider);
    this.modelCache.clear();
    const settings = this.store.getSettings();
    return {
      provider,
      hasKey: false,
      baseUrl: settings.cloudBaseUrls?.[provider] ?? '',
    };
  }

  private getDecryptedApiKey(provider: CloudProvider): string {
    const rec = this.store.getProviderSecret(provider);
    if (!rec) return '';
    return this.secrets.decrypt(rec.encryptedKey);
  }

  async listModels(provider?: InferenceProvider): Promise<ProviderModelCatalogResult> {
    const settings = this.store.getSettings();
    const activeProvider = provider ?? settings.inferenceProvider ?? 'local';

    if (activeProvider === 'local') {
      try {
        const models = (await this.ollama.listModels()).map((m) => ({
          ...m,
          provider: 'local' as const,
        }));
        for (const m of models) {
          this.modelCache.set(`local:${m.name}`, m);
        }
        return { provider: 'local', models };
      } catch (err) {
        return {
          provider: 'local',
          models: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (isLocalOpenAiPreset(activeProvider)) {
      try {
        const baseUrl = settings.localServerUrls?.[activeProvider];
        const models = await this.localOpenAi.listModels(activeProvider, baseUrl);
        for (const m of models) {
          this.modelCache.set(`${activeProvider}:${m.name}`, m);
        }
        return { provider: activeProvider, models };
      } catch (err) {
        return {
          provider: activeProvider,
          models: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const apiKey = this.getDecryptedApiKey(activeProvider);
    if (!apiKey) {
      return {
        provider: activeProvider,
        models: [],
        error: `No API key configured for ${activeProvider}.`,
      };
    }

    try {
      const baseUrl = settings.cloudBaseUrls?.[activeProvider];
      const [models, accountTier] = await Promise.all([
        this.cloud.listModels(activeProvider, apiKey, baseUrl),
        activeProvider === 'openrouter'
          ? this.cloud.fetchOpenRouterAccountTier(apiKey, baseUrl)
          : Promise.resolve(undefined),
      ]);
      for (const m of models) {
        this.modelCache.set(`${activeProvider}:${m.name}`, m);
      }
      return {
        provider: activeProvider,
        models,
        ...(accountTier ? { accountTier } : {}),
      };
    } catch (err) {
      return {
        provider: activeProvider,
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async inspectModel(
    provider: InferenceProvider,
    modelName: string,
  ): Promise<OllamaModelInfo> {
    const cacheKey = `${provider}:${modelName}`;
    const cached = this.modelCache.get(cacheKey);
    if (cached) return cached;

    if (provider === 'local') {
      const caps = await this.ollama.inspectModel(modelName);
      const info: OllamaModelInfo = {
        name: modelName,
        provider: 'local',
        sizeBytes: 0,
        parameterSize: 'unknown',
        quantizationLevel: 'unknown',
        capabilities: caps.capabilities,
        contextLength: caps.contextLength,
      };
      this.modelCache.set(cacheKey, info);
      return info;
    }

    if (isLocalOpenAiPreset(provider)) {
      const lower = modelName.toLowerCase();
      const info: OllamaModelInfo = {
        name: modelName,
        displayName: modelName,
        provider,
        sizeBytes: 0,
        parameterSize: 'Local Server',
        quantizationLevel: provider,
        capabilities: {
          tools: true,
          thinking: /r1|reasoner|qwen3|qwq|thinking/i.test(lower),
          vision: /vl|vision|llava|pixtral|gemma-3/i.test(lower),
        },
        contextLength: 32_768,
      };
      this.modelCache.set(cacheKey, info);
      return info;
    }

    const lower = modelName.toLowerCase();
    const info: OllamaModelInfo = {
      name: modelName,
      displayName: modelName,
      provider,
      sizeBytes: 0,
      parameterSize: 'Cloud',
      quantizationLevel: 'API',
      capabilities: {
        tools: !(provider === 'gemini' && lower.startsWith('gemma')),
        thinking:
          provider === 'anthropic'
            ? /claude-(3-7|sonnet-4|opus-4|4|5)/i.test(lower)
            : provider === 'gemini'
              ? /gemini-2\.5|gemini-3|gemini-4|thinking/i.test(lower)
              : provider === 'deepseek'
                ? lower.includes('reasoner') || lower.includes('r1') || lower.includes('v4')
                : provider === 'mistral'
                  ? /magistral|reasoning/i.test(lower)
                  : provider === 'nvidia'
                    ? /(deepseek-r1|deepseek-v3\.2|qwq|qwen3|kimi|thinking|reasoning|nemotron.*(?:ultra|super)|gpt-oss)/i.test(
                        lower,
                      )
                    : /^(o1|o3|o4|gpt-5|gpt-6)/i.test(lower),
        vision:
          provider === 'anthropic' ||
          provider === 'gemini' ||
          provider === 'openrouter' ||
          (provider === 'mistral' &&
            /(pixtral|mistral-large|mistral-medium|mistral-small|magistral|ministral)/i.test(lower)) ||
          (provider === 'nvidia' &&
            /(vision|vl|neva|vila|pixtral|llama-3\.2.*vision|llama-4|nemotron.*vl|gemma-3)/i.test(
              lower,
            )) ||
          (provider === 'openai' && /(gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3|o4|vision)/i.test(lower)),
      },
      contextLength: inferCloudContextLength(provider, modelName),
    };
    this.modelCache.set(cacheKey, info);
    return info;
  }

  async chatStream(
    provider: InferenceProvider,
    req: OllamaChatRequest,
    effort?: EffortLevel,
  ): Promise<OllamaChatResponse> {
    if (provider === 'local') {
      return this.ollama.chatStream(req);
    }
    const settings = this.store.getSettings();
    if (isLocalOpenAiPreset(provider)) {
      const baseUrl = settings.localServerUrls?.[provider];
      return this.localOpenAi.chatStream(provider, req, baseUrl);
    }
    const apiKey = this.getDecryptedApiKey(provider);
    if (!apiKey) {
      throw new Error(`Missing API key for ${provider}. Configure it in Settings → Models & Inference.`);
    }
    const baseUrl = settings.cloudBaseUrls?.[provider];
    return this.cloud.chatStream(provider, apiKey, req, { baseUrl, effort });
  }
}
