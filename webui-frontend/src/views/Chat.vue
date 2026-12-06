<template>
  <div class="chat-layout" :class="{ 'is-dark': ui.dark }">
    <button v-if="compact && listOpen" class="chat-backdrop" tabindex="-1" aria-label="关闭会话列表" @click="closeSidebar()" />
    <aside v-show="compact ? listOpen : !sidebarHidden" ref="sidebarEl" class="chat-sessions"
           :class="{ 'is-open': listOpen }" :role="compact ? 'dialog' : undefined"
           :aria-modal="compact && listOpen ? true : undefined" aria-label="会话列表" @keydown="sidebarKeydown">
      <div class="chat-sessions-head">
        <router-link to="/chat" class="chat-brand"><img :src="mascot" alt="" /><span>云团</span></router-link>
        <button class="chat-icon-button" aria-label="收起会话列表" @click="closeSidebar()">
          <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>
        </button>
      </div>
      <button class="chat-new" :disabled="creating" @click="createSession">
        <svg viewBox="0 0 24 24"><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 3l5 5M10 14l1-5 7-7 5 5-7 7-6 1Z" /></svg>
        {{ creating ? '正在创建…' : '新建会话' }}
      </button>
      <label class="chat-search">
        <svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
        <input v-model="search" type="search" placeholder="搜索会话" aria-label="搜索会话" />
      </label>
      <div class="chat-history-label">最近对话</div>
      <div class="chat-sessions-list">
        <template v-if="sessionsLoading">
          <yt-skeleton v-for="i in 4" :key="i" :height="38" :radius="8" />
        </template>
        <template v-else-if="filteredSessions.length">
          <button v-for="session in filteredSessions" :key="session.chat_id" type="button"
                  class="chat-session" :class="{ active: session.chat_id === activeId }"
                  :aria-current="session.chat_id === activeId ? 'true' : undefined"
                  :title="session.preview || sessionTitle(session)" @click="selectSession(session.chat_id)">
            <span class="chat-session-title">{{ sessionTitle(session) }}</span>
          </button>
        </template>
        <empty-state v-else :title="search ? '没有匹配的会话' : '暂无会话'" />
      </div>
      <div class="chat-sidebar-foot">
        <router-link to="/dashboard" class="chat-management"><yt-icon name="tune" :size="18" /><span>管理控制台</span><span class="chat-link-arrow">↗</span></router-link>
        <div class="chat-account"><span class="chat-account-avatar">管</span><div><strong>管理员</strong><span>云团工作空间</span></div>
          <button class="chat-icon-button" aria-label="切换主题" @click="ui.toggleTheme">
            <svg v-if="ui.dark" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5" /></svg>
            <svg v-else viewBox="0 0 24 24"><path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z" /></svg>
          </button>
        </div>
      </div>
    </aside>

    <section class="chat-main" :inert="compact && listOpen">
      <header class="chat-head">
        <button v-if="compact || sidebarHidden" ref="sidebarTrigger" class="chat-icon-button" aria-label="切换会话列表"
                :aria-expanded="compact ? listOpen : !sidebarHidden" @click="openSidebar">
          <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>
        </button>
        <h1 class="chat-title" tabindex="-1">云团</h1>
        <span class="chat-head-spacer" />
        <button class="chat-details-trigger" aria-label="切换上下文面板" :aria-expanded="panelOpen" @click="panelOpen = !panelOpen">
          <yt-icon name="tune" :size="17" /><span>会话信息</span>
        </button>
      </header>

      <n-alert v-if="modelNotReady" type="warning" :bordered="false" class="chat-alert">
        模型尚未就绪，机器人暂时无法回复。{{ status?.detail || '' }}
      </n-alert>
      <n-alert v-if="messagesError" type="error" :bordered="false" class="chat-alert">{{ messagesError }}</n-alert>

      <div class="chat-conversation" :class="{ 'is-empty': !messages.length && !messagesLoading }">
        <div ref="streamEl" class="chat-stream">
          <div class="chat-stream-inner">
            <div v-if="!messages.length && !messagesLoading" class="chat-welcome">
              <img :src="mascot" class="chat-welcome-logo" alt="云团" />
              <h2>今天想聊些什么？</h2>
              <p>{{ activeId ? '从一个想法开始，和云团一起聊聊。' : '新建一个会话，开始和云团对话。' }}</p>
              <n-button v-if="!activeId" secondary :loading="creating" @click="createSession">新建会话</n-button>
            </div>
            <template v-else-if="messagesLoading">
              <yt-skeleton v-for="i in 3" :key="i" :height="44" :radius="12" />
            </template>
            <template v-else>
              <article v-for="message in messages" :key="message.msg_id" class="chat-row"
                       :class="message.sender === 'bot' ? 'is-bot' : 'is-user'" :aria-label="message.sender === 'bot' ? '云团的回复' : '你的消息'">
                <div class="chat-bubble">
                  <div class="chat-text">{{ message.text }}</div>
                  <div v-if="(message.images || []).length" class="chat-images">
                    <img v-for="url in message.images" :key="url" :src="mediaSrc(url)"
                         class="chat-image" alt="聊天图片" loading="lazy" referrerpolicy="no-referrer" />
                  </div>
                  <video v-for="media in (message.media || []).filter(m => m.mime?.startsWith('video/'))" :key="media.url"
                         class="chat-image" :src="mediaSrc(media.url)" controls preload="metadata" />
                  <div class="chat-meta">
                    <span v-if="message.has_image && !(message.images || []).length">图片</span>
                    <span>{{ fmtClock(message.ts) }}</span>
                    <span v-if="stateLabel(message)" class="chat-state" :class="message.state">{{ stateLabel(message) }}</span>
                    <template v-if="message.sender === 'bot' && callFor(message)">
                      <span>{{ callFor(message).model }}</span>
                      <span class="mono" title="输出 token / 完整请求耗时，包含首 token 等待，不含排队">{{ speed(callFor(message).tokens_per_second) }}</span>
                    </template>
                  </div>
                </div>
              </article>
              <div v-if="thinking" class="chat-row is-bot"><div class="chat-thinking" role="status"><span />云团正在思考…</div></div>
            </template>
          </div>
        </div>

        <footer class="chat-composer-wrap">
          <div class="chat-composer">
            <textarea ref="inputEl" v-model="input" class="chat-input" rows="1" maxlength="4000"
                      :disabled="!activeId || sending" placeholder="给云团发消息"
                      aria-label="消息输入框" @keydown="onKeydown" />
            <div v-if="modelDirty" class="chat-draft-warning" role="status">模型设置未应用 <button @click="modelMenuOpen = true">继续设置</button></div>
            <div class="chat-composer-foot">
              <div class="chat-composer-status">
                <button class="chat-inline-metrics mono" @click="panelOpen = true" aria-label="查看生成统计">
                  <span>{{ speed(latestCall?.tokens_per_second) }}</span>
                  <span>上下文 {{ contextPercent != null ? contextPercent + '%' : '—' }}</span>
                </button>
                <n-popover v-model:show="modelMenuOpen" trigger="click" placement="top-start" :width="Math.min(340, viewportWidth - 32)" :show-arrow="false" :style="{ padding: '20px', borderRadius: '16px', maxHeight: 'min(480px, 70dvh)', overflowY: 'auto' }">
                  <template #trigger>
                    <button class="chat-model-trigger" aria-label="选择聊天模型" :aria-expanded="modelMenuOpen">
                      <span class="chat-model-label">当前模型</span><span class="chat-live-model">{{ activeModel || '选择模型' }}</span>
                      <svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg>
                    </button>
                  </template>
                  <section class="chat-model-menu model-workbench" :class="{ 'is-dark': ui.dark }">
                    <div class="chat-panel-title">Chat 模型</div>
                    <p class="metric-note">仅用于当前会话</p>
                    <n-select aria-label="Chat 模型" :value="draftModel" :options="modelOptions" filterable clearable
                              placeholder="跟随默认 Chat" :disabled="!runtime || modelSaving" @update:value="draftModel = $event" />
                    <label class="context-label">上下文窗口 · tokens
                      <n-input-number v-model:value="draftWindow" aria-label="上下文窗口" :min="16384" :max="2097152" :step="1024" clearable
                                      placeholder="未知 / 不额外限制" :disabled="!runtime || modelSaving" />
                    </label>
                    <p class="metric-note">留空跟随默认设置；容量由你指定。</p>
                    <n-button block secondary :loading="modelSaving" :disabled="!activeId || !runtime || !modelDirty || sending || thinking" @click="applyModel">应用到本会话</n-button>
                    <p v-if="modelError" class="chat-error" role="alert">{{ modelError }}</p>
                    <router-link to="/models" class="chat-panel-link">管理模型服务 ↗</router-link>
                  </section>
                </n-popover>
              </div>
              <span v-if="input.length > 3000" class="chat-count mono">{{ input.length }} / 4000</span>
              <button class="chat-send" aria-label="发送" :disabled="!canSend" @click="send">
                <svg viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
              </button>
            </div>
          </div>
          <p v-if="sendError" class="chat-error" role="alert">{{ sendError }}</p>
          <div class="chat-composer-caption">云团也可能会出错，请核实重要信息。</div>
        </footer>
      </div>
    </section>

    <n-drawer v-model:show="panelOpen" :width="Math.min(360, viewportWidth - 24)" placement="right" :style="{ background: ui.dark ? '#212121' : '#fff' }">
      <n-drawer-content title="会话信息" :native-scrollbar="false" :body-content-style="{ padding: '0 24px 24px' }">
        <template #header><div class="chat-panel-heading">会话信息<button class="chat-icon-button" aria-label="收起模型面板" @click="panelOpen = false">×</button></div></template>
        <aside class="chat-panel" :class="{ 'is-dark': ui.dark }">
          <section class="chat-panel-block">
            <div class="chat-panel-title">模型编排</div>
            <div v-for="role in ['router', 'chat', 'agent']" :key="role" class="role-summary"><span class="role-pill">{{ { router: 'Router', chat: 'Chat', agent: 'Agent' }[role] }}</span><span>{{ role === 'chat' ? activeModel || '未配置' : binding(role)?.model || '未配置' }}</span></div>
          </section>
          <section class="chat-panel-block">
        <div class="chat-panel-title">生成统计 <n-button text size="tiny" :disabled="!activeId" @click="loadRuntime(activeId)">刷新</n-button></div>
        <p v-if="runtimeError" class="chat-error" role="alert">{{ runtimeError }}</p>
        <div class="token-speed mono">{{ speed(latestCall?.tokens_per_second) }}</div>
        <p class="metric-note">最近一次 Chat · 完整请求平均速度，含首 token 等待</p>
        <dl class="chat-facts">
          <div><dt>输入 / 输出</dt><dd class="mono">{{ count(latestCall?.prompt_tokens) }} / {{ count(latestCall?.completion_tokens) }}</dd></div>
          <div><dt>请求 / 排队</dt><dd class="mono">{{ duration(latestCall?.elapsed_ms) }} / {{ duration(latestCall?.queue_ms) }}</dd></div>
          <div><dt>本轮窗口占用</dt><dd class="mono">{{ count(latestCall?.prompt_tokens) }} / {{ count(latestCall?.context_window) }}</dd></div>
        </dl>
        <div class="context-meter" role="progressbar" aria-label="上下文窗口占用" :aria-valuenow="contextPercent ?? undefined" :aria-valuemin="0" :aria-valuemax="100"><span :style="{ width: `${contextPercent || 0}%` }" /></div>
        <p class="metric-note">{{ latestCall?.context_window ? '按该次请求返回的输入 token 计算；不等于完整聊天历史。' : '窗口容量未设置，暂不计算占用比例。' }} 未返回用量时显示 —。</p>
        <p class="metric-note">宿主上下文预算 {{ runtime?.context_budget_chars?.toLocaleString() || '—' }} 字符，与模型 token 容量不同。</p>
      </section>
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
        <div class="chat-panel-title">Router 追踪</div>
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
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NPopover } from 'naive-ui'
import { api, TOKEN_KEY } from '../api'
import { subscribeWs } from '../ws'
import { actionColor } from '../fmt'
import { useUiStore } from '../store/ui'
import YtIcon from '../components/YtIcon.vue'
import YtSkeleton from '../components/YtSkeleton.vue'
import EmptyState from '../components/EmptyState.vue'
import mascot from '../assets/mascot.png'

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
</script>

