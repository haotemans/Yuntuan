import { effect, signal } from '@preact/signals-core'
import { isLoggedIn } from '../api'
import './chat-controls.css'

const current = signal(null)

export function chatCall(name, args) {
  const active = current.value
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
  // Commands from an old editor cannot send a draft or apply a selection
  // to a newly selected session.
  if (args.id !== active.activeId.value) return
  if (name === 'chat.pickImage') return active.pickImage?.()
  if (name === 'chat.send') return active.send()
  if (name === 'chat.refresh') return active.loadRuntime(args.id)
  if (name === 'chat.model') {
    if ('open' in args) active.modelMenuOpen.value = !!args.open
    if (!active.runtime.value || active.modelSaving.value) return
    if ('model' in args && (args.model == null || active.modelOptions.value.some(m => m.value === args.model))) {
      active.draftModel.value = args.model
    }
    if ('window' in args && typeof args.window === 'string') {
      const text = args.window.trim()
      active.draftWindow.value = !text ? null : /^\d+$/.test(text) ? Number(text) : text
    }
    if (args.apply) return active.applyModel()
    return
  }
  throw Error('不支持的聊天操作')
}

function observe(ctx, snapshot) {
  let previous
  return effect(() => {
    const state = snapshot()
    const key = JSON.stringify(state)
    if (key !== previous) {
      previous = key
      ctx.emit('state', state)
    }
  })
}

function details(s) {
  const call = s.latestCall.value
  return {
    models: ['router', 'chat', 'agent'].map(role => (role === 'chat' ? s.activeModel.value : s.binding(role)?.model) || '未配置'),
    usage: s.count(call?.prompt_tokens) + ' / ' + s.count(call?.completion_tokens),
    duration: s.duration(call?.elapsed_ms) + ' / ' + s.duration(call?.queue_ms),
    window: s.count(call?.prompt_tokens) + ' / ' + s.count(call?.context_window),
    known: !!call?.context_window,
    budget: s.count(s.runtime.value?.context_budget_chars),
    platform: s.status.value?.platform || '—',
    status: s.status.value?.state || '—',
    ready: !s.modelNotReady.value,
    count: String(s.activeSession.value?.message_count ?? s.messages.value.length),
    error: s.runtimeError.value,
    decisions: s.decisions.value.map(row => ({
      action: row.action || '未知动作', reason: row.reason || '无理由',
      elapsed: row.elapsed_ms != null ? row.elapsed_ms + 'ms' : '',
    })),
    failures: s.failures.value.map(row => (row.stage || '未知阶段') + ' · ' + (row.code || '未知错误')),
  }
}

function composerState(s) {
  const size = s.input.value.length
  return {
    id: s.activeId.value,
    canAttach: !!s.activeId.value && !s.sending.value, hasImage: !!s.attachment.value,
    canSend: s.canSend.value, remaining: size > 3000 ? size + ' / ' + s.MAX_TEXT : '',
    error: s.sendError.value, model: s.activeModel.value, dirty: s.modelDirty.value,
    speed: s.speed(s.latestCall.value?.tokens_per_second), percent: s.contextPercent.value,
    reasoning: s.reasoning.value?.[0] || '',
    info: s.panelOpen.value ? details(s) : null,
    menu: s.modelMenuOpen.value ? {
      items: s.modelOptions.value.map(({ label, value }) => ({ title: label, value })),
      model: s.draftModel.value, window: String(s.draftWindow.value ?? ''),
      locked: !s.runtime.value || s.modelSaving.value, saving: s.modelSaving.value,
      disabled: !s.activeId.value || !s.runtime.value || !s.modelDirty.value || s.modelSaving.value || s.sending.value || s.thinking.value,
      error: s.modelError.value,
    } : null,
  }
}

