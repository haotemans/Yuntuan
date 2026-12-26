import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize, type JSX } from 'nsh'
import { Button, Dialog, Popover } from 'nsh/base'
import { normalizePlatform, platformTitle } from '../platforms'
import { Panel, type PageProps } from './Panel'
import { channelTabs } from './channelTabs'
import { palette } from './palette'
import { Action, Field } from './ProfileFields'
import { Badge, Label, surface, type Theme } from './DataControls'

type Tab = 'profile' | 'messages' | 'memories' | 'summaries'
type Person = { id: string, name: string, qq?: string, platform?: string, avatar?: string, updated?: string,
  preview?: string, imported_only?: boolean, can_refresh?: boolean }
type Conversation = { id: string, chat_type?: string, label: string }
type Fact = { field: string, content: string, quote: string, updated: string }
type Portrait = { id: number, content: string, kind: string, status: string, source_chat_type: string,
  source_chat_id: string, evidence?: { msg_id: number, quote: string }[] }
type Version = { id: number, current: boolean, source_valid: boolean, field: string, content: string,
  time: string, evidence_quote: string, conversation?: Conversation }
type Message = { msg_id: number, time: string, text: string, person_id?: string, name?: string,
  has_image: boolean, text_truncated?: boolean, conversation?: Conversation }
type Memory = { id: number, owner_type: string, owner: Person, content: string, source: string, time: string,
  source_msg_id?: number, source_end_msg_id?: number, conversation?: Conversation, group_card?: string }
type Activity = {
  today_count: number, last_seen?: string, success: string, legacy_baseline?: number, legacy_messages?: number,
  pending: boolean, pending_messages?: number, processed_messages?: number, recent_pending_messages?: number,
  profile_refresh: { status?: string, attempt?: number, completed_at?: number },
  last_run?: { status: string, time: string, range: string, error_kind?: string, model: string, elapsed_ms: number,
    inspected_messages: number, updated_fields: number, repairs: number, rejected_updates: number }
}
type Source = { conversation?: Conversation, is_window?: boolean, has_more?: boolean, messages: Message[] }
type Page = { total: number, page: number }
type Directory = Page & { people: Person[], more: boolean }
type Contents = { records?: Memory[], messages?: Message[], profile?: Fact[], portrait?: Portrait[], page?: number, total?: number }
const tabs: { key: Tab, name: string }[] = [
  { key: 'profile', name: '人物画像' }, { key: 'messages', name: '原始发言' },
  { key: 'memories', name: '历史记忆' }, { key: 'summaries', name: '每日摘要' },
]
const labels: Record<string, string> = { preferred_name: '称呼', technical_preferences: '技术偏好',
  ongoing_projects: '进行中的项目', communication_style: '交流偏好', interests: '兴趣爱好' }
