import { batch, computed, signal } from '@preact/signals-core'
import { api, TOKEN_KEY } from '../api'
import { subscribeWs } from '../ws'

const MAX_TEXT = 4000

function imagePayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = reader.onabort = () => reject(Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}
const KEEP_MESSAGES = 300
const PAGE_SIZE = 200
const isWebChat = id => typeof id === 'string' && id.startsWith('web-chat_private_')
const inFlight = row => row.sender === 'user' && ['pending', 'deciding', 'executing'].includes(row.state)
function stateLabel(message) {
  if (message.sender !== 'user') return ''
  if (inFlight(message)) return '思考中'
  return ({ failed: '发送失败', uncertain: '结果待核实' })[message.state] || ''
}
const sessionTitle = session => session?.title?.trim() || '未命名会话'
const clock = new Intl.DateTimeFormat('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
const fmtClock = ts => ts ? clock.format(ts * 1000) : '—'
const speed = value => Number.isFinite(value) ? `${value.toFixed(1)} t/s` : '— t/s'
const count = value => Number.isFinite(value) ? value.toLocaleString() : '—'
const duration = value => Number.isFinite(value) ? `${(value / 1000).toFixed(2)}s` : '—'
const encodeModel = (provider, model) => JSON.stringify([provider, model])
const asArray = value => Array.isArray(value) ? value : []

function mediaSrc(url) {
  // Only same-origin chat media accepts a token instead of a Bearer header.
  if (typeof url !== 'string' || !/^\/api\/chat\/media\/\d+$/.test(url)) return url
  const token = localStorage.getItem(TOKEN_KEY)
  return token ? `${url}?token=${encodeURIComponent(token)}` : url
}

// Keep object identity for unchanged overlap rows. In particular a playing
// video must not be rebuilt because a neighbouring message changed state.
function sameJson(a, b) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  for (const k in a) if (!Object.hasOwn(b, k) || !sameJson(a[k], b[k])) return false
  for (const k in b) if (!Object.hasOwn(a, k)) return false
  return true
}

function mergeMessages(previous, rows) {
  if (!rows.length) return previous
  // The usual response is a sorted suffix plus new messages. Compare
  // directly and copy only on a receipt change or append. Use the indexed
  // merge below for backfilled, unordered or duplicate IDs.
  if (previous.length && rows[0]?.msg_id >= previous[0].msg_id) {
    let i = previous.length
    while (i && previous[i - 1].msg_id >= rows[0].msg_id) i--
    let out = previous, last = -Infinity, sorted = true
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.msg_id) || row.msg_id <= last) { sorted = false; break }
      last = row.msg_id
      while (i < previous.length && previous[i].msg_id < last) i++
      const old = previous[i]
      if (old && old.msg_id !== last) { sorted = false; break }
      if (old) i++
      if (sameJson(old, row)) continue
      if (out === previous) out = previous.slice()
      if (old) out[i - 1] = { ...old, ...row }
      else out.push(row)
    }
    if (sorted) return out.length > KEEP_MESSAGES ? out.slice(-KEEP_MESSAGES) : out
  }
  const byId = new Map(previous.map(row => [row.msg_id, row]))
  let changed = false
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.msg_id)) continue
    const old = byId.get(row.msg_id)
    if (old && sameJson(old, row)) continue
    byId.set(row.msg_id, old ? { ...old, ...row } : row)
    changed = true
  }
  return changed ? [...byId.values()].sort((a, b) => a.msg_id - b.msg_id).slice(-KEEP_MESSAGES) : previous
}

