import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Link } from 'nsh/base'
import { Cloud } from './Navigation'
import { fmtAgo } from './elapsed'
import { palette, type PaletteTokens } from './palette'

type Theme = { colors: PaletteTokens }
type Hour = { in: number, out: number }
type Metrics = {
  messages_in_today: number, messages_out_today: number, decision_calls_today: number, active_tasks: number
  uptime?: string, adapter_connected?: boolean, platforms?: { id: string, state: string }[], hour_series?: Hour[]
  cpu_percent?: number, mem_rss_bytes?: number, mem_total_bytes?: number
  tokens_today?: number, tokens_in_today?: number, tokens_out_today?: number, llm_calls_today?: number
  tokens_total?: number, tokens_in_total?: number, tokens_out_total?: number, llm_calls_total?: number
}
type Feed = {
  session: number, sequence: number, changed?: boolean, hours?: Hour[]
  now: number, prepend: boolean
  rows: { kind: string, label: string, text: string, ts?: number }[]
}
type Cell = {
  weekday: number, hour: number, date: string, tokens: number, calls: number, input_tokens: number
  output_tokens: number, cache_hit_rate: number, est_cost_usd: number, is_peak: boolean
}
type Usage = {
  revision: number, models: string[], day: Cell, hour: Cell
  summary: { total_tokens: number, total_calls: number, cache_hit_rate: number, est_cost_usd: number,
    p95_hourly_tokens: number, p95_daily_tokens: number }
}

const CountUp = nativeComponent<{ value: string }>('yuntuan.CountUp', { props: ['value'] })
const Sparkline = nativeComponent<{ points: number[], color: string }>('yuntuan.Sparkline', { props: ['points', 'color'] })
const HourBars = nativeComponent<{ hours: Hour[] }>('yuntuan.HourBars', { props: ['hours'] })
const UsageGrid = nativeComponent<{ grid: { revision: number, hourly: boolean } }, { inspect: { hourly: boolean, cell: Cell } }>(
  'yuntuan.UsageGrid', { props: ['grid'], events: ['inspect'] })

function panel(colors: PaletteTokens, compact: boolean) {
  return { backgroundColor: colors.surface, borderRadius: compact ? 20 : 24,
    minWidth: 0, padding: compact ? 16 : 24, gap: 16 }
}
function format(n?: number, precision = 1) {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 1e6) return (n / 1e6).toFixed(precision) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}
function usd(n: number) {
  return !Number.isFinite(n) ? '—' : n > 0 && n < .01 ? '<$0.01' : '$' + n.toFixed(2)
}

function Heading(props: Theme & { label: string }) {
  return <Text role="header" accessibilityLevel={2} style={{ fontSize: 18, fontWeight: '600', color: props.colors.text }}>{props.label}</Text>
}

function Option(props: Theme & { label: string, active: boolean, segment?: boolean, pick: () => void }) {
  return (
    <Button onPress={props.pick} accessibilityLabel={props.label} accessibilityState={{ pressed: props.active }}
      style={{ width: props.segment ? 84 : 'auto', maxWidth: '100%', paddingHorizontal: props.segment ? 6 : 12,
        paddingVertical: 7, alignItems: 'center', borderRadius: 18,
        backgroundColor: props.active ? (props.segment ? props.colors.surface : props.colors.primarySoft) : props.colors.surfaceSoft }}>
      <Text style={{ fontSize: 13, fontWeight: props.active ? '600' : '400',
        color: props.active ? (props.segment ? props.colors.text : props.colors.primary) : props.colors.secondary }}>{props.label}</Text>
    </Button>
  )
}

