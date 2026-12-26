import { api, isLoggedIn } from '../api'
import { mergeEventRows, messageEventKey } from '../event-feed'
import { eventSummary, fmtUptime, kindLabel } from '../fmt'
import { useUiStore } from '../store/ui'
import { subscribeWs } from '../ws'
import '../components/HourBars.css'
import '../components/Sparkline.css'
import '../views/Dashboard.css'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const pad = n => String(n).padStart(2, '0')
const emptyHours = () => Array.from({ length: 24 }, () => ({ in: 0, out: 0 }))
const offset = () => -new Date().getTimezoneOffset()
let player, current

function validHeatmap(result) {
  const validCell = item => Number.isFinite(item?.tokens) && Number.isFinite(item.calls)
    && Number.isInteger(item.level) && item.level >= 0 && item.level <= 4
  return Number.isFinite(result?.summary?.total_tokens) && Number.isFinite(result.summary.total_calls)
    && Array.isArray(result.models) && result.models.every(model => typeof model === 'string')
    && Array.isArray(result.daily) && result.daily.length === 364
    && result.daily.every(d => validCell(d) && typeof d.date === 'string' && WEEKDAYS[d.weekday])
    && Array.isArray(result.weekday_hours) && result.weekday_hours.length === 7
    && result.weekday_hours.every((row, day) => Array.isArray(row) && row.length === 24
      && row.every((c, hour) => validCell(c) && c.weekday === day && c.hour === hour))
}

async function heatmap(session, model) {
  session.filter?.abort()
  const request = session.filter = new AbortController()
  const query = new URLSearchParams({ days: '364', utc_offset_minutes: String(offset()) })
  if (model) query.set('model', model)
  const { data } = await api.get('/dashboard/token-heatmap?' + query, { signal: request.signal })
  if (request.signal.aborted || !validHeatmap(data)) throw Error('invalid_heatmap')
  // Keep the immutable 532-bucket snapshot beside its grid. Only its identifier,
  // summary and the inspected cells need to cross the WebAssembly boundary.
  const peak = data.daily.findIndex(d => d.date === data.summary.peak_day)
  const active = peak >= 0 ? peak : data.daily.findLastIndex(d => d.tokens > 0)
  const day = active >= 0 ? active : 363
  const hours = data.weekday_hours.flat()
  const hour = Math.max(0, hours.findIndex(c => c.is_peak))
  session.usage = { daily: data.daily, hours, day, hour }
  return { revision: ++session.revision, models: data.models, summary: data.summary, day: data.daily[day], hour: hours[hour] }
}

async function metrics(session) {
  const { data } = await api.get('/dashboard?utc_offset_minutes=' + offset(), { signal: session.abort.signal })
  if (session !== current) return
  const hours = data?.hour_series
  if (!data || !['messages_in_today', 'messages_out_today', 'decision_calls_today', 'active_tasks']
    .every(key => Number.isFinite(data[key])) || (hours != null && (!Array.isArray(hours) || hours.length !== 24
      || !hours.every(h => Number.isFinite(h?.in) && h.in >= 0 && Number.isFinite(h?.out) && h.out >= 0)))) {
    return { error: '返回格式异常' }
  }
  if (hours) session.hours = null
  useUiStore().setMood(data.mood)
  return { data: { ...data, uptime: data.uptime_secs == null ? '' : fmtUptime(data.uptime_secs) } }
}

// Older servers have no hour_series. Use local calendar hours only until a
// successful authoritative snapshot arrives, never increment its counters.
function countHour(session, item) {
  if (!session.hours || !item.ts || item.ts * 1000 < new Date().setHours(0, 0, 0, 0)) return
  const bucket = session.hours[new Date(item.ts * 1000).getHours()]
  if (!bucket) return
  if (item.kind === 'MessageReceived') bucket.in++
  if (item.kind === 'BubbleSent') bucket.out++
}

function remember(session, item) {
  const key = messageEventKey(item)
  if (key == null) return true
  if (session.seen.has(key)) return false
  session.seen.add(key)
  if (session.seen.size > 2000) session.seen.delete(session.seen.values().next().value)
  return true
}

