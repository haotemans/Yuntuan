<template>
  <div class="chat-layout">
    <!-- 会话列表列 -->
    <aside class="chat-sessions" :class="{ 'is-open': listOpen }">
      <div class="chat-sessions-head">
        <span class="chat-sessions-title">会话</span>
        <n-button size="tiny" secondary :loading="creating" @click="createSession">新建会话</n-button>
      </div>
      <n-input v-model:value="search" size="small" clearable placeholder="搜索会话"
               :input-props="{ 'aria-label': '搜索会话' }" />
      <div class="chat-sessions-list">
        <template v-if="sessionsLoading">
          <yt-skeleton v-for="i in 4" :key="i" :height="52" :radius="10" />
        </template>
        <template v-else-if="filteredSessions.length">
          <button v-for="session in filteredSessions" :key="session.chat_id" type="button"
                  class="chat-session" :class="{ active: session.chat_id === activeId }"
                  @click="selectSession(session.chat_id)">
            <span class="chat-session-title">{{ sessionTitle(session) }}</span>
            <span class="chat-session-preview">{{ session.preview || '暂无消息' }}</span>
            <span class="chat-session-foot">
              <span class="mono">{{ session.message_count ?? 0 }} 条</span>
              <span class="mono">{{ fmtAgo(session.last_ts || session.updated_at) }}</span>
            </span>
          </button>
        </template>
        <empty-state v-else :title="search ? '没有匹配的会话' : '暂无会话'" />
      </div>
    </aside>

    <!-- 对话区 -->
    <section class="chat-main">
      <header class="chat-head">
        <n-button v-if="compact" quaternary size="small" aria-label="切换会话列表" @click="listOpen = !listOpen">
          <yt-icon name="chat" :size="18" />
        </n-button>
        <div class="chat-head-title">
          <span class="chat-title">{{ activeSession ? sessionTitle(activeSession) : '聊天' }}</span>
          <span v-if="activeSession" class="chat-sub mono">{{ activeSession.chat_id }}</span>
        </div>
        <span class="chat-head-spacer" />
        <n-button quaternary size="small" aria-label="切换上下文面板" @click="panelOpen = !panelOpen">
          <yt-icon name="dashboard" :size="18" />
        </n-button>
      </header>

      <n-alert v-if="modelNotReady" type="warning" :bordered="false" class="chat-alert">
        模型尚未就绪，机器人暂时无法回复。{{ status?.detail || '' }}
      </n-alert>
      <n-alert v-if="messagesError" type="error" :bordered="false" class="chat-alert">{{ messagesError }}</n-alert>

      <div ref="streamEl" class="chat-stream">
        <template v-if="!activeId">
          <div class="chat-welcome">
            <img :src="mascot" class="chat-welcome-logo" alt="云团" />
            <div class="chat-welcome-title">开始和云团对话</div>
            <div class="chat-welcome-hint">新建一个会话，或从左侧选择已有会话继续聊天。</div>
            <n-button size="small" secondary :loading="creating" @click="createSession">新建会话</n-button>
          </div>
        </template>
        <template v-else-if="messagesLoading">
          <yt-skeleton v-for="i in 3" :key="i" :height="44" :radius="12" />
        </template>
        <template v-else-if="messages.length">
          <div v-for="message in messages" :key="message.msg_id" class="chat-row"
               :class="message.sender === 'bot' ? 'is-bot' : 'is-user'">
            <img v-if="message.sender === 'bot'" :src="mascot" class="chat-avatar" alt="" />
            <div class="chat-bubble">
              <div class="chat-text">{{ message.text }}</div>
              <div v-if="(message.images || []).length" class="chat-images">
                <img v-for="url in message.images" :key="url" :src="mediaSrc(url)"
                     class="chat-image" alt="聊天图片" loading="lazy" />
              </div>
              <div class="chat-meta">
                <span v-if="message.has_image && !(message.images || []).length" class="chat-chip">图片</span>
                <span class="mono">{{ fmtClock(message.ts) }}</span>
                <span v-if="stateLabel(message)" class="chat-state" :class="message.state">{{ stateLabel(message) }}</span>
              </div>
            </div>
          </div>
          <div v-if="thinking" class="chat-row is-bot">
            <img :src="mascot" class="chat-avatar" alt="" />
            <div class="chat-bubble is-thinking">思考中…</div>
          </div>
        </template>
        <empty-state v-else title="还没有消息" hint="发送第一条消息，云团会在这里回复。" />
      </div>

      <footer class="chat-composer">
        <textarea v-model="input" class="chat-input" rows="3" maxlength="4000"
                  :disabled="!activeId || sending"
                  placeholder="输入消息，Enter 发送，Shift + Enter 换行"
                  aria-label="消息输入框" @keydown="onKeydown" />
        <div class="chat-composer-foot">
          <span class="mono chat-count">{{ input.length }} / 4000</span>
          <span v-if="sendError" class="chat-error">{{ sendError }}</span>
          <span class="chat-head-spacer" />
          <n-button type="primary" size="small" :loading="sending" :disabled="!canSend" @click="send">发送</n-button>
        </div>
      </footer>
    </section>

    <!-- 上下文 / 信息面板 -->
    <aside v-if="panelOpen" class="chat-panel">
      <section class="chat-panel-block">
        <div class="chat-panel-title">当前会话</div>
        <dl class="chat-facts">
          <div>
            <dt>会话 ID</dt>
            <dd class="mono">{{ activeId || '—' }}</dd>
          </div>
          <div>
            <dt>接入平台</dt>
            <dd class="mono">{{ status?.platform || '—' }}</dd>
          </div>
          <div>
            <dt>运行状态</dt>
            <dd class="mono">{{ status?.state || '—' }}</dd>
          </div>
          <div>
            <dt>模型</dt>
            <dd>{{ modelNotReady ? '未就绪' : '就绪' }}</dd>
          </div>
          <div>
            <dt>消息数</dt>
            <dd class="mono">{{ activeSession?.message_count ?? messages.length }}</dd>
          </div>
        </dl>
      </section>

      <section class="chat-panel-block">
        <div class="chat-panel-title">决策追踪摘要</div>
        <template v-if="decisions.length">
          <div v-for="(decision, index) in decisions" :key="index" class="chat-decision">
            <span class="chat-decision-action" :style="{ background: actionColor(decision.action) }" />
            <span class="chat-decision-text">{{ decision.action || '未知动作' }} · {{ decision.reason || '无理由' }}</span>
            <span v-if="decision.elapsed_ms != null" class="mono chat-decision-time">{{ decision.elapsed_ms }}ms</span>
          </div>
        </template>
        <empty-state v-else title="暂无决策记录" />
        <router-link to="/trace" class="chat-panel-link">查看全部记录</router-link>
      </section>

      <section v-if="failures.length" class="chat-panel-block">
        <div class="chat-panel-title">运行失败</div>
        <div v-for="(failure, index) in failures" :key="index" class="chat-decision">
          <span class="chat-decision-action" style="background: var(--yt-danger)" />
          <span class="chat-decision-text">{{ failure.stage || '未知阶段' }} · {{ failure.code || '未知错误' }}</span>
        </div>
      </section>

      <section class="chat-panel-block">
        <div class="chat-panel-title">记忆与关系</div>
        <router-link to="/memories" class="chat-panel-link">记忆库</router-link>
        <router-link to="/relations" class="chat-panel-link">关系图谱</router-link>
      </section>
    </aside>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { api, TOKEN_KEY } from '../api'
