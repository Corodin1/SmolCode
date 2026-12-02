import type {
  AccentColor,
  CustomThemeDefinition,
  FontSizeScale,
  GlassIntensity,
  ThemeMode,
  ThemePreset,
} from './types';

export interface ThemePresetMeta {
  id: ThemePreset;
  label: string;
  tagline?: string;
  base: 'dark' | 'light';
  sidebarBg: string;
  canvasBg: string;
  elevatedBg: string;
  symbolColor: string;
  defaultAccent: AccentColor;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  // Dark Themes (16)
  {
    id: 'blackHole',
    label: 'blackHole',
    tagline: 'Event horizon OLED',
    base: 'dark',
    sidebarBg: '#0a0a0a',
    canvasBg: '#000000',
    elevatedBg: '#000000',
    symbolColor: '#ffffff',
    defaultAccent: 'blue',
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    tagline: 'Crisp carbon',
    base: 'dark',
    sidebarBg: '#0e0e10',
    canvasBg: '#141417',
    elevatedBg: '#19191d',
    symbolColor: '#e4e4e7',
    defaultAccent: 'blue',
  },
  {
    id: 'antigravity-void',
    label: 'Antigravity Void',
    tagline: 'Deep cosmic indigo',
    base: 'dark',
    sidebarBg: '#090b12',
    canvasBg: '#0d101b',
    elevatedBg: '#131829',
    symbolColor: '#e2e8ff',
    defaultAccent: 'violet',
  },
  {
    id: 'claude-dark',
    label: 'Claude Dark',
    tagline: 'Warm charcoal',
    base: 'dark',
    sidebarBg: '#191816',
    canvasBg: '#201f1c',
    elevatedBg: '#292723',
    symbolColor: '#f4efe6',
    defaultAccent: 'coral',
  },
  {
    id: 'midnight',
    label: 'Midnight Slate',
    tagline: 'Cool navy',
    base: 'dark',
    sidebarBg: '#0b101b',
    canvasBg: '#0f1624',
    elevatedBg: '#151f32',
    symbolColor: '#e2e8f0',
    defaultAccent: 'blue',
  },
  {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    tagline: 'Neon twilight',
    base: 'dark',
    sidebarBg: '#16161e',
    canvasBg: '#1a1b26',
    elevatedBg: '#24283b',
    symbolColor: '#c0caf5',
    defaultAccent: 'cyan',
  },
  {
    id: 'catppuccin-mocha',
    label: 'Catppuccin Mocha',
    tagline: 'Velvet pastel',
    base: 'dark',
    sidebarBg: '#181825',
    canvasBg: '#1e1e2e',
    elevatedBg: '#262637',
    symbolColor: '#cdd6f4',
    defaultAccent: 'violet',
  },
  {
    id: 'nord',
    label: 'Nord Polar',
    tagline: 'Arctic frost',
    base: 'dark',
    sidebarBg: '#242933',
    canvasBg: '#2e3440',
    elevatedBg: '#3b4252',
    symbolColor: '#eceff4',
    defaultAccent: 'cyan',
  },
  {
    id: 'rose-pine',
    label: 'Rosé Pine',
    tagline: 'Dusk plum',
    base: 'dark',
    sidebarBg: '#161422',
    canvasBg: '#191724',
    elevatedBg: '#211e30',
    symbolColor: '#e0def4',
    defaultAccent: 'rose',
  },
  {
    id: 'gruvbox-dark',
    label: 'Gruvbox Dark',
    tagline: 'Retro earth',
    base: 'dark',
    sidebarBg: '#1d2021',
    canvasBg: '#282828',
    elevatedBg: '#32302f',
    symbolColor: '#ebdbb2',
    defaultAccent: 'amber',
  },
  {
    id: 'dracula',
    label: 'Dracula',
    tagline: 'Vibrant dark',
    base: 'dark',
    sidebarBg: '#1e1f29',
    canvasBg: '#282a36',
    elevatedBg: '#313442',
    symbolColor: '#f8f8f2',
    defaultAccent: 'violet',
  },
  {
    id: 'one-dark',
    label: 'One Dark Pro',
    tagline: 'Atom classic',
    base: 'dark',
    sidebarBg: '#21252b',
    canvasBg: '#282c34',
    elevatedBg: '#2f343f',
    symbolColor: '#abb2bf',
    defaultAccent: 'blue',
  },
  {
    id: 'solarized-dark',
    label: 'Solarized Dark',
    tagline: 'Teal precision',
    base: 'dark',
    sidebarBg: '#00212b',
    canvasBg: '#002b36',
    elevatedBg: '#073642',
    symbolColor: '#eee8d5',
    defaultAccent: 'cyan',
  },
  {
    id: 'vesper',
    label: 'Vesper',
    tagline: 'Peppermint & ink',
    base: 'dark',
    sidebarBg: '#0c0c0c',
    canvasBg: '#101010',
    elevatedBg: '#181818',
    symbolColor: '#ffffff',
    defaultAccent: 'amber',
  },
  {
    id: 'graphite',
    label: 'Graphite',
    tagline: 'Neutral studio',
    base: 'dark',
    sidebarBg: '#141416',
    canvasBg: '#1a1a1e',
    elevatedBg: '#222227',
    symbolColor: '#ededf0',
    defaultAccent: 'emerald',
  },
  {
    id: 'high-contrast',
    label: 'High Contrast',
    tagline: 'Pure OLED',
    base: 'dark',
    sidebarBg: '#000000',
    canvasBg: '#070709',
    elevatedBg: '#101014',
    symbolColor: '#ffffff',
    defaultAccent: 'default',
  },

