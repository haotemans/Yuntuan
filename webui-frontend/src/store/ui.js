import { defineStore } from 'pinia'

// Keep new explicit choices without importing the legacy expanded sidebar state.
const NAVIGATION_KEY = 'yt_admin_navigation'

// 顶栏全局态：mood 显示（仪表盘页刷新时同步）、主题
export const useUiStore = defineStore('ui', {
  state: () => ({
    mood: 'calm',
    dark: localStorage.getItem('yt_theme') === 'dark',
    collapsed: localStorage.getItem(NAVIGATION_KEY) !== 'expanded',
  }),
  actions: {
    setMood(m) { if (m) this.mood = m },
    toggleTheme() {
      this.dark = !this.dark
      localStorage.setItem('yt_theme', this.dark ? 'dark' : 'light')
    },
    toggleSider() {
      this.collapsed = !this.collapsed
      localStorage.setItem(NAVIGATION_KEY, this.collapsed ? 'collapsed' : 'expanded')
    },
  },
})