const states: Record<string, string> = { ended: '已结束', uncertain: '待确认', expired: '已过期' }
const inline = { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 10 }
const Calendar = nativeComponent<{ value: string, label: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value', 'label'], events: ['change'] })
const Image = nativeComponent<{ src: string }, { failed: { src: string } }>(
  'yuntuan.MemoryAvatar', { props: ['src'], events: ['failed'] })
let nextSession = 0

function identity(p: Person) {
  if (p.id === 'self') return '云团'
  if (p.qq) return 'QQ ' + p.qq
  return p.platform === 'qq_official' || p.id.startsWith('qq-official_') ? 'QQ 官方用户' : '渠道用户'
}
function failure(kind: string) {
  const errors: Record<string, string> = { invalid_json: '模型返回格式无效', invalid_evidence: '依据未通过校验',
    timeout: '整理超时', interrupted: '整理中断，待重新处理', request_failed: '模型请求失败',
    request_blocked: '模型请求受限', storage_failed: '整理存储失败' }
  return errors[kind] || (kind.startsWith('request_http_') ? '模型服务 HTTP ' + kind.slice(13) : '失败原因未记录')
}
function progress(a: Activity) {
  const state = a.last_run?.status || a.profile_refresh.status
  if (state === 'running') return (a.profile_refresh.attempt || 0) > Date.now() / 1000 - 300 ? '整理中' : '整理中断，待重新处理'
  if (state === 'failed') return a.last_run?.error_kind ? failure(a.last_run.error_kind) : '整理失败，原因未记录'
  if (state === 'updated') return '画像已更新'
  if (state === 'no_evidence') return '已检查，暂无新资料'
  if (a.pending) return '有新发言待整理'
  return a.profile_refresh.completed_at ? '已整理' : a.legacy_baseline ? '已有整理记录' : '尚未整理'
}
function sourceLabel(r: Memory) {
  if (r.source_end_msg_id) return '窗口归纳'
  if (r.source === 'explicit' && r.source_msg_id) return '消息记忆'
  return r.source === 'consolidation' ? '自动归纳' : '历史记忆'
}
function content(r: Memory, summaries: boolean) {
  return summaries && /^今日发言\s*\d+\s*条[。.]?$/.test(r.content.trim()) ? r.content.replace(/^今日发言/, '归纳窗口内发言') : r.content
}

function Avatar(props: Theme & { person: Person, size: number }) {
  const failed = signal('')
  return (
    <If when={props.person.avatar && failed() !== props.person.avatar} else={
      <Text style={{ width: props.size, height: props.size, borderRadius: props.size / 2, textAlign: 'center',
        lineHeight: props.size, fontSize: props.size * .42, backgroundColor: props.colors.primarySoft, color: props.colors.primary }}>
        {Array.from(props.person.name || '?')[0]}
      </Text>
    }>
      <Image src={props.person.avatar || ''} onFailed={event => failed.set(event.src)}
        style={{ width: props.size, height: props.size, borderRadius: props.size / 2 }} />
    </If>
  )
}

function Identity(props: Theme & { person: Person, large?: boolean, onPress?: () => void, active?: boolean }) {
  return (
    <View role={props.onPress ? 'button' : undefined} accessibilityLabel={props.onPress ? '选择人物 ' + props.person.name : undefined}
      onPress={props.onPress} style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, flex: props.large ? 1 : undefined,
        padding: props.onPress ? 8 : 0, borderRadius: 8, backgroundColor: props.active ? props.colors.primarySoft : undefined }}>
      <Avatar colors={props.colors} person={props.person} size={props.large ? 48 : 36} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontWeight: '600', fontSize: props.large ? 18 : 14, color: props.colors.text }}>{props.person.name}</Text>
        <Label colors={props.colors} muted text={identity(props.person)} />
      </View>
    </View>
  )
}

function Retry(props: Theme & { error: string, retry: () => void }) {
  return (
    <If when={props.error}>
      <View role="alert" style={{ ...inline, padding: 8, borderRadius: 8, backgroundColor: props.colors.dangerSoft }}>
        <Label colors={props.colors} text={props.error} danger />
        <Action colors={props.colors} label="重试" onPress={() => props.retry()} />
      </View>
    </If>
  )
}

