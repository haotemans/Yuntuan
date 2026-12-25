import { api, TOKEN_KEY } from '../api'
import { subscribeWs } from '../ws'
import { actionColor } from '../fmt'
import { useUiStore } from '../store/ui'
import YtIcon from '../components/YtIcon'
import YtSkeleton from '../components/YtSkeleton'
import EmptyState from '../components/EmptyState'
import mascot from '../assets/mascot.png'
import { RouterLink } from '../router'
import { Fragment } from 'preact'
import { NAlert, NButton, NDrawer, NDrawerContent, NInputNumber, NPopover, NSelect } from '../controls'
import { classes, computed, nextTick, onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './Chat.css'

export default screen(function Chat(props) {
  const ui = useUiStore()
  const viewportWidth = ref(window.innerWidth)
  const sidebarHidden = ref(false)
  const sidebarEl = ref(null)
  const sidebarTrigger = ref(null)
  const inputEl = ref(null)
  const modelMenuOpen = ref(false)
  const MAX_TEXT = 4000
  const KEEP_MESSAGES = 300
  const REFRESH_OVERLAP = 50

  const sessions = ref([])
  const sessionsLoading = ref(false)
  const creating = ref(false)
  const search = ref('')
  const activeId = ref('')
  const messages = ref([])
  const lastId = ref(0)
  const messagesLoading = ref(false)
  const messagesError = ref('')
  const status = ref(null)
  const input = ref('')
  const sending = ref(false)
  const sendError = ref('')
  const decisions = ref([])
  const failures = ref([])
  const panelOpen = ref(false)
  const listOpen = ref(false)
  const compact = ref(window.innerWidth < 900)
  const streamEl = ref(null)
  const runtime = ref(null)
  const runtimeError = ref('')
  const draftModel = ref(null)
  const draftWindow = ref(null)
  const modelSaving = ref(false)
  const modelError = ref('')
  const encodeModel = (provider, model) => JSON.stringify([provider, model])
  const binding = role => runtime.value?.bindings?.find(b => b.role === role)
  const reasoning = computed(() => {
    const chat = binding('chat')
    if (!chat?.model || !('reasoning_effort' in chat)) return null
    return ({ low: ['低', 1], medium: ['中', 2], high: ['高', 3] })[chat.reasoning_effort] || ['默认', 0]
  })
  const selectionKey = computed(() => runtime.value?.selection ? encodeModel(runtime.value.selection.provider, runtime.value.selection.model) : null)
  const modelDirty = computed(() => draftModel.value !== selectionKey.value || draftWindow.value !== (runtime.value?.selection?.context_window ?? null))
  const modelOptions = computed(() => (runtime.value?.models || []).map(m => ({ value: encodeModel(m.provider, m.model), label: `${m.model} · ${m.provider}` })))
  const activeModel = computed(() => runtime.value?.selection?.model || binding('chat')?.model || '')
  const latestCall = computed(() => runtime.value?.calls?.find(c => c.role === 'chat') || null)
  const contextPercent = computed(() => latestCall.value?.context_window && latestCall.value.prompt_tokens != null ? Math.min(100, Math.round(latestCall.value.prompt_tokens / latestCall.value.context_window * 100)) : null)
  const speed = value => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)} t/s` : '— t/s'
  const count = value => typeof value === 'number' ? value.toLocaleString() : '—'
  const duration = value => typeof value === 'number' ? `${(value / 1000).toFixed(2)}s` : '—'
  const callFor = message => runtime.value?.calls?.find(c => c.role === 'chat' && c.anchor_msg_id === message.reply_anchor_id)
  let runtimeController = null
  let disposed = false

  async function loadRuntime(chatId, reset = false) {
    if (!chatId) return
    runtimeController?.abort()
    const request = runtimeController = new AbortController()
    try {
      const { data } = await api.get('/chat/runtime', { params: { chat_id: chatId }, signal: request.signal })
      if (disposed || request.signal.aborted || activeId.value !== chatId) return
      const keepDraft = !reset && modelDirty.value
      runtime.value = data; runtimeError.value = ''
      if (!keepDraft) { draftModel.value = selectionKey.value; draftWindow.value = data.selection?.context_window ?? null }
    } catch (e) { if (!request.signal.aborted && !disposed && activeId.value === chatId) runtimeError.value = e.response?.data?.error || '运行数据暂不可用' }
  }

  async function applyModel() {
    const chatId = activeId.value
    if (!chatId || modelSaving.value) return
    modelSaving.value = true; modelError.value = ''
    try {
      let chosen = draftModel.value ? JSON.parse(draftModel.value) : null
      if (!chosen && draftWindow.value != null) {
        const fallback = binding('chat')
        if (!fallback?.model) throw new Error('请先选择 Chat 模型')
        chosen = [fallback.provider, fallback.model]
      }
      await api.put('/chat/model', { chat_id: chatId, selection: chosen ? { provider: chosen[0], model: chosen[1], context_window: draftWindow.value } : null })
      if (activeId.value === chatId) { await loadRuntime(chatId, true); modelMenuOpen.value = false }
    } catch (e) { if (activeId.value === chatId) modelError.value = e.response?.data?.error || e.message || '模型设置保存失败' }
    finally { modelSaving.value = false }
  }

  const filteredSessions = computed(() => {
    const term = search.value.trim().toLowerCase()
    const rows = [...sessions.value].sort((a, b) => (b.last_ts || b.updated_at || 0) - (a.last_ts || a.updated_at || 0))
    if (!term) return rows
    return rows.filter((session) => `${session.title || ''} ${session.preview || ''} ${session.chat_id || ''}`.toLowerCase().includes(term))
  })

  const activeSession = computed(() => sessions.value.find((session) => session.chat_id === activeId.value) || null)
  const modelNotReady = computed(() => status.value?.model_ready === false)
  const thinking = computed(() => messages.value.some((message) => message.sender === 'user' && ['pending', 'deciding', 'executing'].includes(message.state)))
  const canSend = computed(() => !!activeId.value && !sending.value && !modelSaving.value && !modelDirty.value && input.value.trim().length > 0 && input.value.length <= MAX_TEXT)

  function sessionTitle(session) {
    return session.title?.trim() || '未命名会话'
  }

  function fmtClock(ts) {
    return ts ? new Date(ts * 1000).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
  }

  const STATE_LABELS = { pending: '思考中', deciding: '思考中', executing: '思考中', failed: '发送失败', uncertain: '结果待核实' }

  // 媒体接口同时接受 Bearer 头与 token 查询参数；<img> 只能走查询参数。
  function mediaSrc(url) {
    // Never attach an administrator credential to remote or malformed URLs.
    if (!/^\/api\/chat\/media\/\d+$/.test(url)) return url
    const token = localStorage.getItem(TOKEN_KEY) || ''
    return token ? `${url}?token=${encodeURIComponent(token)}` : url
  }
  function stateLabel(message) {
    if (message.sender !== 'user') return ''
    return STATE_LABELS[message.state] || ''
  }

  async function loadStatus() {
    try {
      const { data } = await api.get('/chat/status')
      status.value = data || null
    } catch {
      status.value = null
    }
  }

  async function loadSessions() {
    if (sessionsLoading.value) return
    sessionsLoading.value = true
    try {
      const { data } = await api.get('/chat/sessions')
      sessions.value = Array.isArray(data?.sessions) ? data.sessions : []
    } catch {
      sessions.value = []
    } finally {
      sessionsLoading.value = false
    }
  }

  async function loadDecisions(chatId) {
    decisions.value = []
    failures.value = []
    if (!chatId) return
    try {
      const { data } = await api.get('/events', { params: { limit: 50 } })
      // /api/events 按时间倒序返回，反向遍历后 pushDecision 才能保持最新在前
      const rows = (Array.isArray(data?.events) ? data.events : []).slice().reverse()
      for (const row of rows) {
        const payload = row.payload || row
        if (payload.chat_id !== chatId) continue
        if (row.kind === 'DecisionMade') pushDecision(payload)
        if (row.kind === 'RuntimeFailure') pushFailure(payload)
      }
    } catch { /* 决策摘要缺失不影响对话 */ }
  }

  function pushDecision(payload) {
    decisions.value = [payload, ...decisions.value].slice(0, 8)
  }

  function pushFailure(payload) {
    failures.value = [payload, ...failures.value].slice(0, 5)
  }

  function mergeMessages(rows) {
    if (!rows.length) return
    const before = messages.value.length
    const byId = new Map(messages.value.map((message) => [message.msg_id, message]))
    for (const row of rows) {
      if (row?.msg_id == null) continue
      byId.set(row.msg_id, { ...byId.get(row.msg_id), ...row })
    }
    messages.value = [...byId.values()]
      .sort((a, b) => a.msg_id - b.msg_id)
      .slice(-KEEP_MESSAGES)
    lastId.value = messages.value.reduce((max, message) => Math.max(max, message.msg_id), lastId.value)
    if (messages.value.length > before) scrollToBottom()
  }

  function scrollToBottom() {
    nextTick(() => {
      const el = streamEl.value
      if (el) el.scrollTop = el.scrollHeight
    })
  }

  async function fetchIncremental(overlap = 0) {
    const chatId = activeId.value
    if (!chatId) return
    let afterId = Math.max(0, lastId.value - overlap)
    try {
      for (let page = 0; page < 20; page += 1) {
        const { data } = await api.get('/chat/messages', {
          params: { chat_id: chatId, after_id: afterId, limit: 200 },
        })
        if (chatId !== activeId.value) return
        messagesError.value = ''
        mergeMessages(Array.isArray(data?.messages) ? data.messages : [])
        if (!data?.has_more) break
        afterId = lastId.value
      }
    } catch (e) {
      messagesError.value = e.response?.data?.error || '消息读取失败'
    }
  }

  async function selectSession(chatId) {
    if (!chatId) return
    activeId.value = chatId
    runtime.value = null; runtimeError.value = ''; modelError.value = ''; draftModel.value = null; draftWindow.value = null
    void loadRuntime(chatId, true)
    closeSidebar(false)
    modelMenuOpen.value = false
    messages.value = []
    lastId.value = 0
    messagesError.value = ''
    messagesLoading.value = true
    await fetchIncremental()
    messagesLoading.value = false
    void loadDecisions(chatId)
  }

  async function createSession() {
    if (creating.value) return
    creating.value = true
    try {
      const { data } = await api.post('/chat/sessions', {})
      if (data?.chat_id) {
        sessions.value = [data, ...sessions.value.filter((session) => session.chat_id !== data.chat_id)]
        await selectSession(data.chat_id)
      }
    } catch (e) {
      messagesError.value = e.response?.data?.error || '新建会话失败'
    } finally {
      creating.value = false
    }
  }

  async function send() {
    if (!canSend.value) return
    const text = input.value.trim()
    sending.value = true
    sendError.value = ''
    try {
      await api.post('/chat/send', { chat_id: activeId.value, text })
      input.value = ''
      await fetchIncremental()
      void loadSessions()
    } catch (e) {
      sendError.value = e.response?.data?.error || '发送失败'
    } finally {
      sending.value = false
      nextTick(() => inputEl.value?.focus())
    }
  }

  function onKeydown(event) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    void send()
  }

  let refreshQueued = false
  function queueRefresh(chatId) {
    if (refreshQueued) return
    refreshQueued = true
    setTimeout(async () => {
      refreshQueued = false
      // 事件可能只改变已有消息的状态（例如 pending → done），因此回读最近一段窗口
      if (chatId === activeId.value) { await fetchIncremental(REFRESH_OVERLAP); void loadRuntime(chatId) }
      void loadSessions()
    }, 60)
  }

  function onEvent(event) {
    if (!event || typeof event !== 'object') return
    const payload = event.payload || event
    const chatId = payload.chat_id
    if (!chatId) return
    if (chatId === activeId.value) {
      if (event.kind === 'DecisionMade') pushDecision(payload)
      if (event.kind === 'RuntimeFailure') pushFailure(payload)
    }
    queueRefresh(chatId)
  }

  function closeSidebar(hideDesktop = true) {
    listOpen.value = false
    if (!compact.value && hideDesktop) sidebarHidden.value = true
    nextTick(() => sidebarTrigger.value?.focus())
  }
  function openSidebar() {
    if (compact.value) {
      listOpen.value = true
      nextTick(() => sidebarEl.value?.querySelector('button')?.focus())
    } else sidebarHidden.value = false
  }
  function sidebarKeydown(event) {
    if (!compact.value || !listOpen.value) return
    if (event.key === 'Escape') { event.preventDefault(); closeSidebar(); return }
    if (event.key !== 'Tab') return
    const items = [...sidebarEl.value.querySelectorAll('a[href], button:not(:disabled), input')]
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  watch(input, async () => {
    await nextTick()
    const el = inputEl.value
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 200)}px` }
  })

  function onResize() {
    viewportWidth.value = window.innerWidth
    compact.value = window.innerWidth < 900
    if (!compact.value) listOpen.value = false
  }

  let stopWs = null
  let statusTimer = null
  onMounted(async () => {
    window.addEventListener('resize', onResize)
    stopWs = subscribeWs(onEvent)
    statusTimer = setInterval(() => { if (!document.hidden) { void loadStatus(); void loadRuntime(activeId.value) } }, 5000)
    await Promise.all([loadStatus(), loadSessions()])
    const first = filteredSessions.value[0]
    if (first) await selectSession(first.chat_id)
  })
  onUnmounted(() => {
    disposed = true
    runtimeController?.abort()
    window.removeEventListener('resize', onResize)
    if (stopWs) stopWs()
    clearInterval(statusTimer)
  })

  return () => (
    <div class={classes("chat-layout", { 'is-dark': ui.dark })}>
      {(compact.value && listOpen.value) ? <button class="chat-backdrop" tabIndex={-1} aria-label="关闭会话列表" onClick={$event => { closeSidebar() }} /> : null}
      <aside
        style={(compact.value ? listOpen.value : !sidebarHidden.value) ? undefined : { display: 'none' }}
        ref={node => { sidebarEl.value = node }}
        class={classes("chat-sessions", { 'is-open': listOpen.value })}
        role={compact.value ? 'dialog' : undefined}
        aria-modal={compact.value && listOpen.value ? true : undefined}
        aria-label="会话列表"
        onKeyDown={sidebarKeydown}
      >
        <div class="chat-sessions-head">
          <RouterLink to="/chat" class="chat-brand">
            <img src={mascot} alt="" />
            <span>{"云团"}</span>
          </RouterLink>
          <button class="chat-icon-button" aria-label="收起会话列表" onClick={$event => { closeSidebar() }}>
            <svg viewBox="0 0 24 24">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="M9 4v16" />
            </svg>
          </button>
        </div>
        <button class="chat-new" disabled={creating.value} onClick={createSession}>
          <svg viewBox="0 0 24 24">
            <path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 3l5 5M10 14l1-5 7-7 5 5-7 7-6 1Z" />
          </svg>
          {" "}
          {creating.value ? '正在创建…' : '新建会话'}
        </button>
        <label class="chat-search">
          <svg viewBox="0 0 24 24">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            onInput={$event => { search.value = $event.currentTarget.value }}
            value={search.value}
            type="search"
            placeholder="搜索会话"
            aria-label="搜索会话"
           />
        </label>
        <div class="chat-history-label">{"最近对话"}</div>
        <div class="chat-sessions-list">
          {(sessionsLoading.value) ? <Fragment>
            {Array.from({length: 4}, (_, i) => i + 1).map((i) => (<YtSkeleton key={i} height={38} radius={8} />))}
          </Fragment> : (filteredSessions.value.length) ? <Fragment>
            {((filteredSessions.value) ?? []).map((session) => (<button
              key={session.chat_id}
              type="button"
              class={classes("chat-session", { active: session.chat_id === activeId.value })}
              aria-current={session.chat_id === activeId.value ? 'true' : undefined}
              title={session.preview || sessionTitle(session)}
              onClick={$event => { selectSession(session.chat_id) }}
            ><span class="chat-session-title">{sessionTitle(session)}</span></button>))}
          </Fragment> : <EmptyState title={search.value ? '没有匹配的会话' : '暂无会话'} />}
        </div>
        <div class="chat-sidebar-foot">
          <RouterLink to="/dashboard" class="chat-management">
            <YtIcon name="tune" size={18} />
            <span>{"管理控制台"}</span>
            <span class="chat-link-arrow">{"↗"}</span>
          </RouterLink>
          <div class="chat-account">
            <span class="chat-account-avatar">{"管"}</span>
            <div>
              <strong>{"管理员"}</strong>
              <span>{"云团工作空间"}</span>
            </div>
            <button class="chat-icon-button" aria-label="切换主题" onClick={ui.toggleTheme}>
              {(ui.dark) ? <svg viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5" />
              </svg> : <svg viewBox="0 0 24 24"><path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z" /></svg>}
            </button>
          </div>
        </div>
      </aside>
      <section class="chat-main" inert={compact.value && listOpen.value}>
        <header class="chat-head">
          {(compact.value || sidebarHidden.value) ? <button
            ref={node => { sidebarTrigger.value = node }}
            class="chat-icon-button"
            aria-label="切换会话列表"
            aria-expanded={compact.value ? listOpen.value : !sidebarHidden.value}
            onClick={openSidebar}
          >
            <svg viewBox="0 0 24 24">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="M9 4v16" />
            </svg>
          </button> : null}
          <h1 class="chat-title" tabIndex={-1}>{"云团"}</h1>
          <span class="chat-head-spacer" />
          {reasoning.value && <button type="button" class="chat-reasoning" onClick={() => { panelOpen.value = true }}
            aria-label={'思考强度 · ' + reasoning.value[0] + '，查看会话信息'}>
            <span aria-hidden="true" style={{ '--effort': reasoning.value[1] * 120 + 'deg' }} />
            思考 · {reasoning.value[0]}
          </button>}
          <button
            class="chat-details-trigger"
            aria-label="切换上下文面板"
            aria-expanded={panelOpen.value}
            onClick={$event => { panelOpen.value = !panelOpen.value }}
          >
            <YtIcon name="tune" size={17} />
            <span>{"会话信息"}</span>
          </button>
        </header>
        {(modelNotReady.value) ? <NAlert type="warning" bordered={false} class="chat-alert">
          {" 模型尚未就绪，机器人暂时无法回复。"}
          {status.value?.detail || ''}
        </NAlert> : null}
        {(messagesError.value) ? <NAlert type="error" bordered={false} class="chat-alert">{messagesError.value}</NAlert> : null}
        <div class={classes("chat-conversation", { 'is-empty': !messages.value.length && !messagesLoading.value })}>
          <div ref={node => { streamEl.value = node }} class="chat-stream">
            <div class="chat-stream-inner">
              {(!messages.value.length && !messagesLoading.value) ? <div class="chat-welcome">
                <img src={mascot} class="chat-welcome-logo" alt="云团" />
                <h2>{"今天想聊些什么？"}</h2>
                <p>{activeId.value ? '从一个想法开始，和云团一起聊聊。' : '新建一个会话，开始和云团对话。'}</p>
                {(!activeId.value) ? <NButton secondary loading={creating.value} onClick={createSession}>{"新建会话"}</NButton> : null}
              </div> : (messagesLoading.value) ? <Fragment>
                {Array.from({length: 3}, (_, i) => i + 1).map((i) => (<YtSkeleton key={i} height={44} radius={12} />))}
              </Fragment> : <Fragment>
                {((messages.value) ?? []).map((message) => (<article
                  key={message.msg_id}
                  class={classes("chat-row", message.sender === 'bot' ? 'is-bot' : 'is-user')}
                  aria-label={message.sender === 'bot' ? '云团的回复' : '你的消息'}
                >
                  <div class="chat-bubble">
                    <div class="chat-text">{message.text}</div>
                    {((message.images || []).length) ? <div class="chat-images">
                      {((message.images) ?? []).map((url) => (<img key={url} src={mediaSrc(url)} class="chat-image" alt="聊天图片" loading="lazy" referrerpolicy="no-referrer" />))}
                    </div> : null}
                    {(((message.media || []).filter(m => m.mime?.startsWith('video/'))) ?? []).map((media) => (<video key={media.url} class="chat-image" src={mediaSrc(media.url)} controls preload="metadata" />))}
                    <div class="chat-meta">
                      {(message.has_image && !(message.images || []).length) ? <span>{"图片"}</span> : null}
                      <span>{fmtClock(message.ts)}</span>
                      {(stateLabel(message)) ? <span class={classes("chat-state", message.state)}>{stateLabel(message)}</span> : null}
                      {(message.sender === 'bot' && callFor(message)) ? <Fragment>
                        <span>{callFor(message).model}</span>
                        <span class="mono" title="输出 token / 完整请求耗时，包含首 token 等待，不含排队">{speed(callFor(message).tokens_per_second)}</span>
                      </Fragment> : null}
                    </div>
                  </div>
                </article>))}
                {(thinking.value) ? <div class="chat-row is-bot">
                  <div class="chat-thinking" role="status">
                    <span />
                    {"云团正在思考…"}
                  </div>
                </div> : null}
              </Fragment>}
            </div>
          </div>
          <footer class="chat-composer-wrap">
            <div class="chat-composer">
              <textarea
                ref={node => { inputEl.value = node }}
                onInput={$event => { input.value = $event.currentTarget.value }}
                value={input.value}
                class="chat-input"
                rows="1"
                maxlength="4000"
                disabled={!activeId.value || sending.value}
                placeholder="给云团发消息"
                aria-label="消息输入框"
                onKeyDown={onKeydown}
               />
              {(modelDirty.value) ? <div class="chat-draft-warning" role="status">
                {"模型设置未应用 "}
                <button onClick={$event => { modelMenuOpen.value = true }}>{"继续设置"}</button>
              </div> : null}
              <div class="chat-composer-foot">
                <div class="chat-composer-status">
                  <button class="chat-inline-metrics mono" onClick={$event => { panelOpen.value = true }} aria-label="查看生成统计">
                    <span>{speed(latestCall.value?.tokens_per_second)}</span>
                    <span class={classes({ 'is-high': (contextPercent.value ?? 0) >= 85 })}>
                      {"上下文 "}
                      {contextPercent.value != null ? contextPercent.value + '%' : '—'}
                    </span>
                  </button>
                  <NPopover
                    onUpdateShow={$event => { modelMenuOpen.value = $event }}
                    show={modelMenuOpen.value}
                    trigger="click"
                    placement="top-start"
                    width={Math.min(340, viewportWidth.value - 32)}
                    showArrow={false}
                    style={{ padding: '20px', borderRadius: '16px', maxHeight: 'min(480px, 70dvh)', overflowY: 'auto' }}
                    slots={{ trigger: () => (<>
                      <button class="chat-model-trigger" aria-label="选择聊天模型" aria-expanded={modelMenuOpen.value}>
                        <span class="chat-model-label">{"当前模型"}</span>
                        <span class="chat-live-model">{activeModel.value || '选择模型'}</span>
                        <svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg>
                      </button>
                    </>) }}
                  >
                    <section class={classes("chat-model-menu model-workbench", { 'is-dark': ui.dark })}>
                      <div class="chat-panel-title">{"Chat 模型"}</div>
                      <p class="metric-note">{"仅用于当前会话"}</p>
                      <NSelect
                        aria-label="Chat 模型"
                        value={draftModel.value}
                        options={modelOptions.value}
                        filterable
                        clearable
                        placeholder="跟随默认 Chat"
                        disabled={!runtime.value || modelSaving.value}
                        onUpdateValue={$event => { draftModel.value = $event }}
                       />
                      <label class="context-label">
                        {"上下文窗口 · tokens "}
                        <NInputNumber
                          onUpdateValue={$event => { draftWindow.value = $event }}
                          value={draftWindow.value}
                          aria-label="上下文窗口"
                          min={16384}
                          max={2097152}
                          step={1024}
                          clearable
                          placeholder="未知 / 不额外限制"
                          disabled={!runtime.value || modelSaving.value}
                         />
                      </label>
                      <p class="metric-note">{"留空跟随默认设置；容量由你指定。"}</p>
                      <NButton
                        block
                        secondary
                        loading={modelSaving.value}
                        disabled={!activeId.value || !runtime.value || !modelDirty.value || sending.value || thinking.value}
                        onClick={applyModel}
                      >{"应用到本会话"}</NButton>
                      {(modelError.value) ? <p class="chat-error" role="alert">{modelError.value}</p> : null}
                      <RouterLink to="/models" class="chat-panel-link">{"管理模型服务 ↗"}</RouterLink>
                    </section>
                  </NPopover>
                </div>
                {(input.value.length > 3000) ? <span class="chat-count mono">
                  {input.value.length}
                  {" / 4000"}
                </span> : null}
                <button class="chat-send" aria-label="发送" disabled={!canSend.value} onClick={send}><svg viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
              </div>
            </div>
            {(sendError.value) ? <p class="chat-error" role="alert">{sendError.value}</p> : null}
            <div class="chat-composer-caption">{"云团也可能会出错，请核实重要信息。"}</div>
          </footer>
        </div>
      </section>
      <NDrawer
        onUpdateShow={$event => { panelOpen.value = $event }}
        show={panelOpen.value}
        width={Math.min(360, viewportWidth.value - 24)}
        placement="right"
        style={{ background: 'var(--yt-surface)' }}
      >
        <NDrawerContent
          title="会话信息"
          nativeScrollbar={false}
          bodyContentStyle={{ padding: '0 24px 24px' }}
          slots={{ header: () => (<>
            <div class="chat-panel-heading">
              {"会话信息"}
              <button class="chat-icon-button" aria-label="收起模型面板" onClick={$event => { panelOpen.value = false }}>{"×"}</button>
            </div>
          </>) }}
        >
          <aside class={classes("chat-panel", { 'is-dark': ui.dark })}>
            <section class="chat-panel-block">
              <div class="chat-panel-title">{"模型编排"}</div>
              {((['router', 'chat', 'agent']) ?? []).map((role) => (<div key={role} class="role-summary">
                <span class="role-pill">{({ router: 'Router', chat: 'Chat', agent: 'Agent' }[role])}</span>
                <span>
                  {role === 'chat' ? activeModel.value || '未配置' : binding(role)?.model || '未配置'}
                </span>
              </div>))}
              {reasoning.value && <p class="metric-note">Chat 思考强度 · {reasoning.value[0]}，由模型服务的角色配置决定。<RouterLink to="/models" class="chat-panel-link">查看配置</RouterLink></p>}
            </section>
            <section class="chat-panel-block">
              <div class="chat-panel-title">
                {"生成统计 "}
                <NButton text size="tiny" disabled={!activeId.value} onClick={$event => { loadRuntime(activeId.value) }}>{"刷新"}</NButton>
              </div>
              {(runtimeError.value) ? <p class="chat-error" role="alert">{runtimeError.value}</p> : null}
              <div class="token-speed mono">{speed(latestCall.value?.tokens_per_second)}</div>
              <p class="metric-note">{"最近一次 Chat · 完整请求平均速度，含首 token 等待"}</p>
              <dl class="chat-facts">
                <div>
                  <dt>{"输入 / 输出"}</dt>
                  <dd class="mono">
                    {count(latestCall.value?.prompt_tokens)}
                    {" / "}
                    {count(latestCall.value?.completion_tokens)}
                  </dd>
                </div>
                <div>
                  <dt>{"请求 / 排队"}</dt>
                  <dd class="mono">
                    {duration(latestCall.value?.elapsed_ms)}
                    {" / "}
                    {duration(latestCall.value?.queue_ms)}
                  </dd>
                </div>
                <div>
                  <dt>{"本轮窗口占用"}</dt>
                  <dd class="mono">
                    {count(latestCall.value?.prompt_tokens)}
                    {" / "}
                    {count(latestCall.value?.context_window)}
                  </dd>
                </div>
              </dl>
              <div
                class="context-meter"
                role="progressbar"
                aria-label="上下文窗口占用"
                aria-valuenow={contextPercent.value ?? undefined}
                aria-valuemin={0}
                aria-valuemax={100}
              ><span class={classes({ 'is-high': (contextPercent.value ?? 0) >= 85 })} style={{ width: `${contextPercent.value || 0}%` }} /></div>
              <p class="metric-note">
                {latestCall.value?.context_window ? '按该次请求返回的输入 token 计算；不等于完整聊天历史。' : '窗口容量未设置，暂不计算占用比例。'}
                {" 未返回用量时显示 —。"}
              </p>
              <p class="metric-note">
                {"宿主上下文预算 "}
                {runtime.value?.context_budget_chars?.toLocaleString() || '—'}
                {" 字符，与模型 token 容量不同。"}
              </p>
            </section>
            <section class="chat-panel-block">
              <div class="chat-panel-title">{"当前会话"}</div>
              <dl class="chat-facts">
                <div>
                  <dt>{"会话 ID"}</dt>
                  <dd class="mono">{activeId.value || '—'}</dd>
                </div>
                <div>
                  <dt>{"接入平台"}</dt>
                  <dd class="mono">{status.value?.platform || '—'}</dd>
                </div>
                <div>
                  <dt>{"运行状态"}</dt>
                  <dd class="mono">{status.value?.state || '—'}</dd>
                </div>
                <div>
                  <dt>{"模型"}</dt>
                  <dd>{modelNotReady.value ? '未就绪' : '就绪'}</dd>
                </div>
                <div>
                  <dt>{"消息数"}</dt>
                  <dd class="mono">{activeSession.value?.message_count ?? messages.value.length}</dd>
                </div>
              </dl>
            </section>
            <section class="chat-panel-block">
              <div class="chat-panel-title">{"Router 追踪"}</div>
              {(decisions.value.length) ? <Fragment>
                {((decisions.value) ?? []).map((decision, index) => (<div key={index} class="chat-decision">
                  <span class="chat-decision-action" style={{ background: actionColor(decision.action) }} />
                  <span class="chat-decision-text">
                    {decision.action || '未知动作'}
                    {" · "}
                    {decision.reason || '无理由'}
                  </span>
                  {(decision.elapsed_ms != null) ? <span class="mono chat-decision-time">
                    {decision.elapsed_ms}
                    {"ms"}
                  </span> : null}
                </div>))}
              </Fragment> : <EmptyState title="暂无决策记录" />}
              <RouterLink to="/trace" class="chat-panel-link">{"查看全部记录"}</RouterLink>
            </section>
            {(failures.value.length) ? <section class="chat-panel-block">
              <div class="chat-panel-title">{"运行失败"}</div>
              {((failures.value) ?? []).map((failure, index) => (<div key={index} class="chat-decision">
                <span class="chat-decision-action" style="background: var(--yt-danger)" />
                <span class="chat-decision-text">
                  {failure.stage || '未知阶段'}
                  {" · "}
                  {failure.code || '未知错误'}
                </span>
              </div>))}
            </section> : null}
            <section class="chat-panel-block">
              <div class="chat-panel-title">{"记忆与关系"}</div>
              <RouterLink to="/memories" class="chat-panel-link">{"记忆库"}</RouterLink>
              <RouterLink to="/relations" class="chat-panel-link">{"关系图谱"}</RouterLink>
            </section>
          </aside>
        </NDrawerContent>
      </NDrawer>
    </div>
  )
})
