import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { Action, Badge, Label, read, ReplayFilter, surface, type Theme } from './DataControls'
import { queueStates } from './data-options'
import { fmtAgo } from './elapsed'

const Calendar = nativeComponent<{ value: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value'], events: ['change'] })
const JsonCode = nativeComponent<{ source: string }>('yuntuan.JsonCode', { props: ['source'] })

type Row = { id?: number, key: string, date: string, ts: number, kind: string, title: string, detail?: string, payload: Record<string, any> }
type Message = {
  source: string, state: string, name: string, sender: string, text: string, retry: string, attempts: number, error?: string,
}
type Status = {
  skipped?: boolean, counts: Record<string, number>, warning: string, messages: Message[],
  policy?: { group_interval_secs: number, periodic_concurrency: number },
}
const kinds = [
  { value: 'MessageReceived', title: '收到消息' }, { value: 'DecisionMade', title: '策略决策' },
  { value: 'ImageReviewCompleted', title: '复看完成' }, { value: 'ChatLengthRecovery', title: '正文截断重试' },
  { value: 'BubbleSent', title: '发送回复' }, { value: 'ReplyInterrupted', title: '回复中断' },
  { value: 'ConsolidationDone', title: '记忆归纳' }, { value: 'MemoryWritten', title: '写入记忆' },
  { value: 'MoodChanged', title: '情绪变更' }, { value: 'ConfigReloaded', title: '配置重载' },
]
const states = queueStates.map(item => ({ value: item.key, title: item.label }))
const replies: Record<string, string> = { answer: '答疑', social: '自然接话', retort: '回怼', clarify: '澄清', state_uncertainty: '说明不确定' }
const scopes: Record<string, string> = { self: '云团专属', other: '其他图库', prefer_self: '优先云团' }
const heat: Record<string, string> = { quiet: '群聊安静', warming: '群聊渐热', lively: '群聊活跃', crowded: '群聊密集' }
const actions: Record<string, string> = { reply: '回应', ignore: '保持安静', send_meme: '发表情', start_task: '派发任务', invoke_skill: '调用技能' }
const triggers: Record<string, string> = { periodic: '群聊批次', immediate: '即时请求', task_result: '任务回聊', chat_loop: '聊天转路由' }
const compactModes: Record<string, string> = { social: '闲聊短答', exchange: '引用接话', image: '直接读图', image_text: '直接抄字', review: '局部复看', review_text: '复看文字' }
const reviewFailures: Record<string, string> = {
  timeout: '复看超时', image_source: '原图已变化或不可用', image_download: '无法读取原图',
  image_decode: '原图解码失败', image_provider: '视觉服务调用失败', image_storage: '复看记录保存失败',
  invalid_observation: '识别结果不可靠', character_count: '识别字符数不符'
}
const inline = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 } as const

function trigger(p: Row['payload']) {
  return (triggers[p.trigger] || p.trigger || '') + (p.trigger === 'periodic' ? ' · ' + (p.batch_message_ids?.length || 0) + ' 条' : '')
}
function action(p: Row['payload']) {
  return p.fallback ? '判断未完成' : actions[p.action] || p.action || ''
}
function summary(row: Row) {
  const p = row.payload
  return row.kind === 'DecisionMade' ? p.reason || action(p) : String(row.detail || p.text || p.chat_id || row.kind)
}
function color(kind: string, colors: PaletteTokens) {
  if (kind === 'BubbleSent' || kind === 'TaskFinished' || kind === 'reply') return colors.ok
  if (kind === 'ReplyInterrupted') return colors.danger
  if (['DecisionMade', 'TaskCreated', 'ConsolidationDone', 'send_meme'].includes(kind)) return colors.primary
  if (kind === 'MoodChanged' || kind === 'start_task') return '#b7791f'
  return colors.secondary
}

function seconds(value: number) {
  return value < 1 ? '不到 1 秒' : '约 ' + value + ' 秒'
}

