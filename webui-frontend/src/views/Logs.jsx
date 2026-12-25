import { api } from '../api'
import YtIcon from '../components/YtIcon'
import EmptyState from '../components/EmptyState'
import { Fragment } from 'preact'
import { NAlert, NButton, NInput, NSelect, NTab, NTabs } from '../controls'
import { classes, computed, onMounted, onUnmounted, ref, screen } from '../screen'
import './Logs.css'

export default screen(function Logs(props) {
  /** @type {import('@preact/signals').Signal<any[]>} */
  const logs = ref([])
  /** @type {import('@preact/signals').Signal<any>} */
  const selected = ref(null), status = ref(null), storage = ref(null)
  const tab = ref('logs'), level = ref(null), target = ref(null), search = ref(''), date = ref('')
  const paused = ref(false), loading = ref(false), hasMore = ref(false), gap = ref(false), copied = ref(false)
  const error = ref(''), statusError = ref(''), targets = ref([])
  const levelOptions = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'].map(value => ({ label: value, value }))
  const targetOptions = computed(() => targets.value.map(value => ({ label: value, value })))
  let cursor = 0, generation = 0, timer, controller, stopped = false, statusPending = false
  let activeParams = new URLSearchParams()
  function parameters() {
    const params = new URLSearchParams({ limit: '100' })
    if (level.value) params.set('level', level.value)
    if (target.value) params.set('target', target.value)
    if (search.value) params.set('search', search.value)
    if (date.value) {
      const start = new Date(`${date.value}T00:00:00`), end = new Date(start)
      end.setDate(end.getDate() + 1)
      params.set('from_ts', String(start.getTime())); params.set('until_ts', String(end.getTime()))
    }
    return params
  }
  async function fetchLogs(mode = 'reset') {
    if (loading.value) return
    const current = generation
    const params = new URLSearchParams(activeParams)
    if (mode === 'live' && cursor) params.set('after_id', String(cursor))
    if (mode === 'older' && logs.value.length) params.set('before_id', String(Math.min(...logs.value.map(entry => entry.id))))
    loading.value = true
    controller = new AbortController()
    try {
      const { data } = await api.get(`/logs?${params}`, { signal: controller.signal })
      if (stopped || current !== generation) return
      const entries = data.entries || []
      if (mode === 'reset' || (mode === 'live' && !cursor)) {
        logs.value = entries; hasMore.value = data.has_more
        cursor = data.latest_id || 0; selected.value = entries[0] || null
      } else {
        logs.value = [...new Map([...logs.value, ...entries].map(entry => [entry.id, entry])).values()].sort((a, b) => b.id - a.id).slice(0, 2000)
        if (mode === 'older') hasMore.value = data.has_more
        else cursor = entries.length ? Math.max(...entries.map(entry => entry.id)) : data.latest_id || cursor
      }
      gap.value = gap.value || Boolean(data.gap)
      storage.value = data.storage; targets.value = data.targets || []; error.value = ''
    } catch (e) {
      if (!stopped && current === generation && e.code !== 'ERR_CANCELED') error.value = e.response?.data?.error || '读取运行日志失败，请稍后刷新'
    } finally { if (current === generation) loading.value = false }
  }
  function reset() {
    activeParams = parameters()
    generation++; controller?.abort(); loading.value = false; hasMore.value = false; cursor = 0
    logs.value = []; selected.value = null; gap.value = false
    return fetchLogs()
  }
  function clearFilters() { level.value = null; target.value = null; search.value = ''; date.value = ''; reset() }
  function loadOlder() { return fetchLogs('older') }
  async function fetchStatus() {
    if (statusPending) return
    statusPending = true
    try { const { data } = await api.get('/runtime/status'); if (!stopped) { status.value = data; statusError.value = '' } }
    catch { if (!stopped) statusError.value = '运行状态暂时不可用' }
    finally { statusPending = false }
  }
  function refresh() { reset(); fetchStatus() }
  async function copy() {
    try { await navigator.clipboard.writeText(JSON.stringify(selected.value, null, 2)); copied.value = true; setTimeout(() => { copied.value = false }, 1500) }
    catch { error.value = '复制失败，可选中详情中的文字手动复制' }
  }
  function duration(value) { if (value == null) return '—'; const hours = Math.floor(value / 3600), minutes = Math.floor(value % 3600 / 60); return hours ? `${hours}h ${minutes}m` : `${minutes}m ${Math.floor(value % 60)}s` }
  function bytes(value) { return value == null ? '—' : `${(value / 1024 / 1024).toFixed(1)} MB` }
  function percent(value) { return value == null ? '—' : `${value.toFixed(1)}%` }
  function time(value) { return new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) }
  function day(value) { return new Date(value).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) }
  function dateTime(value) { return new Date(value).toLocaleString('zh-CN', { hour12: false }) }
  function moduleName(value) { return value.split('::').slice(-2).join(' / ') }
  function stateLabel(value) { return ({ starting: '启动中', running: '运行中', backoff: '等待重启', stopped: '已停止', failed: '启动失败' })[value] || value }
  function componentLabel(value) { return ({ tracer: '事件记录', pipeline: '对话管线', task_runner: '任务执行器', scheduled_tools: '定时调度', steal_listener: '表情采集', meme_review: '图库审核' })[value] || value }
  function reasonLabel(value) { return ({ cancelled: '组件已取消', restart_limit: '重启次数达到上限，请检查错误日志', component_exited: '组件退出，正在退避重启' })[value] || '状态需要核实' }
  onMounted(() => { refresh(); let ticks = 0; timer = setInterval(() => { if (!paused.value && !date.value && tab.value === 'logs') fetchLogs('live'); if (++ticks % 5 === 0) fetchStatus() }, 2000) })
  onUnmounted(() => { stopped = true; clearInterval(timer); controller?.abort() })

  return () => (
    <div class="yt-page runtime-page">
      <header class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabindex="-1">{"运行控制台"}</h1>
          <span class="yt-page-sub">{"日志与运行状态"}</span>
        </div>
        <NButton secondary size="small" loading={loading.value} onClick={refresh}>{"刷新"}</NButton>
      </header>
      {(error.value) ? <NAlert type="error" bordered={false} closable onClose={$event => { error.value = '' }}>{error.value}</NAlert> : null}
      {(statusError.value) ? <NAlert type="warning" bordered={false}>{statusError.value}</NAlert> : null}
      <section class="runtime-metrics" aria-label="主进程状态">
        <article>
          <span class="metric-icon"><YtIcon name="terminal" /></span>
          <div>
            <span>{"主进程"}</span>
            <strong class="mono">
              {status.value?.process?.pid ?? '—'}
              <small>{"PID"}</small>
            </strong>
          </div>
        </article>
        <article>
          <span class="metric-icon"><YtIcon name="trace" /></span>
          <div>
            <span>{"运行时长"}</span>
            <strong class="mono">{duration(status.value?.uptime_secs)}</strong>
          </div>
        </article>
        <article>
          <span class="metric-icon"><YtIcon name="models" /></span>
          <div>
            <span>{"CPU 占用"}</span>
            <strong class="mono">{percent(status.value?.process?.cpu_percent)}</strong>
          </div>
        </article>
        <article>
          <span class="metric-icon"><YtIcon name="mcp" /></span>
          <div>
            <span>{"内存占用"}</span>
            <strong class="mono">{bytes(status.value?.process?.memory_bytes)}</strong>
          </div>
        </article>
      </section>
      <div class="runtime-tabs">
        <NTabs
          onUpdateValue={$event => { tab.value = $event }}
          value={tab.value}
          type="line"
          size="small"
          role="tablist"
          aria-label="控制台视图"
        >
          <NTab
            name="logs"
            role="tab"
            tabindex="0"
            aria-selected={tab.value === 'logs'}
            onKeyDown={$event => { if ($event.key !== 'Enter') return; tab.value = 'logs' ; if ($event.key !== ' ') return; $event.preventDefault(); tab.value = 'logs' }}
          >{"运行日志"}</NTab>
          <NTab
            name="process"
            role="tab"
            tabindex="0"
            aria-selected={tab.value === 'process'}
            onKeyDown={$event => { if ($event.key !== 'Enter') return; tab.value = 'process' ; if ($event.key !== ' ') return; $event.preventDefault(); tab.value = 'process' }}
          >{"进程与组件"}</NTab>
        </NTabs>
        <span class="capture-state">
          <i class={classes({ live: tab.value === 'process' || (!paused.value && !date.value) })} />
          {tab.value === 'process' ? '每 10 秒更新' : date.value ? '历史记录' : paused.value ? '已暂停更新' : '每 2 秒更新'}
        </span>
      </div>
      {(tab.value === 'logs') ? <Fragment>
        <form class="yt-toolbar log-filters" onSubmit={$event => { $event.preventDefault(); (reset)($event) }}>
          <NSelect
            onUpdateValue={$event => { level.value = $event; reset($event) }}
            value={level.value}
            size="small"
            aria-label="日志级别"
            options={levelOptions}
            placeholder="全部级别"
            clearable
           />
          <NSelect
            onUpdateValue={$event => { target.value = $event; reset($event) }}
            value={target.value}
            size="small"
            aria-label="日志模块"
            options={targetOptions.value}
            placeholder="全部模块"
            clearable
            filterable
           />
          <NInput
            onUpdateValue={$event => { search.value = $event }}
            value={search.value}
            size="small"
            inputProps={{ 'aria-label': '搜索日志' }}
            placeholder="搜索日志内容或上下文"
            clearable
           />
          <label class="log-date">
            {"日期"}
            <input
              onInput={$event => { date.value = $event.currentTarget.value }}
              value={date.value}
              aria-label="日志日期"
              type="date"
              onChange={reset}
             />
          </label>
          <NButton attrType="submit" size="small" secondary type="primary">{"筛选"}</NButton>
          {(date.value || level.value || target.value || search.value) ? <NButton size="small" text onClick={clearFilters}>{"重置"}</NButton> : null}
        </form>
        {(storage.value?.dropped_writes || storage.value?.disk_errors || gap.value) ? <div class="log-storage-warning" role="status">
          {gap.value ? '更新期间部分记录已移出缓存，请检查磁盘日志。' : ''}
          {" "}
          {(storage.value?.dropped_writes) ? <Fragment>
            {storage.value.dropped_writes}
            {" 条日志未能进入写盘队列。"}
          </Fragment> : null}
          {(storage.value?.disk_errors) ? <Fragment>{"日志落盘出现错误，请检查磁盘空间和权限。"}</Fragment> : null}
        </div> : null}
        <div class="log-workspace">
          <section class="log-list" aria-label="运行日志列表">
            <header class="log-list-head">
              <h2>
                {"日志记录"}
                <span class="record-count mono">{logs.value.length}</span>
              </h2>
              <NButton
                size="tiny"
                secondary
                aria-label={paused.value ? '恢复更新' : '暂停更新'}
                onClick={$event => { paused.value = !paused.value }}
              >{paused.value ? '恢复更新' : '暂停更新'}</NButton>
            </header>
            <div class="log-columns" aria-hidden="true">
              <span>{"时间"}</span>
              <span>{"级别"}</span>
              <span>{"来源模块"}</span>
              <span>{"日志内容"}</span>
            </div>
            <div class="log-list-body" aria-busy={loading.value}>
              {((logs.value) ?? []).map((entry) => (<button
                key={entry.id}
                class={classes("log-row", [entry.level.toLowerCase(), { selected: selected.value?.id === entry.id }])}
                aria-pressed={selected.value?.id === entry.id}
                onClick={$event => { selected.value = entry }}
              >
                <time datetime={new Date(entry.ts).toISOString()}>
                  <span>{day(entry.ts)}</span>
                  <span>{time(entry.ts)}</span>
                </time>
                <span class={classes("log-level", entry.level.toLowerCase())}>{entry.level}</span>
                <span class="log-target" title={entry.target}>{moduleName(entry.target)}</span>
                <span class="log-content">{entry.message}</span>
              </button>))}
              {(!logs.value.length) ? <div class="log-empty">
                <EmptyState title={loading.value ? '正在读取日志' : '暂无匹配日志'} />
                <p>{loading.value ? '连接运行记录中…' : '调整筛选条件或等待新的运行记录'}</p>
              </div> : null}
            </div>
            <footer class="log-list-footer">
              <span>
                {"采集 "}
                {storage.value?.minimum_level || '—'}
                {" · "}
                {storage.value?.persisting ? '已开启落盘' : '内存缓存'}
              </span>
              {(hasMore.value) ? <NButton size="tiny" text loading={loading.value} onClick={loadOlder}>{"加载更早记录"}</NButton> : <span>
                {"最近 "}
                {storage.value?.capacity ?? '—'}
                {" 条缓存"}
              </span>}
            </footer>
          </section>
          <aside class="log-detail" aria-label="日志详情">
            {(selected.value) ? <Fragment>
              <header>
                <span class="detail-kicker">{selected.value.level === 'ERROR' ? '错误详情' : '日志详情'}</span>
                <NButton text size="small" onClick={copy}>{copied.value ? '已复制' : '复制记录'}</NButton>
              </header>
              <div class="detail-summary">
                <span class={classes("log-level", selected.value.level.toLowerCase())}>{selected.value.level}</span>
                <time>{dateTime(selected.value.ts)}</time>
              </div>
              <h2>{selected.value.message}</h2>
              <dl>
                <div>
                  <dt>{"来源模块"}</dt>
                  <dd class="mono">{selected.value.target}</dd>
                </div>
                {(selected.value.file) ? <div>
                  <dt>{"发生位置"}</dt>
                  <dd class="mono">
                    {selected.value.file}
                    {(selected.value.line) ? <Fragment>
                      {":"}
                      {selected.value.line}
                    </Fragment> : null}
                  </dd>
                </div> : null}
              </dl>
              {(Object.keys(selected.value.fields || {}).length) ? <Fragment>
                <h3>{"上下文与异常"}</h3>
                {Object.entries(selected.value.fields).map(([name, value]) => (<div key={name} class="log-field">
                  <span>{name}</span>
                  <pre>{value}</pre>
                </div>))}
              </Fragment> : null}
            </Fragment> : <div class="detail-empty">
              <EmptyState title="选择一条日志" />
              <p>{"查看来源、异常信息和关联上下文"}</p>
            </div>}
          </aside>
        </div>
      </Fragment> : <Fragment>
        <div class="process-heading">
          <h2>{"后台组件"}</h2>
          <span>
            {"累计重启 "}
            {status.value?.total_restarts ?? '—'}
            {" 次"}
          </span>
        </div>
        <section class="component-grid">
          {((status.value?.components || []) ?? []).map((component) => (<article key={component.name} class="component-card">
            <div class="component-head">
              <span class="component-icon"><YtIcon name="mcp" size={19} /></span>
              <span class={classes("component-state", component.state)}>{stateLabel(component.state)}</span>
            </div>
            <h3>{componentLabel(component.name)}</h3>
            <p class="mono">{component.name}</p>
            <footer>
              <span>
                {"重启 "}
                <b>{component.restarts}</b>
                {" 次"}
              </span>
              <span>{dateTime(component.changed_at * 1000)}</span>
            </footer>
            {(component.reason) ? <p class="component-reason">{reasonLabel(component.reason)}</p> : null}
          </article>))}
        </section>
        {(status.value && !status.value.components?.length) ? <EmptyState title="暂无受监督组件记录" /> : null}
        <div class="process-heading"><h2>{"平台与执行环境"}</h2></div>
        <div class="environment-list">
          {((status.value?.platforms || []) ?? []).map((platform) => (<div key={platform.id}>
            <strong>
              {platform.id === 'onebot' ? 'OneBot / NapCat' : platform.id === 'qq_official' ? 'QQ 官方机器人' : platform.id}
            </strong>
            <span class={classes({ 'text-green': platform.state === 'online' })}>
              {({ online: '已连接', offline: '等待连接', disabled: '未启用', error: '配置异常' })[platform.state] || platform.state}
            </span>
          </div>))}
          <div>
            <strong>{"Bash 沙箱"}</strong>
            <span>{status.value?.bash_registered ? '已注册' : '未启用'}</span>
          </div>
        </div>
        <div class="process-heading">
          <h2>{"主进程的子进程"}</h2>
          <span>{"当前运行记录"}</span>
        </div>
        <div class="child-processes">
          <div class="child-header">
            <span>{"进程"}</span>
            <span>{"PID"}</span>
            <span>{"内存"}</span>
            <span>{"运行时间"}</span>
          </div>
          {((status.value?.process?.children || []) ?? []).map((child) => (<div key={child.pid} class="child-row">
            <strong>{child.name}</strong>
            <span class="mono">{child.pid}</span>
            <span class="mono">{bytes(child.memory_bytes)}</span>
            <span class="mono">{duration(child.run_time_secs)}</span>
          </div>))}
          {(status.value && !status.value.process?.children?.length) ? <p class="child-empty">{"当前没有可查询的子进程"}</p> : null}
        </div>
      </Fragment>}
    </div>
  )
})
