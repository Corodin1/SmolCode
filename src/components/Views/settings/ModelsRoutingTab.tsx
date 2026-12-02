import {
  Cloud,
  Code2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useState } from 'react';
import type {
  AppSettings,
  CloudProvider,
  HybridRoutingPolicy,
  ImageGenProvider,
  ImageGenSize,
  ImageModelDownloadProgress,
  ImageModelPresetId,
  InferenceProvider,
  LocalImageBackendStatus,
  LocalOpenAiPreset,
  OllamaModelInfo,
  ProviderKeyStatus,
  ToolSystemMode,
  VramScheduleMode,
  VramStatus,
} from '../../../shared/types';
import { EffortSlider } from '../../Composer/EffortSlider';

const PROVIDER_CARDS: Array<{
  id: InferenceProvider;
  label: string;
  subtitle: string;
  defaultUrl?: string;
  isLocalPreset?: boolean;
}> = [
  { id: 'local', label: 'Local (Ollama)', subtitle: 'Offline GGUF / KV pin' },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    subtitle: 'KV slot + cache_prompt',
    defaultUrl: 'http://127.0.0.1:8080/v1',
    isLocalPreset: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    subtitle: 'Local OpenAI server',
    defaultUrl: 'http://127.0.0.1:1234/v1',
    isLocalPreset: true,
  },
  {
    id: 'vllm',
    label: 'vLLM',
    subtitle: 'High-throughput local',
    defaultUrl: 'http://127.0.0.1:8000/v1',
    isLocalPreset: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    subtitle: 'Claude + cache_control',
    defaultUrl: 'https://api.anthropic.com/v1',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    subtitle: 'deepseek-chat · reasoner',
    defaultUrl: 'https://api.deepseek.com',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    subtitle: 'Google AI Studio API',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    subtitle: 'Devstral · Codestral · Large',
    defaultUrl: 'https://api.mistral.ai/v1',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    subtitle: 'integrate.api.nvidia.com',
    defaultUrl: 'https://integrate.api.nvidia.com/v1',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    subtitle: 'GPT / o-series API',
    defaultUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    subtitle: 'Multi-model gateway',
    defaultUrl: 'https://openrouter.ai/api/v1',
  },
];

const TOOL_SYSTEM_CARDS: Array<{
  id: ToolSystemMode;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'auto',
    title: 'Adaptive (Auto)',
    badge: 'Recommended',
    description:
      'Uses tight JSON + line:hash for <=9B local models and Codemode TS SDK for >=14B local & cloud models.',
  },
  {
    id: 'smolcode',
    title: 'SmolCode JSON',
    badge: 'Compact',
    description:
      'Granular JSON tools, line:hash edits & <file_write> tags. Optimized for local 4B–32B models.',
  },
  {
    id: 'codemode',
    title: 'Codemode (TS SDK)',
    badge: 'Batching',
    description:
      'Sandboxed TypeScript/JS runtime (execute_code + smolcode.* SDK) that batches reads, edits, and checks in one turn.',
  },
];

interface ModelsRoutingTabProps {
  draft: AppSettings;
  setDraft: React.Dispatch<React.SetStateAction<AppSettings>>;
  models: OllamaModelInfo[];
  providerAccountTier?: 'free' | 'paid' | null;
  providerStatuses: ProviderKeyStatus[];
  modelCatalogError: string | null;
  loadingModels: boolean;
  vram: VramStatus;
  applySettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshModels: () => Promise<void>;
  onSetProviderApiKey?: (provider: CloudProvider, apiKey: string) => Promise<ProviderKeyStatus | void>;
  onClearProviderApiKey?: (provider: CloudProvider) => Promise<ProviderKeyStatus | void>;
  setSavedNotice: (v: boolean) => void;
  imageBackends: LocalImageBackendStatus | null;
  probingImageBackends: boolean;
  downloadProgress: ImageModelDownloadProgress | null;
  probeImageBackends: () => Promise<void>;
  handleDownloadPreset: (presetId: ImageModelPresetId) => Promise<void>;
}

