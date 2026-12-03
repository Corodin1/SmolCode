import { ExternalLink, Settings } from 'lucide-react';
import { ACCENT_SWATCHES, THEME_PRESETS } from '../../shared/theme-presets';
import type {
  AccentColor,
  AppSettings,
  ApprovalPolicy,
  EffortLevel,
  GlassIntensity,
  OllamaModelInfo,
  PreferredEditor,
  ProjectRecord,
  ThemeMode,
  ThemePreset,
  ThreadRecord,
  ToolSystemMode,
  UiDensity,
} from '../../shared/types';

interface WorkbenchOptionsTabProps {
  project: ProjectRecord | null;
  thread: ThreadRecord | null;
  settings: AppSettings;
  resolvedTheme: 'light' | 'dark';
  resolvedPreset: ThemePreset;
  models: OllamaModelInfo[];
  terminalOpen: boolean;
  miniWindow: boolean;
  onUpdateThread: (patch: Partial<ThreadRecord>) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenInEditor: (editor: PreferredEditor, persistPreference?: boolean) => void;
  onToggleTerminal: () => void;
  onToggleMiniWindow: () => void;
  onOpenFullSettings: (tab?: 'general' | 'appearance' | 'models' | 'environments') => void;
}

const EFFORT_OPTIONS: Array<{ id: EffortLevel; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Ultra' },
];

const POLICY_OPTIONS: Array<{ id: ApprovalPolicy; label: string }> = [
  { id: 'read-only', label: 'Read' },
  { id: 'auto', label: 'Auto' },
  { id: 'full-access', label: 'Full' },
];

const TOOL_SYSTEMS: Array<{ id: ToolSystemMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'smolcode', label: 'SmolCode' },
  { id: 'codemode', label: 'CodeMode' },
];

const EDITORS: Array<{ id: PreferredEditor; label: string }> = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'windsurf', label: 'Windsurf' },
  { id: 'explorer', label: 'File Explorer' },
  { id: 'terminal', label: 'External Terminal' },
];

const FEATURED_PRESETS: ThemePreset[] = [
  'blackHole',
  'antigravity-void',
  'obsidian',
  'midnight',
  'claude-dark',
  'alabaster',
];

