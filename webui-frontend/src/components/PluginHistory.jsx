import { api } from '../api'
import { fmtTs } from '../fmt'
import { pluginDuration } from '../plugin-ui'
import EmptyState from './EmptyState'
import { NAlert, NButton, NCard, NSpin, NTag } from '../controls'
import { onUnmounted, ref, screen, watch } from '../screen'
import './PluginHistory.css'

export default screen(function PluginHistory(props) {
  const date = ref('')
  const items = ref([])
  const error = ref('')
  const loading = ref(false)
  let request
  const statuses = {
    started: { label: '已登记', tone: 'info' },
    succeeded: { label: '成功', tone: 'success' },
    failed: { label: '执行失败', tone: 'error' },
    rejected: { label: '调用被拒绝', tone: 'warning' },
    cancelled: { label: '已取消', tone: 'default' },
    unknown: { label: '结果待核实', tone: 'warning' },
  }
  function status(value) { return statuses[value] || { label: '状态待核实', tone: 'default' } }
  function chatLabel(entry) { return [({group:'群聊',private:'私聊'})[entry.chat_type] || '会话', entry.chat_id].join(' ') }
  async function load() {
    request?.abort()
    const active = new AbortController()
    request = active
    items.value = []
    error.value = ''
    loading.value = true
    try {
      const params = new URLSearchParams()
      if (date.value) {
        const start = new Date(`${date.value}T00:00:00`)
        const end = new Date(start)
        end.setDate(end.getDate() + 1)
        params.set('from_ts', String(start.getTime() / 1000))
        params.set('until_ts', String(end.getTime() / 1000))
      }
      const { data } = await api.get(`/plugins/${encodeURIComponent(props.name)}/history?${params}`, { signal: active.signal })
      if (!active.signal.aborted) items.value = data.items || []
    } catch (failure) {
      if (!active.signal.aborted) error.value = failure.response?.data?.error || '读取插件调用记录失败'
    } finally {
      if (request === active) loading.value = false
    }
  }
  watch([() => props.name, date], load, { immediate: true })
  onUnmounted(() => request?.abort())

  return () => (
    <NCard size="small" title="调用历史">
      <p class="history-description">{"最近 50 条已登记的 Skill 和任务工具调用。"}</p>
      <div class="yt-toolbar history-toolbar">
        <label>
          {"日期 "}
          <input onInput={$event => { date.value = $event.currentTarget.value }} value={date.value} type="date" aria-label="插件调用日期" />
        </label>
        {(date.value) ? <NButton size="small" text onClick={$event => { date.value = '' }}>{"清除日期"}</NButton> : null}
        <NButton size="small" secondary loading={loading.value} onClick={load}>{"刷新记录"}</NButton>
      </div>
      {(error.value) ? <NAlert type="error" bordered={false}>{error.value}</NAlert> : null}
      <NSpin show={loading.value}>
        {(items.value.length) ? <ul class="history-list">
          {((items.value) ?? []).map((entry) => (<li key={`${entry.kind}:${entry.id}`}>
            <div class="history-entry">
              <code>{entry.name}</code>
              <NTag size="small" type={status(entry.status).tone} bordered={false}>{status(entry.status).label}</NTag>
            </div>
            <div class="history-meta">
              <time>{fmtTs(entry.started_at)}</time>
              <span>{entry.kind === 'skill' ? 'Skill' : '任务工具'}</span>
              {(entry.chat_id) ? <span>{chatLabel(entry)}</span> : null}
              {(entry.anchor_id) ? <span>
                {"来源消息 #"}
                {entry.anchor_id}
              </span> : null}
              {(entry.task_id) ? <span>
                {"任务 "}
                {entry.task_id}
              </span> : null}
              {(entry.elapsed_ms != null) ? <span>{pluginDuration(entry.elapsed_ms)}</span> : null}
            </div>
          </li>))}
        </ul> : (!loading.value && !error.value) ? <EmptyState title="暂无匹配的调用记录" /> : null}
      </NSpin>
    </NCard>
  )
})
