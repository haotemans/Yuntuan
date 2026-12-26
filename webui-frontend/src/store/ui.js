import { effect } from '@preact/signals-core'
import { THEME_PRESETS } from '../native/palette'
import { reactive } from '../model'

const system = matchMedia('(prefers-color-scheme: dark)')
const VALID_PRESETS = new Set(THEME_PRESETS.map(theme => theme.id))
const preference = () => localStorage.getItem('yt_theme') || (system.matches ? 'dark' : 'light')
const savedPreset = () => {
  const v = localStorage.getItem('yt_preset')
  return v && VALID_PRESETS.has(v) ? v : 'cobalt-crimson'
}

const ui = reactive({
  mood: 'calm',
  dark: preference() === 'dark',
  preset: savedPreset(),
  collapsed: localStorage.getItem('yt_admin_navigation') !== 'expanded',
  setMood(value) { if (value) ui.mood = value },
  setTheme(dark) {
    if (dark === system.matches) localStorage.removeItem('yt_theme')
    else localStorage.setItem('yt_theme', dark ? 'dark' : 'light')
    syncTheme()
  },
  setPreset(preset) {
    const next = VALID_PRESETS.has(preset) ? preset : 'cobalt-crimson'
    ui.preset = next
    localStorage.setItem('yt_preset', next)
  },
  toggleTheme() { ui.setTheme(!ui.dark) },
  collapse(value) {
    ui.collapsed = value
    localStorage.setItem('yt_admin_navigation', value ? 'collapsed' : 'expanded')
  },
})

function syncTheme() {
  ui.dark = preference() === 'dark'
  ui.preset = savedPreset()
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
  if (!event.key || event.key === 'yt_theme' || event.key === 'yt_preset') syncTheme()
})
effect(() => {
  document.documentElement.classList.toggle('dark', ui.dark)
  document.documentElement.style.colorScheme = ui.dark ? 'dark' : 'light'
  document.documentElement.dataset.themePreset = ui.preset
})
export const useUiStore = () => ui
