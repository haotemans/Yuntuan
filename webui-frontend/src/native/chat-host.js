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

function decisionTime(row, messages) {
  const anchor = row.anchor_msg_id
  const from = messages.find(m => m.msg_id === anchor && m.sender === 'user')
  const reply = from && row.action === 'reply' && messages.find(m => m.reply_anchor_id === anchor && m.sender === 'bot')
  const seconds = row.timing?.first_reply_secs ?? (reply ? reply.ts - from.ts : null)
  return [
    row.policy?.quick_reply && '直接短答',
    row.elapsed_ms != null && '决策 ' + row.elapsed_ms + ' ms',
    Number.isFinite(seconds) && seconds >= 0 && (seconds ? '首条约 ' + seconds + ' 秒' : '首条不到 1 秒'),
  ].filter(Boolean).join(' · ')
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
      elapsed: decisionTime(row, s.messages.value),
    })),
    failures: s.failures.value.map(row => (row.stage || '未知阶段') + ' · ' + (row.code || '未知错误')),
  }
}

function composerState(s) {
  const size = s.input.value.length
  return {
    id: s.activeId.value,
    canAttach: !!s.activeId.value && !s.sending.value && (s.attachment.value?.length || 0) < 3, imageCount: s.attachment.value?.length || 0,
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
  picker.multiple = true
  picker.accept = 'image/png,image/jpeg,image/webp,image/gif'
  picker.hidden = true
  picker.setAttribute('aria-label', '选择聊天图片')
  const preview = document.createElement('div')
  preview.className = 'chat-image-draft'
  preview.hidden = true
  preview.setAttribute('aria-label', '图片草稿')
  preview.setAttribute('role', 'group')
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
      function select(incoming) {
        if (session.sending.value || !session.activeId.value || !incoming.length) return
        const files = [...(session.attachment.value || []), ...incoming]
        if (files.length > 3 || files.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024) {
          session.sendError.value = '一次最多 3 张图片，合计不超过 8 MiB'
          return
        }
        if (files.some(f => !picker.accept.split(',').includes(f.type) || !f.size)) {
          session.sendError.value = '请选择 PNG、JPEG、WebP 或 GIF 图片'
          return
        }
        session.sendError.value = ''
        session.attachment.value = files
        input.focus({ preventScroll: true })
      }
      picker.onchange = () => {
        const files = Array.from(picker.files || [])
        picker.value = ''
        if (requestedFor === session.activeId.value) select(files)
      }
      input.onpaste = event => {
        const files = Array.from(event.clipboardData?.files || []).filter(f => f.type.startsWith('image/'))
        if (files.length) { event.preventDefault(); select(files) }
      }
      input.ondragover = event => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
      }
      input.ondrop = event => {
        if (!event.dataTransfer?.files.length) return
        event.preventDefault()
        select(Array.from(event.dataTransfer.files))
      }
      const show = effect(() => {
        const files = session.attachment.value || []
        preview.hidden = !files.length
        preview.replaceChildren()
        const urls = files.map((file, index) => {
          const tile = document.createElement('div')
          const photo = document.createElement('img')
          const caption = document.createElement('span')
          const remove = document.createElement('button')
          const url = URL.createObjectURL(file)
          photo.src = url
          photo.alt = files.length === 1 ? '待发送图片' : '第 ' + (index + 1) + ' 张待发送图片'
          tile.title = file.name + ' · ' + Math.ceil(file.size / 1024) + ' KiB'
          caption.textContent = String(index + 1)
          remove.type = 'button'
          remove.disabled = session.sending.value
          remove.setAttribute('aria-label', files.length === 1 ? '移除图片' : '移除第 ' + (index + 1) + ' 张图片')
          remove.textContent = '×'
          remove.onclick = () => {
            if (session.sending.value || session.attachment.value !== files) return
            const rest = files.filter((_, i) => i !== index)
            session.attachment.value = rest.length ? rest : null
            session.sendError.value = ''
            input.focus({ preventScroll: true })
          }
          tile.append(photo, caption, remove)
          preview.append(tile)
          return url
        })
        measure()
        return () => { for (const url of urls) URL.revokeObjectURL(url) }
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
        picker.onchange = input.onpaste = input.ondrop = input.ondragover = null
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
