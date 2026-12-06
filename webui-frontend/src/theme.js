// 全局主题覆盖：现代无衬线字体 + 等宽数字/代码字体 + 清爽现代锌灰与钴蓝配色
const FONT = "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'HarmonyOS Sans SC', 'Noto Sans SC', system-ui, sans-serif"
const MONO = "'JetBrains Mono', 'SFMono-Regular', 'Cascadia Code', 'Fira Code', Menlo, Consolas, monospace"

const base = {
  common: {
    fontFamily: FONT,
    fontFamilyMono: MONO,
    fontSize: '14px',
    borderRadius: '8px',
    borderRadiusSmall: '6px',
  },
  Card: {
    borderRadius: '12px',
    titleFontSizeSmall: '14px',
    titleFontSizeMedium: '15px',
    titleFontWeight: '600',
    paddingSmall: '16px 20px',
  },
  Tag: {
    borderRadius: '6px',
    fontWeightStrong: '500',
  },
  Button: {
    borderRadiusMedium: '8px',
    borderRadiusSmall: '7px',
    borderRadiusTiny: '6px',
    fontWeight: '500',
  },
  Input: {
    borderRadius: '8px',
  },
  DataTable: {
    borderRadius: '10px',
  },
}

function palette(dark) {
  const primary = dark ? '#60a5fa' : '#2563eb'
  const primaryHover = dark ? '#93c5fd' : '#1d4ed8'
  const primaryPressed = dark ? '#3b82f6' : '#1e40af'
  const text = dark ? '#f8fafc' : '#202124'
  const text2 = dark ? '#d1d5db' : '#4b5563'
  const muted = dark ? '#a1a1aa' : '#626b75'
  const body = dark ? '#18181b' : '#f7f7f8'
  const surface = dark ? '#202124' : '#ffffff'
  const elevated = dark ? '#292b30' : '#f1f2f4'
  const border = dark ? '#3f4249' : '#e2e8f0'

  const colors = {
    primary,
    info: primary,
    success: dark ? '#34d399' : '#047857',
    warning: dark ? '#fbbf24' : '#a16207',
    error: dark ? '#f87171' : '#dc2626',
  }

  const common = {
    ...base.common,
    bodyColor: body,
    cardColor: surface,
    modalColor: surface,
    popoverColor: surface,
    tableColor: surface,
    inputColor: surface,
    textColorBase: text,
    textColor1: text,
    textColor2: text2,
    textColor3: muted,
    borderColor: border,
    dividerColor: border,
    primaryColorHover: primaryHover,
    primaryColorPressed: primaryPressed,
  }

  for (const [name, color] of Object.entries(colors)) {
    common[`${name}Color`] = color
    if (name !== 'primary') {
      common[`${name}ColorHover`] = color
      common[`${name}ColorPressed`] = color
    }
    common[`${name}ColorSuppl`] = color
  }

  return {
    ...base,
    common,
    Layout: {
      color: body,
      headerColor: surface,
      siderColor: surface,
    },
    Card: {
      ...base.Card,
      color: surface,
      borderColor: border,
      textColor: text,
      titleTextColor: text,
    },
    DataTable: {
      ...base.DataTable,
      tdColor: surface,
      tdColorHover: elevated,
      thColor: elevated,
      thTextColor: text2,
      borderColor: border,
    },
  }
}

export const lightOverrides = palette(false)
export const darkOverrides = palette(true)
