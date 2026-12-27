// Multi-theme palette system led by Yuntuan's signature Blue · White · Red gradient theme.

export type ThemePresetId =
  | 'cobalt-crimson'
  | 'tricolor-silk'
  | 'obsidian-mono'
  | 'celadon-jade'
  | 'amber-paper'
  | 'nebula-indigo'

export interface PaletteTokens {
  background: string
  surface: string
  surfaceSoft: string
  border: string
  text: string
  secondary: string
  muted: string
  onPrimary: string
  primary: string
  primarySoft: string
  ok: string
  peak: string
  danger: string
  dangerSoft: string
}

export interface ThemePresetMeta {
  id: ThemePresetId
  name: string
  tagline: string
  gradient: string
  swatch: [string, string, string]
  light: PaletteTokens
  dark: PaletteTokens
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  {
    id: 'cobalt-crimson',
    name: '蓝白红 · 经典渐变',
    tagline: '默认主题 · 钴蓝主交互、纯白卡片与红色异常提示',
    gradient: 'linear-gradient(135deg, #1d4ed8 0%, #3b82f6 52%, #dc2626 100%)',
    swatch: ['#1d4ed8', '#ffffff', '#dc2626'],
    light: {
      onPrimary: '#ffffff',
      background: '#f5f7fa',
      surface: '#ffffff',
      surfaceSoft: '#f1f5f9',
      border: '#e2e8f0',
      text: '#0f172a',
      secondary: '#475569',
      muted: '#64748b',
      primary: '#1d4ed8',
      primarySoft: 'rgba(29, 78, 216, 0.09)',
      ok: '#1d4ed8',
      peak: '#172e74',
      danger: '#dc2626',
      dangerSoft: 'rgba(220, 38, 38, 0.09)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#0b0f17',
      surface: '#111827',
      surfaceSoft: '#1e293b',
      border: '#1f2937',
      text: '#f8fafc',
      secondary: '#cbd5e1',
      muted: '#94a3b8',
      primary: '#3b82f6',
      primarySoft: 'rgba(59, 130, 246, 0.16)',
      ok: '#3b82f6',
      peak: '#bfdbfe',
      danger: '#ef4444',
      dangerSoft: 'rgba(239, 68, 68, 0.16)',
    },
  },
  {
    id: 'tricolor-silk',
    name: '红白蓝 · 丝绸光晕',
    tagline: '皇家蓝经瓷白过渡至胭脂红，柔和通透',
    gradient: 'linear-gradient(120deg, #1e40af 0%, #f8fafc 50%, #e11d48 100%)',
    swatch: ['#1e40af', '#f8fafc', '#e11d48'],
    light: {
      onPrimary: '#ffffff',
      background: '#f6f8fc',
      surface: '#f8fafc',
      surfaceSoft: '#eef2ff',
      border: '#dde5f4',
      text: '#0f172a',
      secondary: '#475569',
      muted: '#64748b',
      primary: '#1e40af',
      primarySoft: 'rgba(30, 64, 175, 0.09)',
      ok: '#1e40af',
      peak: '#172554',
      danger: '#e11d48',
      dangerSoft: 'rgba(225, 29, 72, 0.09)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#0a0f1c',
      surface: '#11192c',
      surfaceSoft: '#1c2842',
      border: '#24324f',
      text: '#f8fafc',
      secondary: '#cbd5e1',
      muted: '#94a3b8',
      primary: '#60a5fa',
      primarySoft: 'rgba(96, 165, 250, 0.16)',
      ok: '#60a5fa',
      peak: '#bfdbfe',
      danger: '#fb7185',
      dangerSoft: 'rgba(251, 113, 133, 0.16)',
    },
  },
  {
    id: 'obsidian-mono',
    name: '曜石极简 · 黑白灰',
    tagline: '零色彩干扰的纯白与炭黑工作台，专注文字与数据',
    gradient: 'linear-gradient(135deg, #111827 0%, #64748b 55%, #e2e8f0 100%)',
    swatch: ['#111827', '#ffffff', '#64748b'],
    light: {
      onPrimary: '#ffffff',
      background: '#f6f6f7',
      surface: '#ffffff',
      surfaceSoft: '#f0f1f3',
      border: '#e4e5e9',
      text: '#111827',
      secondary: '#4b5563',
      muted: '#6b7280',
      primary: '#111827',
      primarySoft: 'rgba(17, 24, 39, 0.08)',
      ok: '#374151',
      peak: '#64748b',
      danger: '#dc2626',
      dangerSoft: 'rgba(220, 38, 38, 0.09)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#09090b',
      surface: '#141417',
      surfaceSoft: '#222227',
      border: '#2c2c33',
      text: '#fafafa',
      secondary: '#d4d4d8',
      muted: '#a1a1aa',
      primary: '#f4f4f5',
      primarySoft: 'rgba(244, 244, 245, 0.14)',
      ok: '#d4d4d8',
      peak: '#94a3b8',
      danger: '#f87171',
      dangerSoft: 'rgba(248, 113, 113, 0.16)',
    },
  },
  {
    id: 'celadon-jade',
    name: '松烟青瓷 · 翡翠青',
    tagline: '温润青瓷底色与深翠青渐变，长时间浏览舒缓护眼',
    gradient: 'linear-gradient(135deg, #0f766e 0%, #14b8a6 52%, #0284c7 100%)',
    swatch: ['#0f766e', '#f8fcfb', '#14b8a6'],
    light: {
      onPrimary: '#ffffff',
      background: '#f4f9f8',
      surface: '#f8fcfb',
      surfaceSoft: '#ebf5f3',
      border: '#d6e8e4',
      text: '#0f1f1d',
      secondary: '#3f5a56',
      muted: '#607d78',
      primary: '#0f766e',
      primarySoft: 'rgba(15, 118, 110, 0.10)',
      ok: '#0f766e',
      peak: '#134e4a',
      danger: '#dc2626',
      dangerSoft: 'rgba(220, 38, 38, 0.09)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#071312',
      surface: '#0d1e1c',
      surfaceSoft: '#162f2c',
      border: '#21423e',
      text: '#f0fdfa',
      secondary: '#cbd5d3',
      muted: '#8da8a3',
      primary: '#2dd4bf',
      primarySoft: 'rgba(45, 212, 191, 0.16)',
      ok: '#2dd4bf',
      peak: '#99f6e4',
      danger: '#f87171',
      dangerSoft: 'rgba(248, 113, 113, 0.16)',
    },
  },
  {
    id: 'amber-paper',
    name: '琥珀暖纸 · 日落金',
    tagline: '象牙暖纸底色搭配陶土琥珀渐变，柔和纸感阅读体验',
    gradient: 'linear-gradient(135deg, #b45309 0%, #f59e0b 52%, #dc2626 100%)',
    swatch: ['#b45309', '#fffcf7', '#f59e0b'],
    light: {
      onPrimary: '#ffffff',
      background: '#faf7f2',
      surface: '#fffcf7',
      surfaceSoft: '#f5efe6',
      border: '#e9dfd1',
      text: '#1f1912',
      secondary: '#5c4d3c',
      muted: '#7c6a56',
      primary: '#b45309',
      primarySoft: 'rgba(180, 83, 9, 0.10)',
      ok: '#b45309',
      peak: '#78350f',
      danger: '#dc2626',
      dangerSoft: 'rgba(220, 38, 38, 0.09)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#130f0b',
      surface: '#1d1711',
      surfaceSoft: '#2b2219',
      border: '#3d3124',
      text: '#fef9f2',
      secondary: '#d6c8b8',
      muted: '#a49380',
      primary: '#f59e0b',
      primarySoft: 'rgba(245, 158, 11, 0.18)',
      ok: '#f59e0b',
      peak: '#fde68a',
      danger: '#f87171',
      dangerSoft: 'rgba(248, 113, 113, 0.16)',
    },
  },
  {
    id: 'nebula-indigo',
    name: '星云靛紫 · 极夜',
    tagline: '深靛蓝与星云紫渐变，现代 AI 控制台氛围',
    gradient: 'linear-gradient(135deg, #3730a3 0%, #6366f1 52%, #ec4899 100%)',
    swatch: ['#4f46e5', '#ffffff', '#ec4899'],
    light: {
      onPrimary: '#ffffff',
      background: '#f6f6fc',
      surface: '#ffffff',
      surfaceSoft: '#eef0fb',
      border: '#e0e3f5',
      text: '#111229',
      secondary: '#4b4e70',
      muted: '#6c7094',
      primary: '#4f46e5',
      primarySoft: 'rgba(79, 70, 229, 0.10)',
      ok: '#4f46e5',
      peak: '#312e81',
      danger: '#e11d48',
      dangerSoft: 'rgba(225, 29, 72, 0.10)',
    },
    dark: {
      onPrimary: '#07111f',
      background: '#0b0a18',
      surface: '#131226',
      surfaceSoft: '#1f1d3a',
      border: '#2c2952',
      text: '#f5f6ff',
      secondary: '#cbd0eb',
      muted: '#9499bd',
      primary: '#818cf8',
      primarySoft: 'rgba(129, 140, 248, 0.18)',
      ok: '#818cf8',
      peak: '#c7d2fe',
      danger: '#fb7185',
      dangerSoft: 'rgba(251, 113, 133, 0.16)',
    },
  },
]

export function palette(isDark: boolean, presetId?: string): PaletteTokens {
  const preset = THEME_PRESETS.find(p => p.id === presetId) || THEME_PRESETS[0]
  return isDark ? preset.dark : preset.light
}