function summary(item) {
  return {
    id: messageEventKey(item) ?? (item.id != null ? 'event:' + item.id : item._key),
    kind: item.kind, label: kindLabel(item.kind), text: eventSummary(item), ts: item.ts,
  }
}

// HTTP snapshots replace the list. Once the snapshot has settled, send only
// the newly arrived summaries. Never retain complete payloads in the visible list.
function preview(session, incremental = false) {
  const prepend = incremental && !session.pending && session.canAppend && session.added < 8
  const rows = prepend ? session.rows.slice(0, session.added) : session.rows
  session.added = 0
  session.canAppend = incremental && !session.pending
  return { session: session.id, sequence: ++session.sequence, hours: session.hours,
    now: Math.floor(Date.now() / 1000), prepend, rows }
}

async function events(session) {
  session.pending ??= []
  try {
    const { data } = await api.get('/events?limit=500', { signal: session.abort.signal })
    if (session !== current) return
    if (!Array.isArray(data?.events)) return { error: '返回格式异常' }
    const rows = mergeEventRows([...session.pending, ...data.events.filter(e => e && typeof e.kind === 'string')])
    if (session.hours) session.hours = emptyHours()
    for (const item of rows) {
      remember(session, item)
      countHour(session, item)
    }
    session.rows = rows.slice(0, 8).map(item => summary(item.id == null && !item._key ? { ...item, _key: 'row:' + ++session.uid } : item))
    return preview(session)
  } finally {
    session.pending = null
  }
}

function receive(session, event) {
  if (session !== current || !event?.kind || !remember(session, event)) return
  const item = { kind: event.kind, ts: event.ts ?? Math.floor(Date.now() / 1000),
    payload: event.payload ?? event, _key: 'live:' + ++session.uid }
  if (item.kind === 'DecisionMade' && item.payload.mood) useUiStore().setMood(item.payload.mood)
  if (session.pending) {
    session.pending.unshift(item)
    if (session.pending.length > 500) session.pending.pop()
  }
  session.rows.unshift(summary(item))
  session.added++
  if (session.rows.length > 8) session.rows.pop()
  countHour(session, item)
  if (['MessageReceived', 'BubbleSent', 'DecisionMade', 'TaskCreated', 'TaskFinished'].includes(item.kind)) {
    session.changed = true
  }
  // Deliver the first event immediately. Coalesce any further events in
  // this frame without losing invalidations or queuing one callback per event.
  if (session.frame != null) { session.dirty = true; return }
  publish(session)
}

function publish(session) {
  session.frame = requestAnimationFrame(() => {
    session.frame = null
    if (!session.dirty || session !== current) return
    session.dirty = false
    publish(session)
  })
  const changed = session.changed
  session.changed = false
  player.hostEvent('dashboard.live', { ...preview(session, true), changed })
}

function close() {
  if (!current) return
  current.off()
  current.abort.abort()
  current.filter?.abort()
  cancelAnimationFrame(current.frame)
  current = null
}

export async function dashboardCall(name, args) {
  if (!isLoggedIn() && name !== 'dashboard.close') { close(); return null }
  if (name === 'dashboard.open') {
    close()
    const session = current = { id: args.session, abort: new AbortController(), rows: [], seen: new Set(),
      sequence: 0, added: 0, uid: 0, revision: 0, pending: [], hours: emptyHours(), changed: false }
    session.off = subscribeWs(event => receive(session, event))
    return true
  }
  if (!current || current.id !== args.session) return null
  try {
    switch (name) {
      case 'dashboard.metrics': return await metrics(current)
      case 'dashboard.events': return await events(current)
      case 'dashboard.heatmap': return await heatmap(current, args.model)
      case 'dashboard.close': close(); return true
      default: throw Error('未知总览操作')
    }
  } catch (error) {
    return { error: ['ECONNABORTED', 'ETIMEDOUT'].includes(error?.code) ? '请求超时' : '暂时无法加载' }
  }
}

