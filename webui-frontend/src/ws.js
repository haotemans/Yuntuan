import { signal } from '@preact/signals-core'
import { TOKEN_KEY } from './api'

export const wsConnected = signal(false)
const listeners = new Set()
let socket, retryTimer

export function ensureWs() {
  const token = localStorage.getItem(TOKEN_KEY)
  if (!token || socket) return
  const url = new URL('/ws', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('token', token)
  const active = socket = new WebSocket(url.href)
  active.onopen = () => { if (socket === active) wsConnected.value = true }
  active.onclose = () => {
    if (socket !== active) return
    socket = undefined
    wsConnected.value = false
    retryTimer = setTimeout(ensureWs, 3000)
  }
  active.onerror = () => active.close()
  active.onmessage = event => {
    if (socket !== active) return
    let item
    try { item = JSON.parse(event.data) } catch { return }
    for (const listener of listeners) listener(item)
  }
}

export function subscribeWs(fn) {
  listeners.add(fn)
  ensureWs()
  return () => listeners.delete(fn)
}

export function disconnectWs() {
  clearTimeout(retryTimer)
  const previous = socket
  socket = undefined
  previous?.close()
  wsConnected.value = false
}
