import { computed, signal } from '@preact/signals'
import { api } from '../api'
import { onMounted, onUnmounted, screen, watch } from '../screen'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const DAYS = 52 * 7
const pad = n => String(n).padStart(2, '0')

function tokens(n) {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}

function usd(n) {
  if (!Number.isFinite(n)) return '—'
  return n > 0 && n < .01 ? '<$0.01' : '$' + n.toFixed(2)
}

function validResult(result) {
  const validCell = item => Number.isFinite(item?.tokens) && Number.isFinite(item.calls)
    && Number.isInteger(item.level) && item.level >= 0 && item.level <= 4
  return Number.isFinite(result?.summary?.total_tokens) && Number.isFinite(result.summary.total_calls)
    && Array.isArray(result.models) && result.models.every(model => typeof model === 'string')
    && Array.isArray(result.daily) && result.daily.length === DAYS
    && result.daily.every(d => validCell(d) && typeof d.date === 'string' && WEEKDAYS[d.weekday])
    && Array.isArray(result.weekday_hours) && result.weekday_hours.length === 7
    && result.weekday_hours.every((row, day) => Array.isArray(row) && row.length === 24
      && row.every((c, hour) => validCell(c) && c.weekday === day && c.hour === hour))
}

function Inspector({ item, hourly }) {
  const label = hourly ? WEEKDAYS[item.weekday] + ' ' + pad(item.hour) + ':00–' + pad(item.hour) + ':59' : item.date
  return <div class="yt-hm-foot">
    <div class="yt-hm-inspector mono" aria-live="polite">
      <strong class="yt-hm-ins-date">{label}</strong>
      <span>总计 <strong>{tokens(item.tokens)}</strong></span>
      <span>输入 / 输出 <strong>{tokens(item.input_tokens)} / {tokens(item.output_tokens)}</strong></span>
      <span>缓存命中 <strong>{item.cache_hit_rate ?? '—'}%</strong></span>
      <span>调用 <strong>{item.calls} 次</strong></span>
      <span>估算 <strong>{usd(item.est_cost_usd)}</strong></span>
      {item.is_peak && <span class="yt-hm-peak-badge">{hourly ? '高峰时段' : '峰值日'}</span>}
    </div>
    <div class="yt-hm-legend">
      <span>低</span>
      {[0, 1, 2, 3, 4].map(n => <i key={n} class={'yt-hm-swatch lv-' + n} />)}
      <span>高</span><i class="yt-hm-swatch is-peak" /><span>峰值</span>
    </div>
  </div>
}

