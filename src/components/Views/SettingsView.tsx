import {
  ArrowLeft,
  Bell,
  Check,
  Cpu,
  FolderCog,
  Keyboard,
  Palette,
  Plug,
  Sliders,
  Trash2,
  Volume2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ACCENT_SWATCHES, THEME_PRESETS } from '../../shared/theme-presets';
import type {
  AccentColor,
  AppSettings,
  ApprovalPolicy,
  CloudProvider,
  CodeFontFamily,
  FontSizeScale,
  GlassIntensity,
  ImageModelDownloadProgress,
  ImageModelPresetId,
  LocalImageBackendStatus,
  McpServerConfig,
  MessageStyle,
  OllamaModelInfo,
  PreferredEditor,
  ProjectEnvironment,
  ProjectRecord,
  ProviderKeyStatus,
  SettingsTab,
  ThemeMode,
  ThemePreset,
  ThinkingDisplayMode,
  ToolTimelineStyle,
  UiDensity,
  VramStatus,
} from '../../shared/types';
import { playCompletionChime } from '../../utils/audio-notify';
import { KEYBOARD_SHORTCUTS } from '../Modals/ShortcutsModal';
import { ModelsRoutingTab } from './settings/ModelsRoutingTab';

interface SettingsViewProps {
  tab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  settings: AppSettings;
  models: OllamaModelInfo[];
  providerStatuses?: ProviderKeyStatus[];
  modelCatalogError?: string | null;
  loadingModels?: boolean;
  vram: VramStatus;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  mcpServers: McpServerConfig[];
  onBack: () => void;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshModels: () => Promise<void>;
  onSetProviderApiKey?: (
    provider: CloudProvider,
    apiKey: string,
  ) => Promise<ProviderKeyStatus | void>;
  onClearProviderApiKey?: (
    provider: CloudProvider,
  ) => Promise<ProviderKeyStatus | void>;
  onSaveMcpServer: (server: Partial<McpServerConfig> & { name: string }) => Promise<void>;
  onDeleteMcpServer: (id: string) => Promise<void>;
  onTestMcpServer: (id: string) => Promise<void>;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Sliders }> = [
  { id: 'general', label: 'General', icon: Sliders },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'models', label: 'Models & Inference', icon: Cpu },
  { id: 'environments', label: 'Environments', icon: FolderCog },
  { id: 'mcp', label: 'MCP Servers', icon: Plug },
  { id: 'voice', label: 'Voice & Notifications', icon: Bell },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
];