// Keep IME composition, selection, line wrapping and raw draft text inside
// the browser. NSH receives the send state and measured height only.
function draft(ctx) {
  const element = document.createElement('div')
  const input = document.createElement('textarea')
  input.className = 'chat-input'
  input.rows = 1
  input.placeholder = '给云团发消息'
  input.setAttribute('aria-label', '消息输入框')
  input.disabled = true
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'image/png,image/jpeg,image/webp,image/gif'
  picker.hidden = true
  picker.setAttribute('aria-label', '选择聊天图片')
  const preview = document.createElement('div')
  preview.className = 'chat-image-draft'
  preview.hidden = true
  const photo = document.createElement('img')
  photo.alt = '待发送图片'
  const caption = document.createElement('span')
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.setAttribute('aria-label', '移除图片')
  remove.textContent = '×'
  preview.append(photo, caption, remove)
  element.append(picker, preview, input)
  function measure() {
    input.style.height = 'auto'
    const height = Math.max(28, Math.min(input.scrollHeight, 200))
    input.style.height = height + 'px'
    ctx.setSize(0, height + preview.offsetHeight)
  }
  let width = -1
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== width) {
      width = entry.contentRect.width
      measure()
    }
  })
  observer.observe(element)
  let disposed = false, release
  queueMicrotask(() => {
    if (disposed) return
    release = effect(() => {
      const session = current.value
      if (!session) return
      let requestedFor
      session.pickImage = () => {
        if (!session.activeId.value || session.sending.value) return
        requestedFor = session.activeId.value
        picker.click()
      }
      function select(file) {
        if (session.sending.value || !session.activeId.value) return
        session.sendError.value = ''
        session.attachment.value = null
        if (file && (!picker.accept.split(',').includes(file.type) || !file.size || file.size > 8 * 1024 * 1024)) {
          session.sendError.value = '请选择 8 MiB 以内的 PNG、JPEG、WebP 或 GIF 图片'
          return
        }
        session.attachment.value = file
        input.focus({ preventScroll: true })
      }
      picker.onchange = () => {
        const file = picker.files?.[0]
        picker.value = ''
        if (file && requestedFor === session.activeId.value) select(file)
      }
      remove.onclick = () => select(null)
      input.onpaste = event => {
        const file = Array.from(event.clipboardData?.files || []).find(file => file.type.startsWith('image/'))
        if (file) { event.preventDefault(); select(file) }
      }
      const show = effect(() => {
        const file = session.attachment.value
        preview.hidden = !file
        if (!file) {
          photo.removeAttribute('src')
          caption.textContent = ''
          measure()
          return
        }
        const url = URL.createObjectURL(file)
        photo.src = url
        caption.textContent = file.name + ' · ' + Math.ceil(file.size / 1024) + ' KiB'
        measure()
        return () => URL.revokeObjectURL(url)
      })
      input.maxLength = session.MAX_TEXT
      input.oninput = () => { session.input.value = input.value }
      input.onkeydown = event => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
        event.preventDefault()
        void session.send()
      }
      let sent
      const stop = effect(() => {
        const id = session.activeId.value
        input.disabled = !id || session.sending.value
        remove.disabled = input.disabled
        if (input.value !== session.input.value) input.value = session.input.value
        measure()
        if (sent && sent === id && !input.disabled) input.focus({ preventScroll: true })
        sent = session.sending.value && id
      })
      const detach = observe(ctx, () => composerState(session))
      return () => {
        stop()
        detach()
        show()
        delete session.pickImage
        remove.onclick = picker.onchange = input.onpaste = null
        input.onkeydown = input.oninput = null
      }
    })
  })
  return {
    element,
    destroy() {
      disposed = true
      observer.disconnect()
      release?.()
    },
  }
}

export function registerChat(player) {
  player.registerComponent('yuntuan.ChatDraft', draft)
  player.registerComponent('yuntuan.ChatControls', ctx => {
    const element = document.createElement('div')
    element.dataset.screen = 'Chat'
    element.className = 'chat-controls'
    let stop, focusFrame, session, stream
    let drawerOpen = false, disposed = false
    // The chat data model and media renderer are unused on management routes.
    Promise.all([import('./chat-session'), import('./chat-stream')]).then(([model, view]) => {
      if (disposed || !isLoggedIn()) return
      session = model.createChatSession()
      stream = view.mountStream(element, session)
      current.value = session
      stop = observe(ctx, () => ({
        sessions: session.sessions.value.map(row => ({
          id: row.chat_id, title: session.sessionTitle(row), preview: row.preview || '',
        })),
        activeId: session.activeId.value,
        loading: session.sessionsLoading.value,
        empty: !session.messagesLoading.value && !session.messages.value.length,
        waiting: session.messagesLoading.value,
        listError: session.sessionsError.value,
        creating: session.creating.value,
        error: session.messagesError.value,
        warning: session.modelNotReady.value ? '模型尚未就绪，机器人暂时无法回复。' + (session.status.value?.detail || '') : '',
        reasoning: session.reasoning.value?.[0] || '',
        panelOpen: session.panelOpen.value,
      }))
      session.start()
    }).catch(() => {
      if (!disposed) ctx.emit('state', {
        sessions: [], activeId: '', loading: false, waiting: false, empty: false, creating: false,
        error: '聊天控件加载失败，请刷新页面重试', listError: '', warning: '', reasoning: '', panelOpen: false,
      })
    })
    return {
      element,
      setProp(name, value) {
        if (name !== 'drawerOpen') return
        cancelAnimationFrame(focusFrame)
        if (drawerOpen && !value) {
          focusFrame = requestAnimationFrame(() => {
            element.closest('main, [role="main"]')?.querySelector('[aria-label="切换会话列表"]')?.focus({ preventScroll: true })
          })
        }
        drawerOpen = !!value
      },
      destroy() {
        disposed = true
        if (current.value === session) current.value = null
        cancelAnimationFrame(focusFrame)
        stop?.()
        session?.dispose()
        stream?.destroy()
      },
    }
  })
}