function RecoveryBadge(props: Theme & { label: string, state?: string }) {
  return (
    <If when={props.state === 'recovered' || props.state === 'failed'}>
      <Badge colors={props.colors} color={props.state === 'recovered' ? props.colors.ok : props.colors.danger}
        text={props.label + (props.state === 'recovered' ? '截断已恢复' : '截断未恢复')} />
    </If>
  )
}

function Decision(props: Theme & { row: Row }) {
  const p = computed(() => props.row.payload)
  const policy = computed(() => p().policy)
  return (
    <View style={{ gap: 10 }}>
      <View style={inline}>
        <Badge colors={props.colors} color={p().fallback ? props.colors.danger : color(p().action, props.colors)} text={action(p())} />
        <If when={p().mood}><Badge colors={props.colors} text={p().mood} /></If>
      </View>
      <If when={p().anchor_msg_id}>
        <View role="group" accessibilityLabel="决策来源" style={{ gap: 5 }}>
          <Label colors={props.colors} strong text={p().sender_name || p().sender_pid} />
          <Label colors={props.colors} muted text={trigger(p())} />
          <Label colors={props.colors} muted text={'消息 #' + p().anchor_msg_id + ' · ' +
            (p().chat_type === 'private' ? '私聊 ' : '群聊 ') + p().chat_id} />
        </View>
      </If>
      <If when={p().elapsed_ms != null || !!p().timing}>
        <View role="group" accessibilityLabel="响应耗时" style={{ gap: 6, backgroundColor: props.colors.surfaceSoft, borderRadius: 10, padding: 12 }}>
          <View style={inline}>
            <If when={policy()?.quick_reply || !!compactModes[policy()?.compact]}>
              <Badge colors={props.colors} text={compactModes[policy()?.compact] || '直接短答'} />
            </If>
            <If when={p().timing?.review_saved}>
              <Badge colors={props.colors} color={props.colors.ok} text="已重新读图" />
              <If when={p().timing?.review_attempts != null && p().timing?.review_ms != null}>
                <Label colors={props.colors} text={(p().timing?.review_attempts === 0 ? '本机识字' : '视觉模型 ' +
                  p().timing?.review_attempts + ' 次') + ' · 复看 ' + p().timing?.review_ms + ' ms'} />
              </If>
            </If>
            <RecoveryBadge colors={props.colors} label="决策" state={policy()?.length_recovery} />
            <RecoveryBadge colors={props.colors} label="正文" state={p().timing?.chat_recovery} />
            <If when={policy()?.review_requested && p().timing?.review_saved === false && (p().timing?.first_reply_secs != null || !!p().timing?.review_failure)}>
              <Badge colors={props.colors} color={props.colors.danger} text={reviewFailures[p().timing?.review_failure] || '未取得复看记录'} />
            </If>
            <If when={p().timing?.first_reply_secs != null}>
              <Label colors={props.colors} strong text={'首条回复 ' + seconds(p().timing?.first_reply_secs)} />
            </If>
            <If when={p().timing?.to_decision_secs != null}>
              <Label colors={props.colors} muted text={'消息到决策完成 ' + seconds(p().timing?.to_decision_secs)} />
            </If>
          </View>
          <View style={inline}>
            <If when={p().elapsed_ms != null}><Label colors={props.colors} text={'决策 ' + p().elapsed_ms + ' ms'} /></If>
            <If when={p().timing?.router_ms != null}><Label colors={props.colors} text={'判断模型累计 ' + p().timing?.router_ms + ' ms'} /></If>
            <If when={p().timing?.chat_ms != null}><Label colors={props.colors} text={'对话和识图累计 ' + p().timing?.chat_ms + ' ms'} /></If>
            <If when={p().timing?.longest_chat_ms != null && p().timing?.longest_chat_ms < p().timing?.chat_ms}>
              <Label colors={props.colors} muted text={'对话和识图单次最长 ' + p().timing?.longest_chat_ms + ' ms'} />
            </If>
            <If when={p().timing?.queue_ms != null}><Label colors={props.colors} muted text={'模型最长排队 ' + p().timing?.queue_ms + ' ms'} /></If>
          </View>
          <If when={p().timing?.longest_chat_ms != null && p().timing?.longest_chat_ms < p().timing?.chat_ms}>
            <Label colors={props.colors} muted text="多次调用可能并行，累计耗时可超过实际等待时间。" />
          </If>
        </View>
      </If>
      <If when={p().reason}>
        <Text style={{ color: props.colors.text, backgroundColor: props.colors.primarySoft, fontSize: 13,
          padding: 10, borderRadius: 8 }}>{p().reason}</Text>
      </If>
      <If when={policy()?.activity}>
        {activity => (
          <View style={inline}>
            <Badge colors={props.colors} text={heat[activity().level] || activity().level} />
            <Label colors={props.colors} muted text={'近2分钟 ' + activity().human_messages_2min + ' 条 · ' + activity().active_speakers_2min + ' 人'} />
            <If when={policy()?.cooldown_secs}>
              <Label colors={props.colors} muted text={'参与间隔 ' + policy()?.cooldown_secs + ' 秒'} />
            </If>
          </View>
        )}
      </If>
      <If when={policy()}>
        {rule => (
          <View style={inline}>
            <Badge colors={props.colors} text={'建议动作: ' + rule().suggested_action} />
            <If when={rule().meme_plan}>
              {plan => <Badge colors={props.colors} text={'计划表情: ' + (scopes[plan().scope] || plan().scope) + ' · ' + plan().category} />}
            </If>
            <If when={p().reply_mode}><Badge colors={props.colors} text={'模式: ' + (replies[p().reply_mode] || p().reply_mode)} /></If>
            <If when={rule().memory_count > 0 || rule().memory_lookup_count != null}><Badge colors={props.colors} text={'初选记忆 ' + (rule().memory_count || 0) + ' 条'} /></If>
            <If when={rule().memory_lookup_count != null}><Badge colors={props.colors} text={'补查命中 ' + rule().memory_lookup_count + ' 条'} /></If>
            <If when={rule().recent_tension > 0}><Badge colors={props.colors} text={'近期火气 ' + rule().recent_tension + '/100'} /></If>
            <If when={rule().evidence_valid === false}><Badge colors={props.colors} text="依据未通过" color={props.colors.danger} /></If>
            <If when={rule().notes?.length}><Label colors={props.colors} danger text={rule().notes?.join('；')} /></If>
          </View>
        )}
      </If>
    </View>
  )
}