function Inspector(props: Theme & { item: Cell, hourly: boolean }) {
  const label = computed(() => {
    if (!props.hourly) return props.item.date
    const hour = String(props.item.hour).padStart(2, '0')
    return '周' + '一二三四五六日'[props.item.weekday] + ' ' + hour + ':00–' + hour + ':59'
  })
  return (
    <View role="group" accessibilityLabel="用量详情" accessibilityLiveRegion="polite"
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
      <View style={{ flexDirection: 'row', maxWidth: '100%', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <Text style={{ fontSize: 13, color: props.colors.text, fontWeight: '600' }}>{label()}</Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>{'总计 ' + format(props.item.tokens, 2)}</Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>
          {'输入 / 输出 ' + format(props.item.input_tokens, 2) + ' / ' + format(props.item.output_tokens, 2)}
        </Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>{'缓存命中 ' + (props.item.cache_hit_rate ?? '—') + '%'}</Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>{'调用 ' + props.item.calls + ' 次'}</Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>{'估算 ' + usd(props.item.est_cost_usd)}</Text>
        <If when={props.item.is_peak}>
          <Text style={{ fontSize: 13, color: props.colors.peak }}>{props.hourly ? '高峰时段' : '峰值日'}</Text>
        </If>
      </View>
      <View role="group" accessibilityLabel="热度图例" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={{ fontSize: 12, color: props.colors.muted }}>低</Text>
        <Each of={[0, .22, .46, .72, 1]} key={level => level}>
          {level => <View style={{ width: 10, height: 10, borderRadius: 2, opacity: level() || 1,
            backgroundColor: level() ? props.colors.primary : props.colors.surfaceSoft }} />}
        </Each>
        <Text style={{ fontSize: 12, color: props.colors.muted }}>高</Text>
        <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: props.colors.peak }} />
        <Text style={{ fontSize: 12, color: props.colors.muted }}>峰值</Text>
      </View>
    </View>
  )
}

function connections(data?: Metrics) {
  if (!Array.isArray(data?.platforms) || !data.platforms.length) {
    return [{ id: 'onebot', state: data?.adapter_connected ? 'online' : 'offline',
      label: data?.adapter_connected == null ? '连接状态待更新' : data.adapter_connected ? 'OneBot 已连接' : 'OneBot 未连接' }]
  }
  const all = data.platforms.filter(p => p && typeof p.id === 'string')
  const enabled = all.filter(p => p.state !== 'disabled')
  const names: Record<string, string> = { onebot: 'OneBot', qq_official: 'QQ 官方 Bot', web_chat: '网页聊天' }
  const states: Record<string, string> = { online: '已连接', disabled: '未启用', connecting: '连接中', reconnecting: '连接中', error: '连接异常' }
  return (enabled.length ? enabled : all).map(p => ({
    id: p.id, state: p.state, label: (names[p.id] || p.id) + ' ' + (states[p.state] || '未连接'),
  }))
}

function Consumption(props: Theme & { label: string, tokens?: number, calls?: number, input?: number, output?: number }) {
  return (
    <View role="group" accessibilityLabel={props.label} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ color: props.colors.secondary, fontSize: 13 }}>{props.label}</Text>
        <Text style={{ color: props.colors.muted, fontSize: 12 }}>{(props.calls ?? '—') + ' 次调用'}</Text>
      </View>
      <Text style={{ color: props.colors.text, fontSize: 24, fontWeight: '600' }}>{format(props.tokens)}</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Each of={['输入', '输出']} key={label => label}>
          {label => (
            <View role="group" accessibilityLabel={label()} style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontSize: 12, color: props.colors.muted }}>{label()}</Text>
              <Text style={{ fontSize: 14, color: props.colors.text, fontWeight: '600' }}>{format(label() === '输入' ? props.input : props.output)}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  )
}

function Resources(props: Theme & { data?: Metrics, stacked: boolean, compact: boolean }) {
  const cpu = computed(() => props.data?.cpu_percent)
  const load = computed(() => (cpu() ?? 0) >= 80 ? props.colors.danger : (cpu() ?? 0) >= 50 ? '#d97706' : props.colors.primary)
  const mb = (n: number) => Math.round(n / 1048576)
  return (
    <View role="region" accessibilityLabel="资源与模型消耗" style={{ ...panel(props.colors, props.compact), width: props.stacked ? '100%' : 310 }}>
      <Heading colors={props.colors} label="资源与模型消耗" />
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: props.colors.secondary, fontSize: 13 }}>CPU 占用</Text>
          <Text style={{ color: load(), fontSize: 12 }}>
            {cpu() == null ? '待采样' : cpu()! >= 80 ? '高负载' : cpu()! >= 50 ? '中等' : '正常'}
          </Text>
        </View>
        <Text style={{ color: props.colors.text, fontSize: 24, fontWeight: '600' }}>{cpu() == null ? '—' : cpu()!.toFixed(1) + '%'}</Text>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: props.colors.surfaceSoft }}>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: load(), width: `${Math.min(100, Math.max(0, cpu() ?? 0))}%` }} />
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: props.colors.border, opacity: .7 }} />
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: props.colors.secondary, fontSize: 13 }}>进程内存</Text>
          <If when={props.data?.mem_total_bytes}>
            {n => <Text style={{ color: props.colors.muted, fontSize: 12 }}>{'/ ' + format(mb(n())) + ' MB'}</Text>}
          </If>
        </View>
        <Text style={{ color: props.colors.text, fontSize: 24, fontWeight: '600' }}>
          {(props.data?.mem_rss_bytes == null ? '—' : mb(props.data.mem_rss_bytes)) + ' MB'}
        </Text>
      </View>
      <View style={{ height: 1, backgroundColor: props.colors.border, opacity: .7 }} />
      <Consumption colors={props.colors} label="今日 Token 总量" tokens={props.data?.tokens_today}
        calls={props.data?.llm_calls_today} input={props.data?.tokens_in_today} output={props.data?.tokens_out_today} />
      <View style={{ height: 1, backgroundColor: props.colors.border, opacity: .7 }} />
      <Consumption colors={props.colors} label="累计 Token 总量" tokens={props.data?.tokens_total}
        calls={props.data?.llm_calls_total} input={props.data?.tokens_in_total} output={props.data?.tokens_out_total} />
    </View>
  )
}