export function SettingsView({
  tab,
  onChangeTab,
  settings,
  models,
  providerStatuses = [],
  modelCatalogError = null,
  loadingModels = false,
  vram,
  projects,
  activeProject,
  mcpServers,
  onBack,
  onSaveSettings,
  onRefreshModels,
  onSetProviderApiKey,
  onClearProviderApiKey,
  onSaveMcpServer,
  onDeleteMcpServer,
  onTestMcpServer,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [savedNotice, setSavedNotice] = useState(false);

  const [envProjectId, setEnvProjectId] = useState(activeProject?.id ?? projects[0]?.id ?? '');
  const [projEnv, setProjEnv] = useState<ProjectEnvironment>({
    projectId: envProjectId,
    setupScript: '',
    envVarsJson: '{}',
  });

  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [imageBackends, setImageBackends] = useState<LocalImageBackendStatus | null>(null);
  const [probingImageBackends, setProbingImageBackends] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ImageModelDownloadProgress | null>(null);

  const probeImageBackends = useCallback(async () => {
    if (!window.smolcode?.detectLocalImageBackends) return;
    setProbingImageBackends(true);
    try {
      const res = await window.smolcode.detectLocalImageBackends();
      setImageBackends(res);
    } finally {
      setProbingImageBackends(false);
    }
  }, []);

  const handleDownloadPreset = async (presetId: ImageModelPresetId) => {
    if (!window.smolcode?.downloadLocalImageModel) return;
    setDownloadProgress({
      presetId,
      fileName: presetId,
      receivedBytes: 0,
      totalBytes: 0,
      status: 'downloading',
    });
    const res = await window.smolcode.downloadLocalImageModel(presetId);
    if (res.ok && res.savedPath) {
      setDraft((prev) => ({ ...prev, sdCppModelPath: res.savedPath! }));
      await applySettings({ sdCppModelPath: res.savedPath });
      await probeImageBackends();
    } else if (!res.ok) {
      setDownloadProgress({
        presetId,
        fileName: presetId,
        receivedBytes: 0,
        totalBytes: 0,
        status: 'error',
        error: res.error || 'Download failed',
      });
    }
  };

  useEffect(() => {
    if (!window.smolcode?.onAgentEvent) return;
    return window.smolcode.onAgentEvent((ev) => {
      if (ev.type === 'image_model_download_progress') {
        setDownloadProgress(ev.progress);
      }
    });
  }, []);

  useEffect(() => {
    if (!envProjectId || !window.smolcode) return;
    void window.smolcode.getProjectEnvironment(envProjectId).then(setProjEnv);
  }, [envProjectId]);

  useEffect(() => {
    if (tab !== 'models' || !window.smolcode?.detectLocalImageBackends) return;
    let cancelled = false;
    void window.smolcode
      .detectLocalImageBackends()
      .then((res) => {
        if (!cancelled) setImageBackends(res);
      })
      .catch(() => {
        // Ignore probe failures in test/offline environments
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const applySettings = async (patch: Partial<AppSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    await onSaveSettings(patch);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim()) return;
    await onSaveMcpServer({
      name: mcpName.trim(),
      transport: mcpTransport,
      command: mcpTransport === 'stdio' ? mcpCommand.trim() : undefined,
      args: mcpTransport === 'stdio' ? mcpArgs.split(/\s+/).filter(Boolean) : [],
      url: mcpTransport === 'http' ? mcpUrl.trim() : undefined,
      enabled: true,
    });
    setMcpName('');
    setMcpCommand('');
    setMcpArgs('');
    setMcpUrl('');
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 24px',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pressable hover-surface"
            onClick={onBack}
            style={{
              height: 30,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
            }}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Back</span>
          </button>
          <h1 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Settings</h1>
        </div>
        {savedNotice && (
          <span role="status" style={{ fontSize: 12, color: 'var(--accent-green)' }}>
            Saved
          </span>
        )}
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* Left Settings Nav */}
        <nav
          aria-label="Settings categories"
          style={{
            width: 220,
            borderRight: '1px solid var(--border-subtle)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                className="sidebar-nav-btn pressable hover-surface"
                data-active={tab === t.id}
                onClick={() => onChangeTab(t.id)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Settings Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px' }}>
          <div style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 18 }}>
            {tab === 'general' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>General</h2>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>Preferred External Editor</span>
                  <select
                    value={draft.preferredEditor}
                    onChange={(e) =>
                      void applySettings({ preferredEditor: e.target.value as PreferredEditor })
                    }
                    style={{
                      height: 34,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <option value="auto">Auto-detect (Cursor / VS Code / Windsurf)</option>
                    <option value="vscode">Visual Studio Code</option>
                    <option value="cursor">Cursor</option>
                    <option value="windsurf">Windsurf</option>
                    <option value="explorer">System File Explorer</option>
                    <option value="terminal">External Terminal</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>Integrated Terminal Shell</span>
                  <select
                    value={draft.defaultShell}
                    onChange={(e) =>
                      void applySettings({
                        defaultShell: e.target.value as AppSettings['defaultShell'],
                      })
                    }
                    style={{
                      height: 34,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <option value="auto">Auto</option>
                    <option value="pwsh">PowerShell 7</option>
                    <option value="powershell">Windows PowerShell</option>
                    <option value="git-bash">Git Bash</option>
                    <option value="wsl">WSL</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>Default Approval Policy</span>
                  <select
                    value={draft.defaultApprovalPolicy}
                    onChange={(e) =>
                      void applySettings({
                        defaultApprovalPolicy: e.target.value as ApprovalPolicy,
                      })
                    }
                    style={{
                      height: 34,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <option value="read-only">Read-only (no edits or shell mutations)</option>
                    <option value="auto">Auto (edits & safe checks auto, ask on shell)</option>
                    <option value="full-access">Full Access (run commands without prompts)</option>
                  </select>
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-elevated)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500 }}>Internet Lookup via Obscura (web_lookup)</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Allow the agent to look up external documentation and package APIs using the bundled Obscura browser.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.webLookupEnabled}
                    onChange={(e) => void applySettings({ webLookupEnabled: e.target.checked })}
                  />
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-elevated)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500 }}>Auto-Open Swarm Mission Control</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Automatically dock the Antigravity Swarm pane when a multi-agent swarm begins.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.showSwarmPaneAuto !== false}
                    onChange={(e) => void applySettings({ showSwarmPaneAuto: e.target.checked })}
                  />
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-elevated)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500 }}>Show Token & Speed Telemetry</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Display per-turn model, tok/s, and KV cache efficiency indicators in the thread.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.showTokenTelemetry !== false}
                    onChange={(e) => void applySettings({ showTokenTelemetry: e.target.checked })}
                  />
                </label>
              </>
            )}

            {tab === 'appearance' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Appearance</h2>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 500 }}>Color Mode</span>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                    {(['dark', 'light', 'system'] as ThemeMode[]).map((mode) => {
                      const active = draft.theme === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          className="pressable hover-surface"
                          onClick={() => {
                            const matchingPreset = THEME_PRESETS.find((p) => p.id === draft.themePreset);
                            const nextPreset: ThemePreset | undefined =
                              mode === 'light' && matchingPreset?.base !== 'light'
                                ? 'alabaster'
                                : mode === 'dark' && matchingPreset?.base !== 'dark'
                                  ? 'obsidian'
                                  : undefined;
                            void applySettings({
                              theme: mode,
                              ...(nextPreset ? { themePreset: nextPreset } : {}),
                            });
                          }}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            border: active
                              ? '2px solid var(--accent-brand)'
                              : '1px solid var(--border-default)',
                            background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                            textTransform: 'capitalize',
                            fontWeight: 500,
                            fontSize: 13,
                          }}
                        >
                          {mode}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>
                      Theme Presets ({THEME_PRESETS.length})
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Dark &amp; Light studio palettes
                    </span>
                  </div>

                  {(['dark', 'light'] as const).map((groupBase) => {
                    const groupPresets = THEME_PRESETS.filter((p) => p.base === groupBase);
                    return (
                      <div key={groupBase} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            letterSpacing: '0.06em',
                            textTransform: 'uppercase',
                            color: 'var(--text-muted)',
                          }}
                        >
                          {groupBase === 'dark' ? `Dark Themes (${groupPresets.length})` : `Light Themes (${groupPresets.length})`}
                        </span>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 9 }}>
                          {groupPresets.map((preset) => {
                            const active = draft.themePreset === preset.id;
                            const accentMeta =
                              ACCENT_SWATCHES.find((a) => a.id === preset.defaultAccent) ??
                              ACCENT_SWATCHES[1];
                            const accentDot =
                              preset.base === 'light'
                                ? accentMeta.swatchLight
                                : accentMeta.swatchDark;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className="pressable hover-surface theme-preset-card"
                                data-active={active}
                                onClick={() =>
                                  void applySettings({
                                    themePreset: preset.id,
                                    theme: preset.base,
                                  })
                                }
                                style={{
                                  padding: 9,
                                  borderRadius: 11,
                                  border: active
                                    ? '2px solid var(--accent-brand)'
                                    : '1px solid var(--border-default)',
                                  background: 'var(--bg-elevated)',
                                  textAlign: 'left',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 7,
                                }}
                              >
                                <div
                                  style={{
                                    height: 36,
                                    borderRadius: 7,
                                    overflow: 'hidden',
                                    border: '1px solid rgba(128,128,128,0.22)',
                                    display: 'flex',
                                  }}
                                >
                                  <div
                                    style={{
                                      width: '30%',
                                      background: preset.sidebarBg,
                                      padding: 4,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 3,
                                    }}
                                  >
                                    <span style={{ height: 3, width: '75%', borderRadius: 2, background: `${preset.symbolColor}40` }} />
                                    <span style={{ height: 3, width: '55%', borderRadius: 2, background: `${preset.symbolColor}26` }} />
                                  </div>
                                  <div
                                    style={{
                                      flex: 1,
                                      background: preset.canvasBg,
                                      padding: 6,
                                      display: 'flex',
                                      alignItems: 'flex-end',
                                      justifyContent: 'space-between',
                                    }}
                                  >
                                    <span
                                      style={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: '50%',
                                        background: accentDot,
                                      }}
                                    />
                                    <span
                                      style={{
                                        width: 18,
                                        height: 7,
                                        borderRadius: 3,
                                        background: preset.elevatedBg,
                                        border: `1px solid ${preset.symbolColor}33`,
                                      }}
                                    />
                                  </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                                  <div style={{ minWidth: 0 }}>
                                    <div
                                      style={{
                                        fontSize: 12,
                                        fontWeight: 550,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {preset.label}
                                    </div>
                                    {preset.tagline && (
                                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                                        {preset.tagline}
                                      </div>
                                    )}
                                  </div>
                                  {active && (
                                    <Check size={12} style={{ color: 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 500 }}>Accent Color</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {ACCENT_SWATCHES.map((sw) => {
                      const active = (draft.accentColor ?? 'blue') === sw.id;
                      const isLightBase =
                        draft.theme === 'light' ||
                        (draft.theme === 'system' &&
                          !window.matchMedia?.('(prefers-color-scheme: dark)').matches);
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          className="codex-pill pressable hover-surface"
                          onClick={() => void applySettings({ accentColor: sw.id as AccentColor })}
                          style={{
                            height: 30,
                            padding: '0 11px',
                            borderColor: active ? 'var(--accent-brand)' : 'var(--border-default)',
                            background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: '50%',
                              background: isLightBase ? sw.swatchLight : sw.swatchDark,
                              flexShrink: 0,
                            }}
                            aria-hidden="true"
                          />
                          <span>{sw.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Interface Density</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(['compact', 'comfortable', 'spacious'] as UiDensity[]).map((d) => {
                        const active = (draft.uiDensity ?? 'comfortable') === d;
                        return (
                          <button
                            key={d}
                            type="button"
                            className="pressable hover-surface"
                            onClick={() => void applySettings({ uiDensity: d })}
                            style={{
                              flex: 1,
                              height: 32,
                              borderRadius: 8,
                              border: active
                                ? '1.5px solid var(--accent-brand)'
                                : '1px solid var(--border-default)',
                              background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                              textTransform: 'capitalize',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {d}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Text Scale</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(
                        [
                          { id: 'sm', label: 'Small' },
                          { id: 'md', label: 'Default' },
                          { id: 'lg', label: 'Large' },
                        ] as Array<{ id: FontSizeScale; label: string }>
                      ).map((sz) => {
                        const active = (draft.fontSize ?? 'md') === sz.id;
                        return (
                          <button
                            key={sz.id}
                            type="button"
                            className="pressable hover-surface"
                            onClick={() => void applySettings({ fontSize: sz.id })}
                            style={{
                              flex: 1,
                              height: 32,
                              borderRadius: 8,
                              border: active
                                ? '1.5px solid var(--accent-brand)'
                                : '1px solid var(--border-default)',
                              background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {sz.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Frosted Glass & Acrylic</span>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Controls Windows 11 Acrylic translucency and color-shifted frosted blur on floating panels.
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, maxWidth: 340 }}>
                    {(['off', 'subtle', 'rich'] as GlassIntensity[]).map((g) => {
                      const active = (draft.glassIntensity ?? 'subtle') === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          className="pressable hover-surface"
                          onClick={() => void applySettings({ glassIntensity: g })}
                          style={{
                            flex: 1,
                            height: 32,
                            borderRadius: 8,
                            border: active
                              ? '1.5px solid var(--accent-brand)'
                              : '1px solid var(--border-default)',
                            background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                            textTransform: 'capitalize',
                            fontSize: 12,
                            fontWeight: 500,
                          }}
                        >
                          {g}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                    <span style={{ fontWeight: 500 }}>Code &amp; Terminal Font</span>
                    <select
                      value={draft.codeFont ?? 'jetbrains'}
                      onChange={(e) =>
                        void applySettings({ codeFont: e.target.value as CodeFontFamily })
                      }
                      style={{
                        height: 34,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-elevated)',
                      }}
                    >
                      <option value="jetbrains">JetBrains Mono</option>
                      <option value="cascadia">Cascadia Code</option>
                      <option value="fira">Fira Code</option>
                      <option value="sf-mono">SF Mono</option>
                      <option value="system">System Monospace</option>
                    </select>
                  </label>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Message Layout</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(
                        [
                          { id: 'editorial', label: 'Editorial' },
                          { id: 'bubbles', label: 'Bubbles' },
                          { id: 'compact', label: 'Compact' },
                        ] as Array<{ id: MessageStyle; label: string }>
                      ).map((ms) => {
                        const active = (draft.messageStyle ?? 'editorial') === ms.id;
                        return (
                          <button
                            key={ms.id}
                            type="button"
                            className="pressable hover-surface"
                            onClick={() => void applySettings({ messageStyle: ms.id })}
                            style={{
                              flex: 1,
                              height: 34,
                              borderRadius: 8,
                              border: active
                                ? '1.5px solid var(--accent-brand)'
                                : '1px solid var(--border-default)',
                              background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {ms.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Tool Timeline Style</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(
                        [
                          { id: 'grouped', label: 'Grouped' },
                          { id: 'expanded', label: 'Expanded' },
                          { id: 'minimal', label: 'Minimal' },
                        ] as Array<{ id: ToolTimelineStyle; label: string }>
                      ).map((tl) => {
                        const active = (draft.toolTimelineStyle ?? 'grouped') === tl.id;
                        return (
                          <button
                            key={tl.id}
                            type="button"
                            className="pressable hover-surface"
                            onClick={() => void applySettings({ toolTimelineStyle: tl.id })}
                            style={{
                              flex: 1,
                              height: 32,
                              borderRadius: 8,
                              border: active
                                ? '1.5px solid var(--accent-brand)'
                                : '1px solid var(--border-default)',
                              background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {tl.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>Thinking Block Default</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(
                        [
                          { id: 'auto', label: 'Auto' },
                          { id: 'always', label: 'Expanded' },
                          { id: 'collapsed', label: 'Collapsed' },
                        ] as Array<{ id: ThinkingDisplayMode; label: string }>
                      ).map((td) => {
                        const active = (draft.thinkingDisplay ?? 'auto') === td.id;
                        return (
                          <button
                            key={td.id}
                            type="button"
                            className="pressable hover-surface"
                            onClick={() => void applySettings({ thinkingDisplay: td.id })}
                            style={{
                              flex: 1,
                              height: 32,
                              borderRadius: 8,
                              border: active
                                ? '1.5px solid var(--accent-brand)'
                                : '1px solid var(--border-default)',
                              background: active ? 'var(--accent-brand-soft)' : 'var(--bg-elevated)',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {td.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.reduceMotion)}
                    onChange={(e) => void applySettings({ reduceMotion: e.target.checked })}
                  />
                  <span>Reduce motion (disable spatial transforms & text shimmer)</span>
                </label>
              </>
            )}

            {tab === 'models' && (
              <ModelsRoutingTab
                draft={draft}
                setDraft={setDraft}
                models={models}
                providerStatuses={providerStatuses}
                modelCatalogError={modelCatalogError}
                loadingModels={loadingModels}
                vram={vram}
                applySettings={applySettings}
                onRefreshModels={onRefreshModels}
                onSetProviderApiKey={onSetProviderApiKey}
                onClearProviderApiKey={onClearProviderApiKey}
                setSavedNotice={setSavedNotice}
                imageBackends={imageBackends}
                probingImageBackends={probingImageBackends}
                downloadProgress={downloadProgress}
                probeImageBackends={probeImageBackends}
                handleDownloadPreset={handleDownloadPreset}
              />
            )}

            {tab === 'environments' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Workspace Environments</h2>
                {projects.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    Open a project folder first to configure its local environment variables.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <select
                      value={envProjectId}
                      onChange={(e) => setEnvProjectId(e.target.value)}
                      style={{
                        height: 34,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-elevated)',
                      }}
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.rootPath})
                        </option>
                      ))}
                    </select>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                      <span style={{ fontWeight: 500 }}>Workspace Setup Command</span>
                      <textarea
                        rows={3}
                        className="mono"
                        value={projEnv.setupScript}
                        onChange={(e) => setProjEnv({ ...projEnv, setupScript: e.target.value })}
                        placeholder="e.g. npm ci"
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-elevated)',
                          fontSize: 12,
                        }}
                      />
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                      <span style={{ fontWeight: 500 }}>Environment Variables (JSON)</span>
                      <textarea
                        rows={3}
                        className="mono"
                        value={projEnv.envVarsJson}
                        onChange={(e) => setProjEnv({ ...projEnv, envVarsJson: e.target.value })}
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-elevated)',
                          fontSize: 12,
                        }}
                      />
                    </label>

                    <button
                      type="button"
                      className="pressable codex-primary-btn"
                      onClick={() => void window.smolcode.saveProjectEnvironment(projEnv)}
                      style={{
                        alignSelf: 'flex-start',
                        height: 32,
                        padding: '0 14px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent-primary)',
                        color: 'var(--accent-primary-fg)',
                        fontSize: 12.5,
                        fontWeight: 500,
                      }}
                    >
                      Save environment
                    </button>
                  </div>
                )}
              </>
            )}

            {tab === 'mcp' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>MCP Servers</h2>
                <form
                  onSubmit={(e) => void handleAddMcp(e)}
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
                    <input
                      type="text"
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="Server name (e.g. filesystem)"
                      required
                      style={{
                        height: 32,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 12.5,
                      }}
                    />
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as 'stdio' | 'http')}
                      style={{
                        height: 32,
                        padding: '0 8px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 12.5,
                      }}
                    >
                      <option value="stdio">stdio</option>
                      <option value="http">http</option>
                    </select>
                  </div>

                  {mcpTransport === 'stdio' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input
                        type="text"
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder="Command (e.g. npx)"
                        className="mono"
                        style={{
                          height: 32,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-canvas)',
                          fontSize: 12,
                        }}
                      />
                      <input
                        type="text"
                        value={mcpArgs}
                        onChange={(e) => setMcpArgs(e.target.value)}
                        placeholder="Args (space separated)"
                        className="mono"
                        style={{
                          height: 32,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-canvas)',
                          fontSize: 12,
                        }}
                      />
                    </div>
                  ) : (
                    <input
                      type="url"
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8080/mcp"
                      className="mono"
                      style={{
                        height: 32,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 12,
                      }}
                    />
                  )}

                  <button
                    type="submit"
                    className="pressable codex-primary-btn"
                    style={{
                      alignSelf: 'flex-end',
                      height: 30,
                      padding: '0 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent-primary)',
                      color: 'var(--accent-primary-fg)',
                      fontSize: 12.5,
                      fontWeight: 500,
                    }}
                  >
                    Add MCP server
                  </button>
                </form>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {mcpServers.map((srv) => (
                    <div
                      key={srv.id}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-elevated)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="checkbox"
                          checked={srv.enabled}
                          onChange={(e) =>
                            void onSaveMcpServer({ ...srv, enabled: e.target.checked })
                          }
                          aria-label={`Enable MCP server ${srv.name}`}
                        />
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{srv.name}</span>
                        <span className="codex-pill mono" style={{ height: 20, fontSize: 10.5 }}>
                          {srv.transport}
                        </span>
                        <span
                          className="mono"
                          style={{
                            marginLeft: 'auto',
                            fontSize: 11,
                            color:
                              srv.lastStatus === 'ok'
                                ? 'var(--accent-green)'
                                : srv.lastStatus === 'error'
                                  ? 'var(--accent-red)'
                                  : 'var(--text-muted)',
                          }}
                        >
                          {srv.lastStatus === 'ok'
                            ? `${srv.tools?.length ?? 0} tools`
                            : srv.lastStatus ?? 'idle'}
                        </span>
                        <button
                          type="button"
                          className="pressable hover-surface"
                          onClick={() => void onTestMcpServer(srv.id)}
                          style={{
                            height: 26,
                            padding: '0 9px',
                            borderRadius: 6,
                            border: '1px solid var(--border-default)',
                            background: 'var(--bg-surface)',
                            fontSize: 11.5,
                          }}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="pressable hover-surface"
                          onClick={() => void onDeleteMcpServer(srv.id)}
                          aria-label={`Delete MCP server ${srv.name}`}
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: 6,
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--accent-red)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                      {srv.lastError && (
                        <div className="mono" style={{ fontSize: 11, color: 'var(--accent-red)' }}>
                          {srv.lastError}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === 'voice' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Voice & Notifications</h2>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={draft.notifyOnComplete}
                    onChange={(e) => void applySettings({ notifyOnComplete: e.target.checked })}
                  />
                  <span>Desktop OS notifications when background tasks finish or need approval</span>
                </label>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={draft.soundOnComplete}
                      onChange={(e) => void applySettings({ soundOnComplete: e.target.checked })}
                    />
                    <span>Play completion chime</span>
                  </label>
                  <button
                    type="button"
                    className="pressable hover-surface"
                    onClick={playCompletionChime}
                    style={{
                      height: 28,
                      padding: '0 10px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <Volume2 size={12} aria-hidden="true" />
                    <span>Test chime</span>
                  </button>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>Local Whisper / STT Endpoint URL</span>
                  <input
                    type="url"
                    value={draft.sttEndpointUrl}
                    onChange={(e) => setDraft({ ...draft, sttEndpointUrl: e.target.value })}
                    placeholder="http://127.0.0.1:8000/v1/audio/transcriptions"
                    style={{
                      height: 34,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-elevated)',
                    }}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>STT Model Name</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      value={draft.sttModel}
                      onChange={(e) => setDraft({ ...draft, sttModel: e.target.value })}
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
                      onClick={() =>
                        void applySettings({
                          sttEndpointUrl: draft.sttEndpointUrl,
                          sttModel: draft.sttModel,
                        })
                      }
                      style={{
                        height: 34,
                        padding: '0 14px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent-primary)',
                        color: 'var(--accent-primary-fg)',
                        fontSize: 12.5,
                        fontWeight: 500,
                      }}
                    >
                      Save STT
                    </button>
                  </div>
                </label>
              </>
            )}

            {tab === 'shortcuts' && (
              <>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Keyboard Shortcuts</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {KEYBOARD_SHORTCUTS.map((sc) => (
                    <div
                      key={sc.keys}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-elevated)',
                        fontSize: 12.5,
                      }}
                    >
                      <span>{sc.action}</span>
                      <kbd
                        className="mono"
                        style={{
                          padding: '2px 8px',
                          borderRadius: 6,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-surface)',
                          fontSize: 11,
                        }}
                      >
                        {sc.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