function Details(props: Theme & { row: Row }) {
  const json = computed(() => JSON.stringify(props.row.payload, null, 2) ?? '')
  const copied = signal('')
  const failed = signal('')
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0
  cleanup(() => { generation++; if (timer != null) clearTimeout(timer) })
  async function copy() {
    const request = ++generation
    const key = props.row.key
    if (timer != null) clearTimeout(timer)
    copied.set('')
    failed.set('')
    try {
      await read('data.copy', { text: json() }, '复制失败，请重试')
      if (request !== generation) return
      copied.set(key)
      timer = setTimeout(() => copied.set(''), 1600)
    } catch { if (request === generation) failed.set(key) }
  }
  return (
    <View style={{ gap: 12, minWidth: 0 }}>
      <View style={inline}>
        <Badge colors={props.colors} text={props.row.title} color={color(props.row.kind, props.colors)} />
        <Label colors={props.colors} muted text={props.row.date} />
      </View>
      <If when={props.row.kind === 'DecisionMade'}><Decision colors={props.colors} row={props.row} /></If>
      <View role="group" accessibilityLabel="事件 JSON" style={{ gap: 6 }}>
        <View style={{ alignItems: 'flex-end' }}>
          <Action colors={props.colors} label={copied() === props.row.key ? '已复制' : '复制'} onPress={copy} />
        </View>
        <If when={failed() === props.row.key}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>复制失败，请重试</Text></If>
        <JsonCode source={json()} style={{ width: '100%', minWidth: 0, maxHeight: Math.max(220, windowSize().height - 260),
          backgroundColor: props.colors.surfaceSoft, padding: 12, borderRadius: 10 }} />
      </View>
    </View>
  )
}

