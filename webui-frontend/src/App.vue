<template>
  <n-config-provider :theme="ui.dark ? darkTheme : null"
                     :theme-overrides="ui.dark ? darkOverrides : lightOverrides">
    <n-message-provider>
      <router-view v-if="$route.name === 'login'" />
      <div v-else class="yt-shell">
        <a class="yt-skip-link" href="#main-content" @click.prevent="skipToContent">跳到主要内容</a>
        <nav-rail v-if="!compact && !isChat" :groups="groups" :active="activeKey" :collapsed="ui.collapsed" @home="go('chat')" />

        <div class="yt-main">
          <header v-if="!isChat" class="yt-header">
            <div class="yt-header-left">
              <IconHint :label="compact ? '打开导航' : ui.collapsed ? '展开导航' : '收起导航'" placement="bottom" v-slot="{descriptionId}">
              <n-button quaternary size="small" @click="toggleNavigation" class="yt-icon-btn" aria-label="切换导航栏" :aria-expanded="compact ? mobileNavigation : !ui.collapsed" :aria-describedby="descriptionId">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </n-button>
              </IconHint>
              <div v-if="!compact" class="yt-location"><span>云团工作空间</span><span aria-hidden="true">/</span><span>{{ currentPage }}</span></div>
              <button v-if="compact" type="button" class="yt-brand" @click="go('chat')" aria-label="返回聊天">
                <img :src="mascot" class="yt-brand-logo" alt="Yuantuan" />
                <span class="yt-brand-name">云团</span>
              </button>
            </div>

            <div class="yt-header-right">
              <div class="yt-status-pill" :class="{ online: wsConnected }">
                <span class="yt-status-dot" />
                <span>{{ wsConnected ? '实时在线' : '重连中' }}</span>
              </div>

              <div class="yt-mood-pill" v-if="ui.mood">
                <span class="yt-mood-label">状态</span>
                <span class="yt-mood-val mono">{{ ui.mood }}</span>
              </div>

              <IconHint :label="ui.dark ? '切换到浅色主题' : '切换到深色主题'" placement="bottom" v-slot="{descriptionId}">
              <n-button quaternary size="small" @click="ui.toggleTheme" class="yt-theme-btn" aria-label="切换主题" :aria-describedby="descriptionId">
                <svg v-if="ui.dark" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                </svg>
                <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              </n-button>
              </IconHint>

              <IconHint label="管理员菜单" placement="bottom" v-slot="{descriptionId}">
              <n-dropdown trigger="click" :options="adminOptions" @select="onAdmin">
                <n-button quaternary size="small" class="yt-icon-btn" aria-label="管理员菜单" :aria-describedby="descriptionId"><YtIcon name="personality" :size="18" /></n-button>
              </n-dropdown>
              </IconHint>
            </div>
          </header>

          <main id="main-content" class="yt-content" :class="{ 'is-compact': compact, 'is-chat': isChat }">
            <router-view v-slot="{ Component }">
              <transition name="fade" mode="out-in">
                <component :is="Component" />
              </transition>
            </router-view>
          </main>
        </div>
      </div>
      <n-drawer v-if="$route.name !== 'login' && compact" v-model:show="mobileNavigation" :width="260" placement="left">
        <n-drawer-content title="导航" closable :native-scrollbar="false" :body-content-style="{ padding: '8px' }">
          <nav-rail variant="drawer" :groups="groups" :active="activeKey" @navigate="mobileNavigation = false" />
        </n-drawer-content>
      </n-drawer>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { darkTheme } from 'naive-ui'
import { useUiStore } from './store/ui'
import { lightOverrides, darkOverrides } from './theme'
import { wsConnected, ensureWs } from './ws'
import { TOKEN_KEY, api } from './api'
import NavRail from './components/NavRail.vue'
import IconHint from './components/IconHint.vue'
import YtIcon from './components/YtIcon.vue'
import mascot from './assets/mascot.png'

