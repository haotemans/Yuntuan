import { useRoute, useRouter } from '../router'
import { api } from '../api'
import { fmtTs } from '../fmt'
import { normalizePlatform, platformTitle } from '../platforms'
import EmptyState from '../components/EmptyState'
import YtIcon from '../components/YtIcon'
import mascot from '../assets/mascot.png'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NCollapse, NCollapseItem, NDrawer, NDrawerContent, NInput, NPagination, NSelect, NSpin, NTab, NTabs, NTag } from '../controls'
import { classes, computed, onBeforeUnmount, onMounted, reactive, ref, screen, watch } from '../screen'
import './Memories.css'

// NSH reuses the same view across platform routes. Each channel owns its
// requests, profile drawers, date filter, search debounce and refresh timer.
export default function Memories() {
  const route = useRoute()
  return route.name === 'memories-platform' ? <ChannelMemories key={route.params.platform} /> : null
}

const ChannelMemories = screen(function ChannelMemories() {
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
  const activePlatform = ref(normalizePlatform(route.params.platform))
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
  const messagesDate = ref(localDate())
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

  return () => (
    <div class="yt-page memories-page">
      <div class="topbar yt-channel-bar">
        <NButton text onClick={$event => { router.push({ name: 'memories' }) }} aria-label="返回平台列表">{"〈 返回平台列表"}</NButton>
        <div class="yt-channel-switch" role="tablist" aria-label="渠道视图切换">
          <button type="button" role="tab" aria-selected={true} class="yt-channel-tab is-active">{"记忆库"}</button>
          <button type="button" role="tab" aria-selected={false} class="yt-channel-tab"
            onClick={() => { router.push({ name: 'relations-platform', params: { platform: activePlatform.value || 'onebot' } }) }}>
            {"关系图谱"}
          </button>
        </div>
      </div>
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>
            {"记忆库 · "}
            {currentPlatformTitle.value}
          </h1>
          <span class="yt-page-sub mono">
            {peopleTotal.value}
            {" 位人物"}
          </span>
        </div>
        <NButton size="small" secondary loading={loading.value || peopleLoading.value} onClick={refresh}>{"刷新"}</NButton>
      </div>
      <div class={classes("yt-toolbar memory-toolbar", { 'profile-toolbar': tab.value === 'profile' })}>
        <NInput
          onUpdateValue={$event => { search.value = $event }}
          value={search.value}
          clearable
          maxlength={100}
          placeholder="搜索昵称、账号或记忆内容"
          aria-label="搜索记忆"
         />
        {(tab.value !== 'profile') ? <NSelect
          onUpdateValue={$event => { conversationKey.value = $event }}
          value={conversationKey.value}
          options={conversationOptions.value}
          loading={conversationsLoading.value}
          disabled={conversationsLoading.value}
          clearable
          filterable
          placeholder="全部会话"
          aria-label="来源会话"
         /> : null}
      </div>
      <div class="memory-layout">
        <NCard size="small" class="people-panel">
          <div class="people-heading">{"人物"}</div>
          <button
            type="button"
            class={classes("person-option", { active: !selectedPerson.value })}
            onClick={$event => { choosePerson(null) }}
          >
            <span class="memory-avatar"><YtIcon name="personality" /></span>
            <span>{"全部画像"}</span>
          </button>
          <NSpin show={peopleLoading.value}>
            {(peopleError.value) ? <NAlert type="error" class="memory-alert" role="alert">
              {peopleError.value}
              {" "}
              <NButton text size="tiny" onClick={loadPeople}>{"重试"}</NButton>
            </NAlert> : null}
            {((people.value) ?? []).map((person) => (<button
              key={person.id}
              type="button"
              class={classes("person-option", { active: selectedPerson.value?.id === person.id })}
              aria-pressed={selectedPerson.value?.id === person.id}
              onClick={$event => { choosePerson(person) }}
            >
              <span class="memory-avatar">
                {(avatar(person)) ? <img
                  src={avatar(person)}
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  onError={$event => { badAvatars.add(person.id) }}
                 /> : <span>{initial(person)}</span>}
              </span>
              <span class="identity-text">
                <span class="identity-name">{person.name}</span>
                <span class="identity-id">{identityLabel(person)}</span>
              </span>
            </button>))}
            {(!peopleLoading.value && !peopleError.value && !people.value.length) ? <div class="memory-empty-small">{"暂无匹配人物"}</div> : null}
          </NSpin>
          <div class="people-pagination">
            <NButton
              size="tiny"
              quaternary
              disabled={peoplePage.value === 1 || peopleLoading.value}
              onClick={$event => { changePeoplePage(-1) }}
            >{"上一页"}</NButton>
            <span class="mono">{peoplePage.value}</span>
            <NButton
              size="tiny"
              quaternary
              disabled={!peopleHasMore.value || peopleLoading.value}
              onClick={$event => { changePeoplePage(1) }}
            >{"下一页"}</NButton>
          </div>
        </NCard>
        <NCard size="small" class="memory-content">
          {(selectedPerson.value) ? <div class="selected-person">
            <span class="memory-avatar large">
              {(avatar(selectedPerson.value)) ? <img
                src={avatar(selectedPerson.value)}
                alt=""
                referrerpolicy="no-referrer"
                onError={$event => { badAvatars.add(selectedPerson.value.id) }}
               /> : <span>{initial(selectedPerson.value)}</span>}
            </span>
            <div class="identity-text">
              <span class="selected-name">{selectedPerson.value.name}</span>
              <span class="identity-id">{identityLabel(selectedPerson.value)}</span>
            </div>
            <details class="identity-details">
              <summary>{"身份标识"}</summary>
              <span class="mono">{selectedPerson.value.id}</span>
            </details>
            {(selectedPerson.value.imported_only) ? <NTag size="small" bordered={false}>{"历史导入 · 未绑定当前渠道"}</NTag> : null}
            {(selectedPerson.value.id !== 'self') ? <NButton
              size="small"
              secondary
              class="relations-link"
              loading={refreshingProfile.value}
              disabled={refreshingProfile.value || selectedPerson.value.can_refresh === false}
              onClick={refreshProfile}
            >{"整理画像"}</NButton> : null}
            {(selectedPerson.value.id !== 'self') ? <NButton size="small" secondary onClick={openHistory}>{"画像变更"}</NButton> : null}
            <NButton
              size="small"
              secondary
              onClick={$event => { router.push({ name: 'relations-platform', params: { platform: activePlatform.value || 'onebot' }, query: { person: selectedPerson.value.id } }) }}
            >{"关系图谱"}</NButton>
          </div> : null}
          {(selectedPerson.value && activity.value) ? <div class="person-activity">
            <NButton text size="small" type="primary" onClick={showToday}>
              {"今天 "}
              {activity.value.today_count}
              {" 条发言"}
            </NButton>
            {(activity.value.last_seen) ? <span>
              {"最近发言 "}
              {fmtTs(activity.value.last_seen)}
            </span> : null}
            <span>
              {"最近成功整理 "}
              {(activity.value.profile_refresh.last_success_at || activity.value.profile_refresh.completed_at) ? fmtTs((activity.value.profile_refresh.last_success_at || activity.value.profile_refresh.completed_at)!) : activity.value.legacy_baseline ? '时间未记录' : '尚未整理'}
            </span>
            {(activity.value.legacy_messages) ? <span>
              {"旧基线 "}
              {activity.value.legacy_messages}
              {" 条"}
            </span> : null}
            <NTag size="tiny" bordered={false} type={refreshFailed.value ? 'error' : 'default'}>{refreshState.value}</NTag>
            {(activity.value.pending_messages !== undefined) ? <span>
              {"已处理 "}
              {activity.value.processed_messages}
              {" 条 · 待整理 "}
              {activity.value.pending_messages}
              {" 条"}
              {(activity.value.recent_pending_messages) ? <span>
                {"（近30天 "}
                {activity.value.recent_pending_messages}
                {" 条）"}
              </span> : null}
            </span> : null}
          </div> : null}
          {(selectedPerson.value && activity.value?.last_run) ? <details class="portrait-run">
            <summary>{"整理详情"}</summary>
            <div class="person-activity">
              <span>
                {"处理时间 "}
                {fmtTs(activity.value.last_run.started_at)}
              </span>
              <span>
                {activity.value.last_run.model}
                {" · "}
                {(activity.value.last_run.elapsed_ms / 1000).toFixed(1)}
                {" 秒"}
              </span>
              <span>
                {"读取 "}
                {activity.value.last_run.inspected_messages}
                {" 条 · 更新 "}
                {activity.value.last_run.updated_fields}
                {" 项"}
              </span>
              {(activity.value.last_run.repairs) ? <span>
                {"格式修复 "}
                {activity.value.last_run.repairs}
                {" 次"}
              </span> : null}
              {(activity.value.last_run.rejected_updates) ? <span>
                {"未通过校验 "}
                {activity.value.last_run.rejected_updates}
                {" 项"}
              </span> : null}
              {(activity.value.last_run.source_start_ts && activity.value.last_run.source_end_ts) ? <span>
                {"原始发言 "}
                {fmtTs(activity.value.last_run.source_start_ts)}
                {" 至 "}
                {fmtTs(activity.value.last_run.source_end_ts)}
              </span> : null}
              {(activity.value.last_run.error_kind) ? <span class="run-error">{refreshError(activity.value.last_run.error_kind)}</span> : null}
            </div>
          </details> : null}
          {(activityError.value) ? <NAlert type="error" class="memory-alert">
            {activityError.value}
            {" "}
            <NButton text size="tiny" onClick={loadActivity}>{"重试"}</NButton>
          </NAlert> : null}
          {(selectedPerson.value || tab.value !== 'profile') ? <NTabs value={tab.value} type="line" onUpdateValue={changeTab}>
            <NTab name="profile">{"人物画像"}</NTab>
            {(selectedPerson.value) ? <NTab name="messages">{"原始发言"}</NTab> : null}
            <NTab name="memories">{"历史记忆"}</NTab>
            <NTab name="summaries">{"每日摘要"}</NTab>
          </NTabs> : <div class="portrait-heading">
            <span>{"人物画像"}</span>
            <NButton text size="small" onClick={$event => { changeTab('memories') }}>{"历史记录"}</NButton>
          </div>}
          {(loadError.value) ? <NAlert type="error" class="memory-alert" role="alert">
            {loadError.value}
            {" "}
            <NButton text size="tiny" onClick={loadCurrent}>{"重试"}</NButton>
          </NAlert> : null}
          {(profileNotice.value && tab.value === 'profile') ? <NAlert type={profileRefreshFailed.value ? 'error' : 'info'} class="memory-alert">{profileNotice.value}</NAlert> : null}
          {(tab.value === 'messages') ? <div class="message-filters">
            <label>
              {"日期 "}
              <input
                onInput={event => { messagesDate.value = event.currentTarget.value; resetRecords() }}
                value={messagesDate.value}
                type="date"
                aria-label="发言日期"
               />
            </label>
            <NButton text size="small" onClick={() => { messagesDate.value = ''; resetRecords() }}>{"全部日期"}</NButton>
          </div> : null}
          <NSpin show={loading.value || (!selectedPerson.value && peopleLoading.value)}>
            {(tab.value === 'profile') ? <div class="memory-records">
              {(selectedPerson.value && (profile.value.length || portrait.value.length)) ? <article class="portrait-record">
                {((portrait.value) ?? []).map((item) => (<div key={item.id} class="profile-evidence">
                  <p class="memory-text">{item.content}</p>
                  <NTag size="tiny" bordered={false}>
                    {item.kind === 'inference' ? '归纳认识' : item.kind === 'event' ? '近期进展' : '综合资料'}
                  </NTag>
                  {(item.status !== 'current') ? <NTag size="tiny">
                    {({ended:'已结束',uncertain:'待确认',expired:'已过期'} as Record<string,string>)[item.status] || item.status}
                  </NTag> : null}
                  <NCollapse>
                    <NCollapseItem title="依据" name={String(item.id)}>
                      <span class="record-time">
                        {item.source_chat_type === 'private' ? '私聊' : '群聊'}
                        {" "}
                        {item.source_chat_id}
                      </span>
                      {((item.evidence) ?? []).map((e) => (<blockquote key={e.msg_id}>{e.quote}</blockquote>))}
                    </NCollapseItem>
                  </NCollapse>
                </div>))}
                <dl class="portrait-fields">
                  {((profile.value) ?? []).map((fact) => (<Fragment key={fact.field}>
                    <dt>{profileLabels[fact.field] || fact.field}</dt>
                    <dd>{fact.content}</dd>
                  </Fragment>))}
                </dl>
                <NCollapse class="portrait-evidence">
                  <NCollapseItem title="来源依据" name="evidence">
                    {((profile.value) ?? []).map((fact) => (<div key={fact.field} class="profile-evidence">
                      <span class="record-time">
                        {profileLabels[fact.field] || fact.field}
                        {" · 原始发言 "}
                        {fmtTs(fact.updated_at)}
                      </span>
                      <blockquote>{fact.evidence_quote}</blockquote>
                    </div>))}
                  </NCollapseItem>
                </NCollapse>
              </article> : (!selectedPerson.value) ? <div class="portrait-directory">
                {((people.value) ?? []).map((person) => (<button key={person.id} type="button" class="portrait-card" onClick={$event => { choosePerson(person) }}>
                  <span class="portrait-card-head">
                    <span class="memory-avatar">
                      {(avatar(person)) ? <img
                        src={avatar(person)}
                        alt=""
                        loading="lazy"
                        referrerpolicy="no-referrer"
                        onError={$event => { badAvatars.add(person.id) }}
                       /> : <span>{initial(person)}</span>}
                    </span>
                    <span class="identity-text">
                      <span class="identity-name">{person.name}</span>
                      <span class="identity-id">{identityLabel(person)}</span>
                    </span>
                  </span>
                  {(person.portrait_preview) ? <span class="portrait-preview">{person.portrait_preview}</span> : (person.profile?.length) ? <span class="portrait-preview">{person.profile.map(f => f.content).join('；')}</span> : <span class="record-time">{"暂无画像"}</span>}
                  {(person.profile_updated_at) ? <time class="record-time">
                    {"来源 "}
                    {fmtTs(person.profile_updated_at)}
                  </time> : null}
                </button>))}
              </div> : null}
              {(!loading.value && !peopleLoading.value && !loadError.value && !peopleError.value && (selectedPerson.value ? !profile.value.length && !portrait.value.length : !people.value.length)) ? <EmptyState title={selectedPerson.value ? '暂无人物画像' : '暂无匹配人物'} /> : null}
            </div> : (tab.value === 'messages') ? <div class="message-records">
              {((messages.value) ?? []).map((message) => (<article key={message.msg_id} class="memory-record message-record">
                <div class="record-meta">
                  <NTag size="tiny" bordered={false}>{message.conversation?.label}</NTag>
                  <time>{fmtTs(message.ts)}</time>
                </div>
                <p class="memory-text">{message.text || (message.has_image ? '图片消息' : '非文本消息')}</p>
                {(message.text && message.has_image) ? <span class="record-time">{"附图片"}</span> : null}
                {(message.text_truncated) ? <span class="record-time">{"正文已截取前 4000 字"}</span> : null}
              </article>))}
              {(!loading.value && !loadError.value && !messages.value.length) ? <EmptyState title="暂无发言" /> : null}
            </div> : <div class="memory-records">
              {((records.value) ?? []).map((record) => (<article key={record.id} class="memory-record">
                {(record.owner_type !== 'chat') ? <button type="button" class="record-owner" onClick={$event => { choosePerson(record.owner) }}>
                  <span class="memory-avatar small">
                    {(avatar(record.owner)) ? <img
                      src={avatar(record.owner)}
                      alt=""
                      loading="lazy"
                      referrerpolicy="no-referrer"
                      onError={$event => { badAvatars.add(record.owner.id) }}
                     /> : <span>{initial(record.owner)}</span>}
                  </span>
                  <span class="identity-name">{record.owner.name}</span>
                  <span class="record-qq mono">{record.owner.qq || record.owner_id}</span>
                </button> : <div class="record-owner">
                  <span class="memory-avatar small"><YtIcon name="chat" size={15} /></span>
                  <span class="identity-name">{record.conversation?.label || record.owner.name}</span>
                </div>}
                <p class="memory-text">{displayContent(record)}</p>
                <div class="record-meta">
                  <NTag size="tiny" bordered={false}>{sourceLabel(record)}</NTag>
                  <span>{record.conversation?.label || '来源未记录'}</span>
                  {(record.conversation?.chat_type === 'group' && record.group_card && record.group_card !== record.owner.name) ? <span>{record.group_card}</span> : null}
                  <time class="record-time">{tab.value === 'summaries' ? record.date : fmtTs(record.updated_at)}</time>
                  {(record.source_msg_id && record.conversation) ? <NButton text size="tiny" type="primary" onClick={$event => { showSource(record) }}>{"查看出处"}</NButton> : null}
                </div>
              </article>))}
              {(!loading.value && !loadError.value && !records.value.length) ? <EmptyState title={tab.value === 'summaries' ? '暂无摘要' : '暂无记忆'} /> : null}
            </div>}
          </NSpin>
          {(tab.value !== 'profile') ? <div class="memory-pagination">
            <span class="mono">
              {"共 "}
              {total.value}
              {" 条"}
            </span>
            <NPagination
              page={page.value}
              pageSize={24}
              itemCount={total.value}
              pageSlot={3}
              disabled={loading.value}
              onUpdatePage={changePage}
             />
          </div> : null}
        </NCard>
      </div>
      <NDrawer show={historyOpen.value} width={520} style={{ maxWidth: '100vw' }} onUpdateShow={closeHistory}>
        <NDrawerContent title="画像变更" closable>
          {(historyError.value) ? <NAlert type="error">
            {historyError.value}
            {" "}
            <NButton text size="tiny" onClick={loadHistory}>{"重试"}</NButton>
          </NAlert> : null}
          <NSpin show={historyLoading.value}>
            {((versions.value) ?? []).map((version) => (<article key={version.id} class="memory-record">
              <div class="record-meta">
                <NTag size="tiny" bordered={false}>{!version.source_valid ? '来源未核验' : version.current ? '当前资料' : '历史资料'}</NTag>
                <span>{profileLabels[version.field] || version.field}</span>
                <time>{fmtTs(version.source_ts)}</time>
              </div>
              <p class="memory-text">{version.content}</p>
              {(version.evidence_quote) ? <blockquote class="memory-text">{version.evidence_quote}</blockquote> : null}
              <div class="record-meta">
                <span>{version.conversation?.label || '来源未记录'}</span>
                {(version.source_valid) ? <NButton text size="tiny" type="primary" onClick={$event => { showVersionSource(version) }}>{"查看出处"}</NButton> : null}
              </div>
            </article>))}
            {(!historyLoading.value && !historyError.value && !versions.value.length) ? <EmptyState title="暂无变更记录" /> : null}
          </NSpin>
          {(historyTotal.value > 24) ? <NPagination
            page={historyPage.value}
            pageSize={24}
            itemCount={historyTotal.value}
            disabled={historyLoading.value}
            onUpdatePage={changeHistoryPage}
           /> : null}
        </NDrawerContent>
      </NDrawer>
      <NDrawer show={sourceOpen.value} width={520} style={{ maxWidth: '100vw' }} onUpdateShow={closeSource}>
        <NDrawerContent title={sourceData.value?.is_window ? '归纳出处' : '原消息'} closable>
          {(sourceError.value) ? <NAlert type="error" role="alert">
            {sourceError.value}
            {" "}
            <NButton text size="tiny" onClick={loadSource}>{"重试"}</NButton>
          </NAlert> : null}
          <NSpin show={sourceLoading.value}>
            {(sourceData.value?.conversation) ? <div class="source-conversation">{sourceData.value.conversation.label}</div> : null}
            {((sourceData.value?.messages || []) ?? []).map((message) => (<article key={message.msg_id} class="source-message">
              <div class="source-author">
                <span>{message.name || message.person_id}</span>
                <time>{fmtTs(message.ts)}</time>
              </div>
              <p>{message.text || (message.has_image ? '图片消息' : '空消息')}</p>
            </article>))}
            {(!sourceLoading.value && !sourceError.value && !sourceData.value?.messages?.length) ? <EmptyState title="来源未记录" /> : null}
            {(sourceData.value?.has_more) ? <span class="record-time">{"显示前 60 条消息"}</span> : null}
          </NSpin>
        </NDrawerContent>
      </NDrawer>
    </div>
  )
})