import { subscribeWs } from '../ws'
import { actionColor, fmtAgo } from '../fmt'
import YtIcon from '../components/YtIcon.vue'
import YtSkeleton from '../components/YtSkeleton.vue'
import EmptyState from '../components/EmptyState.vue'
import mascot from '../assets/mascot.png'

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
const panelOpen = ref(true)
const listOpen = ref(false)
const compact = ref(window.innerWidth < 900)
const streamEl = ref(null)

const filteredSessions = computed(() => {
  const term = search.value.trim().toLowerCase()
  const rows = [...sessions.value].sort((a, b) => (b.last_ts || b.updated_at || 0) - (a.last_ts || a.updated_at || 0))
  if (!term) return rows
  return rows.filter((session) => `${session.title || ''} ${session.preview || ''} ${session.chat_id || ''}`.toLowerCase().includes(term))
})

const activeSession = computed(() => sessions.value.find((session) => session.chat_id === activeId.value) || null)
const modelNotReady = computed(() => status.value?.model_ready === false)
const thinking = computed(() => messages.value.some((message) => message.sender === 'user' && ['pending', 'deciding', 'executing'].includes(message.state)))
const canSend = computed(() => !!activeId.value && !sending.value && input.value.trim().length > 0 && input.value.length <= MAX_TEXT)