let nextSession = 0

export default function Dashboard(props: { dark: boolean, collapsed: boolean }) {
  const session = ++nextSession
  const colors = computed(() => palette(props.dark))
  const viewport = computed(() => windowSize().width)
  const padding = computed(() => viewport() < 900 ? 16 : Math.min(40, viewport() * .025))
  const width = computed(() => viewport() - (viewport() < 900 ? 0 : props.collapsed ? 64 : 276) - 2 * padding())
  const stacked = computed(() => viewport() <= 1080 || width() <= 820)
  const compact = computed(() => width() < 620)
  const columns = computed(() => width() < 288 ? 1 : viewport() <= 1080 || width() <= 900 ? 2 : 4)
  const data = signal<Metrics | undefined>(undefined)
  const platforms = computed(() => connections(data()))
  const samples = signal<number[][]>([[], [], [], []])
  const cards = computed(() => [
    { label: '今日接收消息', value: data()?.messages_in_today, points: samples()[0] },
    { label: '今日发送回复', value: data()?.messages_out_today, points: samples()[1] },
    { label: '策略决策次数', value: data()?.decision_calls_today, points: samples()[2] },
    { label: '运行中任务', value: data()?.active_tasks, points: samples()[3] },
  ])
  const slots = 8
  const rows = signal<(Feed['rows'][number] & { slot: number })[]>([])
  const clock = signal(0)
  const hours = signal<Hour[]>([])
  const firstMetrics = signal(true), firstEvents = signal(true)
  const metricsError = signal(''), eventsError = signal('')
  const refreshing = signal(false)
  const hourly = signal(false), model = signal('')
  const models = signal<string[]>([])
  const failed = signal(false), loading = signal(true)
  const usage = signal<Usage | null>(null)
  const summary = computed(() => usage()?.summary)
  const p95 = computed(() => (hourly() ? summary()?.p95_hourly_tokens : summary()?.p95_daily_tokens) ?? 0)
  const day = signal<Cell | null>(null), hour = signal<Cell | null>(null)
  let stopped = false, authoritative = false, sequence = 0, filter = 0
  let pending = false, again = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function queueRefresh() {
    if (timer != null || stopped) return
    timer = setTimeout(() => { timer = undefined; loadMetrics() }, 1000)
  }

  function message(label: string, error: string, previous: boolean) {
    return label + error + '，点击刷新重试。' + (previous ? '当前保留上次成功的数据。' : '')
  }

  async function loadMetrics() {
    if (pending) { again = true; return }
    pending = true
    try {
      const result = await host.call('dashboard.metrics', { session }) as { data?: Metrics, error?: string }
      if (stopped) return
      const d = result.data
      if (!d) {
        metricsError.set(message('运行指标', result.error || '暂时无法加载', !!data()))
        return
      }
      data.set(d)
      if (d.hour_series) {
        authoritative = true
        hours.set(d.hour_series)
      }
      const values = [d.messages_in_today, d.messages_out_today, d.decision_calls_today, d.active_tasks]
      samples.set(samples().map((last, i) => [...last.slice(-39), values[i]]))
      metricsError.set('')
    } catch {
      if (!stopped) metricsError.set(message('运行指标', '暂时无法加载', !!data()))
    } finally {
      pending = false
      if (!stopped) firstMetrics.set(false)
      if (again) { again = false; queueRefresh() }
    }
  }

  function accept(feed: Feed) {
    if (stopped || feed.session !== session) return
    if (feed.changed) queueRefresh()
    if (feed.sequence <= sequence) return
    sequence = feed.sequence
    clock.set(feed.now)
    if (!feed.prepend || feed.rows.length) {
      // Put new events in the slots just evicted from the tail. Retained
      // rows keep both their key and their object when their position moves.
      const count = Math.min(feed.rows.length, slots)
      const keep = feed.prepend ? rows().slice(0, slots - count) : []
      const head = ((keep[0]?.slot ?? 0) + slots - count) % slots
      const next = feed.rows.slice(0, count).map((item, i) => ({ ...item, slot: (head + i) % slots }))
      rows.set(next.concat(keep))
    }
    if (!authoritative && feed.hours) hours.set(feed.hours)
  }

  async function loadEvents() {
    try {
      const feed = await host.call('dashboard.events', { session }) as Feed & { error?: string }
      if (stopped) return
      if (feed.error) eventsError.set(message('事件流', feed.error, rows().length > 0))
      else { accept(feed); eventsError.set('') }
    } catch {
      if (!stopped) eventsError.set(message('事件流', '暂时无法加载', rows().length > 0))
    } finally {
      if (!stopped) firstEvents.set(false)
    }
  }

  async function refresh() {
    if (stopped || refreshing()) return
    refreshing.set(true)
    await Promise.all([loadMetrics(), loadEvents()])
    if (!stopped) refreshing.set(false)
  }

  async function loadUsage() {
    const request = ++filter
    loading.set(true)
    failed.set(false)
    try {
      const result = await host.call('dashboard.heatmap', { session, model: model() }) as Usage
      if (stopped || request !== filter) return
      if (!result?.summary) { failed.set(true); return }
      models.set(['', ...result.models])
      day.set(result.day)
      hour.set(result.hour)
      usage.set(result)
    } catch {
      if (!stopped && request === filter) failed.set(true)
    } finally {
      if (!stopped && request === filter) loading.set(false)
    }
  }
  function pick(name: string) {
    if (name === model()) return
    model.set(name)
    usage.set(null)
    loadUsage()
  }

  host.on('dashboard.live', value => accept(value as Feed))
  host.post('dashboard.open', { session })
  refresh()
  loadUsage()
  const interval = setInterval(refresh, 60000)
  cleanup(() => {
    stopped = true
    if (timer != null) clearTimeout(timer)
    clearInterval(interval)
    host.post('dashboard.close', { session })
  })

  const waiting = computed(() => firstMetrics() || (!data()?.hour_series && !authoritative && firstEvents() && !metricsError()))
  const hasHours = computed(() => hours().some(h => h.in > 0 || h.out > 0))
  // Reserve the month/hour line, row gaps and room for a non-overlay scrollbar.
  const gridHeight = computed(() => hourly() ? 196 : 64 + 7 * Math.max(14, Math.min(22, (width() - 248) / 52)))

  return (
    <Scroll style={{ flex: 1 }}>
      <View web={{ element: 'main' }} accessibilityLabel="云团总览" style={{ padding: padding(), gap: compact() ? 16 : 20 }}>
        <View role="group" accessibilityLabel="总览摘要" style={{ ...panel(colors(), compact()),
          paddingHorizontal: compact() ? 18 : 28, gap: compact() ? 20 : 24 }}>
          <View role="region" accessibilityLabel="运行概况" style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: compact() ? 12 : 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flexDirection: 'row', flex: 1, flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
                  <Text role="header" accessibilityLevel={1} style={{ fontSize: compact() ? 32 : 40, fontWeight: '600', color: colors().text }}>总览</Text>
                  <If when={data()?.uptime}>
                    {uptime => <Text style={{ color: colors().muted, fontSize: 14 }}>{'运行 ' + uptime()}</Text>}
                  </If>
                </View>
                <If when={compact() && width() >= 310}>
                  <Cloud width={Math.min(112, width() * .26)} />
                </If>
              </View>
              <View style={{ flexDirection: 'row', maxWidth: '100%', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <Each of={platforms()} key={platform => platform.id}>
                  {platform => (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: 8 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4,
                        backgroundColor: platform().state === 'online' ? colors().ok : platform().state === 'error' ? colors().danger : colors().muted }} />
                      <Text style={{ fontSize: 14, color: platform().state === 'error' ? colors().danger : colors().secondary }}>
                        {platform().label}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingTop: 4 }}>
                <Link href="/capabilities" openWith="app" accessibilityLabel="能力账本" onOpen={() => host.post('app.navigate', { url: '/capabilities' })}
                  style={{ backgroundColor: colors().accent, borderRadius: 24, paddingHorizontal: 24, height: 42, justifyContent: 'center' }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: colors().onAccent }}>能力账本</Text>
                </Link>
                <Button accessibilityLabel="刷新" disabled={refreshing()} onPress={() => { refresh(); loadUsage() }}
                  style={{ backgroundColor: colors().surface, borderRadius: 24, width: 92, height: 42, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontSize: 15, color: colors().text }}>{refreshing() ? '刷新中…' : '刷新'}</Text>
                </Button>
              </View>
            </View>
            <If when={!compact()}>
              <Cloud width={Math.min(274, width() * .26)} />
            </If>
          </View>
          <View role="region" accessibilityLabel="运行指标" style={{ flexDirection: 'row', flexWrap: 'wrap', paddingTop: 4 }}>
            <Each of={cards()} key={card => card.label}>
              {card => (
                <View role="group" accessibilityLabel={card().label} style={{ minWidth: 0, gap: 4, paddingTop: 16,
                  flexBasis: columns() === 4 ? '25%' : columns() === 2 ? '50%' : '100%' }}>
                  <Text style={{ fontSize: 14, color: colors().secondary }}>{card().label}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: compact() ? 6 : 18 }}>
                    <CountUp value={String(card().value ?? '—')} style={{ flex: 1, height: 38 }} />
                    <If when={card().points.length > 1 && (!compact() || String(card().value).length <= 5)}>
                      <Sparkline points={card().points} color={colors().primary} style={{ width: '36%', maxWidth: 108, height: 34 }} />
                    </If>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </View>
        <If when={metricsError() || eventsError()}>
          <View style={{ backgroundColor: colors().dangerSoft, padding: 12, borderRadius: 8 }}>
            <Text role="alert" style={{ color: colors().danger, fontSize: 14 }}>{metricsError() || eventsError()}</Text>
          </View>
        </If>
        <View role="region" accessibilityLabel="Token 消耗热力图" accessibilityState={{ busy: loading() }} style={panel(colors(), compact())}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Heading colors={colors()} label="Token 消耗热力图" />
            <View role="group" accessibilityLabel="热力图维度" style={{ flexDirection: 'row', gap: 4, padding: 3,
              backgroundColor: colors().surfaceSoft, borderRadius: 22 }}>
              <Option segment colors={colors()} label="52 周日度" active={!hourly()} pick={() => hourly.set(false)} />
              <Option segment colors={colors()} label="7×24 时段" active={hourly()} pick={() => hourly.set(true)} />
            </View>
          </View>
          <If when={!!summary() || models().length > 1 || !!model()}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
              <If when={summary()}>
                {sum => (
                  <View style={{ flexDirection: 'row', maxWidth: '100%', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
                    <Text style={{ color: colors().secondary, fontSize: 13 }}>{'近 52 周 ' + format(sum().total_tokens, 2)}</Text>
                    <Text style={{ color: colors().secondary, fontSize: 13 }}>{'缓存命中 ' + sum().cache_hit_rate + '%'}</Text>
                    <Text accessibilityHint="每百万 Token 估算美元费用，未命中输入 $0.50、命中输入 $0.10、输出 $2.00，实际费用以服务商账单为准"
                      style={{ color: colors().secondary, fontSize: 13 }}>{'估算 ' + usd(sum().est_cost_usd)}</Text>
                    <If when={p95() > 0}>
                      <Text style={{ color: colors().secondary, fontSize: 13 }}>{'P95 峰值 ≥ ' + format(p95(), 2)}</Text>
                    </If>
                  </View>
                )}
              </If>
              <If when={models().length > 1 || !!model()}>
                <View role="group" accessibilityLabel="按模型筛选" style={{ flexDirection: 'row', maxWidth: '100%', gap: 6, flexWrap: 'wrap' }}>
                  <Each of={models()} key={name => 'model:' + name}>
                    {name => <Option colors={colors()} label={name() || '全部模型'} active={model() === name()} pick={() => pick(name())} />}
                  </Each>
                </View>
              </If>
            </View>
          </If>
          <If when={failed()}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text role="alert" style={{ color: colors().danger, fontSize: 13, flex: 1 }}>
                {usage() ? '热力图加载失败，保留上次成功的数据。' : '热力图加载失败。'}
              </Text>
              <Button onPress={loadUsage} accessibilityLabel="重试" style={{ padding: 8 }}>
                <Text style={{ fontSize: 13, color: colors().primary }}>重试</Text>
              </Button>
            </View>
          </If>
          <If when={loading() && !usage()}>
            <Text role="status" style={{ color: colors().muted, fontSize: 13 }}>正在加载用量…</Text>
          </If>
          <If when={usage()}>
            {result => (
              <If when={!!result().summary.total_tokens || !!result().summary.total_calls}
                else={<Text style={{ color: colors().muted, fontSize: 13 }}>近 52 周暂无 Token 消耗记录</Text>}>
                <UsageGrid grid={{ revision: result().revision, hourly: hourly() }}
                  onInspect={event => (event.hourly ? hour : day).set(event.cell)}
                  style={{ height: gridHeight() }} />
                <View style={{ height: 1, backgroundColor: colors().border, opacity: .7 }} />
                <If when={hourly() ? hour() : day()}>
                  {item => <Inspector item={item()} hourly={hourly()} colors={colors()} />}
                </If>
              </If>
            )}
          </If>
        </View>
        <View role="group" accessibilityLabel="消息与资源"
          style={{ flexDirection: stacked() ? 'column' : 'row', alignItems: 'flex-start', gap: compact() ? 16 : 20 }}>
          <View role="group" accessibilityLabel="消息与事件"
            style={{ flexGrow: 1, flexBasis: stacked() ? 'auto' : 0, minWidth: 0, width: stacked() ? '100%' : 'auto', gap: compact() ? 16 : 20 }}>
            <View role="region" accessibilityLabel="24 小时消息分布" style={panel(colors(), compact())}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Heading colors={colors()} label="24 小时消息分布" />
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                  <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: props.dark ? '#627e6b' : '#93a698' }} />
                  <Text style={{ color: colors().secondary, fontSize: 12 }}>收到</Text>
                  <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: colors().primary }} />
                  <Text style={{ color: colors().secondary, fontSize: 12 }}>发送</Text>
                </View>
              </View>
              <If when={!waiting() && hasHours()} else={
                <View style={{ height: 190, alignItems: 'center', justifyContent: 'center', borderRadius: 8,
                  backgroundColor: waiting() ? colors().surfaceSoft : colors().surface }}>
                  <Text style={{ fontSize: 13, color: colors().muted }}>
                    {waiting() ? '正在加载消息统计…' : metricsError() || (!authoritative && eventsError()) ? '消息统计暂不可用' : '今日暂无消息记录'}
                  </Text>
                </View>
              }>
                <HourBars hours={hours()} style={{ height: Math.min(300, Math.max(186, (width() - (stacked() ? 48 : 378)) / 3.8)) }} />
              </If>
            </View>
            <View role="region" accessibilityLabel="实时事件流" style={panel(colors(), compact())}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Heading colors={colors()} label="实时事件流" />
                <View role="link" accessibilityLabel="全部记录" onPress={() => host.post('app.navigate', { url: '/trace' })} style={{ padding: 6 }}>
                  <Text style={{ color: colors().primary, fontSize: 13 }}>全部记录</Text>
                </View>
              </View>
              <If when={!firstEvents() && !rows().length}>
                <Text style={{ fontSize: 13, color: colors().muted }}>{eventsError() ? '事件流暂不可用' : '暂无实时事件'}</Text>
              </If>
              <If when={firstEvents() && !rows().length}>
                <View style={{ height: 180, backgroundColor: colors().surfaceSoft, borderRadius: 8 }} />
              </If>
              <Each of={rows()} key={row => row.slot}>
                {item => (
                  <View role="group" accessibilityLabel={'事件 · ' + item().label}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 4 }}>
                    <Text style={{ color: item().kind === 'RuntimeFailure' || item().kind === 'ReplyInterrupted'
                      ? colors().danger : colors().text, fontSize: 13 }}>{item().label}</Text>
                    <Text role="group" accessibilityLabel="事件摘要" accessibilityHint={item().text}
                      style={{ flex: 1, minWidth: 0, color: colors().secondary, fontSize: 13, numberOfLines: 1 }}>{item().text}</Text>
                    <Text style={{ color: colors().muted, fontSize: 12 }}>{fmtAgo(item().ts, clock())}</Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
          <Resources colors={colors()} data={data()} stacked={stacked()} compact={compact()} />
        </View>
      </View>
    </Scroll>
  )
}
