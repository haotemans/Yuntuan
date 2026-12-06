<template>
  <div class="yt-page memories-page">
    <div class="topbar">
      <n-button text @click="router.push({ name: 'memories' })" aria-label="返回平台列表">〈 返回平台列表</n-button>
    </div>
    <div class="yt-page-head">
      <div class="yt-page-head-left">
        <h1 class="yt-page-title" tabindex="-1">记忆库 · {{ currentPlatformTitle }}</h1>
        <span class="yt-page-sub mono">{{ peopleTotal }} 位人物</span>
      </div>
      <n-button size="small" secondary :loading="loading || peopleLoading" @click="refresh">刷新</n-button>
    </div>

    <div class="yt-toolbar memory-toolbar" :class="{ 'profile-toolbar': tab === 'profile' }">
      <n-input v-model:value="search" clearable :maxlength="100" placeholder="搜索昵称、账号或记忆内容" aria-label="搜索记忆" />
      <n-select v-if="tab !== 'profile'" v-model:value="conversationKey" :options="conversationOptions" :loading="conversationsLoading" :disabled="conversationsLoading" clearable filterable placeholder="全部会话" aria-label="来源会话" />
    </div>

    <div class="memory-layout">
      <n-card size="small" class="people-panel">
        <div class="people-heading">人物</div>
        <button type="button" class="person-option" :class="{ active: !selectedPerson }" @click="choosePerson(null)">
          <span class="memory-avatar"><YtIcon name="personality" /></span><span>全部画像</span>
        </button>
        <n-spin :show="peopleLoading">
          <n-alert v-if="peopleError" type="error" class="memory-alert" role="alert">{{ peopleError }} <n-button text size="tiny" @click="loadPeople">重试</n-button></n-alert>
          <button v-for="person in people" :key="person.id" type="button" class="person-option" :class="{ active: selectedPerson?.id === person.id }" :aria-pressed="selectedPerson?.id === person.id" @click="choosePerson(person)">
            <span class="memory-avatar"><img v-if="avatar(person)" :src="avatar(person)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="badAvatars.add(person.id)" /><span v-else>{{ initial(person) }}</span></span>
            <span class="identity-text"><span class="identity-name">{{ person.name }}</span><span class="identity-id">{{ identityLabel(person) }}</span></span>
          </button>
          <div v-if="!peopleLoading && !peopleError && !people.length" class="memory-empty-small">暂无匹配人物</div>
        </n-spin>
        <div class="people-pagination">
          <n-button size="tiny" quaternary :disabled="peoplePage === 1 || peopleLoading" @click="changePeoplePage(-1)">上一页</n-button>
          <span class="mono">{{ peoplePage }}</span>
          <n-button size="tiny" quaternary :disabled="!peopleHasMore || peopleLoading" @click="changePeoplePage(1)">下一页</n-button>
        </div>
      </n-card>

      <n-card size="small" class="memory-content">
        <div v-if="selectedPerson" class="selected-person">
          <span class="memory-avatar large"><img v-if="avatar(selectedPerson)" :src="avatar(selectedPerson)" alt="" referrerpolicy="no-referrer" @error="badAvatars.add(selectedPerson.id)" /><span v-else>{{ initial(selectedPerson) }}</span></span>
          <div class="identity-text"><span class="selected-name">{{ selectedPerson.name }}</span><span class="identity-id">{{ identityLabel(selectedPerson) }}</span></div>
          <details class="identity-details"><summary>身份标识</summary><span class="mono">{{ selectedPerson.id }}</span></details>
          <n-tag v-if="selectedPerson.imported_only" size="small" :bordered="false">历史导入 · 未绑定当前渠道</n-tag>
          <n-button v-if="selectedPerson.id !== 'self'" size="small" secondary class="relations-link" :loading="refreshingProfile" :disabled="refreshingProfile || selectedPerson.can_refresh === false" @click="refreshProfile">整理画像</n-button>
          <n-button v-if="selectedPerson.id !== 'self'" size="small" secondary @click="openHistory">画像变更</n-button>
          <n-button size="small" secondary @click="router.push({ name: 'relations-platform', params: { platform: activePlatform || 'onebot' }, query: { person: selectedPerson.id } })">关系图谱</n-button>
        </div>
        <div v-if="selectedPerson && activity" class="person-activity">
          <n-button text size="small" type="primary" @click="showToday">今天 {{ activity.today_count }} 条发言</n-button>
          <span v-if="activity.last_seen">最近发言 {{ fmtTs(activity.last_seen) }}</span>
          <span>最近成功整理 {{ (activity.profile_refresh.last_success_at || activity.profile_refresh.completed_at) ? fmtTs((activity.profile_refresh.last_success_at || activity.profile_refresh.completed_at)!) : activity.legacy_baseline ? '时间未记录' : '尚未整理' }}</span>
          <span v-if="activity.legacy_messages">旧基线 {{ activity.legacy_messages }} 条</span>
          <n-tag size="tiny" :bordered="false" :type="refreshFailed ? 'error' : 'default'">{{ refreshState }}</n-tag>
          <span v-if="activity.pending_messages !== undefined">已处理 {{ activity.processed_messages }} 条 · 待整理 {{ activity.pending_messages }} 条<span v-if="activity.recent_pending_messages">（近30天 {{ activity.recent_pending_messages }} 条）</span></span>
        </div>
        <details v-if="selectedPerson && activity?.last_run" class="portrait-run">
          <summary>整理详情</summary>
          <div class="person-activity">
            <span>处理时间 {{ fmtTs(activity.last_run.started_at) }}</span>
            <span>{{ activity.last_run.model }} · {{ (activity.last_run.elapsed_ms / 1000).toFixed(1) }} 秒</span>
            <span>读取 {{ activity.last_run.inspected_messages }} 条 · 更新 {{ activity.last_run.updated_fields }} 项</span>
            <span v-if="activity.last_run.repairs">格式修复 {{ activity.last_run.repairs }} 次</span>
            <span v-if="activity.last_run.rejected_updates">未通过校验 {{ activity.last_run.rejected_updates }} 项</span>
            <span v-if="activity.last_run.source_start_ts && activity.last_run.source_end_ts">原始发言 {{ fmtTs(activity.last_run.source_start_ts) }} 至 {{ fmtTs(activity.last_run.source_end_ts) }}</span>
            <span v-if="activity.last_run.error_kind" class="run-error">{{ refreshError(activity.last_run.error_kind) }}</span>
          </div>
        </details>
        <n-alert v-if="activityError" type="error" class="memory-alert">{{ activityError }} <n-button text size="tiny" @click="loadActivity">重试</n-button></n-alert>
        <n-tabs v-if="selectedPerson || tab !== 'profile'" :value="tab" type="line" @update:value="changeTab">
          <n-tab name="profile">人物画像</n-tab>
          <n-tab v-if="selectedPerson" name="messages">原始发言</n-tab>
          <n-tab name="memories">历史记忆</n-tab>
          <n-tab name="summaries">每日摘要</n-tab>
        </n-tabs>
        <div v-else class="portrait-heading"><span>人物画像</span><n-button text size="small" @click="changeTab('memories')">历史记录</n-button></div>

        <n-alert v-if="loadError" type="error" class="memory-alert" role="alert">{{ loadError }} <n-button text size="tiny" @click="loadCurrent">重试</n-button></n-alert>
        <n-alert v-if="profileNotice && tab === 'profile'" :type="profileRefreshFailed ? 'error' : 'info'" class="memory-alert">{{ profileNotice }}</n-alert>
        <div v-if="tab === 'messages'" class="message-filters">
          <label>日期 <input v-model="messagesDate" type="date" aria-label="发言日期" @change="resetRecords" /></label>
          <n-button text size="small" @click="messagesDate = null; resetRecords()">全部日期</n-button>
        </div>
        <n-spin :show="loading || (!selectedPerson && peopleLoading)">
          <div v-if="tab === 'profile'" class="memory-records">
            <article v-if="selectedPerson && (profile.length || portrait.length)" class="portrait-record">
              <div v-for="item in portrait" :key="item.id" class="profile-evidence">
                <p class="memory-text">{{ item.content }}</p>
                <n-tag size="tiny" :bordered="false">{{ item.kind === 'inference' ? '归纳认识' : item.kind === 'event' ? '近期进展' : '综合资料' }}</n-tag>
                <n-tag v-if="item.status !== 'current'" size="tiny">{{ ({ended:'已结束',uncertain:'待确认',expired:'已过期'} as Record<string,string>)[item.status] || item.status }}</n-tag>
                <n-collapse><n-collapse-item title="依据" :name="String(item.id)"><span class="record-time">{{ item.source_chat_type === 'private' ? '私聊' : '群聊' }} {{ item.source_chat_id }}</span><blockquote v-for="e in item.evidence" :key="e.msg_id">{{ e.quote }}</blockquote></n-collapse-item></n-collapse>
              </div>
              <dl class="portrait-fields"><template v-for="fact in profile" :key="fact.field"><dt>{{ profileLabels[fact.field] || fact.field }}</dt><dd>{{ fact.content }}</dd></template></dl>
              <n-collapse class="portrait-evidence">
                <n-collapse-item title="来源依据" name="evidence">
                  <div v-for="fact in profile" :key="fact.field" class="profile-evidence">
                    <span class="record-time">{{ profileLabels[fact.field] || fact.field }} · 原始发言 {{ fmtTs(fact.updated_at) }}</span>
                    <blockquote>{{ fact.evidence_quote }}</blockquote>
                  </div>
                </n-collapse-item>
              </n-collapse>
            </article>
            <div v-else-if="!selectedPerson" class="portrait-directory">
              <button v-for="person in people" :key="person.id" type="button" class="portrait-card" @click="choosePerson(person)">
                <span class="portrait-card-head"><span class="memory-avatar"><img v-if="avatar(person)" :src="avatar(person)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="badAvatars.add(person.id)" /><span v-else>{{ initial(person) }}</span></span><span class="identity-text"><span class="identity-name">{{ person.name }}</span><span class="identity-id">{{ identityLabel(person) }}</span></span></span>
                <span v-if="person.portrait_preview" class="portrait-preview">{{ person.portrait_preview }}</span>
                <span v-else-if="person.profile?.length" class="portrait-preview">{{ person.profile.map(f => f.content).join('；') }}</span>
                <span v-else class="record-time">暂无画像</span>
                <time v-if="person.profile_updated_at" class="record-time">来源 {{ fmtTs(person.profile_updated_at) }}</time>
              </button>
            </div>
            <EmptyState v-if="!loading && !peopleLoading && !loadError && !peopleError && (selectedPerson ? !profile.length && !portrait.length : !people.length)" :title="selectedPerson ? '暂无人物画像' : '暂无匹配人物'" />
          </div>
          <div v-else-if="tab === 'messages'" class="message-records">
            <article v-for="message in messages" :key="message.msg_id" class="memory-record message-record">
              <div class="record-meta"><n-tag size="tiny" :bordered="false">{{ message.conversation?.label }}</n-tag><time>{{ fmtTs(message.ts) }}</time></div>
              <p class="memory-text">{{ message.text || (message.has_image ? '图片消息' : '非文本消息') }}</p>
              <span v-if="message.text && message.has_image" class="record-time">附图片</span>
              <span v-if="message.text_truncated" class="record-time">正文已截取前 4000 字</span>
            </article>
            <EmptyState v-if="!loading && !loadError && !messages.length" title="暂无发言" />
          </div>
          <div v-else class="memory-records">
            <article v-for="record in records" :key="record.id" class="memory-record">
              <button v-if="record.owner_type !== 'chat'" type="button" class="record-owner" @click="choosePerson(record.owner)">
                <span class="memory-avatar small"><img v-if="avatar(record.owner)" :src="avatar(record.owner)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="badAvatars.add(record.owner.id)" /><span v-else>{{ initial(record.owner) }}</span></span>
                <span class="identity-name">{{ record.owner.name }}</span><span class="record-qq mono">{{ record.owner.qq || record.owner_id }}</span>
              </button>
              <div v-else class="record-owner"><span class="memory-avatar small"><YtIcon name="chat" :size="15" /></span><span class="identity-name">{{ record.conversation?.label || record.owner.name }}</span></div>
              <p class="memory-text">{{ displayContent(record) }}</p>
              <div class="record-meta">
                <n-tag size="tiny" :bordered="false">{{ sourceLabel(record) }}</n-tag>
                <span>{{ record.conversation?.label || '来源未记录' }}</span>
                <span v-if="record.conversation?.chat_type === 'group' && record.group_card && record.group_card !== record.owner.name">{{ record.group_card }}</span>
                <time class="record-time">{{ tab === 'summaries' ? record.date : fmtTs(record.updated_at) }}</time>
                <n-button v-if="record.source_msg_id && record.conversation" text size="tiny" type="primary" @click="showSource(record)">查看出处</n-button>
              </div>
            </article>
            <EmptyState v-if="!loading && !loadError && !records.length" :title="tab === 'summaries' ? '暂无摘要' : '暂无记忆'" />
          </div>
        </n-spin>
        <div v-if="tab !== 'profile'" class="memory-pagination">
          <span class="mono">共 {{ total }} 条</span>
          <n-pagination :page="page" :page-size="24" :item-count="total" :page-slot="3" :disabled="loading" @update:page="changePage" />
        </div>
      </n-card>
    </div>

    <n-drawer :show="historyOpen" :width="520" :style="{ maxWidth: '100vw' }" @update:show="closeHistory">
      <n-drawer-content title="画像变更" closable>
        <n-alert v-if="historyError" type="error">{{ historyError }} <n-button text size="tiny" @click="loadHistory">重试</n-button></n-alert>
        <n-spin :show="historyLoading">
          <article v-for="version in versions" :key="version.id" class="memory-record">
            <div class="record-meta"><n-tag size="tiny" :bordered="false">{{ !version.source_valid ? '来源未核验' : version.current ? '当前资料' : '历史资料' }}</n-tag><span>{{ profileLabels[version.field] || version.field }}</span><time>{{ fmtTs(version.source_ts) }}</time></div>
            <p class="memory-text">{{ version.content }}</p>
            <blockquote v-if="version.evidence_quote" class="memory-text">{{ version.evidence_quote }}</blockquote>
            <div class="record-meta"><span>{{ version.conversation?.label || '来源未记录' }}</span><n-button v-if="version.source_valid" text size="tiny" type="primary" @click="showVersionSource(version)">查看出处</n-button></div>
          </article>
          <EmptyState v-if="!historyLoading && !historyError && !versions.length" title="暂无变更记录" />
        </n-spin>
        <n-pagination v-if="historyTotal > 24" :page="historyPage" :page-size="24" :item-count="historyTotal" :disabled="historyLoading" @update:page="changeHistoryPage" />
      </n-drawer-content>
    </n-drawer>
    <n-drawer :show="sourceOpen" :width="520" :style="{ maxWidth: '100vw' }" @update:show="closeSource">
      <n-drawer-content :title="sourceData?.is_window ? '归纳出处' : '原消息'" closable>
        <n-alert v-if="sourceError" type="error" role="alert">{{ sourceError }} <n-button text size="tiny" @click="loadSource">重试</n-button></n-alert>
        <n-spin :show="sourceLoading">
          <div v-if="sourceData?.conversation" class="source-conversation">{{ sourceData.conversation.label }}</div>
          <article v-for="message in sourceData?.messages || []" :key="message.msg_id" class="source-message">
            <div class="source-author"><span>{{ message.name || message.person_id }}</span><time>{{ fmtTs(message.ts) }}</time></div>
            <p>{{ message.text || (message.has_image ? '图片消息' : '空消息') }}</p>
          </article>
          <EmptyState v-if="!sourceLoading && !sourceError && !sourceData?.messages?.length" title="来源未记录" />
          <span v-if="sourceData?.has_more" class="record-time">显示前 60 条消息</span>
        </n-spin>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api'