function Queue(props: Theme & { messages: Message[] }) {
  return (
    <View role="group" accessibilityLabel="队列消息" style={{ gap: 12 }}>
      <Each of={props.messages}>
        {m => (
          <View style={surface(props.colors)}>
            <View style={inline}>
              <Label colors={props.colors} strong text={m().name} />
              <Label colors={props.colors} muted text={m().sender} />
              <View style={{ flex: 1 }} />
              <Badge colors={props.colors} text={m().retry ? '等待重试' : states.find(item => item.value === m().state)?.title || m().state}
                color={['failed', 'uncertain'].includes(m().state) ? props.colors.danger : props.colors.secondary} />
            </View>
            <Label colors={props.colors} text={m().text} />
            <View style={inline}>
              <Label colors={props.colors} muted text={m().source} />
              <If when={m().attempts}><Label colors={props.colors} muted text={'累计失败 ' + m().attempts + ' 次'} /></If>
              <If when={m().retry}><Label colors={props.colors} muted text={m().retry} /></If>
            </View>
            <If when={m().error}>{error => <Label colors={props.colors} danger text={error()} />}</If>
            <If when={m().state === 'uncertain'}><Label colors={props.colors} danger text="执行结果待核实" /></If>
          </View>
        )}
      </Each>
      <If when={!props.messages.length}><Label colors={props.colors} muted text="暂无匹配消息" /></If>
    </View>
  )
}

function EventItem(props: Theme & { row: Row, selected: boolean, history: boolean, onSelect: () => void }) {
  const p = computed(() => props.row.payload)
  return (
    <Button onPress={() => props.onSelect()} accessibilityState={{ pressed: props.selected }}
      hoverStyle={{ borderColor: props.colors.primary }}
      style={{ ...surface(props.colors), gap: 8, alignItems: 'stretch', width: '100%', padding: 13,
        borderColor: props.selected ? props.colors.primary : props.colors.border }}>
      <View style={inline}>
        <Badge colors={props.colors} color={color(props.row.kind, props.colors)} text={props.row.title} />
        <If when={props.row.kind === 'DecisionMade' && action(p())}>
          <Badge colors={props.colors} color={p().fallback ? props.colors.danger : color(p().action, props.colors)} text={action(p())} />
        </If>
        <If when={p().trigger}><Badge colors={props.colors} text={trigger(p())} /></If>
        <Label colors={props.colors} muted text={props.history ? props.row.date : fmtAgo(props.row.ts)} />
      </View>
      <If when={p().sender_name}><Label colors={props.colors} muted text={p().sender_name} /></If>
      <Label colors={props.colors} text={summary(props.row)} />
      <If when={p().chat_id}>
        <Label colors={props.colors} muted text={p().chat_type === 'private' ? '私聊会话' : p().chat_type === 'group' ? '群聊会话' : '会话'} />
      </If>
    </Button>
  )
}

// A persisted ID is the page cursor, even if the live copy arrived first.
function merge(before: Row[], page: Row[]) {
  const seen = new Map<string, Row>()
  for (const row of before.concat(page)) {
    const existing = seen.get(row.key)
    if (!existing || (existing.id == null && row.id != null)) seen.set(row.key, row)
  }
  return Array.from(seen.values())
}

let nextSession = 0

