import { batch, effect, signal } from '@preact/signals-core'
import { THEME_PRESETS } from '../native/palette'

const system = matchMedia('(prefers-color-scheme: dark)')
const VALID_PRESETS = new Set(THEME_PRESETS.map(theme => theme.id))
const preference = () => localStorage.getItem('yt_theme') || (system.matches ? 'dark' : 'light')
const savedPreset = () => {
  const v = localStorage.getItem('yt_preset')
  return v && VALID_PRESETS.has(v) ? v : 'cobalt-crimson'
}

const mood = signal('calm')
const dark = signal(preference() === 'dark')
const preset = signal(savedPreset())
const collapsed = signal(localStorage.getItem('yt_admin_navigation') !== 'expanded')

const ui = {
  get mood() { return mood.value },
  get dark() { return dark.value },
  get preset() { return preset.value },
  get collapsed() { return collapsed.value },
  setMood(value) { if (value) mood.value = value },
  setTheme(dark) {
    if (dark === system.matches) localStorage.removeItem('yt_theme')
    else localStorage.setItem('yt_theme', dark ? 'dark' : 'light')
    syncTheme()
  },
  setPreset(value) {
    const next = VALID_PRESETS.has(value) ? value : 'cobalt-crimson'
    preset.value = next
    localStorage.setItem('yt_preset', next)
  },
  collapse(value) {
    collapsed.value = value
    localStorage.setItem('yt_admin_navigation', value ? 'collapsed' : 'expanded')
  },
}

function syncTheme() {
  batch(() => {
    dark.value = preference() === 'dark'
    preset.value = savedPreset()
  })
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