function Fold(props: Theme & { title: string, children: JSX.Element }) {
  const open = signal(false)
  return (
    <View style={{ gap: 8, maxWidth: '100%' }}>
      <Button accessibilityLabel={props.title} expanded={open()} onPress={() => open.set(!open())}
        style={{ flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start', paddingVertical: 4 }}>
        <Label colors={props.colors} muted text={open() ? '▾' : '▸'} />
        <Label colors={props.colors} muted text={props.title} />
      </Button>
      <If when={open()}>{props.children}</If>
    </View>
  )
}

function ActivityInfo(props: Theme & { activity: Activity, today: () => void }) {
  const a = () => props.activity
  return (
    <View style={{ gap: 8 }}>
      <View role="group" accessibilityLabel="发言与整理进度" style={inline}>
        <Action label={'今天 ' + a().today_count + ' 条发言'} colors={props.colors} onPress={props.today} />
        <If when={a().last_seen}><Label colors={props.colors} muted text={'最近发言 ' + a().last_seen} /></If>
        <Label colors={props.colors} muted text={'最近成功整理 ' + a().success} />
        <If when={a().legacy_messages}><Label colors={props.colors} muted text={'旧基线 ' + a().legacy_messages + ' 条'} /></If>
        <Badge colors={props.colors} text={progress(a())}
          color={a().last_run?.status === 'failed' || a().profile_refresh.status === 'failed' ? props.colors.danger : props.colors.secondary} />
        <If when={a().pending_messages != null}>
          <Label colors={props.colors} muted text={'已处理 ' + (a().processed_messages || 0) + ' 条 · 待整理 ' + a().pending_messages + ' 条' +
            (a().recent_pending_messages ? '（近30天 ' + a().recent_pending_messages + ' 条）' : '')} />
        </If>
      </View>
      <If when={a().last_run}>
        {run => (
          <Fold colors={props.colors} title="整理详情">
            <View role="group" accessibilityLabel="整理运行记录" style={inline}>
              <Label colors={props.colors} muted text={'处理时间 ' + run().time} />
              <Label colors={props.colors} muted text={run().model + ' · ' + (run().elapsed_ms / 1000).toFixed(1) + ' 秒'} />
              <Label colors={props.colors} muted text={'读取 ' + run().inspected_messages + ' 条 · 更新 ' + run().updated_fields + ' 项'} />
              <If when={run().repairs}><Label colors={props.colors} muted text={'格式修复 ' + run().repairs + ' 次'} /></If>
              <If when={run().rejected_updates}><Label colors={props.colors} muted text={'未通过校验 ' + run().rejected_updates + ' 项'} /></If>
              <If when={run().range}><Label colors={props.colors} muted text={'原始发言 ' + run().range} /></If>
              <If when={run().error_kind}><Label colors={props.colors} danger text={failure(run().error_kind || '')} /></If>
            </View>
          </Fold>
        )}
      </If>
    </View>
  )
}

function Pager(props: Theme & { page: number, total: number, go: (page: number) => void }) {
  const pages = computed(() => Math.ceil(props.total / 24))
  const numbers = computed(() => Array.from({ length: Math.min(pages(), 5) },
    (_, i) => i + Math.max(1, Math.min(pages() - 4, props.page - 2))))
  return (
    <View role="group" accessibilityLabel="记录翻页" style={inline}>
      <Label colors={props.colors} muted text={'共 ' + props.total + ' 条'} />
      <If when={pages() > 1}>
        <Action colors={props.colors} name="上一页" label="‹" disabled={props.page <= 1} onPress={() => props.go(props.page - 1)} />
        <If when={numbers()[0] > 1}><Action colors={props.colors} name="第一页" label="«" onPress={() => props.go(1)} /></If>
        <Each of={numbers()} key="index">
          {n => <Action colors={props.colors} primary={props.page === n()} label={String(n())} onPress={() => props.go(n())} />}
        </Each>
        <If when={props.page + 2 < pages()}><Action colors={props.colors} name="最后一页" label="»" onPress={() => props.go(pages())} /></If>
        <Action colors={props.colors} name="下一页" label="›" disabled={props.page >= pages()} onPress={() => props.go(props.page + 1)} />
      </If>
    </View>
  )
}

function Conversations(props: Theme & { list: Conversation[], selected?: Conversation, choose: (c?: Conversation) => void }) {
  const open = signal(false), query = signal('')
  const options = computed(() => props.list.filter(c => c.label.toLowerCase().includes(query().trim().toLowerCase())))
  function choose(c?: Conversation) { open.set(false); query.set(''); props.choose(c) }
  return (
    <Popover open={open()} onOpenChange={e => { open.set(e.open); query.set('') }} placement="bottom" align="start"
      popupStyle={{ ...surface(props.colors), width: Math.min(310, windowSize().width - 36) }}
      trigger={<View role="combobox" accessibilityLabel="来源会话" accessibilityState={{ expanded: open() }}
        style={{ width: 190, borderWidth: 1, borderColor: props.colors.border, padding: 9, borderRadius: 8 }}>
        <Label colors={props.colors} text={(props.selected?.label || '全部会话') + '  ⌄'} />
      </View>}>
      <Field colors={props.colors} name="筛选会话" placeholder="搜索会话" value={query()} onChange={v => query.set(v)} disabled={false} />
      <Scroll style={{ maxHeight: windowSize().height * .4 }}>
        <Action colors={props.colors} label="全部会话" onPress={() => choose()} />
        <Each of={options()} key="index">
          {c => <View role="option" accessibilityLabel={c().label} onPress={() => choose(c())} style={{ padding: 10 }}
            hoverStyle={{ backgroundColor: props.colors.primarySoft }}><Label colors={props.colors} text={c().label} /></View>}
        </Each>
      </Scroll>
    </Popover>
  )
}

type Versions = Page & { versions: Version[] }
type Drawer = { kind: string, id?: number, page?: number }

export function Memories(props: PageProps) {
  const platform = normalizePlatform(props.url.split('?')[0].split('/')[2]) || ''
  const session = ++nextSession
  const colors = computed(() => palette(props.dark, props.preset))
  const compact = computed(() => windowSize().width < 900)
  const people = signal<Directory>({ page: 1, total: 0, more: false, people: [] })
  const tab = signal<Tab>('profile'), person = signal<Person | null>(null), date = signal(''), search = signal('')
  const chats = signal<Conversation[]>([]), conversation = signal<Conversation | undefined>(undefined)
  const data = signal<Contents>({}), activity = signal<Activity | null>(null)
  const drawer = signal<Drawer | null>(null), source = signal<Source | null>(null), versions = signal<Versions | null>(null)
  const notice = signal(''), page = signal(1)
  const fields = { people: signal(''), details: signal(''), activity: signal(''), refresh: signal(''), chats: signal(''), drawer: signal('') }
  type Slot = keyof typeof fields
  const loading = signal<Record<string, boolean>>({})
  const tokens: Record<string, number> = {}
  let stopped = false, debounce: ReturnType<typeof setTimeout> | undefined
  function cancel(slot: Slot) {
    tokens[slot] = (tokens[slot] || 0) + 1
    if (loading()[slot]) {
      host.post('memories.cancel', { session, slot })
      loading.set({ ...loading(), [slot]: false })
    }
    fields[slot].set('')
  }
  async function fetchData<T>(slot: Slot, resource: string, apply: (value: T) => void,
    options: Record<string, unknown> = {}, poll = false) {
    const token = tokens[slot] = (tokens[slot] || 0) + 1
    fields[slot].set('')
    loading.set({ ...loading(), [slot]: true })
    try {
      const result = await host.call(resource === 'refresh' ? 'memories.refresh' : 'memories.read', {
        session, slot, resource, platform, personId: person()?.id, search: search(),
        conversation: tab() === 'profile' ? undefined : conversation(), poll, ...options,
      }) as { data: T, error?: string, skipped?: boolean }
      if (stopped || tokens[slot] !== token || result.skipped) return
      if (result.error) fields[slot].set(result.error)
      else apply(result.data)
    } catch {
      if (!stopped && tokens[slot] === token) fields[slot].set('加载失败，请重试')
    } finally {
      if (!stopped && tokens[slot] === token) loading.set({ ...loading(), [slot]: false })
    }
  }
  function directory(n = people().page) { fetchData<Directory>('people', 'people', value => people.set(value), { page: n }) }
  function requestActivity(poll = false) {
    if (person()) fetchData<Activity>('activity', 'activity', value => activity.set(value), {}, poll)
    else cancel('activity')
  }
  function conversations() {
    fetchData<Conversation[]>('chats', 'conversations', value => {
      chats.set(value)
      const c = conversation()
      if (c && !value.some(v => v.id === c.id && v.chat_type === c.chat_type)) {
        conversation.set(undefined)
        if (tab() !== 'profile') { directory(1); load() }
      }
    })
  }
  function close() {
    drawer.set(null)
    cancel('drawer')
    source.set(null)
    versions.set(null)
  }
  function show(item: Drawer) {
    drawer.set(item)
    source.set(null)
    versions.set(null)
    if (item.kind === 'history') fetchData<Versions>('drawer', 'history', v => versions.set(v), { page: item.page || 1 })
    else fetchData<Source>('drawer', 'source', v => source.set(v), { kind: item.kind, id: item.id })
  }
  function load(n = 1, poll = false) {
    if (!poll) { page.set(n); data.set({}); close() }
    if (tab() === 'profile' && !person()) { cancel('details'); return }
    fetchData<Contents>('details', tab(), v => data.set(v), { page: n, date: date() }, poll)
  }
  function refresh() {
    directory()
    requestActivity()
    if (tab() !== 'profile') conversations()
    load()
  }
  async function choose(p: Person | null, target: Tab = 'profile') {
    cancel('refresh')
    notice.set('')
    activity.set(null)
    person.set(p)
    tab.set(target)
    conversation.set(undefined)
    chats.set([])
    cancel('chats')
    requestActivity()
    date.set('')
    if (target !== 'profile') conversations()
    load()
    if (p) {
      const today = await host.call('memories.read', { resource: 'today', session }) as { data: string }
      if (!stopped && person()?.id === p.id && tab() === 'profile') date.set(today.data)
    }
  }
  function changeTab(t: Tab) {
    tab.set(t)
    directory()
    if (t !== 'profile') conversations()
    load()
  }
  async function today() {
    const p = person()
    const result = await host.call('memories.read', { resource: 'today', session }) as { data: string }
    if (!stopped && p === person()) { date.set(result.data); changeTab('messages') }
  }
  function organize() {
    if (loading().refresh || !person() || person()?.can_refresh === false) return
    notice.set('')
    fetchData<{ status: string }>('refresh', 'refresh', value => {
      notice.set(value.status === 'updated' ? '画像已更新' : value.status === 'unchanged' ? '近期已整理，请稍后重试' : '未找到可确认的新资料')
      directory()
      requestActivity()
      if (tab() === 'profile') load()
    })
  }
  function query(text: string) {
    search.set(text)
    clearTimeout(debounce)
    debounce = setTimeout(() => { choose(null, tab() === 'profile' ? 'profile' : 'memories'); directory(1) }, 250)
  }
  directory(1)
  const tick = setInterval(() => {
    if (!person() || loading().refresh || loading().details || drawer()) return
    requestActivity(true)
    if (tab() === 'profile' || (tab() === 'messages' && page() === 1)) load(page(), true)
  }, 60000)
  cleanup(() => { stopped = true; clearTimeout(debounce); clearInterval(tick); host.post('memories.cancel', { session }) })
  return (
    <Panel page={props} title={'记忆库 · ' + platformTitle(platform)} subtitle={people().total + ' 位人物'}
      back={{ label: '返回平台列表', onPress: () => host.post('app.navigate', { url: '/memories' }) }}
      tabs={channelTabs(platform, 'memories')} tabLabel="渠道视图切换" tabsPosition="top"
      actions={[{ label: '刷新', onPress: refresh, disabled: loading().details || loading().people }]}>
      <View style={inline}>
        <View style={{ flexGrow: 1, minWidth: 180 }}>
          <Field colors={colors()} name="搜索记忆" placeholder="搜索昵称、账号或记忆内容" disabled={false} limit={100} value={search()} onChange={query} />
        </View>
        <If when={search()}><Action colors={colors()} label="清除搜索" onPress={() => query('')} /></If>
        <If when={tab() !== 'profile'}>
          <Conversations colors={colors()} list={chats()} selected={conversation()} choose={v => { conversation.set(v); directory(1); load() }} />
        </If>
      </View>
      <Retry colors={colors()} error={fields.chats()} retry={conversations} />
      <View style={{ flexDirection: compact() ? 'column' : 'row', gap: 16, alignItems: compact() ? 'stretch' : 'flex-start' }}>
        <View style={{ ...surface(colors()), width: compact() ? '100%' : 254 }}>
          <Label colors={colors()} strong text="人物" />
          <Action colors={colors()} primary={!person()} label="全部画像" onPress={() => { choose(null); directory(1) }} />
          <Retry colors={colors()} error={fields.people()} retry={() => directory()} />
          <Scroll style={{ maxHeight: compact() ? 170 : Math.max(280, windowSize().height - 360) }}>
            <Each of={people().people} key={p => p.id}>
              {p => <Identity colors={colors()} person={p()} active={person()?.id === p().id} onPress={() => choose(p())} />}
            </Each>
          </Scroll>
          <If when={people().more || people().page > 1}>
            <View style={inline}>
              <Action colors={colors()} label="上一页" disabled={people().page === 1 || loading().people} onPress={() => directory(people().page - 1)} />
              <Label colors={colors()} text={String(people().page)} />
              <Action colors={colors()} label="下一页" disabled={!people().more || loading().people} onPress={() => directory(people().page + 1)} />
            </View>
          </If>
        </View>
        <View role="region" accessibilityLabel="记忆内容" style={{ ...surface(colors()), flex: compact() ? undefined : 1, minWidth: 0 }}>
          <If when={person()}>
            {p => (
              <View style={{ gap: 12 }}>
                <View role="group" accessibilityLabel="已选人物" style={inline}>
                  <Identity colors={colors()} person={p()} large />
                  <Action colors={colors()} label="整理画像" disabled={loading().refresh || p().can_refresh === false} onPress={organize} />
                  <Action colors={colors()} label="画像变更" onPress={() => show({ kind: 'history' })} />
                  <Action colors={colors()} label="关系图谱" onPress={() => host.post('app.navigate', { url: '/relations/' + platform + '?person=' + encodeURIComponent(p().id) })} />
                </View>
                <If when={p().imported_only}><Badge colors={colors()} text="历史导入 · 未绑定当前渠道" /></If>
                <Fold colors={colors()} title="身份标识"><Label colors={colors()} text={p().id} /></Fold>
                <If when={notice()}><Label colors={colors()} text={notice()} /></If>
                <If when={fields.refresh()}><Text role="alert" style={{ color: colors().danger }}>{fields.refresh()}</Text></If>
                <Retry colors={colors()} error={fields.activity()} retry={requestActivity} />
                <If when={activity()}>{a => <ActivityInfo colors={colors()} activity={a()} today={today} />}</If>
              </View>
            )}
          </If>
          <If when={person() || tab() !== 'profile'} else={
            <View style={{ ...inline, justifyContent: 'space-between' }}>
              <Label colors={colors()} strong text="人物画像" />
              <Action colors={colors()} label="历史记录" onPress={() => changeTab('memories')} />
            </View>
          }>
            <View role="tablist" accessibilityLabel="记忆类型" style={inline}>
              <Each of={tabs.filter(t => person() || t.key !== 'messages')} key={t => t.key}>
                {t => <View role="tab" accessibilityLabel={t().name} accessibilityState={{ selected: tab() === t().key }}
                  onPress={() => changeTab(t().key)} style={{ padding: 8, borderRadius: 8, backgroundColor: tab() === t().key ? colors().primarySoft : colors().surface }}>
                  <Label colors={colors()} text={t().name} />
                </View>}
              </Each>
            </View>
          </If>
          <Retry colors={colors()} error={fields.details()} retry={() => load(page())} />
          <If when={loading().details || loading().people}><Text role="status" style={{ color: colors().muted }}>正在读取记忆…</Text></If>
          <If when={tab() === 'profile' && !person()}>
            <View role="region" accessibilityLabel="画像目录" style={{ ...inline, alignItems: 'stretch' }}>
              <Each of={people().people} key={p => p.id}>
                {p => (
                  <View role="button" accessibilityLabel={'查看画像 ' + p().name} onPress={() => choose(p())}
                    hoverStyle={{ backgroundColor: colors().primarySoft }}
                    style={{ ...surface(colors()), width: windowSize().width < 1100 ? '100%' : '49%' }}>
                    <Identity colors={colors()} person={p()} />
                    <Label colors={colors()} text={p().preview || '暂无画像'} />
                    <If when={p().updated}><Label colors={colors()} muted text={'来源 ' + p().updated} /></If>
                  </View>
                )}
              </Each>
              <If when={!loading().people && !people().people.length}><Label colors={colors()} text="暂无匹配人物" /></If>
            </View>
          </If>
          <If when={tab() === 'profile' && person() && (data().profile || data().portrait)}>
            <View web={{ element: 'article' }} accessibilityLabel="人物画像记录" style={{ gap: 10 }}>
              <Each of={data().portrait || []} key={p => p.id}>
                {p => (
                  <View style={surface(colors())}>
                    <Label colors={colors()} text={p().content} />
                    <View style={inline}>
                      <Badge colors={colors()} text={p().kind === 'inference' ? '归纳认识' : p().kind === 'event' ? '近期进展' : '综合资料'} />
                      <If when={p().status !== 'current'}><Badge colors={colors()} text={states[p().status] || p().status} /></If>
                    </View>
                    <Fold colors={colors()} title="依据">
                      <View style={{ gap: 4 }}>
                        <Label colors={colors()} muted text={(p().source_chat_type === 'private' ? '私聊 ' : '群聊 ') + p().source_chat_id} />
                        <Each of={p().evidence || []} key="index">
                          {e => <Label colors={colors()} text={'#' + e().msg_id + ' ' + e().quote} />}
                        </Each>
                      </View>
                    </Fold>
                  </View>
                )}
              </Each>
              <Each of={data().profile || []} key={f => f.field}>
                {f => <View style={inline}>
                  <Label colors={colors()} strong text={labels[f().field] || f().field} />
                  <Label colors={colors()} text={f().content} />
                </View>}
              </Each>
              <If when={data().profile?.length}>
                <Fold colors={colors()} title="来源依据">
                  <View style={{ gap: 8 }}>
                    <Each of={data().profile || []} key={f => f.field}>
                      {f => <View style={{ gap: 4 }}>
                        <Label colors={colors()} muted text={(labels[f().field] || f().field) + ' · 原始发言 ' + f().updated} />
                        <Text role="group" accessibilityLabel="原话" style={{ color: colors().text, fontSize: 14 }}>{f().quote}</Text>
                      </View>}
                    </Each>
                  </View>
                </Fold>
              </If>
              <If when={!data().profile?.length && !data().portrait?.length}><Label colors={colors()} text="暂无画像" /></If>
            </View>
          </If>
          <If when={tab() === 'messages'}>
            <View style={inline}>
              <Label colors={colors()} text="日期" />
              <Calendar label="发言日期" value={date()} style={{ width: 152, height: 34 }} onChange={e => { date.set(e.value); load() }} />
              <Action colors={colors()} label="全部日期" onPress={() => { date.set(''); load() }} />
            </View>
            <View role="region" accessibilityLabel="发言列表" style={{ gap: 8 }}>
              <Each of={data().messages || []} key={m => m.msg_id}>
                {m => <View web={{ element: 'article' }} accessibilityLabel="发言记录" style={surface(colors())}>
                  <Label colors={colors()} muted text={(m().conversation?.label || '') + ' · ' + m().time} />
                  <Label colors={colors()} text={m().text || (m().has_image ? '图片消息' : '空消息')} />
                  <If when={m().text && m().has_image}><Label colors={colors()} muted text="附图片" /></If>
                  <If when={m().text_truncated}><Label colors={colors()} muted text="正文已截取前 4000 字" /></If>
                </View>}
              </Each>
              <If when={data().total === 0}><Label colors={colors()} text="暂无原始发言" /></If>
            </View>
          </If>
          <If when={tab() === 'memories' || tab() === 'summaries'}>
            <View role="region" accessibilityLabel="历史记录列表" style={{ gap: 10 }}>
              <Each of={data().records || []} key={r => r.id}>
                {r => (
                  <View web={{ element: 'article' }} accessibilityLabel="记忆记录" style={surface(colors())}>
                    <If when={r().owner_type === 'person'} else={<Label colors={colors()} text={r().conversation?.label || r().owner.name} />}>
                      <View role="button" accessibilityLabel={'查看作者 ' + r().owner.name} style={{ flexDirection: 'row' }} onPress={() => choose(r().owner)}>
                        <Identity colors={colors()} person={r().owner} />
                      </View>
                    </If>
                    <Label colors={colors()} text={content(r(), tab() === 'summaries')} />
                    <View style={inline}>
                      <Badge colors={colors()} text={sourceLabel(r())} />
                      <Label colors={colors()} muted text={r().conversation?.label || '来源未记录'} />
                      <If when={r().group_card && r().group_card !== r().owner.name}><Label colors={colors()} muted text={r().group_card || ''} /></If>
                      <Label colors={colors()} muted text={r().time} />
                      <If when={r().source_msg_id && r().conversation}>
                        <Action colors={colors()} label="查看出处" onPress={() => show({ id: r().id, kind: tab() === 'summaries' ? 'summary' : 'memory' })} />
                      </If>
                    </View>
                  </View>
                )}
              </Each>
              <If when={data().total === 0}><Label colors={colors()} text="暂无匹配记录" /></If>
            </View>
          </If>
          <If when={data().total}><Pager colors={colors()} total={data().total || 0} page={data().page || page()} go={n => load(n)} /></If>
        </View>
      </View>
      <Dialog open={!!drawer()} onOpenChange={e => { if (!e.open) close() }} accessibilityLabel={drawer()?.kind === 'history' ? '画像变更' : '查看出处'}
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.34)' }}
        style={{ ...surface(colors()), width: Math.min(520, windowSize().width), height: windowSize().height, position: 'absolute', top: 0, right: 0 }}>
        <View style={{ ...inline, justifyContent: 'space-between' }}>
          <Label strong colors={colors()} text={drawer()?.kind === 'history' ? '画像变更' : source()?.is_window ? '归纳出处' : '原消息'} />
          <Action colors={colors()} name="关闭" label="×" onPress={close} />
        </View>
        <Retry colors={colors()} error={fields.drawer()} retry={() => { const d = drawer(); if (d) show(d) }} />
        <If when={loading().drawer}><Text role="status" style={{ color: colors().muted }}>正在读取…</Text></If>
        <Scroll style={{ flex: 1 }}>
          <View style={{ gap: 10 }}>
            <If when={versions()}>
              {v => <View style={{ gap: 12 }}>
                <Each of={v().versions} key={r => r.id}>
                  {r => <View web={{ element: 'article' }} accessibilityLabel="画像版本" style={surface(colors())}>
                    <Label strong colors={colors()} text={(labels[r().field] || r().field) + ' · ' + (r().current ? '当前资料' : '历史资料')} />
                    <Label muted colors={colors()} text={r().time} />
                    <Label colors={colors()} text={r().content} />
                    <Label colors={colors()} text={r().evidence_quote} />
                    <Label colors={colors()} muted text={r().conversation?.label || '来源未记录'} />
                    <If when={r().source_valid}><Action colors={colors()} label="查看出处" onPress={() => show({ kind: 'profile', id: r().id })} /></If>
                  </View>}
                </Each>
                <If when={!v().versions.length}><Label colors={colors()} text="暂无画像变更" /></If>
                <Pager colors={colors()} page={v().page} total={v().total} go={n => show({ kind: 'history', page: n })} />
              </View>}
            </If>
            <If when={source()}>
              {s => <View style={{ gap: 10 }}>
                <Text role="group" accessibilityLabel="出处会话" style={{ color: colors().secondary }}>{s().conversation?.label}</Text>
                <Each of={s().messages} key={m => m.msg_id}>
                  {m => <View web={{ element: 'article' }} accessibilityLabel="出处消息" style={surface(colors())}>
                    <Label muted colors={colors()} text={(m().name || m().person_id || '') + ' · ' + m().time} />
                    <Label colors={colors()} text={m().text || (m().has_image ? '图片消息' : '空消息')} />
                  </View>}
                </Each>
                <If when={!s().messages.length}><Label colors={colors()} text="来源未记录" /></If>
                <If when={s().has_more}><Label colors={colors()} muted text="显示前 60 条消息" /></If>
              </View>}
            </If>
          </View>
        </Scroll>
      </Dialog>
    </Panel>
  )
}
