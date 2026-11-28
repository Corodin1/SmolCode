import type { AccentColor, GlassIntensity, ThemeMode, ThemePreset } from './types';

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
  // Dark Themes (15)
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

export function resolveTitlebarColors(
  theme: ThemeMode,
  preset: ThemePreset = 'obsidian',
  systemDark = true,
): { color: string; symbolColor: string; backgroundColor: string } {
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
      : THEME_PRESETS.find((p) => p.id === 'obsidian')!;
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
  preset: ThemePreset = 'obsidian',
  glassIntensity: GlassIntensity = 'subtle',
  systemDark = true,
): WindowMaterialConfig {
  const effectiveMode: 'light' | 'dark' =
    theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const meta = THEME_PRESETS.find((p) => p.id === preset);
  const resolved =
    meta && meta.base === effectiveMode
      ? meta
      : effectiveMode === 'light'
        ? THEME_PRESETS.find((p) => p.id === 'alabaster')!
        : THEME_PRESETS.find((p) => p.id === 'obsidian')!;

  const useAcrylic = glassIntensity !== 'off' && resolved.id !== 'high-contrast';
  return {
    effectiveMode,
    useAcrylic,
    backgroundColor: useAcrylic ? '#00000000' : resolved.canvasBg,
    overlayColor: useAcrylic ? '#00000000' : resolved.sidebarBg,
    symbolColor: resolved.symbolColor,
  };
}