export function WorkbenchOptionsTab({
  project,
  thread,
  settings,
  resolvedTheme,
  resolvedPreset,
  models,
  terminalOpen,
  miniWindow,
  onUpdateThread,
  onUpdateSettings,
  onOpenInEditor,
  onToggleTerminal,
  onToggleMiniWindow,
  onOpenFullSettings,
}: WorkbenchOptionsTabProps) {
  const currentEffort = thread?.effort ?? settings.defaultEffort;
  const currentPolicy = thread?.approvalPolicy ?? settings.defaultApprovalPolicy;
  const currentMode = thread?.interactionMode ?? 'build';
  const currentModel = thread?.mainModel ?? settings.defaultMainModel;

  return (
    <div className="ag-clean-scroll">
      {/* Agent Section */}
      <section className="ag-clean-section">
        <div className="ag-clean-section-hdr">
          <span>Agent</span>
          <span className="ag-panel-muted-tag mono">{settings.inferenceProvider ?? 'local'}</span>
        </div>

        <div className="ag-opt-rows">
          <label className="ag-opt-field">
            <span className="ag-opt-label">Model</span>
            <select
              aria-label="Active Model"
              className="ag-select"
              value={currentModel}
              onChange={(e) => {
                const nextModel = e.target.value;
                if (thread) onUpdateThread({ mainModel: nextModel, fastModel: nextModel });
                else onUpdateSettings({ defaultMainModel: nextModel });
              }}
            >
              {models.length === 0 ? (
                <option value={currentModel}>{currentModel || 'No models loaded'}</option>
              ) : (
                models.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.displayName ?? m.name}
                  </option>
                ))
              )}
            </select>
          </label>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Mode</span>
            <div className="ag-segmented-control" role="group" aria-label="Interaction Mode">
              {(['build', 'plan'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={currentMode === mode}
                  onClick={() => thread && onUpdateThread({ interactionMode: mode })}
                >
                  {mode === 'build' ? 'Build' : 'Plan'}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Effort</span>
            <div className="ag-segmented-control" role="group" aria-label="Reasoning Effort">
              {EFFORT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={currentEffort === opt.id}
                  onClick={() => {
                    if (thread) onUpdateThread({ effort: opt.id });
                    onUpdateSettings({ defaultEffort: opt.id });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Approval Policy</span>
            <div className="ag-segmented-control" role="group" aria-label="Approval Policy">
              {POLICY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={currentPolicy === opt.id}
                  onClick={() => {
                    if (thread) onUpdateThread({ approvalPolicy: opt.id });
                    onUpdateSettings({ defaultApprovalPolicy: opt.id });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Tool System</span>
            <div className="ag-segmented-control" role="group" aria-label="Tool System">
              {TOOL_SYSTEMS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={(settings.toolSystem ?? 'auto') === opt.id}
                  onClick={() => onUpdateSettings({ toolSystem: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-toggle-row">
            <span>Extended Thinking</span>
            <button
              type="button"
              role="switch"
              aria-checked={thread?.thinkingEnabled !== false}
              className="ag-switch pressable"
              data-checked={thread?.thinkingEnabled !== false}
              onClick={() =>
                thread &&
                onUpdateThread({ thinkingEnabled: thread.thinkingEnabled === false })
              }
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>
        </div>
      </section>

      {/* Workspace & Launchers */}
      <section className="ag-clean-section">
        <div className="ag-clean-section-hdr">
          <span>Workspace</span>
          {project && (
            <button
              type="button"
              className="ag-inline-link pressable"
              onClick={() => onOpenInEditor(settings.preferredEditor, false)}
            >
              <ExternalLink size={11.5} aria-hidden="true" />
              <span>Open</span>
            </button>
          )}
        </div>

        <div className="ag-opt-rows">
          <label className="ag-opt-field">
            <span className="ag-opt-label">Preferred Editor</span>
            <select
              aria-label="Preferred External Editor"
              className="ag-select"
              value={settings.preferredEditor}
              onChange={(e) => {
                const ed = e.target.value as PreferredEditor;
                onUpdateSettings({ preferredEditor: ed });
              }}
            >
              {EDITORS.map((ed) => (
                <option key={ed.id} value={ed.id}>
                  {ed.label}
                </option>
              ))}
            </select>
          </label>

          <div className="ag-toggle-row">
            <span>Integrated Terminal</span>
            <button
              type="button"
              role="switch"
              aria-checked={terminalOpen}
              className="ag-switch pressable"
              data-checked={terminalOpen}
              onClick={onToggleTerminal}
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>

          <div className="ag-toggle-row">
            <span>Compact Mini Window</span>
            <button
              type="button"
              role="switch"
              aria-checked={miniWindow}
              className="ag-switch pressable"
              data-checked={miniWindow}
              onClick={onToggleMiniWindow}
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>
        </div>
      </section>

      {/* Appearance */}
      <section className="ag-clean-section">
        <div className="ag-clean-section-hdr">
          <span>Appearance</span>
          <button
            type="button"
            className="ag-inline-link pressable"
            onClick={() => onOpenFullSettings('appearance')}
          >
            <Settings size={11.5} aria-hidden="true" />
            <span>All</span>
          </button>
        </div>

        <div className="ag-opt-rows">
          <div className="ag-opt-field">
            <span className="ag-opt-label">Theme</span>
            <div className="ag-segmented-control" role="group" aria-label="Theme Mode">
              {(['dark', 'light', 'system'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={settings.theme === mode}
                  onClick={() =>
                    onUpdateSettings({
                      theme: mode,
                      ...(settings.activeCustomThemeId ? { activeCustomThemeId: null } : {}),
                    })
                  }
                >
                  {mode[0].toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <label className="ag-opt-field">
            <span className="ag-opt-label">Preset</span>
            <select
              aria-label="Theme Preset"
              className="ag-select"
              value={resolvedPreset}
              onChange={(e) => {
                const pid = e.target.value as ThemePreset;
                const meta = THEME_PRESETS.find((p) => p.id === pid);
                if (!meta) return;
                onUpdateSettings({
                  theme: meta.base,
                  themePreset: meta.id,
                  accentColor: meta.defaultAccent,
                  activeCustomThemeId: null,
                });
              }}
            >
              {FEATURED_PRESETS.map((pid) => {
                const meta = THEME_PRESETS.find((p) => p.id === pid);
                return meta ? (
                  <option key={meta.id} value={meta.id}>
                    {meta.label}
                  </option>
                ) : null;
              })}
            </select>
          </label>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Accent</span>
            <div className="ag-swatch-row">
              {ACCENT_SWATCHES.map((sw) => {
                const color = resolvedTheme === 'dark' ? sw.swatchDark : sw.swatchLight;
                const active = (settings.accentColor ?? 'blue') === sw.id;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    className="ag-swatch-btn pressable"
                    data-active={active}
                    title={sw.label}
                    aria-label={`Accent ${sw.label}`}
                    onClick={() => onUpdateSettings({ accentColor: sw.id as AccentColor })}
                    style={{ background: color }}
                  />
                );
              })}
            </div>
          </div>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Glass Vibrancy</span>
            <div className="ag-segmented-control" role="group" aria-label="Glass Vibrancy">
              {(['off', 'subtle', 'rich'] as GlassIntensity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={(settings.glassIntensity ?? 'off') === g}
                  onClick={() => onUpdateSettings({ glassIntensity: g })}
                >
                  {g[0].toUpperCase() + g.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-opt-field">
            <span className="ag-opt-label">Density</span>
            <div className="ag-segmented-control" role="group" aria-label="UI Density">
              {(['compact', 'comfortable', 'spacious'] as UiDensity[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className="ag-seg-btn pressable"
                  data-active={(settings.uiDensity ?? 'comfortable') === d}
                  onClick={() => onUpdateSettings({ uiDensity: d })}
                >
                  {d === 'comfortable' ? 'Comfy' : d[0].toUpperCase() + d.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="ag-toggle-row">
            <span>Reduce Motion</span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings.reduceMotion)}
              className="ag-switch pressable"
              data-checked={Boolean(settings.reduceMotion)}
              onClick={() => onUpdateSettings({ reduceMotion: !settings.reduceMotion })}
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>

          <div className="ag-toggle-row">
            <span>Completion Sound</span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings.soundOnComplete)}
              className="ag-switch pressable"
              data-checked={Boolean(settings.soundOnComplete)}
              onClick={() => onUpdateSettings({ soundOnComplete: !settings.soundOnComplete })}
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>

          <div className="ag-toggle-row">
            <span>Desktop Notifications</span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings.notifyOnComplete)}
              className="ag-switch pressable"
              data-checked={Boolean(settings.notifyOnComplete)}
              onClick={() => onUpdateSettings({ notifyOnComplete: !settings.notifyOnComplete })}
            >
              <span className="ag-switch-thumb" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