const ui = useUiStore()
const route = useRoute()
const router = useRouter()
const compact = ref(window.innerWidth < 900)
const mobileNavigation = ref(false)
function resizeNavigation() {
  compact.value = window.innerWidth < 900
  if (!compact.value) mobileNavigation.value = false
}
function toggleNavigation() {
  if (compact.value) mobileNavigation.value = !mobileNavigation.value
  else ui.toggleSider()
}

/** @type {{ label: string, items: { key: string, label: string, icon: string }[] }[]} */
const groups = [
  {
    label: '对话',
    items: [
      { key: 'chat', label: '聊天', icon: 'chat' },
      { key: 'trace', label: '决策追踪', icon: 'trace' },
      { key: 'tasks', label: '任务回放', icon: 'tasks' },
    ],
  },
  {
    label: '数据',
    items: [
      { key: 'dashboard', label: '总览', icon: 'dashboard' },
      { key: 'memories', label: '记忆库', icon: 'memories' },
      { key: 'relations', label: '关系图谱', icon: 'relations' },
      { key: 'meme', label: '表情图库', icon: 'meme' },
      { key: 'kb', label: '知识库', icon: 'kb' },
    ],
  },
  {
    label: '接入与扩展',
    items: [
      { key: 'platform', label: '平台接入', icon: 'platform' },
      { key: 'plugins', label: '插件管理', icon: 'plugins' },
      { key: 'mcp', label: 'MCP 服务', icon: 'mcp' },
    ],
  },
  {
    label: '模型与配置',
    items: [
      { key: 'models', label: '模型服务', icon: 'models' },
      { key: 'personality', label: '人设设置', icon: 'personality' },
      { key: 'params', label: '运行参数', icon: 'tune' },
      { key: 'management', label: '机器人管理', icon: 'tune' },
    ],
  },
  {
    label: '系统',
    items: [
      { key: 'logs', label: '运行控制台', icon: 'terminal' },
      { key: 'schedules', label: '定时任务', icon: 'schedule' },
      { key: 'backup', label: '数据备份', icon: 'backup' },
    ],
  },
]

const activeKey = computed(() => String(route.meta?.menu || route.name || ''))
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
function syncSystemTheme() {
  if (!localStorage.getItem('yt_theme')) ui.dark = systemTheme.matches
}
function syncStoredTheme(event) {
  if (event.key === 'yt_theme' || event.key === null) {
    const saved = localStorage.getItem('yt_theme')
    ui.dark = saved === 'dark' || (saved !== 'light' && systemTheme.matches)
    updateColorScheme()
  }
}
function updateColorScheme() {
  const scheme = document.querySelector('meta[name="color-scheme"]')
  if (scheme) scheme.setAttribute('content', localStorage.getItem('yt_theme') || 'light dark')
}
const isChat = computed(() => route.name === 'chat')
const currentPage = computed(() => groups.flatMap(group => group.items).find(item => item.key === activeKey.value)?.label || '云团')
function skipToContent() {
  const heading = document.querySelector('#main-content h1')
  if (heading instanceof HTMLElement) { heading.focus(); heading.scrollIntoView({ block: 'start' }) }
}

function go(key) {
  router.push({ name: key })
  mobileNavigation.value = false
}

const adminOptions = [{ label: '退出登录', key: 'logout' }]
function onAdmin(key) {
  if (key === 'logout') {
    localStorage.removeItem(TOKEN_KEY)
    router.push({ name: 'login' })
  }
}

watchEffect(() => {
  document.documentElement.classList.toggle('dark', ui.dark)
  updateColorScheme()
  document.title = `${route.name === 'login' ? '管理员登录' : currentPage.value} · 云团`
})

onMounted(async () => {
  systemTheme.addEventListener('change', syncSystemTheme)
  window.addEventListener('storage', syncStoredTheme)
  window.addEventListener('resize', resizeNavigation)
  ensureWs()
  try {
    const { data } = await api.get('/dashboard')
    ui.setMood(data.mood)
  } catch { /* ignore */ }
})
onUnmounted(() => {
  window.removeEventListener('resize', resizeNavigation)
  systemTheme.removeEventListener('change', syncSystemTheme)
  window.removeEventListener('storage', syncStoredTheme)
})
</script>