function sessionTitle(session) {
  return session.title?.trim() || '未命名会话'
}

function fmtClock(ts) {
  return ts ? new Date(ts * 1000).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
}

const STATE_LABELS = { pending: '思考中', deciding: '思考中', executing: '思考中', failed: '发送失败', uncertain: '结果待核实' }

// 媒体接口同时接受 Bearer 头与 token 查询参数；<img> 只能走查询参数。
function mediaSrc(url) {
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
  listOpen.value = false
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
    if (chatId === activeId.value) await fetchIncremental(REFRESH_OVERLAP)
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

function onResize() {
  compact.value = window.innerWidth < 900
  if (!compact.value) listOpen.value = false
}

let stopWs = null
let statusTimer = null
onMounted(async () => {
  window.addEventListener('resize', onResize)
  stopWs = subscribeWs(onEvent)
  statusTimer = setInterval(() => { if (!document.hidden) void loadStatus() }, 30000)
  await Promise.all([loadStatus(), loadSessions()])
  const first = filteredSessions.value[0]
  if (first) await selectSession(first.chat_id)
})
onUnmounted(() => {
  window.removeEventListener('resize', onResize)
  if (stopWs) stopWs()
  clearInterval(statusTimer)
})
</script>

<style scoped>
.chat-layout {
  position: relative;
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--yt-bg);
}

.chat-sessions {
  width: 260px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 12px;
  background: var(--yt-surface);
  border-right: 1px solid var(--yt-card-border);
  min-height: 0;
}

.chat-sessions-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.chat-sessions-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--yt-ink-1);
}

.chat-sessions-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 2px;
}

.chat-session {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--yt-ink-2);
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.chat-session:hover {
  background: var(--yt-hover-bg);
  border-color: var(--yt-card-border);
}

.chat-session.active {
  background: var(--yt-active-bg);
  border-color: var(--yt-primary);
}

.chat-session-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--yt-ink-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-session-preview {
  font-size: 12px;
  color: var(--yt-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-session-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--yt-ink-3);
}

.chat-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.chat-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--yt-card-border);
  background: var(--yt-surface);
}