<style scoped>
.chat-layout, .chat-model-menu, .chat-panel {
  --chat-bg: var(--yt-surface);
  --chat-side: var(--yt-sidebar-bg);
  --chat-soft: var(--yt-soft-bg);
  --chat-hover: var(--yt-active-bg);
  --chat-line: var(--yt-card-border);
  --chat-ink: var(--yt-ink-1);
  --chat-muted: var(--yt-ink-3);
  color: var(--chat-ink);
}
.chat-layout { display: flex; height: 100%; min-height: 0; background: var(--chat-bg); }
button, a, input, textarea { -webkit-tap-highlight-color: transparent; }
button { color: inherit; font: inherit; cursor: pointer; }
button:disabled { cursor: default; }
button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--chat-muted); outline-offset: 3px; }
svg { width: 20px; height: 20px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.chat-sessions { width: 260px; flex: 0 0 260px; display: flex; flex-direction: column; padding: 14px 12px 10px; background: var(--chat-side); }
.chat-sessions-head { display: flex; align-items: center; justify-content: space-between; margin: 0 2px 22px 8px; }
.chat-brand { display: flex; align-items: center; gap: 9px; color: inherit; text-decoration: none; font-size: 17px; font-weight: 650; }
.chat-brand img { width: 30px; height: 30px; border-radius: 10px; }
.chat-icon-button { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 8px; border: 0; border-radius: 8px; background: transparent; color: var(--chat-muted); }
.chat-icon-button:hover, .chat-details-trigger:hover, .chat-model-trigger:hover { background: var(--chat-hover); }
.chat-new { display: flex; align-items: center; gap: 12px; padding: 11px 12px; border: 0; border-radius: 9px; background: transparent; text-align: left; font-weight: 550; }
.chat-new:hover { background: var(--chat-hover); }
.chat-search { display: flex; align-items: center; gap: 12px; margin: 1px 0 22px; padding: 9px 12px; color: var(--chat-muted); }
.chat-search input { width: 100%; min-width: 0; background: none; border: 0; outline: none; color: var(--chat-ink); font-size: 13px; }
.chat-search input::placeholder { color: var(--chat-muted); }
.chat-search:focus-within { border-radius: 9px; box-shadow: inset 0 0 0 1px var(--chat-line); }
.chat-history-label { padding: 0 12px 10px; font-size: 11px; font-weight: 500; color: var(--chat-muted); }
.chat-sessions-list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 3px; }
.chat-session { display: block; width: 100%; flex-shrink: 0; padding: 10px 12px; border: 0; border-radius: 8px; background: transparent; text-align: left; }
.chat-session:hover, .chat-session.active { background: var(--chat-hover); }
.chat-session-title { display: block; font-size: 13px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.chat-sidebar-foot { padding-top: 12px; }
.chat-management { display: flex; align-items: center; gap: 12px; padding: 10px 12px; color: inherit; font-size: 13px; text-decoration: none; border-radius: 8px; }
.chat-management:hover { background: var(--chat-hover); }
.chat-link-arrow { margin-left: auto; color: var(--chat-muted); }
.chat-account { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 12px 8px 2px; border-top: 1px solid var(--chat-line); }
.chat-account-avatar { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: #e7e5e0; color: #555; font-size: 12px; }
.chat-account > div { display: flex; flex: 1; flex-direction: column; gap: 1px; }
.chat-account strong { font-weight: 550; font-size: 12px; }
.chat-account div span { font-size: 10px; color: var(--chat-muted); }
.chat-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.chat-head { flex-shrink: 0; display: flex; align-items: center; gap: 8px; min-height: 68px; padding: 12px 24px; }
.chat-head-spacer { flex: 1; }
.chat-title { margin:0; padding: 7px 10px; font-size: 18px; font-weight: 600; }
.chat-model-trigger { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-width: 0; padding: 6px 8px; border: 0; border-radius: 8px; background: transparent; font-size: 11px; color: var(--chat-muted); }
.chat-model-trigger > span:first-child { flex-shrink: 0; }
.chat-live-model { font-size: 11px; color: var(--chat-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chat-model-trigger svg { width: 12px; height: 12px; flex-shrink: 0; color: var(--chat-muted); }
.chat-model-trigger:hover { background: var(--chat-hover); }
.chat-details-trigger { display: inline-flex; align-items: center; gap: 7px; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; font-size: 12px; color: var(--chat-muted); white-space: nowrap; }
.chat-alert { width: calc(100% - 48px); max-width: 768px; margin: 0 auto 10px; flex-shrink: 0; }
.chat-conversation { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.chat-stream { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable both-edges; }
.chat-stream-inner { width: 100%; max-width: 816px; padding: 32px 24px 12px; margin: 0 auto; }
.chat-row { display: flex; margin-bottom: 32px; }
.chat-row.is-user { justify-content: flex-end; }
.chat-bubble { min-width: 0; max-width: 100%; }
.is-user .chat-bubble { max-width: 82%; padding: 11px 18px; border-radius: 24px; background: var(--chat-soft); }
.chat-text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.85; }
.chat-images { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.chat-image { display: block; max-width: 100%; width: auto; max-height: 360px; border-radius: 14px; object-fit: contain; }
.chat-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 7px; font-size: 10px; line-height: 1.5; color: var(--chat-muted); }
.is-user .chat-meta { justify-content: flex-end; }
.chat-state.failed, .chat-error { color: var(--yt-danger); }
.chat-state.uncertain { color: var(--yt-warning); }
.chat-thinking { display: flex; align-items: center; gap: 9px; color: var(--chat-muted); font-size: 13px; }
.chat-thinking span { width: 9px; height: 9px; background: currentColor; border-radius: 50%; animation: chat-pulse 1.5s ease-in-out infinite; }
@keyframes chat-pulse { 50% { opacity: .25; } }
@media (prefers-reduced-motion: reduce) { .chat-thinking span { animation: none; } }
.chat-welcome { text-align: center; padding: 0 16px 28px; }
.chat-welcome-logo { width: 52px; height: 52px; object-fit: cover; border-radius: 18px; margin-bottom: 16px; }
.chat-welcome h2 { margin: 0 0 10px; font-size: clamp(1.5rem, 1.2rem + 1vw, 2rem); line-height: 1.4; font-weight: 550; letter-spacing: -.5px; }
.chat-welcome p { margin: 0 0 18px; font-size: 13px; color: var(--chat-muted); }
.is-empty { justify-content: center; padding-bottom: clamp(40px, 12vh, 140px); padding-bottom: clamp(40px, 12dvh, 140px); }
.is-empty .chat-stream { flex: 0 1 auto; }
.is-empty .chat-stream-inner { padding-top: 20px; }
.chat-composer-wrap { width: 100%; max-width: 816px; align-self: center; padding: 8px 24px max(12px, env(safe-area-inset-bottom)); flex-shrink: 0; }
.chat-composer { border: 1px solid var(--chat-line); border-radius: 26px; padding: 16px 12px 10px 20px; background: var(--chat-bg); box-shadow: 0 3px 16px #00000006; }
.chat-composer:focus-within { border-color: var(--chat-muted); }
.chat-input { display: block; width: 100%; padding: 0 10px 0 0; min-height: 28px; max-height: 200px; resize: none; border: 0; outline: 0; background: none; font: inherit; font-size: 15px; line-height: 1.7; color: var(--chat-ink); }
.chat-input::placeholder { color: var(--chat-muted); }
.chat-input:disabled { opacity: .55; }
.chat-composer-foot { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.chat-composer-status { display: flex; flex: 1; min-width: 0; flex-wrap: wrap; align-items: center; gap: 4px 10px; color: var(--chat-muted); }
.chat-count { font-size: 10px; color: var(--chat-muted); }
.chat-send { display: grid; place-items: center; width: 34px; height: 34px; flex-shrink: 0; border: 0; border-radius: 50%; background: var(--chat-ink); color: var(--chat-bg); }
.chat-send:disabled { opacity: .18; }
.chat-send:not(:disabled):hover { opacity: .8; }
.chat-send svg { width: 21px; height: 21px; stroke-width: 2; }
.chat-composer-caption { display: flex; justify-content: center; flex-wrap: wrap; gap: 5px 14px; min-height: 26px; padding-top: 10px; font-size: 10px; color: var(--chat-muted); }
.chat-inline-metrics { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; border: 0; padding: 6px 0; background: none; color: inherit; font-size: 11px; text-align: left; }
.chat-inline-metrics span { white-space: nowrap; }
.chat-inline-metrics:hover { text-decoration: underline; }
.chat-draft-warning { margin-top: 8px; color: var(--yt-warning); font-size: 11px; }
.chat-draft-warning button { border: 0; background: none; color: inherit; text-decoration: underline; padding: 0; }
.chat-error { font-size: 12px; overflow-wrap: anywhere; margin: 10px 0; }
.chat-panel-block { border-bottom: 1px solid var(--chat-line); padding: 22px 0; }
.chat-panel-block:last-child { border-bottom: 0; }
.chat-panel-title { display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 600; margin-bottom: 12px; }
.chat-panel-heading { display: flex; align-items: center; justify-content: space-between; width: 100%; }
.chat-model-menu .chat-panel-title { margin-bottom: 0; }
.role-summary { display: flex; align-items: baseline; gap: 12px; margin: 10px 0; font-size: 12px; overflow-wrap: anywhere; }
.role-pill { width: 48px; flex-shrink: 0; color: var(--chat-muted); font-size: 11px; }
.context-label { display: flex; flex-direction: column; gap: 7px; margin-top: 18px; font-size: 12px; }
.token-speed { font-size: 27px; font-weight: 550; letter-spacing: -1px; }
.metric-note { color: var(--chat-muted); font-size: 11px; line-height: 1.7; margin: 8px 0 12px; }
.chat-facts { margin: 14px 0; font-size: 11px; }
.chat-facts > div { display: flex; justify-content: space-between; gap: 14px; margin-bottom: 10px; }
.chat-facts dt { color: var(--chat-muted); flex-shrink: 0; }
.chat-facts dd { margin: 0; text-align: right; overflow-wrap: anywhere; min-width: 0; }
.context-meter { height: 4px; border-radius: 4px; overflow: hidden; background: var(--chat-soft); }
.context-meter span { display: block; height: 100%; background: var(--chat-muted); }
.chat-decision { display: flex; gap: 8px; align-items: baseline; margin: 12px 0; font-size: 11px; }
.chat-decision-action { width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0; }
.chat-decision-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.chat-decision-time { color: var(--chat-muted); font-size: 10px; }
.chat-panel-link { display: inline-block; color: var(--chat-muted); font-size: 11px; text-decoration: none; margin: 12px 16px 0 0; }
.chat-panel-link:hover { color: var(--chat-ink); text-decoration: underline; }
.chat-backdrop { position: absolute; inset: 0; border: 0; z-index: 19; background: #0005; }
@media (max-width: 899px) {
  .chat-layout { position: relative; }
  .chat-sessions { position: absolute; z-index: 20; inset: 0 auto 0 0; width: min(300px, 85vw); box-shadow: 10px 0 35px #0001; }
  .chat-head { min-height: 60px; padding: 8px 12px; gap: 4px; }
  .chat-details-trigger { padding: 9px; }
  .chat-details-trigger > span { display: none; }
  .chat-stream-inner { padding: 24px 20px 8px; }
  .chat-stream { scrollbar-gutter: auto; }
  .chat-text { font-size: 14px; }
  .chat-row { margin-bottom: 26px; }
  .chat-composer-wrap { padding: 8px 12px max(10px, env(safe-area-inset-bottom)); }
  .chat-composer { padding: 14px 10px 8px 16px; border-radius: 23px; }
  .chat-welcome h2 { font-size: 25px; }
  .chat-alert { width: calc(100% - 24px); }
}
</style>
