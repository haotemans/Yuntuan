import { effect } from '@preact/signals-core'
import axios from 'axios'
import { PLATFORMS } from './platforms'
import { api, isLoggedIn, TOKEN_KEY } from './api'
import { ensureWs, disconnectWs, wsConnected } from './ws'
import router, { currentRoute } from './router'
import { useUiStore } from './store/ui'
import { registerData, dataCall } from './native/data-api'
import { clearTaskBrowser } from './native/task-host'
import { registerChat, chatCall } from './native/chat-host'
import { registerDashboard, dashboardCall } from './native/dashboard-host'
import { registerNavigation } from './native/navigation-host'
import { registerMemories, memoriesCall } from './native/memories-api'
import { registerRelations, relationsCall } from './native/relations-host'
import { registerExtras, extrasCall } from './native/plugin-extras'
import './styles.css'

const ui = useUiStore()

function snapshot() {
  return {
    url: currentRoute.value.url, authenticated: isLoggedIn(),
    channels: overview?.preview,
    connected: wsConnected.value, dark: ui.dark, collapsed: ui.collapsed, mood: ui.mood,
  }
}

function sessionChanged() {
  clearTaskBrowser()
  recent = undefined
  overview?.controller.abort()
  overview = undefined
  connectSession()
}

function connectSession() {
  disconnectWs()
  if (!isLoggedIn()) return
  ensureWs()
  if (currentRoute.value.name === 'dashboard') return
  api.get('/dashboard').then(({ data }) => ui.setMood(data.mood)).catch(() => {})
}

// Start both authenticated reads as soon as the browser knows the route.
// Only the first NSH read consumes the pending snapshot. Refresh always reads anew.
let overview, recent
function prepareOverview() {
  const { name } = currentRoute.value
  if (!isLoggedIn()) recent = undefined
  if (overview?.name === name && isLoggedIn()) return
  overview?.controller.abort()
  overview = undefined
  if (!isLoggedIn() || (name !== 'memories' && name !== 'relations')) return
  const controller = new AbortController()
  // A short-lived preview is only for the first frame on return. Never use
  // it to skip either API read. No account data is written to storage.
  const preview = recent && performance.now() < recent.until ? recent.data : undefined
  overview = { name, controller, preview, initial: readChannels(controller.signal) }
}

async function readChannels(signal) {
  async function rows(path) {
    try {
      const { data } = await api.get(path, { signal })
      return Array.isArray(data?.platforms) ? data.platforms : null
    } catch {
      return null
    }
  }
  const [status, stats] = await Promise.all([rows('/platforms'), rows('/memories/platforms')])
  const errors = []
  if (!status) errors.push('无法读取渠道连接状态')
  if (!stats) errors.push('无法读取平台统计数据')
  const channels = PLATFORMS.map(({ id }) => {
    const connection = status?.find(item => item?.id === id)
    const counts = stats?.find(item => item?.id === id)
    return {
      id, state: connection?.state, account: connection?.account ? String(connection.account) : undefined,
      people: counts?.people, memories: counts?.memories, summaries: counts?.summaries,
      nodes: counts?.nodes, edges: counts?.edges,
    }
  })
  const data = { channels, error: errors.join('，') }
  if (!signal.aborted) {
    recent = data.error ? undefined : { data, until: performance.now() + 15000 }
    if (overview?.controller.signal === signal) overview.preview = data
  }
  return data
}

async function call(name, args) {
  if (name.startsWith('chat.')) return chatCall(name, args)
  if (name.startsWith('dashboard.')) return dashboardCall(name, args)
  if (/^(?:plugin|extras|memories|relations|platform|personality|management|data|config|ops|schedules)\./.test(name)) {
    if (!isLoggedIn()) throw Error('请先登录')
    if (name.startsWith('plugin.')) return (await import('./native/plugin-api')).pluginCall(name, args)
    if (name.startsWith('extras.')) return extrasCall(name, args)
    if (name.startsWith('memories.')) return memoriesCall(name, args)
    if (name.startsWith('relations.')) return relationsCall(name, args)
    if (name.startsWith('schedules.')) return (await import('./native/schedule-api')).scheduleCall(name, args)
    if (name.startsWith('data.')) return dataCall(name, args)
    if (name.startsWith('config.')) return (await import('./native/config-api')).configCall(name, args)
    if (name.startsWith('ops.')) return (await import('./native/ops-api')).opsCall(name, args)
    return (await import('./native/profile-api')).profileCall(name, args)
  }
  switch (name) {
    case 'app.state': return snapshot()
    case 'app.navigate': return router.push(args.url)
    case 'app.replace': return router.replace(args.url)
    case 'app.theme': return ui.setTheme(args.dark)
    case 'app.collapse': return ui.collapse(args.collapsed)
    case 'auth.status': return (await axios.get('/api/auth/status')).data
    case 'auth.qq.send': {
      try {
        return (await axios.post('/api/auth/qq/send', {}, { timeout: 30000 })).data
      } catch (error) {
        const data = error.response?.data
        return { error: data?.error || '未能发送验证码，请使用密码登录', retry_after: data?.retry_after || 0 }
      }
    }
    case 'auth.qq.login':
    case 'auth.login': {
      try {
        const { data } = name === 'auth.qq.login'
          ? await axios.post('/api/auth/qq/login', { ticket: args.ticket, code: args.code })
          : await axios.post('/api/auth/login', { password: args.password })
        if (!data.token) throw Error()
        localStorage.setItem(TOKEN_KEY, data.token)
        sessionChanged()
        router.replace('/chat')
        return snapshot()
      } catch (error) {
        throw Error(error.response?.data?.error || '登录失败，请稍后重试')
      }
    }
    case 'auth.logout':
      localStorage.removeItem(TOKEN_KEY)
      sessionChanged()
      return router.replace('/login')
    case 'channels.read': {
      if (!overview || !isLoggedIn()) throw Error('渠道页面已关闭')
      const result = overview.initial || readChannels(overview.controller.signal)
      overview.initial = undefined
      return result
    }
    case 'kb.status': return (await api.get('/kb/status')).data
    default: throw Error('不支持的面板操作')
  }
}

// Importing the host and starting the NSH player run in parallel.
effect(prepareOverview)

export function createHost(player) {
  registerNavigation(player)
  registerChat(player)
  registerDashboard(player)
  registerData(player)
  registerMemories(player)
  registerRelations(player)
  registerExtras(player)
  const skip = document.createElement('a')
  skip.href = '#main-content'
  skip.className = 'yt-skip-link'
  skip.textContent = '跳到主要内容'
  skip.onclick = event => {
    event.preventDefault()
    const target = document.querySelector('#main-content h1, h1, [role="heading"][aria-level="1"]') || document.getElementById('main-content')
    if (target) { target.tabIndex = -1; target.focus() }
  }
  document.body.prepend(skip)
  window.addEventListener('storage', event => {
    if (!event.key || event.key === TOKEN_KEY) {
      sessionChanged()
      router.replace(location.pathname + location.search)
    }
  })
  connectSession()
  let initialized = false
  effect(() => {
    const state = snapshot()
    skip.hidden = !state.authenticated
    if (!state.authenticated) disconnectWs()
    if (initialized) player.hostEvent('app.state', state)
    initialized = true
  })
  return { call }
}