  // Light Themes (6)
  {
    id: 'alabaster',
    label: 'Alabaster',
    tagline: 'Clean porcelain',
    base: 'light',
    sidebarBg: '#f7f7f8',
    canvasBg: '#ffffff',
    elevatedBg: '#ffffff',
    symbolColor: '#18181b',
    defaultAccent: 'blue',
  },
  {
    id: 'claude-warm',
    label: 'Claude Warm',
    tagline: 'Editorial parchment',
    base: 'light',
    sidebarBg: '#efece6',
    canvasBg: '#f8f6f1',
    elevatedBg: '#ffffff',
    symbolColor: '#1f1e1b',
    defaultAccent: 'coral',
  },
  {
    id: 'warm-paper',
    label: 'Warm Paper',
    tagline: 'Soft cream',
    base: 'light',
    sidebarBg: '#f4efe6',
    canvasBg: '#faf7f2',
    elevatedBg: '#fffdf9',
    symbolColor: '#292524',
    defaultAccent: 'amber',
  },
  {
    id: 'catppuccin-latte',
    label: 'Catppuccin Latte',
    tagline: 'Crisp pastel day',
    base: 'light',
    sidebarBg: '#e6e9ef',
    canvasBg: '#eff1f5',
    elevatedBg: '#ffffff',
    symbolColor: '#4c4f69',
    defaultAccent: 'violet',
  },
  {
    id: 'rose-pine-dawn',
    label: 'Rosé Pine Dawn',
    tagline: 'Warm sunrise',
    base: 'light',
    sidebarBg: '#f2e9e1',
    canvasBg: '#faf4ed',
    elevatedBg: '#fffaf3',
    symbolColor: '#575279',
    defaultAccent: 'rose',
  },
  {
    id: 'solarized-light',
    label: 'Solarized Light',
    tagline: 'Daylight contrast',
    base: 'light',
    sidebarBg: '#eee8d5',
    canvasBg: '#fdf6e3',
    elevatedBg: '#fffcf2',
    symbolColor: '#073642',
    defaultAccent: 'cyan',
  },
];

