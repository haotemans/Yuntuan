import { render } from 'preact'
import { effect } from '@preact/signals'
import axios from 'axios'
import { PLATFORMS } from './platforms'
import { api, isLoggedIn, TOKEN_KEY } from './api'
import { ensureWs, disconnectWs, wsConnected } from './ws'
import router, { currentRoute } from './router'
import { useUiStore } from './store/ui'
import { registerNavigation } from './native/navigation-host'
import { resolveRoute } from './native/routes'
import './styles.css'

const pages = import.meta.glob('./views/*.{jsx,tsx}')
const ui = useUiStore()

// NSH owns the screen lifetime. A slow import must never resurrect a page
// after its view was removed, or attach an old page's WebSocket subscribers.
function browserScreen(name, load) {
  const element = document.createElement('div')
  const content = document.createElement('div')
  content.dataset.screen = name
  content.id = 'main-content'
  content.tabIndex = -1
  element.append(content)
  const compact = matchMedia('(max-width: 899px)')
  const resize = () => {
    content.className = 'yt-content' + (name === 'Chat' ? ' is-chat' : compact.matches ? ' is-compact' : '')
  }
  resize()
  compact.addEventListener('change', resize)
  let alive = true
  let Page, route
  function draw() {
    if (!alive || !Page || !route || !isLoggedIn()) return
    const screen = resolveRoute(route)
    if (screen?.view === name) render(<Page section={screen.menu} />, content)
  }
  load().then(module => {
    Page = module.default
    draw()
  }).catch(error => {
    if (!alive) return
    console.error('无法加载面板页面', error)
    content.setAttribute('role', 'alert')
    content.textContent = '页面加载失败，请刷新重试。'
  })
  return {
    element,
    setProp(key, value) { if (key === 'route') { route = value; draw() } },
    destroy() {
      alive = false
      compact.removeEventListener('change', resize)
      render(null, content)
    },
  }
}

function snapshot() {
  return {
    url: currentRoute.value.url, authenticated: isLoggedIn(),
    connected: wsConnected.value, dark: ui.dark, preset: ui.preset, collapsed: ui.collapsed, mood: ui.mood,
  }
}

function sessionChanged() {
  overview?.controller.abort()
  overview = undefined
  disconnectWs()
  if (!isLoggedIn()) return
  ensureWs()
  api.get('/dashboard').then(({ data }) => ui.setMood(data.mood)).catch(() => {})
}

// Start both authenticated reads as soon as the browser knows the route.
// Only the first NSH read consumes the pending snapshot. Refresh always reads anew.
let overview
function prepareOverview() {
  const { name } = currentRoute.value
  if (overview?.name === name && isLoggedIn()) return
  overview?.controller.abort()
  overview = undefined
  if (!isLoggedIn() || (name !== 'memories' && name !== 'relations')) return
  const controller = new AbortController()
  overview = { name, controller, initial: readChannels(controller.signal) }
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
  return { channels, error: errors.join('，') }
}

async function call(name, args) {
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

export function createHost(player) {
  registerNavigation(player)
  for (const [path, load] of Object.entries(pages)) {
    const name = path.split('/').pop().split('.')[0]
    player.registerComponent('yuntuan.' + name, () => browserScreen(name, load))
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
  sessionChanged()
  effect(prepareOverview)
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
