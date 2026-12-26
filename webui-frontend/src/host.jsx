import { effect } from '@preact/signals-core'
import axios from 'axios'
import { PLATFORMS } from './platforms'
import { api, isLoggedIn, TOKEN_KEY } from './api'
import { ensureWs, disconnectWs, wsConnected } from './ws'
import router, { currentRoute } from './router'
import { useUiStore } from './store/ui'
import { registerData, dataCall } from './native/data-api'
import { registerChat, chatCall } from './native/chat-host'
import { registerDashboard, dashboardCall } from './native/dashboard-host'
import { registerNavigation } from './native/navigation-host'
import { resolveRoute } from './native/routes'
import './styles.css'

const pages = import.meta.glob('./views/*.{jsx,tsx}')
const ui = useUiStore()

// Page navigation, scrolling, controls and commands live in NSH. Each
// browser editor measures its document flow inside the NSH scroll container.
function panelEditor(ctx, name, load) {
  const element = document.createElement('div')
  const content = document.createElement('div')
  content.dataset.screen = name
  content.className = 'yt-content'
  element.append(content)
  const observer = new ResizeObserver(([entry]) => {
    if (alive) ctx.setSize(0, Math.ceil(entry.contentRect.height))
  })
  observer.observe(content)
  let alive = true
  let Editor, mountEditor, dispose, route, dispatch
  let pending, requestId = 0
  content.addEventListener('yt-confirm', event => {
    const trigger = event.target
    if (!alive || pending || !trigger.isConnected || trigger.disabled) return
    const { message, accept, cancel, confirm } = event.detail
    const id = ++requestId
    pending = { id, trigger, confirm }
    ctx.emit('confirm', { id, message, accept, cancel })
  })
  function mounted(handler) {
    dispatch = handler
    ctx.emit('mounted', { ready: true })
    return () => {
      if (dispatch !== handler) return
      dispatch = undefined
      if (alive) ctx.emit('mounted', { ready: false })
    }
  }
  function snapshot(data) {
    if (alive) ctx.emit('snapshot', data)
  }
  function draw() {
    if (!alive || dispose || !Editor || !route || !isLoggedIn()) return
    const screen = resolveRoute(route)
    if (screen?.view === name) {
      dispose = mountEditor(content, Editor, { section: screen.menu, onPanelMount: mounted, onPanelState: snapshot })
    }
  }
  Promise.all([load(), import('./screen')]).then(([module, runtime]) => {
    mountEditor = runtime.mountEditor
    Editor = module.default
    draw()
  }).catch(error => {
    if (!alive) return
    console.error('无法加载面板控件', error)
    content.setAttribute('role', 'alert')
    content.textContent = '页面加载失败，请刷新重试。'
  })
  return {
    element,
    setProp(key, value) { if (key === 'route') { route = value; draw() } },
    command(action, value) {
      if (!alive || !isLoggedIn() || resolveRoute(currentRoute.value.url)?.view !== name) return
      if (action !== 'answer') return dispatch?.(action, value)
      if (!pending || pending.id !== value?.id) return
      const { trigger, confirm } = pending
      pending = undefined
      if (!content.contains(trigger) || trigger.disabled || !trigger.isConnected) return
      if (value.confirmed === true) confirm()
      requestAnimationFrame(() => { if (alive && trigger.isConnected) trigger.focus() })
    },
    destroy() {
      alive = false
      pending = undefined
      observer.disconnect()
      dispose?.()
    },
  }
}

function snapshot() {
  return {
    url: currentRoute.value.url, authenticated: isLoggedIn(),
    channels: overview?.preview,
    connected: wsConnected.value, dark: ui.dark, preset: ui.preset, collapsed: ui.collapsed, mood: ui.mood,
  }
}

function sessionChanged() {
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
  if (/^(?:platform|personality|management|data|config|ops)\./.test(name)) {
    if (!isLoggedIn()) throw Error('请先登录')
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
    case 'app.preset': return ui.setPreset(args.preset)
    case 'app.collapse': return ui.collapse(args.collapsed)
    case 'auth.status': return (await axios.get('/api/auth/status')).data
    case 'auth.login': {
      try {
        const { data } = await axios.post('/api/auth/login', { password: args.password })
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
  for (const [path, load] of Object.entries(pages)) {
    const name = path.split('/').pop().split('.')[0]
    player.registerComponent('yuntuan.' + name + 'Editor', ctx => panelEditor(ctx, name, load))
  }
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