export const ACCENT_SWATCHES: Array<{
  id: AccentColor;
  label: string;
  swatchDark: string;
  swatchLight: string;
}> = [
  { id: 'default', label: 'Mono', swatchDark: '#f5f5f7', swatchLight: '#111216' },
  { id: 'blue', label: 'Azure', swatchDark: '#60a5fa', swatchLight: '#2563eb' },
  { id: 'cyan', label: 'Cyan', swatchDark: '#22d3ee', swatchLight: '#0891b2' },
  { id: 'emerald', label: 'Emerald', swatchDark: '#34d399', swatchLight: '#15803d' },
  { id: 'violet', label: 'Violet', swatchDark: '#a78bfa', swatchLight: '#7c3aed' },
  { id: 'amber', label: 'Amber', swatchDark: '#fbbf24', swatchLight: '#b45309' },
  { id: 'coral', label: 'Coral', swatchDark: '#f97316', swatchLight: '#d9532f' },
  { id: 'rose', label: 'Rose', swatchDark: '#fb7185', swatchLight: '#e11d48' },
];

export function normalizeHex(input: string, fallback = '#000000'): string {
  const raw = input.trim();
  const match3 = /^#([0-9a-f]{3})$/i.exec(raw);
  if (match3) {
    const [r, g, b] = match3[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const match6 = /^#([0-9a-f]{6})$/i.exec(raw);
  if (match6) {
    return `#${match6[1]}`.toLowerCase();
  }
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex, '#000000').slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function mixHex(hexA: string, hexB: string, weightA: number): string {
  const w = Math.max(0, Math.min(1, weightA));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(
    a.r * w + b.r * (1 - w),
    a.g * w + b.g * (1 - w),
    a.b * w + b.b * (1 - w),
  );
}

export function rgbaFromHex(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(3))})`;
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const chan = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function pickReadableForeground(bgHex: string): string {
  const whiteContrast = contrastRatio('#ffffff', bgHex);
  const darkContrast = contrastRatio('#0e0e10', bgHex);
  return whiteContrast >= darkContrast ? '#ffffff' : '#0e0e10';
}

export function presetToCustomColors(preset: ThemePresetMeta): CustomThemeDefinition['colors'] {
  const accentMeta =
    ACCENT_SWATCHES.find((a) => a.id === preset.defaultAccent) ?? ACCENT_SWATCHES[1];
  const accentBrand = preset.base === 'light' ? accentMeta.swatchLight : accentMeta.swatchDark;
  const borderColor =
    preset.base === 'light'
      ? mixHex(preset.canvasBg, preset.symbolColor, 0.82)
      : mixHex(preset.canvasBg, preset.symbolColor, 0.84);
  return {
    sidebarBg: preset.sidebarBg,
    canvasBg: preset.canvasBg,
    elevatedBg: preset.elevatedBg,
    composerBg:
      preset.base === 'light'
        ? preset.elevatedBg
        : mixHex(preset.elevatedBg, preset.canvasBg, 0.72),
    textPrimary: preset.symbolColor,
    accentBrand,
    borderColor,
  };
}

export const CUSTOM_THEME_VAR_KEYS = [
  '--bg-sidebar',
  '--bg-canvas',
  '--bg-elevated',
  '--bg-surface',
  '--bg-surface-hover',
  '--bg-surface-active',
  '--bg-composer',
  '--bg-scrim',
  '--border-subtle',
  '--border-default',
  '--border-strong',
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--text-inverted',
  '--accent-brand',
  '--accent-brand-soft',
  '--accent-primary',
  '--accent-primary-fg',
  '--focus-ring',
  '--surface-sheen',
  '--hero-glow-alpha',
  '--shadow-popover',
  '--shadow-composer',
  '--bloom-primary',
  '--bloom-brand',
  '--bloom-brand-soft',
] as const;

export function deriveCustomThemeVariables(
  theme: CustomThemeDefinition,
): Record<(typeof CUSTOM_THEME_VAR_KEYS)[number], string> {
  const isLight = theme.base === 'light';
  const sidebarBg = normalizeHex(theme.colors.sidebarBg, isLight ? '#f7f7f8' : '#0e0e10');
  const canvasBg = normalizeHex(theme.colors.canvasBg, isLight ? '#ffffff' : '#141417');
  const elevatedBg = normalizeHex(theme.colors.elevatedBg, isLight ? '#ffffff' : '#19191d');
  const composerBg = normalizeHex(
    theme.colors.composerBg ?? '',
    isLight ? elevatedBg : mixHex(elevatedBg, canvasBg, 0.78),
  );
  const textPrimary = normalizeHex(theme.colors.textPrimary, isLight ? '#111216' : '#f5f5f7');
  const accentBrand = normalizeHex(theme.colors.accentBrand, isLight ? '#2563eb' : '#60a5fa');
  const baseBorder = normalizeHex(
    theme.colors.borderColor ?? '',
    mixHex(canvasBg, textPrimary, isLight ? 0.82 : 0.84),
  );

  const surfaceBg = isLight
    ? mixHex(canvasBg, textPrimary, 0.94)
    : mixHex(elevatedBg, textPrimary, 0.94);
  const surfaceHover = isLight
    ? mixHex(canvasBg, textPrimary, 0.9)
    : mixHex(elevatedBg, textPrimary, 0.89);
  const surfaceActive = isLight
    ? mixHex(canvasBg, textPrimary, 0.85)
    : mixHex(elevatedBg, textPrimary, 0.83);

  const borderSubtle = mixHex(canvasBg, baseBorder, 0.38);
  const borderDefault = baseBorder;
  const borderStrong = mixHex(baseBorder, textPrimary, 0.24);

  const textSecondary = mixHex(textPrimary, canvasBg, 0.72);
  const textMuted = mixHex(textPrimary, canvasBg, 0.5);
  const textInverted = pickReadableForeground(textPrimary);
  const accentFg = pickReadableForeground(accentBrand);

  const scrim = isLight ? rgbaFromHex(textPrimary, 0.34) : rgbaFromHex(sidebarBg, 0.78);
  const sheen = isLight ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.08)';

  return {
    '--bg-sidebar': sidebarBg,
    '--bg-canvas': canvasBg,
    '--bg-elevated': elevatedBg,
    '--bg-surface': surfaceBg,
    '--bg-surface-hover': surfaceHover,
    '--bg-surface-active': surfaceActive,
    '--bg-composer': composerBg,
    '--bg-scrim': scrim,
    '--border-subtle': borderSubtle,
    '--border-default': borderDefault,
    '--border-strong': borderStrong,
    '--text-primary': textPrimary,
    '--text-secondary': textSecondary,
    '--text-muted': textMuted,
    '--text-inverted': textInverted,
    '--accent-brand': accentBrand,
    '--accent-brand-soft': rgbaFromHex(accentBrand, isLight ? 0.12 : 0.17),
    '--accent-primary': accentBrand,
    '--accent-primary-fg': accentFg,
    '--focus-ring': accentBrand,
    '--surface-sheen': sheen,
    '--hero-glow-alpha': isLight ? '0.1' : '0.16',
    '--shadow-popover': isLight
      ? `0 12px 30px ${rgbaFromHex(textPrimary, 0.12)}, 0 0 0 1px ${borderDefault}`
      : `0 14px 36px rgba(0, 0, 0, 0.56), 0 0 0 1px ${borderDefault}`,
    '--shadow-composer': isLight
      ? `0 6px 24px ${rgbaFromHex(textPrimary, 0.07)}`
      : '0 8px 28px rgba(0, 0, 0, 0.38)',
    '--bloom-primary': isLight
      ? `0 0 14px -2px ${rgbaFromHex(accentBrand, 0.32)}, 0 2px 8px ${rgbaFromHex(accentBrand, 0.18)}`
      : `0 0 16px -2px ${rgbaFromHex(accentBrand, 0.52)}, 0 2px 8px ${rgbaFromHex(accentBrand, 0.26)}`,
    '--bloom-brand': `0 0 14px -2px ${rgbaFromHex(accentBrand, isLight ? 0.28 : 0.44)}, 0 0 0 1px ${rgbaFromHex(accentBrand, 0.28)}`,
    '--bloom-brand-soft': `0 0 12px -3px ${rgbaFromHex(accentBrand, isLight ? 0.2 : 0.32)}`,
  };
}

export function resolveActiveCustomTheme(
  activeCustomThemeId?: string | null,
  customThemes?: CustomThemeDefinition[],
): CustomThemeDefinition | null {
  if (!activeCustomThemeId || !customThemes?.length) return null;
  return customThemes.find((t) => t.id === activeCustomThemeId) ?? null;
}

export function resolveTitlebarColors(
  theme: ThemeMode,
  preset: ThemePreset = 'blackHole',
  systemDark = true,
  activeCustomTheme?: CustomThemeDefinition | null,
): { color: string; symbolColor: string; backgroundColor: string } {
  if (activeCustomTheme) {
    return {
      color: normalizeHex(activeCustomTheme.colors.sidebarBg, '#0e0e10'),
      symbolColor: normalizeHex(activeCustomTheme.colors.textPrimary, '#e4e4e7'),
      backgroundColor: normalizeHex(activeCustomTheme.colors.canvasBg, '#141417'),
    };
  }
  const effectiveMode = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const meta = THEME_PRESETS.find((p) => p.id === preset);
  if (meta && meta.base === effectiveMode) {
    return {
      color: meta.sidebarBg,
      symbolColor: meta.symbolColor,
      backgroundColor: meta.canvasBg,
    };
  }
  const fallback =
    effectiveMode === 'light'
      ? THEME_PRESETS.find((p) => p.id === 'alabaster')!
      : THEME_PRESETS.find((p) => p.id === 'blackHole')!;
  return {
    color: fallback.sidebarBg,
    symbolColor: fallback.symbolColor,
    backgroundColor: fallback.canvasBg,
  };
}

export interface WindowMaterialConfig {
  effectiveMode: 'light' | 'dark';
  useAcrylic: boolean;
  backgroundColor: string;
  overlayColor: string;
  symbolColor: string;
}

export function resolveWindowMaterial(
  theme: ThemeMode,
  preset: ThemePreset = 'blackHole',
  glassIntensity: GlassIntensity = 'off',
  systemDark = true,
  activeCustomTheme?: CustomThemeDefinition | null,
): WindowMaterialConfig {
  if (activeCustomTheme) {
    const useAcrylic = glassIntensity !== 'off';
    const canvasBg = normalizeHex(activeCustomTheme.colors.canvasBg, '#141417');
    const sidebarBg = normalizeHex(activeCustomTheme.colors.sidebarBg, '#0e0e10');
    const symbolColor = normalizeHex(activeCustomTheme.colors.textPrimary, '#e4e4e7');
    return {
      effectiveMode: activeCustomTheme.base,
      useAcrylic,
      backgroundColor: useAcrylic ? '#00000000' : canvasBg,
      overlayColor: useAcrylic ? '#00000000' : sidebarBg,
      symbolColor,
    };
  }
  const effectiveMode: 'light' | 'dark' =
    theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const meta = THEME_PRESETS.find((p) => p.id === preset);
  const resolved =
    meta && meta.base === effectiveMode
      ? meta
      : effectiveMode === 'light'
        ? THEME_PRESETS.find((p) => p.id === 'alabaster')!
        : THEME_PRESETS.find((p) => p.id === 'blackHole')!;

  const useAcrylic = glassIntensity !== 'off' && resolved.id !== 'high-contrast';
  return {
    effectiveMode,
    useAcrylic,
    backgroundColor: useAcrylic ? '#00000000' : resolved.canvasBg,
    overlayColor: useAcrylic ? '#00000000' : resolved.sidebarBg,
    symbolColor: resolved.symbolColor,
  };
}

export function resolveTextScaleFactor(scale?: FontSizeScale): number {
  if (typeof scale === 'number' && Number.isFinite(scale)) {
    return Math.min(1.3, Math.max(0.8, Number(scale.toFixed(3))));
  }
  if (scale === 'sm') return 0.875;
  if (scale === 'lg') return 1.15;
  return 1;
}

export function resolveTerminalFontSize(scale?: FontSizeScale): number {
  const factor = resolveTextScaleFactor(scale);
  return Math.round(12.5 * factor * 2) / 2;
}
