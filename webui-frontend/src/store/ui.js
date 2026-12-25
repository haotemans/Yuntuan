import { effect } from '@preact/signals'
import { reactive } from '../screen'

const system = matchMedia('(prefers-color-scheme: dark)')
const preference = () => localStorage.getItem('yt_theme') || (system.matches ? 'dark' : 'light')
const ui = reactive({
  mood: 'calm',
  dark: preference() === 'dark',
  collapsed: localStorage.getItem('yt_admin_navigation') !== 'expanded',
  setMood(value) { if (value) ui.mood = value },
  setTheme(dark) {
    if (dark === system.matches) localStorage.removeItem('yt_theme')
    else localStorage.setItem('yt_theme', dark ? 'dark' : 'light')
    syncTheme()
  },
  toggleTheme() { ui.setTheme(!ui.dark) },
  collapse(value) {
    ui.collapsed = value
    localStorage.setItem('yt_admin_navigation', value ? 'collapsed' : 'expanded')
  },
})
function syncTheme() {
  ui.dark = preference() === 'dark'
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
  document.documentElement.classList.toggle('dark', ui.dark)
  document.documentElement.style.colorScheme = ui.dark ? 'dark' : 'light'
})
export const useUiStore = () => ui
