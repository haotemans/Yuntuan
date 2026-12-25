import { api } from '../api'
import { useUiStore } from '../store/ui'
import { kindColor, kindLabel, eventSummary, fmtAgo, fmtUptime } from '../fmt'
import Sparkline from '../components/Sparkline'
import HourBars from '../components/HourBars'
import TokenHeatmap from '../components/TokenHeatmap'
import EmptyState from '../components/EmptyState'
import CountUp from '../components/CountUp'
import YtSkeleton from '../components/YtSkeleton'
import { subscribeWs } from '../ws'
import { mergeEventRows, messageEventKey } from '../event-feed'
import { Fragment } from 'preact'
import { RouterLink } from '../router'
import { NAlert, NButton, NCard, NSpace, NTag } from '../controls'
import { computed, onMounted, onUnmounted, reactive, ref, screen } from '../screen'
import './Dashboard.css'

const TREND_CAP = 40

export default screen(function Dashboard(props) {
  // Keep samples local to this mounted dashboard, including across refreshes.
  const trend = reactive({ inToday: [], outToday: [], decision: [], tasks: [] })
  /** @type {import('@preact/signals').Signal<Record<string, any>>} */
  const d = ref({})
  /** @type {import('@preact/signals').Signal<any[]>} */
  const recent = ref([])
  /** @type {import('@preact/signals').Signal<{ in: number, out: number }[]>} */
  const hourSeries = ref(Array.from({ length: 24 }, () => ({ in: 0, out: 0 })))
  const hasHourData = ref(false)
  const metricsLoadingFirst = ref(true), eventsLoadingFirst = ref(true)
  const authoritativeHours = ref(false)
  const refreshing = ref(false)
  const heatmapRefresh = ref(0)
  const metricsError = ref(''), eventsError = ref('')
  const loadError = computed(() => metricsError.value || eventsError.value)
  const ui = useUiStore()
  let timer = null
  let metricsTimer = null, metricsPending = false, metricsAgain = false, stopped = false
  let liveDuringLoad = null
  let metricsRequest = null, eventsRequest = null
  const seenMessages = new Set()

  const connectionTags = computed(() => {
    if (Array.isArray(d.value.platforms) && d.value.platforms.length) {
      const platforms = d.value.platforms.filter(p => p && typeof p.id === 'string')
      const enabled = platforms.filter(p => p.state !== 'disabled')
      return (enabled.length ? enabled : platforms).map(p => ({
        id:p.id, tone:p.state === 'online' ? 'success' : p.state === 'error' ? 'error' : 'default',
        label:`${p.id === 'qq_official' ? 'QQ 官方 Bot' : p.id === 'onebot' ? 'OneBot' : p.id} ${p.state === 'online' ? '已连接' : p.state === 'disabled' ? '未启用' : p.state === 'connecting' || p.state === 'reconnecting' ? '连接中' : p.state === 'error' ? '连接异常' : '未连接'}`,
      }))
    }
    return [{id:'onebot',tone:d.value.adapter_connected ? 'success' : 'default',label:d.value.adapter_connected == null ? '连接状态待更新' : `OneBot ${d.value.adapter_connected ? '已连接' : '未连接'}`}]
  })

  function requestError(error, label, previous) {
    const timeout = ['ECONNABORTED','ETIMEDOUT'].includes(error?.code)
    const invalid = error?.message === 'invalid_dashboard' || error?.message === 'invalid_events'
    return `${label}${timeout ? '请求超时' : invalid ? '返回格式异常' : '暂时无法加载'}，点击刷新重试。${previous ? '当前保留上次成功的数据。' : ''}`
  }

  function rememberMessage(event) {
    const key = messageEventKey(event)
    if (key == null) return true
    if (seenMessages.has(key)) return false
    seenMessages.add(key)
    if (seenMessages.size > 2000) seenMessages.delete(seenMessages.values().next().value)
    return true
  }

  function queueMetricsRefresh() {
    if (metricsTimer || stopped) return
    metricsTimer = setTimeout(() => { metricsTimer = null; void loadMetrics() }, 1000)
  }

  function sample(key, v) {
    if (typeof v !== 'number') return
    const arr = trend[key]
    arr.push(v)
    if (arr.length > TREND_CAP) arr.shift()
  }

  const statCards = computed(() => [
    { label: '今日接收消息', value: d.value.messages_in_today, points: trend.inToday, color: 'var(--yt-primary)' },
    { label: '今日发送回复', value: d.value.messages_out_today, points: trend.outToday, color: 'var(--yt-ok)' },
    { label: '策略决策次数', value: d.value.decision_calls_today, points: trend.decision, color: 'var(--yt-violet)' },
    { label: '运行中任务', value: d.value.active_tasks, points: trend.tasks, color: 'var(--yt-warning)' },
  ])

  const memMb = computed(() => Math.round((d.value.mem_rss_bytes ?? 0) / 1048576))
  const cpuType = computed(() => {
    const c = d.value.cpu_percent ?? 0
    if (c >= 80) return 'error'
    if (c >= 50) return 'warning'
    return 'success'
  })

  function fmtNum(n) {
    if (n == null) return '0'
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
    return String(n)
  }
  function fmtCpu(c) {
    return (c ?? 0).toFixed(1) + '%'
  }

  function aggregateHours(events) {
    const midnight = new Date()
    midnight.setHours(0, 0, 0, 0)
    const t0 = Math.floor(midnight.getTime() / 1000)
    const buckets = Array.from({ length: 24 }, () => ({ in: 0, out: 0 }))
    let any = false
    for (const e of events) {
      if (!e.ts || e.ts < t0) continue
      const h = new Date(e.ts * 1000).getHours()
      if (e.kind === 'MessageReceived') { buckets[h].in++; any = true }
      else if (e.kind === 'BubbleSent') { buckets[h].out++; any = true }
    }
    return { buckets, any }
  }

  async function loadMetrics() {
    if (metricsPending) { metricsAgain = true; return }
    metricsPending = true
    const request = metricsRequest = new AbortController()
    try {
      const offset = -new Date().getTimezoneOffset()
      const { data } = await api.get(`/dashboard?utc_offset_minutes=${offset}`, {signal:request.signal})
      if (stopped) return
      if (!data || !['messages_in_today','messages_out_today','decision_calls_today','active_tasks'].every(key => Number.isFinite(data[key]))) throw new Error('invalid_dashboard')
      if (data.hour_series != null && (!Array.isArray(data.hour_series) || data.hour_series.length !== 24 || !data.hour_series.every(h => Number.isFinite(h?.in) && h.in >= 0 && Number.isFinite(h?.out) && h.out >= 0))) throw new Error('invalid_dashboard')
      d.value = data
      if (data.hour_series) {
        hourSeries.value = data.hour_series
        hasHourData.value = data.hour_series.some(h => h.in > 0 || h.out > 0)
        authoritativeHours.value = true
      }
      metricsError.value = ''
      ui.setMood(data.mood)
      sample('inToday', data.messages_in_today)
      sample('outToday', data.messages_out_today)
      sample('decision', data.decision_calls_today)
      sample('tasks', data.active_tasks)
    } catch (error) {
      if (!stopped) metricsError.value = requestError(error,'运行指标',d.value.messages_in_today != null)
    } finally {
      metricsLoadingFirst.value = false
      metricsPending = false
      if (metricsAgain) { metricsAgain = false; queueMetricsRefresh() }
    }
  }

  async function load() {
    if (refreshing.value || stopped) return
    refreshing.value = true
    try { await Promise.allSettled([loadMetrics(),loadEvents()]) }
    finally { refreshing.value = false }
  }

  async function loadEvents() {
    liveDuringLoad = []
    const request = eventsRequest = new AbortController()
    try {
      const { data } = await api.get('/events?limit=500', {signal:request.signal})
      if (stopped) return
      if (!Array.isArray(data?.events)) throw new Error('invalid_events')
      const events = mergeEventRows([...liveDuringLoad, ...data.events])
      for (const event of events) rememberMessage(event)
      recent.value = events.slice(0, 8)
      if (!authoritativeHours.value) {
        const { buckets, any } = aggregateHours(events)
        hourSeries.value = buckets
        hasHourData.value = any
      }
      eventsError.value = ''
    } catch (error) {
      if (!stopped) eventsError.value = requestError(error,'事件流',recent.value.length > 0)
    } finally {
      liveDuringLoad = null
      eventsLoadingFirst.value = false
    }
  }

  function onWsEvent(ev) {
    if (stopped || !ev || !ev.kind || !rememberMessage(ev)) return
    const now = Math.floor(Date.now() / 1000)
    if (['MessageReceived', 'BubbleSent', 'DecisionMade', 'TaskCreated', 'TaskFinished'].includes(ev.kind)) {
      // A database snapshot may already include a live event. Refresh authoritative
      // counters in batches rather than adding that same event to them again.
      queueMetricsRefresh()
    }
    const item = { _k: Math.random(), kind: ev.kind, payload: ev.payload ?? ev, ts: ev.ts ?? now }
    if (ev.kind === 'DecisionMade' && item.payload.mood) ui.setMood(item.payload.mood)
    if (liveDuringLoad) { liveDuringLoad.unshift(item); liveDuringLoad.length = Math.min(liveDuringLoad.length, 500) }
    recent.value = mergeEventRows([item, ...recent.value], 8)
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0)
    const t0 = Math.floor(midnight.getTime() / 1000)
    if (!authoritativeHours.value && item.ts >= t0) {
      const h = new Date(item.ts * 1000).getHours()
      if (ev.kind === 'MessageReceived') { hourSeries.value[h].in++; hasHourData.value = true }
      else if (ev.kind === 'BubbleSent') { hourSeries.value[h].out++; hasHourData.value = true }
    }
  }

  let off = null
  onMounted(() => {
    load()
    timer = setInterval(load, 60000)
    off = subscribeWs(onWsEvent)
  })
  onUnmounted(() => { stopped = true; metricsRequest?.abort(); eventsRequest?.abort(); clearInterval(timer); clearTimeout(metricsTimer); off && off() })

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>{"总览"}</h1>
          {(d.value.uptime_secs != null) ? <span class="yt-page-sub mono">
            {"运行 "}
            {fmtUptime(d.value.uptime_secs)}
          </span> : null}
        </div>
        <NSpace align="center" size={10}>
          {((connectionTags.value) ?? []).map((platform) => (<NTag key={platform.id} size="small" type={platform.tone} bordered={false}>{platform.label}</NTag>))}
          <NButton size="small" secondary loading={refreshing.value} onClick={() => { heatmapRefresh.value++; void load() }}>{"刷新"}</NButton>
        </NSpace>
      </div>
      {(loadError.value) ? <NAlert type="warning" bordered={false}>{loadError.value}</NAlert> : null}
      <div class="dashboard-stats">
        {((statCards.value) ?? []).map((s) => (<Fragment key={s.label}>
          <NCard class="stat-card" size="small">
            <div class="stat-label">
              <span class="stat-chip" style={{ background: s.color }} />
              {" "}
              {s.label}
            </div>
            <div class="stat-foot">
              <span class="stat-num mono">
                {(s.value != null) ? <CountUp value={s.value} /> : <Fragment>{"—"}</Fragment>}
              </span>
              {(s.points.length > 1) ? <Sparkline points={s.points} color={s.color} /> : null}
            </div>
          </NCard>
        </Fragment>))}
      </div>
      <TokenHeatmap refresh={heatmapRefresh.value} />
      <div class="dashboard-columns">
        <div class="dashboard-main">
          <NCard
            title="24 小时消息分布"
            size="small"
            slots={{ headerExtra: () => (<>
              <span class="chart-legend">
                <span>
                  <i class="legend-in" />
                  {"收到"}
                </span>
                <span>
                  <i class="legend-out" />
                  {"发送"}
                </span>
              </span>
            </>) }}
          >
            {(metricsLoadingFirst.value || (!authoritativeHours.value && eventsLoadingFirst.value && !metricsError.value)) ? <YtSkeleton height={190} /> : (hasHourData.value) ? <HourBars hours={hourSeries.value} /> : (metricsError.value || (!authoritativeHours.value && eventsError.value)) ? <EmptyState title="消息统计暂不可用" /> : <EmptyState title="今日暂无消息记录" />}
          </NCard>
          <NCard
            title="实时事件流"
            size="small"
            slots={{ headerExtra: () => (<>
              <RouterLink to="/trace" class="card-link">{"全部记录"}</RouterLink>
            </>) }}
          >
            {(eventsLoadingFirst.value) ? <YtSkeleton height={180} /> : <Fragment>
              {(recent.value.length) ? <div>
                {((recent.value) ?? []).map((e) => (<div key={e.id ?? e._k} class="mini-event">
                  <span class="mini-dot" style={{ background: kindColor(e.kind) }} />
                  <span class="mini-kind">{kindLabel(e.kind)}</span>
                  <span class="mini-text" title={eventSummary(e)}>{eventSummary(e)}</span>
                  <span class="mini-time">{fmtAgo(e.ts)}</span>
                </div>))}
              </div> : <EmptyState title={eventsError.value ? '事件流暂不可用' : '暂无实时事件'} />}
            </Fragment>}
          </NCard>
        </div>
        <NCard title="资源与模型消耗" class="resource-card" size="small">
          <div class="resource-block">
            <div class="resource-label">
              <span>{"CPU 占用"}</span>
              <NTag size="tiny" type={cpuType.value} bordered={false}>
                {d.value.cpu_percent == null ? '待采样' : cpuType.value === 'error' ? '高负载' : cpuType.value === 'warning' ? '中等' : '正常'}
              </NTag>
            </div>
            <div class="resource-value mono">{d.value.cpu_percent == null ? '—' : fmtCpu(d.value.cpu_percent)}</div>
            <div class="resource-meter">
              <span
                style={{ width: `${Math.min(100, Math.max(0, d.value.cpu_percent ?? 0))}%`, background: cpuType.value === 'error' ? 'var(--yt-danger)' : cpuType.value === 'warning' ? 'var(--yt-warning)' : 'var(--yt-primary)' }}
               />
            </div>
          </div>
          <div class="resource-block">
            <div class="resource-label">
              <span>{"进程内存"}</span>
              {(d.value.mem_total_bytes) ? <span class="mono resource-cap">
                {"/ "}
                {fmtNum(Math.round(d.value.mem_total_bytes / 1048576))}
                {" MB"}
              </span> : null}
            </div>
            <div class="resource-value mono">
              {d.value.mem_rss_bytes == null ? '—' : memMb.value}
              {" "}
              <small>{"MB"}</small>
            </div>
          </div>
          <div class="resource-block">
            <div class="resource-label">
              <span>{"今日 Token 总量"}</span>
              <span class="mono resource-cap">
                {d.value.llm_calls_today ?? '—'}
                {" 次调用"}
              </span>
            </div>
            <div class="resource-value mono">{d.value.tokens_today == null ? '—' : fmtNum(d.value.tokens_today)}</div>
            <div class="token-split">
              <div class="token-item">
                <span class="k">{"输入"}</span>
                <span class="v mono">
                  {d.value.tokens_in_today == null ? '—' : fmtNum(d.value.tokens_in_today)}
                </span>
              </div>
              <div class="token-item">
                <span class="k">{"输出"}</span>
                <span class="v mono">
                  {d.value.tokens_out_today == null ? '—' : fmtNum(d.value.tokens_out_today)}
                </span>
              </div>
            </div>
          </div>
          <div class="resource-block last">
            <div class="resource-label">
              <span>{"累计 Token 总量"}</span>
              <span class="mono resource-cap">
                {d.value.llm_calls_total ?? '—'}
                {" 次调用"}
              </span>
            </div>
            <div class="resource-value mono">{d.value.tokens_total == null ? '—' : fmtNum(d.value.tokens_total)}</div>
            <div class="token-split">
              <div class="token-item">
                <span class="k">{"输入"}</span>
                <span class="v mono">
                  {d.value.tokens_in_total == null ? '—' : fmtNum(d.value.tokens_in_total)}
                </span>
              </div>
              <div class="token-item">
                <span class="k">{"输出"}</span>
                <span class="v mono">
                  {d.value.tokens_out_total == null ? '—' : fmtNum(d.value.tokens_out_total)}
                </span>
              </div>
            </div>
          </div>
        </NCard>
      </div>
    </div>
  )
})