export function ModelsRoutingTab({
  draft,
  setDraft,
  models,
  providerAccountTier = null,
  providerStatuses,
  modelCatalogError,
  loadingModels,
  vram,
  applySettings,
  onRefreshModels,
  onSetProviderApiKey,
  onClearProviderApiKey,
  setSavedNotice,
  imageBackends,
  probingImageBackends,
  downloadProgress,
  probeImageBackends,
  handleDownloadPreset,
}: ModelsRoutingTabProps) {
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<CloudProvider, string>>({
    anthropic: '',
    deepseek: '',
    gemini: '',
    mistral: '',
    nvidia: '',
    openai: '',
    openrouter: '',
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [freeFilterOverride, setFreeFilterOverride] = useState<boolean | null>(null);

  const activeProvider: InferenceProvider = draft.inferenceProvider ?? 'local';
  const activeToolSystem: ToolSystemMode = draft.toolSystem ?? 'auto';
  const activeProviderCard =
    PROVIDER_CARDS.find((p) => p.id === activeProvider) ?? PROVIDER_CARDS[0];
  const isOllama = activeProvider === 'local';
  const isLocalServer = Boolean(activeProviderCard.isLocalPreset) || activeProvider === 'custom-local';
  const isCloud = !isOllama && !isLocalServer;
  const cloudProvider = isCloud ? (activeProvider as CloudProvider) : null;
  const localPreset = isLocalServer ? (activeProvider as LocalOpenAiPreset) : null;
  const cloudStatus = cloudProvider
    ? providerStatuses.find((s) => s.provider === cloudProvider)
    : undefined;
  const selectedDefaultModel =
    draft.defaultModelByProvider?.[activeProvider] ??
    (isOllama ? draft.defaultMainModel : '');

  const hybrid: HybridRoutingPolicy = draft.hybridRouting ?? {
    enabled: false,
    scout: { provider: 'local', model: '' },
    main: { provider: 'local', model: '' },
    verify: { provider: 'local', model: '' },
    escalateOnStall: false,
  };

  const handleSaveApiKey = async () => {
    if (!cloudProvider || !onSetProviderApiKey) return;
    const val = apiKeyDrafts[cloudProvider].trim();
    if (!val) return;
    setSavingApiKey(true);
    try {
      await onSetProviderApiKey(cloudProvider, val);
      setApiKeyDrafts((prev) => ({ ...prev, [cloudProvider]: '' }));
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSavingApiKey(false);
    }
  };

  const handleClearApiKey = async () => {
    if (!cloudProvider || !onClearProviderApiKey) return;
    setSavingApiKey(true);
    try {
      await onClearProviderApiKey(cloudProvider);
      setApiKeyDrafts((prev) => ({ ...prev, [cloudProvider]: '' }));
    } finally {
      setSavingApiKey(false);
    }
  };

  const selectDefaultModelForProvider = async (modelName: string) => {
    const nextMap = {
      ...(draft.defaultModelByProvider ?? {}),
      [activeProvider]: modelName,
    };
    await applySettings({
      defaultMainModel: modelName,
      defaultModelByProvider: nextMap,
      ...(!isCloud && !draft.showAdvancedDualModel
        ? { defaultFastModel: modelName }
        : {}),
    });
  };

  const updateHybridSlot = (
    role: 'scout' | 'main' | 'verify',
    patch: Partial<{ provider: InferenceProvider; model: string }>,
  ) => {
    const next: HybridRoutingPolicy = {
      ...hybrid,
      [role]: { ...hybrid[role], ...patch },
    };
    setDraft((prev) => ({ ...prev, hybridRouting: next }));
    void applySettings({ hybridRouting: next });
  };

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 'calc(15px * var(--text-scale, 1))', fontWeight: 600 }}>Models &amp; Inference</h2>
        <button
          type="button"
          className="pressable hover-surface"
          disabled={loadingModels}
          onClick={() => void onRefreshModels()}
          style={{
            height: 28,
            padding: '0 10px',
            borderRadius: 7,
            border: '1px solid var(--border-default)',
            background: 'var(--bg-surface)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 'calc(12px * var(--text-scale, 1))',
          }}
        >
          <RefreshCw
            size={12}
            className={loadingModels ? 'codex-spinner' : undefined}
            aria-hidden="true"
          />
          <span>{loadingModels ? 'Refreshing...' : 'Refresh catalog'}</span>
        </button>
      </div>

      {/* Inference Provider Switcher */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500 }}>Inference Provider</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {PROVIDER_CARDS.map((card) => {
            const active = activeProvider === card.id;
            const isCardLocal = card.id === 'local' || Boolean(card.isLocalPreset);
            const keyMeta = !isCardLocal
              ? providerStatuses.find((s) => s.provider === card.id)
              : null;
            return (
              <button
                key={card.id}
                type="button"
                className="pressable hover-surface"
                aria-pressed={active}
                onClick={() => {
                  setShowApiKey(false);
                  void applySettings({ inferenceProvider: card.id });
                }}
                style={{
                  padding: '9px 10px',
                  borderRadius: 10,
                  border: active
                    ? '2px solid var(--accent-brand)'
                    : '1px solid var(--border-default)',
                  background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'calc(12px * var(--text-scale, 1))', fontWeight: 600 }}>
                    {isCardLocal ? (
                      <Cpu size={13} aria-hidden="true" />
                    ) : (
                      <Cloud size={13} style={{ color: active ? 'var(--accent-brand)' : 'var(--text-secondary)' }} aria-hidden="true" />
                    )}
                    <span>{card.label}</span>
                  </span>
                  {keyMeta && (
                    <span
                      title={keyMeta.hasKey ? `API key saved (${keyMeta.maskedHint ?? ''})` : 'API key not set'}
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: keyMeta.hasKey ? 'var(--accent-green)' : 'var(--border-strong)',
                        flexShrink: 0,
                      }}
                    />
                  )}
                </div>
                <span style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                  {card.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provider-Specific Configuration */}
      {isOllama ? (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
          <span style={{ fontWeight: 500 }}>Ollama Base URL</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="url"
              value={draft.ollamaBaseUrl}
              onChange={(e) => setDraft({ ...draft, ollamaBaseUrl: e.target.value })}
              style={{
                flex: 1,
                height: 34,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-elevated)',
              }}
            />
            <button
              type="button"
              className="pressable codex-primary-btn"
              onClick={() => void applySettings({ ollamaBaseUrl: draft.ollamaBaseUrl })}
              style={{
                height: 34,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent-primary)',
                color: 'var(--accent-primary-fg)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
                fontWeight: 500,
              }}
            >
              Apply
            </button>
          </div>
        </label>
      ) : isLocalServer && localPreset ? (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
          <span style={{ fontWeight: 500 }}>{activeProviderCard.label} Base URL</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="url"
              value={draft.localServerUrls?.[localPreset] ?? activeProviderCard.defaultUrl ?? ''}
              placeholder={activeProviderCard.defaultUrl}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  localServerUrls: { ...(prev.localServerUrls ?? {}), [localPreset]: e.target.value },
                }))
              }
              style={{
                flex: 1,
                height: 34,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-elevated)',
              }}
            />
            <button
              type="button"
              className="pressable codex-primary-btn"
              onClick={() => void applySettings({ localServerUrls: draft.localServerUrls ?? {} })}
              style={{
                height: 34,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent-primary)',
                color: 'var(--accent-primary-fg)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
                fontWeight: 500,
              }}
            >
              Apply
            </button>
          </div>
        </label>
      ) : (
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-elevated)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'calc(13px * var(--text-scale, 1))', fontWeight: 600 }}>
              <KeyRound size={13.5} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              <span>{activeProviderCard.label} API Key</span>
            </span>
            <span
              className="codex-pill blur-swap"
              style={{
                height: 22,
                fontSize: 'calc(11px * var(--text-scale, 1))',
                borderColor: modelCatalogError
                  ? 'var(--accent-red)'
                  : cloudStatus?.hasKey
                    ? 'var(--accent-green)'
                    : 'var(--border-default)',
                color: modelCatalogError
                  ? 'var(--accent-red)'
                  : cloudStatus?.hasKey
                    ? 'var(--accent-green)'
                    : 'var(--text-muted)',
              }}
            >
              {loadingModels
                ? 'Fetching models...'
                : modelCatalogError
                  ? 'Connection check failed'
                  : cloudStatus?.hasKey
                    ? `Connected · ${models.length} model${models.length === 1 ? '' : 's'}`
                    : 'Key required'}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ position: 'relative', flex: 1, display: 'flex' }}>
              <input
                type={showApiKey ? 'text' : 'password'}
                aria-label={`${activeProviderCard.label} API Key`}
                value={cloudProvider ? apiKeyDrafts[cloudProvider] : ''}
                placeholder={
                  cloudStatus?.hasKey
                    ? `Saved (${cloudStatus.maskedHint || 'encrypted'}) — paste new key to replace`
                    : `Paste your ${activeProviderCard.label} API key...`
                }
                onChange={(e) => {
                  if (!cloudProvider) return;
                  const v = e.target.value;
                  setApiKeyDrafts((prev) => ({ ...prev, [cloudProvider]: v }));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSaveApiKey();
                  }
                }}
                style={{
                  flex: 1,
                  height: 34,
                  padding: '0 34px 0 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-canvas)',
                  fontSize: 'calc(12.5px * var(--text-scale, 1))',
                }}
              />
              <button
                type="button"
                className="pressable"
                aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                onClick={() => setShowApiKey((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 4,
                  top: 4,
                  width: 26,
                  height: 26,
                  borderRadius: 6,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {showApiKey ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
              </button>
            </div>
            <button
              type="button"
              className="pressable codex-primary-btn"
              disabled={savingApiKey || !cloudProvider || !apiKeyDrafts[cloudProvider].trim()}
              onClick={() => void handleSaveApiKey()}
              style={{
                height: 34,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent-primary)',
                color: 'var(--accent-primary-fg)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
                fontWeight: 500,
              }}
            >
              {savingApiKey ? 'Saving...' : 'Save & Fetch'}
            </button>
            {cloudStatus?.hasKey && (
              <button
                type="button"
                className="pressable hover-surface"
                disabled={savingApiKey}
                onClick={() => void handleClearApiKey()}
                aria-label={`Clear ${activeProviderCard.label} API key`}
                style={{
                  height: 34,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                  fontSize: 'calc(12px * var(--text-scale, 1))',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Trash2 size={12} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {modelCatalogError && (
            <div style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--accent-red)' }}>{modelCatalogError}</div>
          )}

          <details style={{ fontSize: 'calc(12px * var(--text-scale, 1))' }}>
            <summary style={{ cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 500 }}>
              Advanced endpoint &amp; custom model ID
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'calc(12px * var(--text-scale, 1))' }}>
                <span>Custom Base URL (optional proxy / gateway)</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="url"
                    value={cloudProvider ? draft.cloudBaseUrls?.[cloudProvider] ?? '' : ''}
                    placeholder={activeProviderCard.defaultUrl}
                    onChange={(e) => {
                      if (!cloudProvider) return;
                      setDraft((prev) => ({
                        ...prev,
                        cloudBaseUrls: { ...(prev.cloudBaseUrls ?? {}), [cloudProvider]: e.target.value },
                      }));
                    }}
                    style={{
                      flex: 1,
                      height: 30,
                      padding: '0 8px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-canvas)',
                    }}
                  />
                  <button
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => void applySettings({ cloudBaseUrls: draft.cloudBaseUrls ?? {} })}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                    }}
                  >
                    Apply
                  </button>
                </div>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'calc(12px * var(--text-scale, 1))' }}>
                <span>Custom Model ID override (optional)</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    value={customModelDraft}
                    placeholder="e.g. claude-sonnet-4-5 or gemini-2.5-pro"
                    onChange={(e) => setCustomModelDraft(e.target.value)}
                    style={{
                      flex: 1,
                      height: 30,
                      padding: '0 8px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-canvas)',
                    }}
                  />
                  <button
                    type="button"
                    className="pressable hover-surface"
                    disabled={!customModelDraft.trim()}
                    onClick={() => {
                      const val = customModelDraft.trim();
                      if (!val) return;
                      void selectDefaultModelForProvider(val);
                      setCustomModelDraft('');
                    }}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                    }}
                  >
                    Use ID
                  </button>
                </div>
              </label>
            </div>
          </details>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <label
            htmlFor="settings-default-model-select"
            style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500 }}
          >
            Default Model ({activeProviderCard.label})
          </label>
          {models.some((m) => m.isFree) && (
            <button
              type="button"
              className="pressable codex-pill"
              aria-pressed={freeFilterOverride ?? providerAccountTier === 'free'}
              onClick={() =>
                setFreeFilterOverride(!(freeFilterOverride ?? providerAccountTier === 'free'))
              }
              style={{
                height: 22,
                padding: '0 8px',
                fontSize: 'calc(10.5px * var(--text-scale, 1))',
                borderColor:
                  (freeFilterOverride ?? providerAccountTier === 'free')
                    ? 'var(--accent-green)'
                    : 'var(--border-subtle)',
                color:
                  (freeFilterOverride ?? providerAccountTier === 'free')
                    ? 'var(--accent-green)'
                    : 'var(--text-muted)',
              }}
            >
              {providerAccountTier === 'free'
                ? 'Free API · Free models'
                : 'Free models only'}
            </button>
          )}
        </div>
        {(models.length > 20 || activeProvider === 'openrouter') && (
          <input
            type="search"
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="Filter models (e.g. nemotron, qwen, :free)"
            aria-label="Filter default models"
            style={{
              height: 30,
              padding: '0 9px',
              borderRadius: 7,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
              fontSize: 'calc(12px * var(--text-scale, 1))',
            }}
          />
        )}
        <select
          id="settings-default-model-select"
          value={selectedDefaultModel}
          onChange={(e) => void selectDefaultModelForProvider(e.target.value)}
          style={{
            height: 34,
            padding: '0 8px',
            borderRadius: 8,
            border: '1px solid var(--border-default)',
            background: 'var(--bg-elevated)',
          }}
        >
          {(() => {
            const hasFree = models.some((m) => m.isFree);
            const freeOnly = hasFree && (freeFilterOverride ?? providerAccountTier === 'free');
            const q = modelSearch.trim().toLowerCase();
            const filtered = models.filter((m) => {
              if (freeOnly && !m.isFree) return false;
              if (q) {
                return (
                  m.name.toLowerCase().includes(q) ||
                  (m.displayName?.toLowerCase().includes(q) ?? false)
                );
              }
              return true;
            });
            return (
              <>
                {models.length === 0 && !selectedDefaultModel && (
                  <option value="">
                    {isCloud ? 'Save API key to load models' : 'No models detected'}
                  </option>
                )}
                {filtered.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.parameterSize})
                  </option>
                ))}
                {selectedDefaultModel && !filtered.some((m) => m.name === selectedDefaultModel) && (
                  <option value={selectedDefaultModel}>{selectedDefaultModel}</option>
                )}
              </>
            );
          })()}
        </select>
      </div>

      {/* Tool Call System Switcher */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500 }}>Tool Call System</span>
          <span style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
            Choose how the agent invokes workspace reads, edits, and shell commands.
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
          {TOOL_SYSTEM_CARDS.map((card) => {
            const active = activeToolSystem === card.id;
            return (
              <button
                key={card.id}
                type="button"
                className="pressable hover-surface"
                aria-pressed={active}
                onClick={() => void applySettings({ toolSystem: card.id })}
                style={{
                  padding: '11px 12px',
                  borderRadius: 10,
                  border: active
                    ? '2px solid var(--accent-brand)'
                    : '1px solid var(--border-default)',
                  background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'calc(12px * var(--text-scale, 1))', fontWeight: 600 }}>
                    {card.id === 'codemode' ? (
                      <Code2 size={13.5} style={{ color: 'var(--accent-green)' }} aria-hidden="true" />
                    ) : card.id === 'auto' ? (
                      <Sparkles size={13.5} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                    ) : (
                      <Sliders size={13.5} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                    )}
                    <span>{card.title}</span>
                  </span>
                  <span className="codex-pill" style={{ height: 20, padding: '0 7px', fontSize: 'calc(10px * var(--text-scale, 1))' }}>
                    {card.badge}
                  </span>
                </div>
                <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  {card.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Per-Role Hybrid Routing & Local Optimization Toggles */}
      <div
        style={{
          padding: 14,
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ fontSize: 'calc(13px * var(--text-scale, 1))', fontWeight: 600 }}>Efficiency &amp; Hybrid Role Routing</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={draft.adaptiveNumCtx !== false}
            onChange={(e) => void applySettings({ adaptiveNumCtx: e.target.checked })}
          />
          <span>Adaptive num_ctx &amp; VRAM Spill Guard (prevents slow CPU layer offload)</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={draft.useDiagnosticDaemon !== false}
            onChange={(e) => void applySettings({ useDiagnosticDaemon: e.target.checked })}
          />
          <span>Persistent TypeScript Diagnostic Daemon (instant post-edit type checks)</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(draft.useWorktreeIsolation)}
            onChange={(e) => void applySettings({ useWorktreeIsolation: e.target.checked })}
          />
          <span>Isolate worker subagents in temporary Git worktrees</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={hybrid.enabled}
            onChange={(e) => {
              const next = { ...hybrid, enabled: e.target.checked };
              setDraft((prev) => ({ ...prev, hybridRouting: next }));
              void applySettings({ hybridRouting: next });
            }}
          />
          <span>Enable Per-Role Hybrid Routing (e.g. Local Scout → Cloud/Local Main)</span>
        </label>

        {hybrid.enabled && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {(['scout', 'main', 'verify'] as const).map((role) => (
              <div
                key={role}
                style={{
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-canvas)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <span style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', fontWeight: 600, textTransform: 'capitalize' }}>
                  {role} Role
                </span>
                <select
                  value={hybrid[role].provider}
                  onChange={(e) =>
                    updateHybridSlot(role, { provider: e.target.value as InferenceProvider })
                  }
                  style={{
                    height: 28,
                    padding: '0 6px',
                    borderRadius: 6,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    fontSize: 'calc(11.5px * var(--text-scale, 1))',
                  }}
                >
                  {PROVIDER_CARDS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={hybrid[role].model}
                  placeholder="Model ID (blank = default)"
                  onChange={(e) => updateHybridSlot(role, { model: e.target.value })}
                  style={{
                    height: 28,
                    padding: '0 7px',
                    borderRadius: 6,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    fontSize: 'calc(11.5px * var(--text-scale, 1))',
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div
        style={{
          padding: 14,
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500 }}>Default Reasoning Effort</span>
        <EffortSlider
          variant="inline"
          value={draft.defaultEffort}
          onChange={(nextEffort) => void applySettings({ defaultEffort: nextEffort })}
        />
      </div>

      {!isCloud && (
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-sidebar)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.showAdvancedDualModel}
              onChange={(e) => void applySettings({ showAdvancedDualModel: e.target.checked })}
            />
            <span style={{ fontWeight: 500 }}>
              Enable separate Fast Scout model pill in Composer
            </span>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Fast Helper Model (Titles &amp; Scout)</span>
            <select
              value={draft.defaultFastModel}
              onChange={(e) => void applySettings({ defaultFastModel: e.target.value })}
              style={{
                height: 32,
                padding: '0 8px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
              }}
            >
              {models.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>VRAM Scheduler Strategy</span>
            <select
              value={draft.vramScheduleMode}
              onChange={(e) =>
                void applySettings({ vramScheduleMode: e.target.value as VramScheduleMode })
              }
              style={{
                height: 32,
                padding: '0 8px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
              }}
            >
              <option value="stage-batched">Stage-Batched (Minimal GPU swapping)</option>
              <option value="cpu-pin-fast">Pin Fast Model to CPU RAM</option>
              <option value="strict-role-split">Strict Role Split</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12.5px * var(--text-scale, 1))', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.pinFastToCpu}
              onChange={(e) => void applySettings({ pinFastToCpu: e.target.checked })}
            />
            <span>Force Fast Model onto CPU (`num_gpu: 0`) when distinct from Primary</span>
          </label>

          <div className="mono" style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
            VRAM: {vram.totalMb > 0 ? `${vram.freeMb} / ${vram.totalMb} MiB free` : 'Probe unavailable'}
          </div>
        </div>
      )}

      {/* Local Image Generation */}
      <div
        style={{
          padding: 14,
          borderRadius: 12,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-sidebar)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Wand2 size={14} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
            <span style={{ fontSize: 'calc(13.5px * var(--text-scale, 1))', fontWeight: 600 }}>Local Image Generation</span>
          </div>
          <button
            type="button"
            className="pressable hover-surface"
            disabled={probingImageBackends}
            onClick={() => void probeImageBackends()}
            style={{
              height: 26,
              padding: '0 9px',
              borderRadius: 7,
              border: '1px solid var(--border-default)',
              background: 'var(--bg-elevated)',
              fontSize: 'calc(11.5px * var(--text-scale, 1))',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <RefreshCw size={11} aria-hidden="true" />
            <span>{probingImageBackends ? 'Scanning...' : 'Detect backends'}</span>
          </button>
        </div>

        {imageBackends && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span className="codex-pill" data-highlighted={Boolean(imageBackends.sdCppPath)} style={{ height: 24, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
              {imageBackends.sdCppBundled ? 'Bundled Engine: sd-cli (ready)' : `sd.cpp: ${imageBackends.sdCppPath ? 'found' : 'not found'}`}
            </span>
            <span className="codex-pill" data-highlighted={imageBackends.localModelFiles.length > 0 || Boolean(draft.sdCppModelPath)} style={{ height: 24, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
              Local Models: {imageBackends.localModelFiles.length}
            </span>
            <span className="codex-pill" data-highlighted={imageBackends.ollamaImageModels.length > 0} style={{ height: 24, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
              Ollama Image: {imageBackends.ollamaImageModels.length > 0 ? imageBackends.ollamaImageModels.join(', ') : 'none pulled'}
            </span>
            <span className="codex-pill" data-highlighted={imageBackends.comfyUiUp} style={{ height: 24, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
              ComfyUI: {imageBackends.comfyUiUp ? 'online' : 'offline'}
            </span>
            <span className="codex-pill" data-highlighted={imageBackends.a1111Up} style={{ height: 24, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
              A1111: {imageBackends.a1111Up ? 'online' : 'offline'}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="codex-pill pressable hover-surface"
            disabled={downloadProgress?.status === 'downloading'}
            onClick={() => void handleDownloadPreset('dreamshaper-8')}
            style={{ height: 28 }}
          >
            <Download size={12} aria-hidden="true" />
            <span>DreamShaper 8 (2.0 GB · 8GB GPU)</span>
          </button>
          <button
            type="button"
            className="codex-pill pressable hover-surface"
            disabled={downloadProgress?.status === 'downloading'}
            onClick={() => void handleDownloadPreset('sdxl-turbo')}
            style={{ height: 28 }}
          >
            <Download size={12} aria-hidden="true" />
            <span>SDXL Turbo (6.5 GB · 4-step)</span>
          </button>
        </div>

        {downloadProgress && (
          <div style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: downloadProgress.status === 'error' ? 'var(--accent-red)' : 'var(--text-secondary)' }}>
            {downloadProgress.status === 'downloading'
              ? `Downloading ${downloadProgress.fileName}: ${(downloadProgress.receivedBytes / 1_048_576).toFixed(1)} MB`
              : downloadProgress.status === 'done'
                ? `Ready: ${downloadProgress.savedPath}`
                : `Download failed: ${downloadProgress.error}`}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Backend Provider</span>
            <select
              value={draft.imageGenProvider}
              onChange={(e) => void applySettings({ imageGenProvider: e.target.value as ImageGenProvider })}
              style={{ height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
            >
              <option value="auto">Auto (best available local)</option>
              <option value="ollama">Ollama (x/flux2-klein / x/z-image-turbo)</option>
              <option value="sd-cpp">stable-diffusion.cpp (sd-cli)</option>
              <option value="comfyui">ComfyUI (local server)</option>
              <option value="a1111">Automatic1111 / Forge API</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Default Image Size</span>
            <select
              value={draft.imageGenDefaultSize}
              onChange={(e) => void applySettings({ imageGenDefaultSize: e.target.value as ImageGenSize })}
              style={{ height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
            >
              <option value="1024x1024">1024×1024 (Square 1:1)</option>
              <option value="1024x576">1024×576 (Landscape 16:9)</option>
              <option value="576x1024">576×1024 (Portrait 9:16)</option>
              <option value="768x768">768×768 (Balanced)</option>
              <option value="512x512">512×512 (Fast draft)</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Ollama Image Model</span>
            <input
              type="text"
              value={draft.ollamaImageModel}
              onChange={(e) => setDraft({ ...draft, ollamaImageModel: e.target.value })}
              onBlur={() => void applySettings({ ollamaImageModel: draft.ollamaImageModel })}
              style={{ height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Local Server URL (ComfyUI / A1111)</span>
            <input
              type="url"
              value={draft.imageGenLocalUrl}
              onChange={(e) => setDraft({ ...draft, imageGenLocalUrl: e.target.value })}
              onBlur={() => void applySettings({ imageGenLocalUrl: draft.imageGenLocalUrl })}
              style={{ height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
            />
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>sd-cli Executable Override</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                value={draft.sdCppPath}
                onChange={(e) => setDraft({ ...draft, sdCppPath: e.target.value })}
                onBlur={() => void applySettings({ sdCppPath: draft.sdCppPath })}
                style={{ flex: 1, minWidth: 0, height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
              />
              <button
                type="button"
                className="pressable hover-surface"
                aria-label="Browse sd-cli binary"
                onClick={() => {
                  void window.smolcode?.pickLocalImageFile('binary').then((picked) => {
                    if (picked) {
                      setDraft((p) => ({ ...p, sdCppPath: picked }));
                      void applySettings({ sdCppPath: picked });
                    }
                  });
                }}
                style={{ height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-elevated)', display: 'inline-flex', alignItems: 'center' }}
              >
                <FolderOpen size={13} aria-hidden="true" />
              </button>
            </div>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
            <span style={{ fontWeight: 500 }}>Local Model / Checkpoint Path</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                value={draft.sdCppModelPath}
                onChange={(e) => setDraft({ ...draft, sdCppModelPath: e.target.value })}
                onBlur={() => void applySettings({ sdCppModelPath: draft.sdCppModelPath })}
                style={{ flex: 1, minWidth: 0, height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-canvas)' }}
              />
              <button
                type="button"
                className="pressable hover-surface"
                aria-label="Browse diffusion model"
                onClick={() => {
                  void window.smolcode?.pickLocalImageFile('model').then((picked) => {
                    if (picked) {
                      setDraft((p) => ({ ...p, sdCppModelPath: picked }));
                      void applySettings({ sdCppModelPath: picked });
                    }
                  });
                }}
                style={{ height: 32, padding: '0 9px', borderRadius: 8, border: '1px solid var(--border-default)', background: 'var(--bg-elevated)', display: 'inline-flex', alignItems: 'center' }}
              >
                <FolderOpen size={13} aria-hidden="true" />
              </button>
            </div>
          </label>
        </div>
      </div>
    </>
  );
}