function usageGrid(ctx) {
  const element = document.createElement('div')
  element.className = 'yt-hm-scroll'
  let hourly, cells, snapshot, selected
  function choose(button) {
    if (!button || button === selected) return
    selected.classList.remove('is-selected')
    selected.setAttribute('aria-pressed', 'false')
    selected.tabIndex = -1
    selected = button
    selected.classList.add('is-selected')
    selected.setAttribute('aria-pressed', 'true')
    selected.tabIndex = 0
    const index = Number(button.dataset.cell)
    snapshot[hourly ? 'hour' : 'day'] = index
    ctx.emit('inspect', { hourly, cell: cells[index] })
  }
  element.onclick = event => {
    if (event.target.dataset.cell != null) choose(event.target)
  }
  element.onkeydown = event => {
    const index = Number(event.target.dataset.cell)
    if (!Number.isInteger(index)) return
    const x = hourly ? index % 24 : Math.floor(index / 7)
    const y = hourly ? Math.floor(index / 24) : index % 7
    const next = {
      ArrowLeft: x > 0 && index - (hourly ? 1 : 7),
      ArrowRight: x < (hourly ? 23 : 51) && index + (hourly ? 1 : 7),
      ArrowUp: y > 0 && index - (hourly ? 24 : 1),
      ArrowDown: y < 6 && index + (hourly ? 24 : 1),
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    if (next !== false) {
      choose(element.querySelector('[data-cell="' + next + '"]'))
      selected.focus()
    }
  }
  function append(parent, tag, style, text = '') {
    const node = document.createElement(tag)
    node.className = style
    node.textContent = text
    parent.append(node)
    return node
  }
  return {
    element,
    setProp(key, value) {
      if (key !== 'grid' || !value || !current?.usage) return
      if (value.revision !== current.revision) return
      if (snapshot === current.usage && hourly === value.hourly) return
      snapshot = current.usage
      hourly = value.hourly
      cells = hourly ? snapshot.hours : snapshot.daily
      const grid = document.createElement('div')
      grid.className = hourly ? 'yt-hm-wh-wrap' : 'yt-hm-grid-52'
      const labels = append(grid, 'div', hourly ? 'yt-hm-wh-header mono' : 'yt-hm-week-col')
      labels.setAttribute('aria-hidden', 'true')
      if (hourly) {
        append(labels, 'span', '')
        for (let i = 0; i < 24; i++) append(labels, 'span', 'yt-hm-wh-hr', pad(i))
      } else {
        cells.slice(0, 7).forEach(day => append(labels, 'span', 'yt-hm-wh-day', WEEKDAYS[day.weekday]))
      }
      let group
      cells.forEach((item, index) => {
        if (index % (hourly ? 24 : 7) === 0) {
          group = append(grid, 'div', hourly ? 'yt-hm-wh-row' : 'yt-hm-week-col')
          if (hourly) append(group, 'span', 'yt-hm-wh-day', WEEKDAYS[item.weekday])
        }
        const label = hourly ? WEEKDAYS[item.weekday] + ' ' + pad(item.hour) + ':00' : item.date
        const button = append(group, 'button', (hourly ? 'yt-hm-wh-cell' : 'yt-hm-cell') +
          ' lv-' + item.level + (item.is_peak ? ' is-peak' : ''))
        button.dataset.cell = String(index)
        button.type = 'button'
        button.title = label + ' · ' + item.tokens + ' tokens · ' + item.calls + ' 次调用'
        const active = index === (hourly ? snapshot.hour : snapshot.day)
        button.tabIndex = active ? 0 : -1
        button.setAttribute('aria-pressed', String(active))
        if (active) { button.classList.add('is-selected'); selected = button }
      })
      element.replaceChildren(grid)
    },
  }
}

function svg(parent, tag, attributes, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value))
  if (text != null) node.textContent = String(text)
  parent.append(node)
  return node
}

