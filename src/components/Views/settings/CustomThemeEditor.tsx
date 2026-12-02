import { ArrowUp, Check, Copy, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  THEME_PRESETS,
  contrastRatio,
  deriveCustomThemeVariables,
  normalizeHex,
  presetToCustomColors,
} from '../../../shared/theme-presets';
import type {
  CustomThemeColors,
  CustomThemeDefinition,
  ThemePreset,
} from '../../../shared/types';

interface CustomThemeEditorProps {
  customThemes: CustomThemeDefinition[];
  activeCustomThemeId: string | null;
  activePresetId: ThemePreset;
  onActivateCustomTheme: (theme: CustomThemeDefinition) => Promise<void>;
  onSaveCustomThemes: (
    themes: CustomThemeDefinition[],
    activateId?: string | null,
  ) => Promise<void>;
}

interface ColorFieldDef {
  key: keyof CustomThemeColors;
  label: string;
}

const COLOR_FIELDS: ColorFieldDef[] = [
  { key: 'canvasBg', label: 'Canvas' },
  { key: 'sidebarBg', label: 'Sidebar' },
  { key: 'elevatedBg', label: 'Cards & Menus' },
  { key: 'composerBg', label: 'Chat Pill' },
  { key: 'textPrimary', label: 'Text' },
  { key: 'accentBrand', label: 'Accent' },
  { key: 'borderColor', label: 'Border' },
];

function createDraftFromPreset(presetId: ThemePreset): {
  name: string;
  base: 'dark' | 'light';
  colors: CustomThemeColors;
} {
  const preset =
    THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0];
  return {
    name: `${preset.label} Custom`,
    base: preset.base,
    colors: presetToCustomColors(preset),
  };
}