import { fmtTs } from '../fmt'
import { normalizePlatform, platformTitle } from '../platforms'
import EmptyState from '../components/EmptyState.vue'
import YtIcon from '../components/YtIcon.vue'
import mascot from '../assets/mascot.png'

type Person = { id: string; name: string; platform?: string | null; qq?: string | null; avatar_url?: string | null; kind?: string; profile?: Profile[]; profile_updated_at?: number | null; portrait_preview?: string | null; imported_only?: boolean; can_refresh?: boolean }
type Conversation = { id: string; chat_type: string | null; label: string }
type Memory = { id: number; owner_type: string; owner_id: string; owner: Person; content: string; source: string; updated_at: number; date?: string; source_msg_id?: number; source_end_msg_id?: number; conversation?: Conversation; group_card?: string }
type Profile = { field: string; content: string; evidence_quote: string; updated_at: number }
type ProfileVersion = Omit<Profile, 'updated_at'> & { id: number; source_ts: number; source_valid: boolean; current: boolean; conversation?: Conversation }
type Source = { conversation?: Conversation; is_window?: boolean; has_more?: boolean; messages: { msg_id: number; person_id: string; name?: string; text: string; ts: number; has_image: boolean }[] }
type Message = { msg_id: number; text: string; ts: number; has_image: boolean; text_truncated?: boolean; conversation?: Conversation }
type PortraitRun = { status: string; error_kind?: string; model: string; elapsed_ms: number; started_at: number; inspected_messages: number; updated_fields: number; repairs: number; rejected_updates: number; source_start_ts?: number; source_end_ts?: number }
type Activity = { legacy_baseline?: number; today_count: number; last_seen?: number; pending: boolean; pending_messages?: number; processed_messages?: number; legacy_messages?: number; recent_pending_messages?: number; last_run?: PortraitRun; profile_refresh: { status?: string; attempt?: number; completed_at?: number; last_success_at?: number } }
type Tab = 'memories' | 'summaries' | 'profile' | 'messages'
const route = useRoute()
const router = useRouter()
const activePlatform = computed(() => normalizePlatform(route.params.platform))
const currentPlatformTitle = computed(() => platformTitle(activePlatform.value) || '未知平台')
const search = ref('')
const conversationKey = ref<string | null>(null)
const conversations = ref<Conversation[]>([])
const conversationsLoading = ref(false)
const conversationOptions = computed(() => conversations.value.map(c => ({ label: c.label, value: JSON.stringify([c.chat_type, c.id]) })))
const people = ref<Person[]>([])
const peopleTotal = ref(0)
const selectedPerson = ref<Person | null>(null)
const peoplePage = ref(1)
const peopleHasMore = ref(false)
const peopleLoading = ref(false)
const peopleError = ref('')
const tab = ref<Tab>('profile')
const records = ref<Memory[]>([])
const messages = ref<Message[]>([])
const messagesDate = ref<string | null>(localDate())
const activity = ref<Activity | null>(null)
const activityError = ref('')
const profile = ref<Profile[]>([])
const portrait = ref<{id:number;key:string;content:string;kind:string;status:string;source_chat_type:string;source_chat_id:string;evidence:{msg_id:number;quote:string}[]}[]>([])
const refreshingProfile = ref(false)
const profileNotice = ref('')
const profileRefreshFailed = ref(false)
const page = ref(1)
const total = ref(0)
const loading = ref(false)
const loadError = ref('')
const badAvatars = reactive(new Set<string>())
const sourceOpen = ref(false)
const sourceLoading = ref(false)
const sourceError = ref('')
const sourceData = ref<Source | null>(null)
const historyOpen = ref(false)
const historyLoading = ref(false)
const historyError = ref('')
const versions = ref<ProfileVersion[]>([])
const historyPage = ref(1)
const historyTotal = ref(0)
let sourceRecord: { id: number; kind: string } | null = null
let listController: AbortController | undefined
let peopleController: AbortController | undefined
let conversationController: AbortController | undefined
let sourceController: AbortController | undefined
let refreshController: AbortController | undefined
let activityController: AbortController | undefined
let historyController: AbortController | undefined
let activityTimer: ReturnType<typeof setInterval> | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false
const profileLabels: Record<string, string> = { preferred_name: '称呼', technical_preferences: '技术偏好', ongoing_projects: '进行中的项目', communication_style: '交流偏好', interests: '兴趣爱好' }
function avatar(p: Person) { return badAvatars.has(p.id) ? undefined : p.id === 'self' ? mascot : p.avatar_url || undefined }
function identityLabel(p: Person) {
  if (p.id === 'self') return '云团'
  if (p.qq) return `QQ ${p.qq}`
  return p.platform === 'qq_official' || p.id.startsWith('qq-official_') ? 'QQ 官方用户' : '渠道用户'
}
function initial(p: Person) { return Array.from(p.name || '?')[0] }
function errorText(e: any) { return e.response?.data?.error || '加载失败，请重试' }
function sourceLabel(r: Memory) { return r.source_end_msg_id ? '窗口归纳' : r.source === 'explicit' && r.source_msg_id ? '消息记忆' : r.source === 'consolidation' ? '自动归纳' : '历史记忆' }
function displayContent(r: Memory) { return tab.value === 'summaries' && /^今日发言\s*\d+\s*条[。.]?$/.test(r.content.trim()) ? r.content.replace(/^今日发言/, '归纳窗口内发言') : r.content }
function localDate() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function timezone() { return String(-new Date().getTimezoneOffset()) }
function refreshError(kind: string) {
  const labels: Record<string,string> = { invalid_json: '模型返回格式无效', invalid_evidence: '依据未通过校验', timeout: '整理超时', interrupted: '整理中断，待重新处理', request_failed: '模型请求失败', request_blocked: '模型请求受限', storage_failed: '整理存储失败' }
  return labels[kind] || (kind.startsWith('request_http_') ? `模型服务 HTTP ${kind.slice(13)}` : '失败原因未记录')
}
const refreshFailed = computed(() => activity.value?.last_run?.status === 'failed' || activity.value?.profile_refresh.status === 'failed')
const refreshState = computed(() => {
  const a = activity.value, status = a?.last_run?.status || a?.profile_refresh.status
  if (status === 'running' && (a?.profile_refresh.attempt || 0) > Date.now() / 1000 - 300) return '整理中'
  if (status === 'failed') return a?.last_run?.error_kind ? refreshError(a.last_run.error_kind) : '整理失败，原因未记录'
  if (status === 'running') return '整理中断，待重新处理'
  if (status === 'updated') return '画像已更新'
  if (status === 'no_evidence') return '已检查，暂无新资料'
  if (a?.pending) return '有新发言待整理'
  return status === 'no_evidence' ? '暂无可确认新资料' : a?.profile_refresh.completed_at ? '已整理' : a?.legacy_baseline ? '已有整理记录' : '尚未整理'
})
async function loadActivity() {
  activityController?.abort()
  const id = selectedPerson.value?.id
  if (!id) { activity.value = null; activityError.value = ''; return }
  const request = activityController = new AbortController()
  activityError.value = ''
  try {
    const { data } = await api.get(`/memories/people/${encodeURIComponent(id)}/activity?utc_offset_minutes=${timezone()}&platform=${encodeURIComponent(activePlatform.value || 'onebot')}`, { signal: request.signal })
    if (!disposed && !request.signal.aborted && selectedPerson.value?.id === id) activity.value = data
  } catch (e) { if (!disposed && !request.signal.aborted) activityError.value = errorText(e) }
}
function showToday() { messagesDate.value = localDate(); conversationKey.value = null; changeTab('messages') }
function openHistory() { historyOpen.value = true; historyPage.value = 1; void loadHistory() }
function closeHistory(value: boolean) { historyOpen.value = value; if (!value) { historyController?.abort(); versions.value = []; historyError.value = ''; historyLoading.value = false } }
function changeHistoryPage(value: number) { historyPage.value = value; void loadHistory() }
async function loadHistory() {
  historyController?.abort()
  const id = selectedPerson.value?.id
  if (!id) return
  const request = historyController = new AbortController()
  historyLoading.value = true; historyError.value = ''; versions.value = []
  try {
    const { data } = await api.get(`/memories/people/${encodeURIComponent(id)}/profile-history?page=${historyPage.value}&page_size=24&platform=${encodeURIComponent(activePlatform.value || 'onebot')}`, { signal: request.signal })
    if (!disposed && !request.signal.aborted && selectedPerson.value?.id === id) { versions.value = data.versions || []; historyTotal.value = data.total || 0; historyPage.value = data.page || 1 }
  } catch (e) { if (!disposed && !request.signal.aborted) historyError.value = errorText(e) }
  finally { if (historyController === request) historyLoading.value = false }
}
function showVersionSource(version: ProfileVersion) { closeHistory(false); sourceRecord = { id: version.id, kind: 'profile' }; sourceOpen.value = true; void loadSource() }
function query(includePerson = true) {
  const p = new URLSearchParams()
  if (includePerson && selectedPerson.value) p.set('person_id', selectedPerson.value.id)
  if (activePlatform.value) p.set('platform', activePlatform.value)
  if (search.value.trim()) p.set('search', search.value.trim())
  if (tab.value !== 'profile' && conversationKey.value) { const [kind, id] = JSON.parse(conversationKey.value); p.set('chat_id', id); if (kind) p.set('chat_type', kind) }
  return p
}
async function loadPeople() {
  peopleController?.abort()
  const request = peopleController = new AbortController()
  peopleLoading.value = true; peopleError.value = ''
  const q = query(false); q.set('page', String(peoplePage.value)); q.set('page_size', '24')
  try {
    const { data } = await api.get(`/memories/people?${q}`, { signal: request.signal })
    if (request.signal.aborted || disposed) return
    people.value = data.people || []; peopleTotal.value = data.total || 0; peoplePage.value = data.page || 1; peopleHasMore.value = !!data.has_more
  } catch (e) { if (!request.signal.aborted && !disposed) peopleError.value = errorText(e) }
  finally { if (peopleController === request) peopleLoading.value = false }
}
async function loadConversations() {
  conversationController?.abort()
  const request = conversationController = new AbortController()
  conversationsLoading.value = true
  const q = new URLSearchParams()
  if (activePlatform.value) q.set('platform', activePlatform.value)
  if (selectedPerson.value) q.set('person_id', selectedPerson.value.id)
  try {
    const { data } = await api.get(`/memories/conversations?${q}`, { signal: request.signal })
    if (request.signal.aborted || disposed) return
    conversations.value = data.conversations || []
    if (conversationKey.value && !conversationOptions.value.some(c => c.value === conversationKey.value)) conversationKey.value = null
  } catch (e) { if (!request.signal.aborted && !disposed) loadError.value = errorText(e) }
  finally { if (conversationController === request) conversationsLoading.value = false }
}
async function loadCurrent() {
  listController?.abort()
  const request = listController = new AbortController()
  loading.value = true; loadError.value = ''
  try {
    if (tab.value === 'profile') {
      if (selectedPerson.value) {
        const { data } = await api.get(`/relations/person/${encodeURIComponent(selectedPerson.value.id)}?platform=${encodeURIComponent(activePlatform.value || 'onebot')}`, { signal: request.signal })
        if (!request.signal.aborted && !disposed) { profile.value = data.profile || [];portrait.value = data.portrait || [] }
      }
    } else if (tab.value === 'messages' && selectedPerson.value) {
      const q = query(); q.set('page', String(page.value)); q.set('page_size', '24'); q.set('utc_offset_minutes', timezone())
      if (messagesDate.value) q.set('date', messagesDate.value)
      const { data } = await api.get(`/memories/people/${encodeURIComponent(selectedPerson.value.id)}/messages?${q}`, { signal: request.signal })
      if (request.signal.aborted || disposed) return
      messages.value = data.messages || []; total.value = data.total || 0; page.value = data.page || 1
    } else {
      const q = query(); q.set('page', String(page.value)); q.set('page_size', '24')
      const { data } = await api.get(`/${tab.value}?${q}`, { signal: request.signal })
      if (request.signal.aborted || disposed) return
      records.value = data[tab.value] || []; total.value = data.total || 0; page.value = data.page || 1
    }
  } catch (e) { if (!request.signal.aborted && !disposed) loadError.value = errorText(e) }
  finally { if (listController === request) loading.value = false }
}
function resetRecords() { page.value = 1; records.value = []; messages.value = []; profile.value = []; portrait.value=[]; closeSource(false); void loadCurrent() }
async function refreshProfile() {
  const id = selectedPerson.value?.id
  if (!id || refreshingProfile.value) return
  const request = refreshController = new AbortController()
  refreshingProfile.value = true; profileNotice.value = ''; profileRefreshFailed.value = false
  try {
    const { data } = await api.post(`/memories/people/${encodeURIComponent(id)}/refresh?platform=${encodeURIComponent(activePlatform.value || 'onebot')}`, {}, { signal: request.signal, timeout: 120000 })
    if (disposed || request.signal.aborted || selectedPerson.value?.id !== id) return
    profileNotice.value = data.status === 'updated' ? '画像已更新' : data.status === 'unchanged' ? '近期已整理，请稍后重试' : '未找到可确认的新资料'
    void loadPeople()
    void loadActivity()
    if (tab.value === 'profile') await loadCurrent()
  } catch (e) {
    if (!disposed && !request.signal.aborted && selectedPerson.value?.id === id) { profileNotice.value = errorText(e); profileRefreshFailed.value = true }
  } finally { refreshingProfile.value = false }
}
function choosePerson(person: Person | null) {
  if (selectedPerson.value?.id === person?.id && tab.value === 'profile') return
  selectedPerson.value = person
  closeHistory(false)
  activity.value = null; messagesDate.value = localDate(); void loadActivity()
  profileNotice.value = ''; profileRefreshFailed.value = false
  tab.value = 'profile'
  void loadConversations(); resetRecords()
}
function changeTab(value: Tab) { tab.value = value; void loadPeople(); if (value !== 'profile') void loadConversations(); resetRecords() }
function changePage(value: number) { page.value = value; records.value = []; messages.value = []; closeSource(false); void loadCurrent() }
function changePeoplePage(delta: number) { peoplePage.value += delta; void loadPeople() }
function refresh() { void loadPeople(); void loadActivity(); if (tab.value !== 'profile') void loadConversations(); resetRecords() }
watch(search, () => {
  listController?.abort(); peopleController?.abort(); closeSource(false); closeHistory(false); clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    if (tab.value === 'messages' && selectedPerson.value) { resetRecords(); return }
    selectedPerson.value = null; if (tab.value !== 'profile') tab.value = 'memories'; peoplePage.value = 1; refresh()
  }, 250)
})
watch(conversationKey, () => { peoplePage.value = 1; void loadPeople(); resetRecords() })
watch(activePlatform, next => {
  if (route.name === 'memories-platform' && !next) { void router.replace({ name: 'memories' }); return }
  if (!next) return
  selectedPerson.value = null; conversationKey.value = null; peoplePage.value = 1; tab.value = 'profile'; refresh()
})
async function loadSource() {
  if (!sourceRecord) return
  sourceController?.abort()
  const request = sourceController = new AbortController()
  sourceLoading.value = true; sourceError.value = ''; sourceData.value = null
  try {
    const { data } = await api.get(`/memories/${sourceRecord.id}/source?kind=${sourceRecord.kind}&platform=${encodeURIComponent(activePlatform.value || 'onebot')}`, { signal: request.signal })
    if (!request.signal.aborted && !disposed) sourceData.value = data
  } catch (e) { if (!request.signal.aborted && !disposed) sourceError.value = errorText(e) }
  finally { if (sourceController === request) sourceLoading.value = false }
}
function showSource(record: Memory) { sourceRecord = { id: record.id, kind: tab.value === 'summaries' ? 'summary' : 'memory' }; sourceOpen.value = true; void loadSource() }
function closeSource(value: boolean) { sourceOpen.value = value; if (!value) { sourceController?.abort(); sourceData.value = null; sourceError.value = ''; sourceLoading.value = false } }
onMounted(() => {
  if (!activePlatform.value) { void router.replace({ name: 'memories' }); return }
  refresh()
  activityTimer = setInterval(() => {
    if (document.visibilityState !== 'visible' || !selectedPerson.value || refreshingProfile.value || loading.value) return
    void loadActivity()
    if (tab.value === 'profile' || (tab.value === 'messages' && page.value === 1)) void loadCurrent()
  }, 60000)
})
onBeforeUnmount(() => { disposed = true; clearTimeout(searchTimer); clearInterval(activityTimer); listController?.abort(); peopleController?.abort(); conversationController?.abort(); sourceController?.abort(); refreshController?.abort(); activityController?.abort(); historyController?.abort() })
</script>