export function Trace(props: PageProps) {
  const session = ++nextSession
  const rows = signal<Row[]>([])
  const selected = signal<Row | null>(null)
  const more = signal(false)
  const loading = signal(false)
  const status = signal<Status | null>(null)
  const statusError = signal('')
  const eventsError = signal('')
  const connected = signal(false)
  const view = signal('events')
  const queue = signal('')
  const kind = signal('')
  const date = signal('')
  const chat = signal('')
  const colors = computed(() => palette(props.dark))
  const narrow = computed(() => windowSize().width <= 620)
  const stacked = computed(() => windowSize().width <= 1080)
  const metrics = computed(() => queueStates.map(({ key, label }) => ({
    key, label, count: String(status()?.counts?.[key] ?? '—'),
    selected: view() === 'queue' && queue() === key,
    alert: (key === 'failed' || key === 'uncertain') && (status()?.counts?.[key] ?? 0) > 0,
  })))

  let disposed = false
  let statusBusy = false
  let requests = 0
  let pages = 0
  let arrivals: Row[] = []
  async function refreshStatus(poll = false) {
    const id = ++requests
    statusBusy = true
    try {
      const result = await read<Status>('data.status', { session, chat: chat(), state: queue(), poll }, '读取消息处理状态失败')
      if (id !== requests || result.skipped) return
      status.set(result)
      statusError.set('')
    } catch (err) {
      if (id === requests) statusError.set((err as Error).message)
    } finally {
      if (id === requests) statusBusy = false
    }
  }
  function showQueue(value: string) {
    view.set('queue')
    queue.set(value)
    refreshStatus()
  }
  async function fetchPage(before?: number) {
    const id = ++pages
    if (!before) { selected.set(null); rows.set([]); more.set(false) }
    arrivals = []
    loading.set(true)
    eventsError.set('')
    try {
      const result = await read<{ rows: Row[], more: boolean }>('data.events',
        { session, kind: kind(), chat: chat(), date: date(), before: before || null }, '读取决策记录失败')
      if (id !== pages) return
      rows.set(merge(before ? rows() : arrivals, result.rows))
      if (!before) selected.set(rows()[0] || null)
      more.set(result.more)
    } catch (err) {
      if (id === pages) eventsError.set((err as Error).message)
    } finally {
      if (id === pages) { loading.set(false); arrivals = [] }
    }
  }
  function reset() { refreshStatus(); fetchPage() }
  function changeDate(value: string) { date.set(value); fetchPage() }
  function loadMore() {
    const cursor = rows()[rows().length - 1]?.id
    if (more() && !loading() && cursor) fetchPage(cursor)
  }
  host.on('data.live', value => {
    const packet = value as { session: number, connected?: boolean, row?: Row }
    if (disposed || packet.session !== session) return
    if (packet.connected != null) connected.set(packet.connected)
    const row = packet.row
    if (!row || date() || (kind() && kind() !== row.kind)) return
    if (chat().trim() && String(row.payload.chat_id) !== chat().trim()) return
    if (rows().some(item => item.key === row.key)) return
    if (loading()) arrivals = [row, ...arrivals.slice(0, 299)]
    rows.set([row, ...rows().slice(0, 299)])
  })
  host.post('data.watch', { session })
  reset()
  const interval = setInterval(() => { if (!statusBusy) refreshStatus(true) }, 10000)
  cleanup(() => {
    disposed = true
    pages++
    requests++
    clearInterval(interval)
    host.post('data.unwatch', { session })
  })

  return (
    <Panel page={props} title="决策追踪" subtitle={rows().length + ' 条记录'}
      alert={[statusError(), view() === 'events' && eventsError()].filter(Boolean).join('\n')} warning={status()?.warning}
      actions={[{ label: '刷新', onPress: reset, disabled: loading() }]}
      tabLabel="追踪视图" tabs={[
        { label: '决策记录', selected: view() === 'events', onPress: () => view.set('events') },
        { label: '消息处理', selected: view() === 'queue', onPress: () => view.set('queue') },
      ]}>
      <View role="group" accessibilityLabel="决策追踪内容" style={{ gap: 14, minWidth: 0 }}>
        <View role="group" accessibilityLabel="消息处理状态" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Each of={metrics()} key={item => item.key}>
            {item => (
              <Button accessibilityLabel={item().label + ' ' + item().count}
                accessibilityState={{ pressed: item().selected }}
                onPress={() => showQueue(item().key)}
                hoverStyle={{ borderColor: colors().primary, backgroundColor: colors().primarySoft }}
                style={{ flexBasis: narrow() ? '28%' : 0, flexGrow: 1, minWidth: 0, borderRadius: 10,
                  paddingHorizontal: narrow() ? 8 : 14, paddingVertical: 10, gap: 4, alignItems: 'flex-start',
                  borderWidth: 1, borderColor: item().selected ? colors().primary : colors().border,
                  backgroundColor: item().selected ? colors().primarySoft : colors().surface }}>
                <Text style={{ color: colors().muted, fontSize: 12 }}>{item().label}</Text>
                <Text style={{ color: item().alert ? colors().danger : colors().text, fontSize: 20, fontWeight: '700' }}>
                  {item().count}
                </Text>
              </Button>
            )}
          </Each>
        </View>
        <If when={status()?.policy}>
          {policy => (
            <View style={inline}>
              <Label colors={colors()} muted text={'群聊 ' + policy().group_interval_secs + ' 秒'} />
              <Label colors={colors()} muted text="@ / 私聊即时" />
              <Label colors={colors()} muted text={'批次并发 ' + policy().periodic_concurrency} />
              <If when={status()?.counts?.retry_waiting}>
                <Label colors={colors()} muted text={status()?.counts?.retry_waiting + ' 条等待重试'} />
              </If>
            </View>
          )}
        </If>
        <View style={{ ...surface(colors()), ...inline, padding: 10 }}>
          <If when={view() === 'events'} else={
            <ReplayFilter label="处理状态" colors={colors()} value={queue()} options={states} disabled={false} clearable onChange={showQueue} />
          }>
            <ReplayFilter label="事件类型" colors={colors()} value={kind()} options={kinds} disabled={false} clearable
              onChange={value => { kind.set(value); reset() }} />
            <View style={inline}>
              <Label colors={colors()} text="日期" />
              <Calendar value={date()} onChange={event => changeDate(event.value)}
                style={{ width: 144, height: 32, borderWidth: 1, borderRadius: 7, paddingHorizontal: 6,
                  borderColor: colors().border, backgroundColor: colors().surface }} />
            </View>
            <If when={date()}><Action colors={colors()} label="清除日期" onPress={() => changeDate('')} /></If>
          </If>
          <Input accessibilityLabel="会话 ID" placeholder="会话 ID" value={chat()} onChange={({ value }) => chat.set(value)}
            onSubmit={({ text }) => { chat.set(text); reset() }}
            style={{ width: 166, height: 32, paddingHorizontal: 9, fontSize: 13, color: colors().text,
              placeholderColor: colors().muted, borderRadius: 7, borderWidth: 1, borderColor: colors().border }} />
          <Action colors={colors()} label="筛选" onPress={reset} />
          <View style={{ flex: 1 }} />
          <Badge colors={colors()} color={connected() && !date() ? colors().ok : colors().secondary}
            text={view() === 'events' && date() ? '历史记录' : connected() ? '实时流已连接' : '实时流已断开'} />
        </View>
        <If when={view() === 'queue'}>
          <If when={status()}>{result => <Queue colors={colors()} messages={result().messages} />}</If>
        </If>
        <If when={view() === 'events'}>
          <View style={{ flexDirection: stacked() ? 'column' : 'row', alignItems: 'flex-start', minWidth: 0, gap: 14 }}>
            <View style={{ width: stacked() ? '100%' : '56%', minWidth: 0, gap: 10 }}>
              <Scroll style={{ maxHeight: Math.min(760, windowSize().height * .64), minWidth: 0 }}>
                <View role="group" accessibilityLabel="追踪事件" style={{ gap: 10, minWidth: 0 }}>
                  <Each of={rows()} key={row => row.key}>
                    {row => (
                      <EventItem colors={colors()} row={row()} history={!!date()} selected={row().key === selected()?.key}
                        onSelect={() => selected.set(row())} />
                    )}
                  </Each>
                  <If when={!rows().length && !loading() && !eventsError()}>
                    <Label colors={colors()} muted text="暂无匹配事件" />
                  </If>
                </View>
              </Scroll>
              <If when={more()}>
                <Action colors={colors()} label="加载更早记录" onPress={loadMore} disabled={loading()} />
              </If>
            </View>
            <View role="group" accessibilityLabel="事件详情" style={{ ...surface(colors()), minWidth: 0,
              width: stacked() ? '100%' : '40%', flexGrow: 1 }}>
              <If when={selected()} else={<Label colors={colors()} muted text="选择左侧事件查看详情" />}>
                {row => <Details colors={colors()} row={row()} />}
              </If>
            </View>
          </View>
        </If>
      </View>
    </Panel>
  )
}