.chat-head-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chat-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--yt-ink-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-sub {
  font-size: 11.5px;
  color: var(--yt-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-head-spacer {
  flex: 1;
}

.chat-alert {
  margin: 12px 16px 0;
  border-radius: 10px;
}

.chat-stream {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.chat-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.chat-row.is-user {
  justify-content: flex-end;
}

.chat-avatar {
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 8px;
  object-fit: cover;
  background: var(--yt-soft-bg);
  border: 1px solid var(--yt-card-border);
}

.chat-bubble {
  max-width: min(680px, 76%);
  padding: 10px 14px;
  border-radius: 12px;
  border: 1px solid var(--yt-card-border);
  background: var(--yt-surface);
  box-shadow: var(--yt-card-shadow);
}

.chat-row.is-user .chat-bubble {
  border-color: var(--yt-primary);
  background: var(--yt-active-bg);
}

.chat-bubble.is-thinking {
  color: var(--yt-ink-3);
  font-size: 13px;
}

.chat-text {
  font-size: 14px;
  line-height: 1.6;
  color: var(--yt-ink-1);
  white-space: pre-wrap;
  word-break: break-word;
}

.chat-images {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chat-image {
  max-width: min(260px, 100%);
  max-height: 320px;
  border-radius: 12px;
  border: 1px solid var(--yt-card-border);
  background: var(--yt-soft-bg);
  object-fit: contain;
}

.chat-meta {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  font-size: 11.5px;
  color: var(--yt-ink-3);
}

.chat-chip {
  padding: 1px 6px;
  border-radius: 5px;
  border: 1px solid var(--yt-card-border);
  background: var(--yt-soft-bg);
  font-size: 11px;
}

.chat-state {
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  background: var(--yt-soft-bg);
  color: var(--yt-ink-2);
}

.chat-state.pending,
.chat-state.deciding,
.chat-state.executing {
  background: var(--yt-active-bg);
  color: var(--yt-primary);
}

.chat-state.failed {
  background: var(--yt-danger-soft);
  color: var(--yt-danger);
}

.chat-state.uncertain {
  background: var(--yt-warning-soft);
  color: var(--yt-warning);
}

.chat-welcome {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 40px 16px;
  text-align: center;
}

.chat-welcome-logo {
  width: 56px;
  height: 56px;
  border-radius: 14px;
  object-fit: cover;
  background: var(--yt-soft-bg);
  border: 1px solid var(--yt-card-border);
}

.chat-welcome-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--yt-ink-1);
}

.chat-welcome-hint {
  font-size: 12.5px;
  color: var(--yt-ink-3);
  max-width: 320px;
}

.chat-composer {
  flex: none;
  padding: 12px 16px 14px;
  border-top: 1px solid var(--yt-card-border);
  background: var(--yt-surface);
}

.chat-input {
  width: 100%;
  resize: none;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--yt-card-border);
  background: var(--yt-bg);
  color: var(--yt-ink-1);
  font-size: 14px;
  line-height: 1.55;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.chat-input:focus {
  border-color: var(--yt-primary);
  box-shadow: 0 0 0 3px var(--yt-ring);
}

.chat-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.chat-composer-foot {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-count {
  font-size: 11.5px;
  color: var(--yt-ink-3);
}

.chat-error {
  font-size: 12px;
  color: var(--yt-danger);
}

.chat-panel {
  width: 300px;
  flex: none;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 14px;
  background: var(--yt-surface);
  border-left: 1px solid var(--yt-card-border);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.chat-panel-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-panel-title {
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--yt-ink-3);
}

.chat-facts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
}

.chat-facts dt {
  font-size: 11.5px;
  color: var(--yt-ink-3);
}

.chat-facts dd {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--yt-ink-1);
  overflow-wrap: anywhere;
}

.chat-decision {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--yt-card-border);
  border-radius: 8px;
  background: var(--yt-bg);
}

.chat-decision-action {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
}

.chat-decision-text {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  color: var(--yt-ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-decision-time {
  font-size: 11px;
  color: var(--yt-ink-3);
}

.chat-panel-link {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--yt-primary);
  text-decoration: none;
}

.chat-panel-link:hover {
  text-decoration: underline;
}

@media (max-width: 899px) {
  .chat-sessions {
    position: absolute;
    z-index: 5;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(280px, 84%);
    box-shadow: var(--yt-card-shadow-hover);
    display: none;
  }

  .chat-sessions.is-open {
    display: flex;
  }

  .chat-panel {
    display: none;
  }

  .chat-bubble {
    max-width: 86%;
  }
}
</style>