<style scoped>
.topbar { margin-bottom: 12px; }
.memory-toolbar { display: grid; grid-template-columns: minmax(200px, 1fr) minmax(180px, 280px); gap: 12px; }
.memory-toolbar.profile-toolbar { grid-template-columns: 1fr; }
.person-activity, .message-filters { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center; margin: 12px 0; color: var(--yt-ink-3); font-size: 12px; }
.message-filters input { background: var(--yt-card-bg); color: var(--yt-ink-2); border: 1px solid var(--yt-card-border); border-radius: 6px; padding: 5px 8px; font: inherit; }
.memory-layout { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 18px; align-items: start; }
.people-panel, .memory-content { min-width: 0; }
.people-heading { color: var(--yt-ink-3); font-size: 12px; margin-bottom: 10px; }
.person-option { display: flex; width: 100%; gap: 10px; align-items: center; text-align: left; border: 0; border-radius: 8px; background: transparent; color: var(--yt-ink-2); padding: 10px 8px; margin-bottom: 4px; font: inherit; cursor: pointer; }
.person-option:hover { background: var(--yt-hover-bg); }
.person-option.active { background: var(--yt-active-bg); color: var(--yt-primary); }
.memory-avatar { display: inline-flex; flex: none; width: 36px; height: 36px; align-items: center; justify-content: center; overflow: hidden; border-radius: 50%; color: var(--yt-primary); background: var(--yt-active-bg); font-size: 15px; }
.memory-avatar img { width: 100%; height: 100%; object-fit: cover; }
.memory-avatar.small { width: 28px; height: 28px; font-size: 12px; }
.memory-avatar.large { width: 48px; height: 48px; font-size: 20px; }
.identity-text { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.identity-name { font-weight: 600; overflow-wrap: anywhere; }
.identity-id, .record-qq { font-size: 12px; color: var(--yt-ink-3); overflow-wrap: anywhere; }
.identity-details { position: relative; color: var(--yt-ink-3); font-size: 12px; flex-shrink: 0; }
.identity-details summary { cursor: pointer; }
.identity-details[open] > span { position: absolute; z-index: 2; top: 24px; left: 0; width: min(280px, 65vw); padding: 12px; background: var(--yt-elevated); border: 1px solid var(--yt-card-border); border-radius: 8px; overflow-wrap: anywhere; }
.selected-person { display: flex; align-items: center; gap: 12px; padding-bottom: 18px; }
.selected-name { font-size: 18px; font-weight: 600; overflow-wrap: anywhere; }
.relations-link { margin-left: auto; }
.memory-records { min-height: 220px; }
.portrait-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 0 16px; font-weight: 600; border-bottom: 1px solid var(--yt-card-border); }
.portrait-directory { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; padding-top: 18px; }
.portrait-card { display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--yt-card-border); border-radius: 10px; background: var(--yt-elevated); color: var(--yt-ink-1); text-align: left; font: inherit; cursor: pointer; min-width: 0; }
.portrait-card:hover { border-color: var(--yt-primary); }
.portrait-card-head { display: flex; align-items: center; gap: 10px; }
.portrait-preview { line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
.portrait-record { padding-top: 20px; }
.portrait-fields { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 18px 14px; margin: 0; }
.portrait-fields dt { color: var(--yt-ink-3); }
.portrait-fields dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--yt-ink-1); }
.portrait-evidence { margin-top: 24px; }
.profile-evidence { padding-bottom: 12px; }
.profile-evidence blockquote { margin: 8px 0; padding-left: 12px; border-left: 2px solid var(--yt-card-border); color: var(--yt-ink-3); overflow-wrap: anywhere; }
.memory-record { padding: 20px 0; border-bottom: 1px solid var(--yt-card-border); }
.memory-record:last-child { border-bottom: 0; }
.record-owner { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; border: 0; padding: 0; background: transparent; color: var(--yt-ink-2); font: inherit; text-align: left; }
button.record-owner { cursor: pointer; }
.memory-text { color: var(--yt-ink-1); white-space: pre-wrap; overflow-wrap: anywhere; margin: 10px 0; line-height: 1.75; }
.record-meta { display: flex; gap: 8px 12px; align-items: center; flex-wrap: wrap; color: var(--yt-ink-3); font-size: 12px; }
.record-time { color: var(--yt-ink-3); font-size: 12px; }
.memory-pagination, .people-pagination { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding-top: 16px; color: var(--yt-ink-3); font-size: 12px; }
.memory-alert { margin: 14px 0; }
.memory-empty-small { padding: 20px 0; color: var(--yt-ink-3); font-size: 12px; text-align: center; }
.source-conversation { color: var(--yt-ink-3); margin-bottom: 16px; }
.source-message { padding: 14px 0; border-bottom: 1px solid var(--yt-card-border); }
.source-author { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; color: var(--yt-ink-3); font-size: 12px; }
.source-message p { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--yt-ink-1); }
@media (max-width: 760px) {
  .memory-layout { grid-template-columns: minmax(0, 1fr); }
  .memory-toolbar { grid-template-columns: minmax(0, 1fr); }
  .people-panel :deep(.n-card__content) { display: flex; flex-direction: column; }
  .people-panel :deep(.n-spin-content) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
  .person-option { min-width: 0; padding: 8px 5px; }
  .people-panel .identity-id { font-size: 11px; }
  .selected-person { flex-wrap: wrap; }
  .relations-link { margin-left: 0; }
  .memory-pagination { justify-content: center; }
  .portrait-directory { grid-template-columns: minmax(0, 1fr); }
  .portrait-fields { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .portrait-fields dd { margin-bottom: 12px; }
}
</style>