export function createChatSession() {
  const sessions = signal([])
  const sessionsLoading = signal(true)
  const sessionsError = signal('')
  const creating = signal(false)
  const activeId = signal('')
  const messages = signal([])
  const lastId = signal(0)
  const messagesLoading = signal(true)
  const messagesError = signal('')
  const status = signal(null)
  const input = signal('')
  const attachment = signal(null)
  const sending = signal(false)
  const sendError = signal('')
  const decisions = signal([])
  const failures = signal([])
  const panelOpen = signal(false)
  const modelMenuOpen = signal(false)
  const runtime = signal(null)
  const runtimeError = signal('')
  const draftModel = signal(null)
  const draftWindow = signal(null)
  const modelSaving = signal(false)
  const modelError = signal('')
  const binding = role => runtime.value?.bindings?.find(b => b.role === role)
  const reasoning = computed(() => {
    const chat = binding('chat')
    if (!chat?.model || !('reasoning_effort' in chat)) return null
    return ({ low: ['低', 1], medium: ['中', 2], high: ['高', 3] })[chat.reasoning_effort] || ['默认', 0]
  })
  const selectionKey = computed(() => {
    const selected = runtime.value?.selection
    return selected ? encodeModel(selected.provider, selected.model) : null
  })
  const modelDirty = computed(() => draftModel.value !== selectionKey.value || draftWindow.value !== (runtime.value?.selection?.context_window ?? null))
  const modelOptions = computed(() => asArray(runtime.value?.models).map(m => ({
    value: encodeModel(m.provider, m.model), label: `${m.model} · ${m.provider}`,
  })))
  const activeModel = computed(() => runtime.value?.selection?.model || binding('chat')?.model || '')
  const latestCall = computed(() => runtime.value?.calls?.find(c => c.role === 'chat') || null)
  const contextPercent = computed(() => {
    const call = latestCall.value
    return call?.context_window && call.prompt_tokens != null ? Math.min(100, Math.round(call.prompt_tokens / call.context_window * 100)) : null
  })
  const activeSession = computed(() => sessions.value.find(row => row.chat_id === activeId.value) || null)
  const modelNotReady = computed(() => status.value?.model_ready === false)
  const thinking = computed(() => messages.value.some(inFlight))
  const canSend = computed(() => !!activeId.value && !sending.value && !modelSaving.value && !modelDirty.value &&
    (!!attachment.value || input.value.trim().length > 0) && input.value.length <= MAX_TEXT)

  // Reads belong to a selection, writes to a chat id. A late response from
  // the first A in A → B → A cannot replace the second A's messages.
  const lifetime = new AbortController()
  const drafts = new Map()
  const pendingSends = new Set()
  const pendingModels = new Set()
  let current, runtimeRequest, listRequest
  let listAgain = false
  let statusPending = false
  let stopWs, statusTimer, refreshTimer
  let activeEvents = 0

  async function loadRuntime(chatId, reset = false) {
    if (!chatId || activeId.value !== chatId || lifetime.signal.aborted) return
    runtimeRequest?.abort()
    const request = runtimeRequest = new AbortController()
    try {
      const { data } = await api.get('/chat/runtime', { params: { chat_id: chatId }, signal: request.signal })
      if (request.signal.aborted) return
      const keepDraft = !reset && (modelDirty.value || current.restoreSelection)
      current.restoreSelection = false
      batch(() => {
        if (!sameJson(runtime.peek(), data)) runtime.value = data
        runtimeError.value = ''
        if (!keepDraft) {
          draftModel.value = selectionKey.value
          draftWindow.value = data?.selection?.context_window ?? null
        }
      })
    } catch (error) {
      if (!request.signal.aborted) runtimeError.value = error.response?.data?.error || '运行数据暂不可用'
    } finally {
      if (runtimeRequest === request) runtimeRequest = undefined
    }
  }

  async function applyModel() {
    const chatId = activeId.value
    if (!chatId || !runtime.value || !modelDirty.value || modelSaving.value || sending.value || thinking.value) return
    const size = draftWindow.value
    if (size != null && (!Number.isSafeInteger(size) || size < 16384 || size > 2097152)) {
      modelError.value = '请输入 16384 至 2097152 之间的整数'
      return
    }
    pendingModels.add(chatId)
    modelSaving.value = true
    modelError.value = ''
    try {
      let chosen = draftModel.value ? JSON.parse(draftModel.value) : null
      if (!chosen && draftWindow.value != null) {
        const fallback = binding('chat')
        if (!fallback?.model) throw new Error('请先选择 Chat 模型')
        chosen = [fallback.provider, fallback.model]
      }
      const selection = chosen ? { provider: chosen[0], model: chosen[1], context_window: draftWindow.value } : null
      await api.put('/chat/model', { chat_id: chatId, selection }, { signal: lifetime.signal })
      if (lifetime.signal.aborted) return
      const draft = drafts.get(chatId)
      if (draft) delete draft.selection
      if (activeId.value !== chatId) return
      batch(() => {
        runtime.value = { ...runtime.value, selection }
        draftModel.value = selectionKey.value
        draftWindow.value = selection?.context_window ?? null
        modelMenuOpen.value = false
      })
      await loadRuntime(chatId, true)
    } catch (error) {
      if (!lifetime.signal.aborted && activeId.value === chatId) modelError.value = error.response?.data?.error || error.message || '模型设置保存失败'
    } finally {
      pendingModels.delete(chatId)
      if (activeId.value === chatId) modelSaving.value = false
    }
  }

  async function loadStatus() {
    if (statusPending) return
    statusPending = true
    try {
      const { data } = await api.get('/chat/status', { signal: lifetime.signal })
      if (!lifetime.signal.aborted) status.value = data || null
    } catch {
      if (!lifetime.signal.aborted) status.value = null
    } finally {
      statusPending = false
    }
  }

  async function loadSessions() {
    if (lifetime.signal.aborted) return
    if (listRequest && !listRequest.signal.aborted) {
      listAgain = true
      return
    }
    listAgain = false
    const request = listRequest = new AbortController()
    try {
      const { data } = await api.get('/chat/sessions', { signal: request.signal })
      if (request.signal.aborted) return
      const timestamp = row => row.last_ts || row.updated_at || row.created_at || 0
      const rows = asArray(data?.sessions).filter(row => isWebChat(row?.chat_id)).sort((a, b) => timestamp(b) - timestamp(a))
      batch(() => {
        if (!sameJson(sessions.peek(), rows)) sessions.value = rows
        sessionsError.value = ''
        if (!activeId.value && rows.length && !creating.value) selectSession(rows[0].chat_id)
      })
    } catch (error) {
      if (!request.signal.aborted) sessionsError.value = error.response?.data?.error || '会话列表读取失败'
    } finally {
      if (request === listRequest) {
        listRequest = undefined
        sessionsLoading.value = false
        if (!activeId.value) messagesLoading.value = false
        if (listAgain) void loadSessions()
      }
    }
  }

  async function loadDecisions(selection) {
    try {
      const { data } = await api.get('/events', { params: { chat_id: selection.id, limit: 50 }, signal: selection.signal })
      if (selection.signal.aborted) return
      const history = asArray(data?.events).filter(row => (row.payload || row).chat_id === selection.id)
      // A live event may have arrived while the history request was pending.
      function append(target, kind, limit) {
        // History may have delivery timing unavailable on the live event.
        const eventKey = row => {
          const { timing, ...event } = row
          return JSON.stringify(event)
        }
        const seen = new Set(target.value.map(eventKey))
        const older = history.filter(row => row.kind === kind).map(row => row.payload || row)
          .filter(row => !seen.has(eventKey(row)))
        target.value = target.value.concat(older).slice(0, limit)
      }
      append(decisions, 'DecisionMade', 8)
      append(failures, 'RuntimeFailure', 5)
    } catch { /* Conversation remains usable without trace data. */ }
  }

  async function readMessages(selection, overlap = false) {
    if (!selection || selection.signal.aborted) return
    if (selection.reading) {
      selection.again = true
      return
    }
    selection.reading = true
    try {
      // IDs are shared across conversations. Replay recent rows by their
      // actual cursor, including older in-flight messages whose state may change.
      let cursor = lastId.value
      if (overlap && messages.value.length) {
        const recent = messages.value[Math.max(0, messages.value.length - 50)]
        const pending = messages.value.find(inFlight)
        cursor = Math.max(0, Math.min(recent.msg_id, pending?.msg_id ?? Infinity) - 1)
      }
      let next = messages.value
      do {
        const { data } = await api.get('/chat/messages', {
          params: { chat_id: selection.id, after_id: cursor, limit: PAGE_SIZE }, signal: selection.signal,
        })
        if (selection.signal.aborted) return
        const rows = asArray(data?.messages)
        next = mergeMessages(next, rows)
        if (!data?.has_more) break
        const end = rows.at(-1)?.msg_id
        if (!Number.isSafeInteger(end) || end <= cursor) throw new Error('无效的消息分页')
        cursor = end
      } while (!selection.signal.aborted)
      batch(() => {
        messages.value = next
        lastId.value = next.at(-1)?.msg_id || 0
        messagesError.value = ''
        messagesLoading.value = false
      })
    } catch (error) {
      if (!selection.signal.aborted) {
        messagesError.value = error.response?.data?.error || '消息读取失败'
        messagesLoading.value = false
      }
    } finally {
      selection.reading = false
      if (selection.again && !selection.signal.aborted) {
        selection.again = false
        void readMessages(selection, true)
      }
    }
  }

  function selectSession(id) {
    if (!isWebChat(id) || lifetime.signal.aborted) return
    if (activeId.value === id) {
      if (messagesError.value) void readMessages(current, true)
      return
    }
    if (activeId.value) {
      const draft = { text: input.value, image: attachment.value }
      if (modelDirty.value || current.restoreSelection) draft.selection = [draftModel.value, draftWindow.value]
      if (draft.text || draft.image || draft.selection) drafts.set(activeId.value, draft)
      else drafts.delete(activeId.value)
    }
    current?.controller.abort()
    const controller = new AbortController()
    const draft = drafts.get(id)
    current = { id, controller, signal: controller.signal, restoreSelection: !!draft?.selection }
    activeEvents = 0
    batch(() => {
      activeId.value = id
      input.value = draft?.text || ''
      attachment.value = draft?.image || null
      sendError.value = ''
      sending.value = pendingSends.has(id)
      runtime.value = null
      runtimeError.value = ''
      modelError.value = ''
      modelSaving.value = pendingModels.has(id)
      draftModel.value = draft?.selection?.[0] ?? null
      draftWindow.value = draft?.selection?.[1] ?? null
      modelMenuOpen.value = false
      panelOpen.value = false
      decisions.value = []
      failures.value = []
      messages.value = []
      lastId.value = 0
      messagesError.value = ''
      messagesLoading.value = true
    })
    void loadRuntime(id)
    void readMessages(current)
    void loadDecisions(current)
  }

  async function createSession() {
    if (creating.value || lifetime.signal.aborted) return
    const origin = current
    creating.value = true
    try {
      const { data } = await api.post('/chat/sessions', {}, { signal: lifetime.signal })
      if (lifetime.signal.aborted) return
      if (!isWebChat(data?.chat_id)) throw new Error('创建网页会话失败')
      listRequest?.abort()
      batch(() => {
        sessions.value = [data, ...sessions.value.filter(row => row.chat_id !== data.chat_id)]
        sessionsLoading.value = false
        sessionsError.value = ''
        if (current === origin) selectSession(data.chat_id)
      })
      void loadSessions()
    } catch (error) {
      if (!lifetime.signal.aborted) messagesError.value = error.response?.data?.error || '新建会话失败'
    } finally {
      creating.value = false
    }
  }

  async function send() {
    if (!canSend.value || lifetime.signal.aborted) return
    const chatId = activeId.value
    const draft = input.value
    const files = attachment.value
    pendingSends.add(chatId)
    sending.value = true
    sendError.value = ''
    try {
      const body = { chat_id: chatId, text: draft.trim() }
      if (files?.length === 1) body.image_base64 = await imagePayload(files[0])
      else if (files?.length) body.images_base64 = await Promise.all(files.map(imagePayload))
      if (lifetime.signal.aborted) return
      await api.post('/chat/send', body, { signal: lifetime.signal })
      if (lifetime.signal.aborted) return
      const saved = drafts.get(chatId)
      if (saved?.text === draft) saved.text = ''
      if (files && saved?.image === files) saved.image = null
      if (activeId.value === chatId) {
        if (input.value === draft) input.value = ''
        if (attachment.value === files) attachment.value = null
        void readMessages(current)
      }
      void loadSessions()
    } catch (error) {
      if (!lifetime.signal.aborted && activeId.value === chatId) sendError.value = error.response?.data?.error || '发送失败'
    } finally {
      pendingSends.delete(chatId)
      if (activeId.value === chatId) sending.value = false
    }
  }

  function onEvent(event) {
    const payload = event?.payload || event
    const id = payload?.chat_id
    if (!isWebChat(id) || lifetime.signal.aborted) return
    if (id === activeId.value) {
      if (event.kind === 'DecisionMade') decisions.value = [payload, ...decisions.value].slice(0, 8)
      if (event.kind === 'RuntimeFailure') failures.value = [payload, ...failures.value].slice(0, 5)
      // The first event reads immediately. A burst gets at most one extra
      // read per window and one runtime/list refresh, even across chat ids.
      activeEvents++
      if (activeEvents === 1) void readMessages(current, true)
    }
    if (refreshTimer) return
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      if (activeEvents) {
        if (activeEvents > 1) void readMessages(current, true)
        activeEvents = 0
        if (!modelSaving.value && !runtimeRequest) void loadRuntime(activeId.value)
      }
      void loadSessions()
    }, 60)
  }

  function start() {
    stopWs = subscribeWs(onEvent)
    void loadStatus()
    void loadSessions()
    statusTimer = setInterval(() => {
      if (document.hidden) return
      void loadStatus()
      if (!runtimeRequest && !modelSaving.value) void loadRuntime(activeId.value)
    }, 5000)
  }

  function dispose() {
    lifetime.abort()
    current?.controller.abort()
    runtimeRequest?.abort()
    listRequest?.abort()
    stopWs?.()
    clearInterval(statusTimer)
    clearTimeout(refreshTimer)
    drafts.clear()
    attachment.value = null
  }

  return {
    start, dispose, sessions, sessionsLoading, sessionsError, creating, activeId, activeSession,
    messages, lastId, messagesLoading, messagesError, status, modelNotReady, input, attachment, sending, sendError, thinking,
    decisions, failures, panelOpen, modelMenuOpen, runtime, runtimeError, draftModel, draftWindow, modelSaving,
    modelError, modelDirty, modelOptions, activeModel, reasoning, latestCall, contextPercent, binding,
    canSend, send, selectSession, createSession, loadSessions, loadRuntime, applyModel, sessionTitle, fmtClock,
    speed, count, duration, encodeModel, mediaSrc, stateLabel, MAX_TEXT,
  }
}
