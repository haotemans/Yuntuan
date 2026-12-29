import { effect, signal } from '@preact/signals-core'
import { palette } from '../native/palette'

// Retire the former colour picker without touching navigation or mode preferences.
localStorage.removeItem('yt_preset')

const system = matchMedia('(prefers-color-scheme: dark)')
const preference = () => localStorage.getItem('yt_theme') || (system.matches ? 'dark' : 'light')
const mood = signal('calm')
const dark = signal(preference() === 'dark')
const collapsed = signal(localStorage.getItem('yt_admin_navigation') !== 'expanded')

const ui = {
  get mood() { return mood.value },
  get dark() { return dark.value },
  get collapsed() { return collapsed.value },
  setMood(value) { if (value) mood.value = value },
  setTheme(dark) {
    if (dark === system.matches) localStorage.removeItem('yt_theme')
    else localStorage.setItem('yt_theme', dark ? 'dark' : 'light')
    syncTheme()
  },
  collapse(value) {
    collapsed.value = value
    localStorage.setItem('yt_admin_navigation', value ? 'collapsed' : 'expanded')
  },
}

function syncTheme() {
  dark.value = preference() === 'dark'
  let meta = document.querySelector('meta[name="color-scheme"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'color-scheme'
    document.head.append(meta)
  }
  meta.content = localStorage.getItem('yt_theme') || 'light dark'
}
syncTheme()
system.addEventListener('change', syncTheme)
window.addEventListener('storage', event => {
  if (!event.key || event.key === 'yt_theme') syncTheme()
})
effect(() => {
  const root = document.documentElement
  root.classList.toggle('dark', ui.dark)
  root.style.colorScheme = ui.dark ? 'dark' : 'light'
  const p = palette(ui.dark)
  const tokens = {
    bg: p.background, surface: p.surface, 'soft-bg': p.surfaceSoft, 'card-border': p.border,
    'ink-1': p.text, 'ink-2': p.secondary, 'ink-3': p.muted, accent: p.accent, 'on-accent': p.onAccent,
    primary: p.primary, 'primary-soft': p.primarySoft, 'on-primary': p.onPrimary,
    ok: p.ok, peak: p.peak, danger: p.danger, 'danger-soft': p.dangerSoft,
  }
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty('--yt-' + name, value)
})
export const useUiStore = () => ui
