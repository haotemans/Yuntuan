import { effect } from '@preact/signals'
import { isLoggedIn } from '../api'
import { mountChatControls } from './chat-controls'
import { createChatSession } from './chat-session'

let active

export function chatCall(name, args) {
  if (!active || !isLoggedIn()) return
  if (name === 'chat.create') return active.createSession()
  if (name === 'chat.panel') {
    active.panelOpen.value = args.open === true
    return
  }
  if (name === 'chat.select') {
    if (args.refresh) return active.loadSessions()
    if (active.sessions.value.some(row => row.chat_id === args.id)) active.selectSession(args.id)
    return
  }
  throw Error('不支持的聊天操作')
}

export function registerChat(player) {
  player.registerComponent('yuntuan.ChatControls', ctx => {
    const element = document.createElement('div')
    element.dataset.screen = 'Chat'
    element.className = 'chat-controls'
    const session = createChatSession()
    const unmount = mountChatControls(element, session)
    active = session
    let stop, focusFrame
    let drawerOpen = false
    // Wait for NSH to install the event handler. Only sidebar metadata and
    // header state cross the bridge. Media URLs, drafts and history stay local.
    queueMicrotask(() => {
      if (active !== session) return
      let previous
      stop = effect(() => {
        const state = {
          sessions: session.sessions.value.map(row => ({
            id: row.chat_id, title: session.sessionTitle(row), preview: row.preview || '',
          })),
          activeId: session.activeId.value,
          loading: session.sessionsLoading.value,
          listError: session.sessionsError.value,
          creating: session.creating.value,
          error: session.messagesError.value,
          warning: session.modelNotReady.value ? '模型尚未就绪，机器人暂时无法回复。' + (session.status.value?.detail || '') : '',
          reasoning: session.reasoning.value?.[0] || '',
          panelOpen: session.panelOpen.value,
        }
        const key = JSON.stringify(state)
        if (key === previous) return
        previous = key
        ctx.emit('state', state)
      })
      session.start()
    })
    return {
      element,
      setProp(name, value) {
        if (name === 'drawerOpen') {
          cancelAnimationFrame(focusFrame)
          // Restore keyboard focus once NSH has removed the modal and its focus trap.
          if (drawerOpen && !value) {
            focusFrame = requestAnimationFrame(() => {
              element.closest('main, [role="main"]')?.querySelector('[aria-label="切换会话列表"]')?.focus({ preventScroll: true })
            })
          }
          drawerOpen = !!value
        }
        if (name === 'viewportWidth' && value > 0) session.viewportWidth.value = value
      },
      destroy() {
        if (active === session) active = undefined
        cancelAnimationFrame(focusFrame)
        stop?.()
        session.dispose()
        unmount()
      },
    }
  })
}
