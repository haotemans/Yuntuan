// Native surfaces match the Web host's Yuntuan colors.
const light = {
  background: '#f7f7f8', surface: '#ffffff', border: '#e2e8f0',
  text: '#202124', secondary: '#4b5563', muted: '#626b75',
  primary: '#2563eb', ok: '#047857', danger: '#dc2626',
}

const dark = {
  background: '#18181b', surface: '#202124', border: '#3f4249',
  text: '#f8fafc', secondary: '#d1d5db', muted: '#a1a1aa',
  primary: '#60a5fa', ok: '#34d399', danger: '#f87171',
}

export function palette(isDark: boolean) {
  return isDark ? dark : light
}