export default screen(function TokenHeatmap(props) {
  const hourly = signal(false)
  const model = signal('all')
  const loading = signal(true)
  const failed = signal(false)
  // The API returns immutable snapshots. A single signal avoids per-bucket proxies.
  const data = signal(null)
  const models = signal([])
  const selectedDay = signal(0)
  const selectedCell = signal(0)
  const weeks = computed(() => Array.from({ length: 52 }, (_, i) => data.value.daily.slice(i * 7, i * 7 + 7)))
  let controller
  let disposed = false

  async function load() {
    controller?.abort()
    const request = controller = new AbortController()
    loading.value = true
    failed.value = false
    const query = new URLSearchParams({ utc_offset_minutes: String(-new Date().getTimezoneOffset()), days: String(DAYS) })
    if (model.value !== 'all') query.set('model', model.value)
    try {
      const { data: result } = await api.get('/dashboard/token-heatmap?' + query, { signal: request.signal })
      if (disposed || request !== controller) return
      if (!validResult(result)) throw new Error('invalid_heatmap')
      models.value = result.models
      const peak = result.daily.findIndex(d => d.date === result.summary.peak_day)
      const active = peak >= 0 ? peak : result.daily.findLastIndex(d => d.tokens > 0)
      selectedDay.value = active >= 0 ? active : DAYS - 1
      const firstPeak = result.weekday_hours.find(row => row.some(c => c.is_peak))?.find(c => c.is_peak)
      selectedCell.value = firstPeak ? firstPeak.weekday * 24 + firstPeak.hour : 0
      data.value = result
    } catch {
      if (!disposed && request === controller) failed.value = true
    } finally {
      if (!disposed && request === controller) loading.value = false
    }
  }

  function pick(next) {
    if (model.value === next) return
    model.value = next
    data.value = null
    void load()
  }
  onMounted(load)
  watch(() => props.refresh, load)
  onUnmounted(() => {
    disposed = true
    controller?.abort()
  })

  // Keep both grids to a single tab stop. Daily columns run top to bottom.
  function cell(item, index) {
    const byHour = hourly.value
    const selection = byHour ? selectedCell : selectedDay
    const active = selection.value === index
    const label = byHour ? WEEKDAYS[item.weekday] + ' ' + pad(item.hour) + ':00' : item.date
    const details = label + ' · ' + item.tokens + ' tokens · ' + item.calls + ' 次调用'
    function move(event) {
      const x = byHour ? index % 24 : Math.floor(index / 7)
      const y = byHour ? Math.floor(index / 24) : index % 7
      const next = {
        ArrowLeft: x > 0 && index - (byHour ? 1 : 7),
        ArrowRight: x < (byHour ? 23 : 51) && index + (byHour ? 1 : 7),
        ArrowUp: y > 0 && index - (byHour ? 24 : 1),
        ArrowDown: y < 6 && index + (byHour ? 24 : 1),
      }[event.key]
      if (next === undefined) return
      event.preventDefault()
      if (next !== false) {
        selection.value = next
        event.currentTarget.closest('.yt-hm-scroll').querySelector('[data-cell="' + next + '"]').focus()
      }
    }
    return <button key={index} data-cell={index} type="button" tabIndex={active ? 0 : -1}
      class={(byHour ? 'yt-hm-wh-cell' : 'yt-hm-cell') + ' lv-' + item.level
        + (item.is_peak ? ' is-peak' : '') + (active ? ' is-selected' : '')}
      aria-label={details} title={details} aria-pressed={active} onKeyDown={move}
      onClick={() => { selection.value = index }} />
  }

  return () => {
    const result = data.value
    const sum = result?.summary
    const byHour = hourly.value
    const p95 = byHour ? sum?.p95_hourly_tokens : sum?.p95_daily_tokens
    const selected = byHour ? result?.weekday_hours[Math.floor(selectedCell.value / 24)][selectedCell.value % 24]
      : result?.daily[selectedDay.value]
    return (
      <section class="yt-heatmap-card" aria-label="Token 消耗热力图" aria-busy={loading.value}>
        <div class="yt-hm-head">
          <div class="yt-hm-title-wrap">
            <h2 class="yt-hm-title">Token 消耗热力图</h2>
            {sum && <div class="yt-hm-kpis mono">
              <span>近 52 周 <strong>{tokens(sum.total_tokens)}</strong></span>
              <span>缓存命中 <strong>{sum.cache_hit_rate}%</strong></span>
              <span title="按每百万 Token 估算美元费用，未命中输入 $0.50、命中输入 $0.10、输出 $2.00。实际费用以服务商账单为准。">估算 <strong>{usd(sum.est_cost_usd)}</strong></span>
              {p95 > 0 && <span class="yt-hm-peak-tag">P95 峰值 ≥ {tokens(p95)}</span>}
            </div>}
          </div>
          <div class="yt-hm-seg" role="group" aria-label="热力图维度">
            {['52 周日度', '7×24 时段'].map((text, i) => <button key={text} type="button"
              aria-pressed={byHour === Boolean(i)} class="yt-hm-seg-btn"
              onClick={() => { hourly.value = Boolean(i) }}>{text}</button>)}
          </div>
        </div>
        {(models.value.length > 0 || model.value !== 'all') && (
          <div class="yt-hm-models" role="group" aria-label="按模型筛选">
            {['all', ...models.value].map(m => <button key={m} type="button" class="yt-hm-pill"
              aria-pressed={model.value === m} onClick={() => pick(m)}>{m === 'all' ? '全部模型' : m}</button>)}
          </div>
        )}
        {failed.value && <div role="alert" class="yt-hm-empty">
          热力图加载失败{result ? '，保留上次成功的数据。' : '。'}
          <button class="yt-hm-pill" type="button" onClick={load}>重试</button>
        </div>}
        {!result ? loading.value && <div class="yt-hm-empty" role="status">正在加载用量…</div>
          : !sum.total_calls && !sum.total_tokens ? <div class="yt-hm-empty">近 52 周暂无 Token 消耗记录</div>
          : <>
            <div class="yt-hm-scroll">
              {byHour ? <div class="yt-hm-wh-wrap">
                <div class="yt-hm-wh-header mono">
                  <span />
                  {HOURS.map(h => <span key={h} class="yt-hm-wh-hr">{pad(h)}</span>)}
                </div>
                {result.weekday_hours.map((row, i) => <div key={i} class="yt-hm-wh-row">
                  <span class="yt-hm-wh-day">{WEEKDAYS[i]}</span>
                  {row.map(c => cell(c, i * 24 + c.hour))}
                </div>)}
              </div> : <div class="yt-hm-grid-52">
                <div class="yt-hm-week-col" aria-hidden="true">
                  {weeks.value[0].map(d => <span key={d.weekday} class="yt-hm-wh-day">{WEEKDAYS[d.weekday]}</span>)}
                </div>
                {weeks.value.map((week, i) => <div key={i} class="yt-hm-week-col">
                  {week.map((d, j) => cell(d, i * 7 + j))}
                </div>)}
              </div>}
            </div>
            <Inspector item={selected} hourly={byHour} />
          </>}
      </section>
    )
  }
})