export function CustomThemeEditor({
  customThemes,
  activeCustomThemeId,
  activePresetId,
  onActivateCustomTheme,
  onSaveCustomThemes,
}: CustomThemeEditorProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState('');
  const [base, setBase] = useState<'dark' | 'light'>('dark');
  const [colors, setColors] = useState<CustomThemeColors>(() =>
    createDraftFromPreset(activePresetId).colors,
  );
  const [seedPreset, setSeedPreset] = useState<ThemePreset>(activePresetId);

  const editorOpen = isCreating || editingId !== null;

  const openNewEditor = (fromPreset: ThemePreset = activePresetId) => {
    const draft = createDraftFromPreset(fromPreset);
    setEditingId(null);
    setIsCreating(true);
    setSeedPreset(fromPreset);
    setName(draft.name);
    setBase(draft.base);
    setColors(draft.colors);
  };

  const openEditEditor = (theme: CustomThemeDefinition) => {
    setIsCreating(false);
    setEditingId(theme.id);
    setName(theme.name);
    setBase(theme.base);
    setColors({
      sidebarBg: theme.colors.sidebarBg,
      canvasBg: theme.colors.canvasBg,
      elevatedBg: theme.colors.elevatedBg,
      composerBg: theme.colors.composerBg ?? theme.colors.elevatedBg,
      textPrimary: theme.colors.textPrimary,
      accentBrand: theme.colors.accentBrand,
      borderColor: theme.colors.borderColor ?? '#303039',
    });
  };

  const closeEditor = () => {
    setIsCreating(false);
    setEditingId(null);
  };

  const handleSeedChange = (presetId: ThemePreset) => {
    setSeedPreset(presetId);
    const draft = createDraftFromPreset(presetId);
    setBase(draft.base);
    setColors(draft.colors);
    if (!name.trim() || THEME_PRESETS.some((p) => `${p.label} Custom` === name.trim())) {
      setName(draft.name);
    }
  };

  const handleColorChange = (key: keyof CustomThemeColors, value: string) => {
    setColors((prev) => ({ ...prev, [key]: value }));
  };

  const previewTheme: CustomThemeDefinition = useMemo(
    () => ({
      id: editingId ?? 'preview',
      name: name.trim() || 'Untitled Theme',
      base,
      colors: {
        sidebarBg: normalizeHex(colors.sidebarBg, base === 'light' ? '#f7f7f8' : '#0e0e10'),
        canvasBg: normalizeHex(colors.canvasBg, base === 'light' ? '#ffffff' : '#141417'),
        elevatedBg: normalizeHex(colors.elevatedBg, base === 'light' ? '#ffffff' : '#19191d'),
        composerBg: normalizeHex(colors.composerBg ?? '', base === 'light' ? '#ffffff' : '#1b1b20'),
        textPrimary: normalizeHex(colors.textPrimary, base === 'light' ? '#111216' : '#f5f5f7'),
        accentBrand: normalizeHex(colors.accentBrand, base === 'light' ? '#2563eb' : '#60a5fa'),
        borderColor: normalizeHex(colors.borderColor ?? '', base === 'light' ? '#dcdde4' : '#303039'),
      },
      createdAt: 0,
      updatedAt: 0,
    }),
    [base, colors, editingId, name],
  );

  const previewVars = useMemo(
    () => deriveCustomThemeVariables(previewTheme),
    [previewTheme],
  );

  const textContrast = useMemo(
    () => contrastRatio(previewTheme.colors.textPrimary, previewTheme.colors.canvasBg),
    [previewTheme.colors.canvasBg, previewTheme.colors.textPrimary],
  );

  const handleSave = async () => {
    const now = Date.now();
    const cleanName = name.trim() || 'Custom Theme';
    const normalizedColors = previewTheme.colors;

    if (editingId) {
      const nextList = customThemes.map((t) =>
        t.id === editingId
          ? { ...t, name: cleanName, base, colors: normalizedColors, updatedAt: now }
          : t,
      );
      await onSaveCustomThemes(nextList, editingId);
    } else {
      const id = `custom-${now}`;
      const created: CustomThemeDefinition = {
        id,
        name: cleanName,
        base,
        colors: normalizedColors,
        createdAt: now,
        updatedAt: now,
      };
      await onSaveCustomThemes([...customThemes, created], id);
    }
    closeEditor();
  };

  const handleDelete = async (id: string) => {
    const nextList = customThemes.filter((t) => t.id !== id);
    const nextActive = activeCustomThemeId === id ? null : activeCustomThemeId;
    await onSaveCustomThemes(nextList, nextActive);
    if (editingId === id) closeEditor();
  };

  const handleDuplicate = async (theme: CustomThemeDefinition) => {
    const now = Date.now();
    const copy: CustomThemeDefinition = {
      ...theme,
      id: `custom-${now}`,
      name: `${theme.name} Copy`,
      createdAt: now,
      updatedAt: now,
    };
    await onSaveCustomThemes([...customThemes, copy], copy.id);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500 }}>
            Custom Themes ({customThemes.length})
          </span>
          <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
            Craft your own palette with live preview &amp; automatic contrast harmony
          </span>
        </div>
        {!editorOpen && (
          <button
            type="button"
            className="pressable hover-surface"
            onClick={() => openNewEditor(activePresetId)}
            style={{
              height: 30,
              padding: '0 11px',
              borderRadius: 8,
              border: '1px solid var(--border-default)',
              background: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
              fontSize: 'calc(12px * var(--text-scale, 1))',
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              flexShrink: 0,
            }}
          >
            <Plus size={13} aria-hidden="true" />
            <span>Create theme</span>
          </button>
        )}
      </div>

      {customThemes.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 9 }}>
          {customThemes.map((ct) => {
            const active = activeCustomThemeId === ct.id;
            return (
              <div
                key={ct.id}
                role="button"
                tabIndex={0}
                className="pressable hover-surface theme-preset-card"
                data-active={active}
                aria-label={`Apply custom theme ${ct.name}`}
                onClick={() => void onActivateCustomTheme(ct)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void onActivateCustomTheme(ct);
                  }
                }}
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
                  cursor: 'pointer',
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
                      background: ct.colors.sidebarBg,
                      padding: 4,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <span
                      style={{
                        height: 3,
                        width: '75%',
                        borderRadius: 2,
                        background: `${ct.colors.textPrimary}40`,
                      }}
                    />
                    <span
                      style={{
                        height: 3,
                        width: '55%',
                        borderRadius: 2,
                        background: `${ct.colors.textPrimary}26`,
                      }}
                    />
                  </div>
                  <div
                    style={{
                      flex: 1,
                      background: ct.colors.canvasBg,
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
                        background: ct.colors.accentBrand,
                      }}
                    />
                    <span
                      style={{
                        width: 18,
                        height: 7,
                        borderRadius: 999,
                        background: ct.colors.composerBg ?? ct.colors.elevatedBg,
                        border: `1px solid ${ct.colors.textPrimary}33`,
                      }}
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 'calc(12px * var(--text-scale, 1))',
                        fontWeight: 550,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ct.name}
                    </div>
                    <div style={{ fontSize: 'calc(10px * var(--text-scale, 1))', color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                      Custom · {ct.base}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                    {active && (
                      <Check size={12} style={{ color: 'var(--accent-brand)', marginRight: 2 }} aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="pressable hover-surface"
                      aria-label={`Edit theme ${ct.name}`}
                      title="Edit theme"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditEditor(ct);
                      }}
                      style={{
                        width: 22,
                        height: 22,
                        border: 'none',
                        borderRadius: 6,
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Pencil size={11} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="pressable hover-surface"
                      aria-label={`Duplicate theme ${ct.name}`}
                      title="Duplicate theme"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDuplicate(ct);
                      }}
                      style={{
                        width: 22,
                        height: 22,
                        border: 'none',
                        borderRadius: 6,
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Copy size={11} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="pressable hover-surface"
                      aria-label={`Delete theme ${ct.name}`}
                      title="Delete theme"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(ct.id);
                      }}
                      style={{
                        width: 22,
                        height: 22,
                        border: 'none',
                        borderRadius: 6,
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Trash2 size={11} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editorOpen && (
        <div
          className="codex-popover"
          role="region"
          aria-label="Custom theme builder"
          style={{
            padding: 14,
            borderRadius: 12,
            border: '1px solid var(--border-default)',
            background: 'var(--bg-elevated)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles size={14} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              <span style={{ fontSize: 'calc(13px * var(--text-scale, 1))', fontWeight: 600 }}>
                {editingId ? 'Edit Custom Theme' : 'New Custom Theme'}
              </span>
            </div>
            <button
              type="button"
              className="pressable hover-surface"
              onClick={closeEditor}
              aria-label="Close theme builder"
              style={{
                width: 24,
                height: 24,
                border: 'none',
                borderRadius: 6,
                background: 'transparent',
                color: 'var(--text-muted)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'calc(12px * var(--text-scale, 1))' }}>
              <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>Theme Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Cyber Mint"
                aria-label="Custom theme name"
                style={{
                  height: 32,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  fontSize: 'calc(12.5px * var(--text-scale, 1))',
                }}
              />
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'calc(12px * var(--text-scale, 1))' }}>
              <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>Base Mode</span>
              <div style={{ display: 'flex', gap: 5 }}>
                {(['dark', 'light'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => setBase(m)}
                    style={{
                      flex: 1,
                      height: 32,
                      borderRadius: 8,
                      border:
                        base === m
                          ? '1.5px solid var(--accent-brand)'
                          : '1px solid var(--border-default)',
                      background: base === m ? 'var(--accent-brand-soft)' : 'var(--bg-surface)',
                      textTransform: 'capitalize',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                      fontWeight: 500,
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'calc(12px * var(--text-scale, 1))' }}>
              <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>Start From</span>
              <select
                value={seedPreset}
                onChange={(e) => handleSeedChange(e.target.value as ThemePreset)}
                aria-label="Start from preset"
                style={{
                  height: 32,
                  padding: '0 8px',
                  borderRadius: 8,
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  fontSize: 'calc(12px * var(--text-scale, 1))',
                }}
              >
                {THEME_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.base})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {COLOR_FIELDS.map((field) => {
              const rawVal = colors[field.key] ?? '#303039';
              const pickerHex = normalizeHex(rawVal, '#303039');
              return (
                <div
                  key={field.key}
                  style={{
                    padding: '7px 8px',
                    borderRadius: 9,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 500, color: 'var(--text-secondary)' }}>
                    {field.label}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      aria-label={`${field.label} color picker`}
                      value={pickerHex}
                      onChange={(e) => handleColorChange(field.key, e.target.value)}
                      style={{
                        width: 24,
                        height: 24,
                        padding: 0,
                        border: '1px solid var(--border-default)',
                        borderRadius: 6,
                        background: 'transparent',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    />
                    <input
                      type="text"
                      aria-label={`${field.label} hex`}
                      value={rawVal}
                      onChange={(e) => handleColorChange(field.key, e.target.value)}
                      className="mono"
                      style={{
                        width: '100%',
                        minWidth: 0,
                        height: 24,
                        padding: '0 5px',
                        borderRadius: 5,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                        fontSize: 'calc(11px * var(--text-scale, 1))',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live App & Chat Pill Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Live Preview
              </span>
              <span
                className="mono"
                style={{
                  fontSize: 'calc(11px * var(--text-scale, 1))',
                  color: textContrast >= 4.5 ? 'var(--accent-green)' : 'var(--accent-amber)',
                }}
              >
                Text contrast {textContrast.toFixed(1)}:1 {textContrast >= 4.5 ? '· WCAG AA' : '· Low'}
              </span>
            </div>
            <div
              style={{
                height: 112,
                borderRadius: 11,
                border: `1px solid ${previewVars['--border-default']}`,
                overflow: 'hidden',
                display: 'flex',
                background: previewVars['--bg-canvas'],
              }}
            >
              <div
                style={{
                  width: 92,
                  background: previewVars['--bg-sidebar'],
                  borderRight: `1px solid ${previewVars['--border-subtle']}`,
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ height: 8, width: '65%', borderRadius: 4, background: previewVars['--text-primary'], opacity: 0.7 }} />
                <div style={{ height: 18, borderRadius: 6, background: previewVars['--bg-surface-active'], display: 'flex', alignItems: 'center', padding: '0 6px' }}>
                  <span style={{ height: 4, width: '80%', borderRadius: 2, background: previewVars['--text-primary'], opacity: 0.8 }} />
                </div>
                <div style={{ height: 6, width: '60%', borderRadius: 3, background: previewVars['--text-muted'], opacity: 0.5 }} />
              </div>

              <div
                style={{
                  flex: 1,
                  padding: '10px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <div
                    style={{
                      padding: '5px 10px',
                      borderRadius: 12,
                      background: previewVars['--bg-surface'],
                      border: `1px solid ${previewVars['--border-subtle']}`,
                      color: previewVars['--text-primary'],
                      fontSize: 'calc(11px * var(--text-scale, 1))',
                    }}
                  >
                    Rework the composer pill
                  </div>
                </div>

                <div
                  style={{
                    borderRadius: 16,
                    border: `1px solid ${previewVars['--border-default']}`,
                    background: previewVars['--bg-composer'],
                    boxShadow: previewVars['--shadow-composer'],
                    padding: '6px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: previewVars['--text-muted'] }}>
                      Ask SmolCode anything...
                    </span>
                  </div>
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: previewVars['--accent-primary'],
                      color: previewVars['--accent-primary-fg'],
                      boxShadow: previewVars['--bloom-primary'],
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ArrowUp size={12} aria-hidden="true" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="pressable hover-surface"
              onClick={closeEditor}
              style={{
                height: 30,
                padding: '0 12px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                fontSize: 'calc(12px * var(--text-scale, 1))',
                fontWeight: 500,
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pressable codex-primary-btn"
              onClick={() => void handleSave()}
              style={{
                height: 30,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                fontSize: 'calc(12px * var(--text-scale, 1))',
                fontWeight: 500,
              }}
            >
              {editingId ? 'Save & Apply' : 'Create & Apply'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