function hourBars() {
  const element = document.createElement('div')
  const chart = svg(element, 'svg', { viewBox: '0 0 760 200', class: 'hourbars-svg', role: 'img', 'aria-label': '24 小时消息分布' })
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const y = 172 - i * 37
    svg(chart, 'line', { x1: 40, x2: 748, y1: y, y2: y, class: 'hb-grid' })
    return svg(chart, 'text', { x: 32, y: y + 4, class: 'hb-tick', 'text-anchor': 'end' })
  })
  const columns = Array.from({ length: 24 }, (_, i) => {
    const group = svg(chart, 'g', {})
    const x = 40 + i * 29.5 + 5.25
    const label = pad(i) + ':00'
    if (i % 3 === 0 || i === 23) svg(group, 'text', { x: x + 8.5, y: 194, class: 'hb-tick', 'text-anchor': 'middle' }, label)
    return { label, title: svg(group, 'title', {}),
      in: svg(group, 'rect', { x, width: 8.5, rx: 2, class: 'hb-in' }),
      out: svg(group, 'rect', { x: x + 10.5, width: 8.5, rx: 2, class: 'hb-out' }) }
  })
  let previous, previousCeiling
  return {
    element,
    setProp(key, value) {
      if (key !== 'hours' || !value) return
      const hours = value
      const max = Math.max(1, ...hours.flatMap(h => [h.in, h.out]))
      const step = Math.max(1, Math.pow(10, Math.floor(Math.log10(max))) / 2)
      const ceiling = Math.ceil(max / (step * 4)) * step * 4
      if (ceiling !== previousCeiling) ticks.forEach((tick, i) => { tick.textContent = String(Math.round(ceiling * i / 4)) })
      hours.forEach((h, i) => {
        if (ceiling === previousCeiling && previous[i].in === h.in && previous[i].out === h.out) return
        const col = columns[i]
        col.title.textContent = col.label + ' · 收到 ' + h.in + ' / 发送 ' + h.out
        for (const direction of ['in', 'out']) {
          const height = h[direction] ? Math.max(2, h[direction] / ceiling * 148) : 0
          col[direction].setAttribute('y', String(172 - height))
          col[direction].setAttribute('height', String(height))
        }
      })
      previous = hours
      previousCeiling = ceiling
    },
  }
}

let gradientId = 0
function sparkline() {
  const element = document.createElement('div')
  const id = 'sg-' + ++gradientId
  const chart = svg(element, 'svg', { class: 'sparkline', viewBox: '0 0 116 34', width: '100%', height: '100%', 'aria-hidden': 'true' })
  const gradient = svg(svg(chart, 'defs', {}), 'linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 })
  svg(gradient, 'stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': .25 })
  svg(gradient, 'stop', { offset: '100%', 'stop-color': 'currentColor', 'stop-opacity': .02 })
  const fill = svg(chart, 'path', { fill: 'url(#' + id + ')' })
  const line = svg(chart, 'polyline', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linejoin': 'round' })
  const dot = svg(chart, 'circle', { cx: 115, r: 2.4, fill: 'currentColor' })
  return {
    element,
    setProp(key, value) {
      if (key === 'color') element.style.color = value
      if (key !== 'points' || !value) return
      const values = value
      if (values.length < 2) return
      const lo = Math.min(...values), span = Math.max(...values) - lo || 1
      const points = values.map((v, i) => [1 + i * 114 / (values.length - 1), 31 - (v - lo) / span * 28])
      line.setAttribute('points', points.join(' '))
      fill.setAttribute('d', 'M1,33 L' + points.join(' L') + ' L115,33 Z')
      dot.setAttribute('cy', String(points.at(-1)[1]))
    },
  }
}

function countUp() {
  const element = document.createElement('div')
  element.className = 'stat-num mono'
  let frame, currentValue
  return {
    element,
    setProp(key, value) {
      if (key !== 'value') return
      cancelAnimationFrame(frame)
      const target = Number(value)
      const from = currentValue
      if (from === target && element.textContent === String(value)) return
      if (!Number.isFinite(from) || !Number.isFinite(target) || from === target || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        currentValue = target
        element.textContent = value
        return
      }
      const start = performance.now()
      function step(now) {
        const remaining = Math.max(0, 1 - (now - start) / 350)
        currentValue = Math.round(target + (from - target) * remaining ** 3)
        element.textContent = String(currentValue)
        if (remaining) frame = requestAnimationFrame(step)
      }
      frame = requestAnimationFrame(step)
    },
    destroy() { cancelAnimationFrame(frame) },
  }
}

export function registerDashboard(hostPlayer) {
  player = hostPlayer
  player.registerComponent('yuntuan.CountUp', countUp)
  player.registerComponent('yuntuan.Sparkline', sparkline)
  player.registerComponent('yuntuan.HourBars', hourBars)
  player.registerComponent('yuntuan.UsageGrid', usageGrid)
}
