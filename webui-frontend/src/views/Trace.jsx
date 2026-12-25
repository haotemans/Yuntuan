import { api } from '../api'
import { subscribeWs, wsConnected } from '../ws'
import { kindColor, kindLabel, actionColor, eventSummary, fmtAgo, fmtTs } from '../fmt'
import JsonView from '../components/JsonView'
import EmptyState from '../components/EmptyState'
import { mergeEventRows, messageEventKey } from '../event-feed'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NInput, NSelect, NSpace, NTab, NTabs, NTag } from '../controls'
import { classes, onMounted, onUnmounted, ref, screen } from '../screen'
import './Trace.css'

export default screen(function Trace(props) {
  /** @type {import('@preact/signals').Signal<any[]>} */
  const items = ref([])
  /** @type {import('@preact/signals').Signal<any>} */
  const sel = ref(null)
  const kind = ref(null)
  const chat = ref('')
  const date = ref('')
  const loading = ref(false)
  const hasMore = ref(false)
  const statusError = ref('')
  const eventsError = ref('')
  const view = ref('events')
  const queueState = ref(null)
  /** @type {import('@preact/signals').Signal<any>} */
  const status = ref(null)
  const now = ref(Math.floor(Date.now() / 1000))
  const metrics = [{ key: 'pending', label: '待判断' }, { key: 'deciding', label: '已领取' }, { key: 'executing', label: '执行中' }, { key: 'uncertain', label: '待核实' }, { key: 'failed', label: '已停止重试' }]
  const stateOptions = metrics.map(m => ({ value: m.key, label: m.label }))
  function summary(e) { return e.kind === 'DecisionMade' ? e.payload?.reason || (e.payload?.fallback ? '判断未完成' : actionLabel(e.payload?.action)) : eventSummary(e) }
  function replyModeLabel(mode) { return ({ answer: '答疑', social: '自然接话', clarify: '澄清', state_uncertainty: '说明不确定' })[mode] || mode }
  function memeScopeLabel(scope) { return ({ self: '云团专属', other: '其他图库', prefer_self: '优先云团' })[scope] || scope }
  function heatLabel(level) { return ({ quiet: '群聊安静', warming: '群聊渐热', lively: '群聊活跃', crowded: '群聊密集' })[level] || level }
  function actionLabel(action) { return ({ reply: '回应', ignore: '保持安静', send_meme: '发表情', start_task: '派发任务', invoke_skill: '调用技能' })[action] || action }
  function triggerLabel(trigger) { return ({ periodic: '群聊批次', immediate: '即时请求', task_result: '任务回聊', chat_loop: '聊天转路由' })[trigger] || trigger || '' }
  function stateLabel(m) { return m.state === 'pending' && m.retry_at > now.value ? '等待重试' : metrics.find(v => v.key === m.state)?.label || m.state }
  function showQueue(state) { view.value = 'queue'; queueState.value = state; refreshStatus() }
  let statusLoading = false
  let statusRequest = 0
  async function refreshStatus() {
    const request = ++statusRequest
    statusLoading = true
    try {
      const params = new URLSearchParams()
      if (chat.value.trim()) params.set('chat_id', chat.value.trim())
      if (queueState.value) params.set('state', queueState.value)
      const { data } = await api.get(`/decisions/status?${params}`)
      if (request !== statusRequest) return
      status.value = data
      now.value = Math.floor(Date.now() / 1000)
      statusError.value = ''
    } catch (e) { if (request === statusRequest) statusError.value = e.response?.data?.error || '读取消息处理状态失败' }
    finally { if (request === statusRequest) statusLoading = false }
  }

  const kindOptions = [
    'MessageReceived', 'DecisionMade', 'BubbleSent', 'ReplyInterrupted',
    'ConsolidationDone', 'MemoryWritten', 'MoodChanged', 'ConfigReloaded',
  ].map((k) => ({ label: kindLabel(k), value: k }))

  function badgeStyle(k) {
    return badgeStyleFor(k, kindColor(k))
  }
  function badgeStyleFor(_k, c) {
    return { color: c, background: `color-mix(in srgb, ${c} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${c} 24%, transparent)` }
  }
  function badgeStyleObj(k) {
    const c = kindColor(k)
    return { color: `color-mix(in srgb, ${c} 10%, transparent)`, textColor: c }
  }
  function actionTagColor(a) {
    const c = actionColor(a)
    return { color: `color-mix(in srgb, ${c} 10%, transparent)`, textColor: c }
  }

  let eventsRequest = null
  let liveDuringLoad = []
  async function fetchPage(beforeId = null) {
    eventsRequest?.abort()
    const request = new AbortController()
    const arrivals = []
    liveDuringLoad = arrivals
    eventsRequest = request
    loading.value = true
    eventsError.value = ''
    try {
      const params = new URLSearchParams({ limit: '50' })
      if (kind.value) params.set('kind', kind.value)
      if (chat.value.trim()) params.set('chat_id', chat.value.trim())
      if (beforeId) params.set('before_id', String(beforeId))
      if (date.value) {
        const start = new Date(`${date.value}T00:00:00`)
        const end = new Date(start)
        end.setDate(end.getDate() + 1)
        params.set('from_ts', String(start.getTime() / 1000))
        params.set('until_ts', String(end.getTime() / 1000))
      }
      const { data } = await api.get(`/events?${params}`, { signal: request.signal })
      if (request.signal.aborted) return
      if (beforeId) {
        items.value = mergeEventRows([...items.value, ...data.events])
      } else {
        items.value = mergeEventRows([...arrivals, ...data.events])
        sel.value = items.value[0] || null
      }
      hasMore.value = data.has_more ?? (data.events.length === 50)
    } catch (error) {
      if (!request.signal.aborted) eventsError.value = error.response?.data?.error || '读取决策记录失败'
    } finally {
      if (eventsRequest === request) {
        eventsRequest = null
        loading.value = false
      }
    }
  }

  function resetEvents() {
    items.value = []
    sel.value = null
    hasMore.value = false
    return fetchPage()
  }
  function clearDate() {
    date.value = ''
    return resetEvents()
  }
  function reset() {
    return Promise.all([refreshStatus(), resetEvents()])
  }
  async function loadMore() {
    if (loading.value || !hasMore.value) return
    const oldest = items.value[items.value.length - 1]
    if (!oldest?.id) return
    await fetchPage(oldest.id)
  }

  let off = null
  let poll = null
  onMounted(() => {
    void reset()
    poll = setInterval(() => { if (!document.hidden && !statusLoading) refreshStatus() }, 10000)
    off = subscribeWs((ev) => {
      if (date.value || !ev?.kind) return
      if (kind.value && ev.kind !== kind.value) return
      if (chat.value && ev.chat_id !== chat.value && ev.payload?.chat_id !== chat.value) return
      const key = messageEventKey(ev)
      if (key != null && items.value.some(item => messageEventKey(item) === key)) return
      const item = { _k: Math.random(), kind: ev.kind, payload: ev.payload ?? ev, ts: ev.ts ?? Math.floor(Date.now() / 1000) }
      if (eventsRequest) { liveDuringLoad.unshift(item); liveDuringLoad.length = Math.min(liveDuringLoad.length, 300) }
      items.value = mergeEventRows([item, ...items.value], 300)
    })
  })
  onUnmounted(() => { statusRequest++; eventsRequest?.abort(); off?.(); if (poll) clearInterval(poll) })

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>{"决策追踪"}</h1>
          <span class="yt-page-sub mono">
            {items.value.length}
            {" 条记录"}
          </span>
        </div>
        <NButton size="small" secondary loading={loading.value} onClick={reset}>{"刷新"}</NButton>
      </div>
      {(status.value?.blocked_reason) ? <NAlert type="warning" bordered={false}>{status.value.blocked_reason}</NAlert> : null}
      {(statusError.value) ? <NAlert type="error" bordered={false}>{statusError.value}</NAlert> : null}
      {(view.value === 'events' && eventsError.value) ? <NAlert type="error" bordered={false}>{eventsError.value}</NAlert> : null}
      <div class="decision-metrics">
        {metrics.map(metric => (<button key={metric.key} type="button" class="decision-metric"
          aria-pressed={view.value === 'queue' && queueState.value === metric.key}
          data-alert={['uncertain', 'failed'].includes(metric.key) && status.value?.counts?.[metric.key] > 0 ? 'true' : undefined}
          onClick={() => showQueue(metric.key)}>
          <span>{metric.label}</span>
          <strong class="mono">{status.value?.counts?.[metric.key] ?? '—'}</strong>
        </button>))}
      </div>
      <NTabs onUpdateValue={$event => { view.value = $event }} value={view.value} type="line" size="small">
        <NTab name="events">{"决策记录"}</NTab>
        <NTab name="queue">{"消息处理"}</NTab>
      </NTabs>
      {(status.value?.policy) ? <div class="decision-policy trace-policy">
        <span>
          {"群聊 "}
          {status.value.policy.group_interval_secs}
          {" 秒"}
        </span>
        <span>{"@ / 私聊即时"}</span>
        <span>
          {"批次并发 "}
          {status.value.policy.periodic_concurrency}
        </span>
        {(status.value.counts.retry_waiting) ? <span class="tl-chat">
          {status.value.counts.retry_waiting}
          {" 条等待重试"}
        </span> : null}
      </div> : null}
      <div class="yt-toolbar trace-filters">
        {(view.value === 'events') ? <NSelect
          onUpdateValue={$event => { kind.value = $event; reset($event) }}
          value={kind.value}
          options={kindOptions}
          clearable
          placeholder="事件类型"
          size="small"
          style="width: 190px"
         /> : <NSelect
          onUpdateValue={$event => { queueState.value = $event; refreshStatus($event) }}
          value={queueState.value}
          options={stateOptions}
          clearable
          placeholder="处理状态"
          size="small"
          style="width: 190px"
         />}
        {(view.value === 'events') ? <label class="trace-date">
          {" 日期 "}
          <input
            onInput={event => {
              date.value = event.currentTarget.value
              resetEvents()
            }}
            value={date.value}
            type="date"
            aria-label="决策日期"
           />
        </label> : null}
        {(view.value === 'events' && date.value) ? <NButton size="small" text onClick={clearDate}>{"清除日期"}</NButton> : null}
        <NInput
          onUpdateValue={$event => { chat.value = $event }}
          value={chat.value}
          placeholder="会话 ID"
          size="small"
          style="width: 180px"
          onKeyUp={$event => { if ($event.key !== 'Enter') return; (reset)($event) }}
         />
        <NButton size="small" type="primary" secondary onClick={reset}>{"筛选"}</NButton>
        <span class="spacer" />
        {(view.value === 'events' && date.value) ? <NTag size="small" bordered={false}>{"历史记录"}</NTag> : <NTag size="small" type={wsConnected.value ? 'success' : 'default'} bordered={false}>{wsConnected.value ? '实时流已连接' : '实时流已断开'}</NTag>}
      </div>
      {(view.value === 'queue') ? <section class="queue-list">
        {((status.value?.messages || []) ?? []).map((m) => (<NCard key={m.msg_id} size="small" class="queue-card">
          <div class="queue-head">
            <strong>{m.sender_name}</strong>
            <span class="tl-chat mono">{m.sender_pid.replace(/^p_/, '')}</span>
            <span class="spacer" />
            <NTag size="small" bordered={false} type={['uncertain', 'failed'].includes(m.state) ? 'warning' : 'default'}>{stateLabel(m)}</NTag>
          </div>
          <p class="queue-text">{m.text || '图片或表情'}</p>
          <div class="queue-foot">
            <span>
              {m.chat_type === 'private' ? '私聊' : '群聊'}
              {" "}
              {m.chat_id}
            </span>
            <span>
              {"#"}
              {m.msg_id}
            </span>
            <span>{fmtTs(m.ts)}</span>
            {(m.attempts) ? <span>
              {"累计失败 "}
              {m.attempts}
              {" 次"}
            </span> : null}
            {(m.state === 'pending' && m.retry_at > now.value) ? <span>
              {fmtTs(m.retry_at)}
              {" 后重试"}
            </span> : null}
          </div>
          {(m.error) ? <div class="queue-warning">{m.error}</div> : null}
          {(m.state === 'uncertain') ? <div class="queue-warning">{"执行结果待核实"}</div> : null}
        </NCard>))}
        {(status.value && !status.value.messages.length) ? <EmptyState title="暂无匹配消息" /> : null}
      </section> : <div class="trace-workspace">
        <section class="trace-events">
          {(items.value.length) ? <div class="tl">
            {((items.value) ?? []).map((e) => (<button
              key={e.id ?? e._k}
              type="button"
              class={classes("tl-item", { active: sel.value === e })}
              aria-pressed={sel.value === e}
              onClick={$event => { sel.value = e }}
            >
              <div class="tl-rail"><span class="tl-dot" style={{ background: kindColor(e.kind) }} /></div>
              <div
                class={classes("tl-card", { 'tl-decision': e.kind === 'DecisionMade' })}
                style={e.kind === 'DecisionMade' ? { '--action-c': actionColor(e.payload?.action) } : {}}
              >
                <div class="tl-head">
                  <span class="tl-badge" style={badgeStyle(e.kind)}>{kindLabel(e.kind)}</span>
                  {(e.kind === 'DecisionMade' && e.payload?.action && !e.payload?.fallback) ? <span class="tl-badge" style={badgeStyleFor(e.payload?.action, actionColor(e.payload?.action))}>{actionLabel(e.payload?.action)}</span> : null}
                  {(e.payload?.fallback) ? <span class="tl-badge">{"判断未完成"}</span> : null}
                  {(e.payload?.trigger) ? <span class="tl-badge">
                    {triggerLabel(e.payload.trigger)}
                    {(e.payload.trigger === 'periodic') ? <Fragment>
                      {" · "}
                      {e.payload.batch_message_ids?.length || 0}
                      {" 条"}
                    </Fragment> : null}
                  </span> : null}
                  <time class="tl-time" title={fmtTs(e.ts)}>{date.value ? fmtTs(e.ts) : fmtAgo(e.ts)}</time>
                </div>
                {(e.payload?.sender_name) ? <div class="tl-chat">{e.payload.sender_name}</div> : null}
                <div class="tl-text">{summary(e)}</div>
                {(e.payload?.chat_id) ? <div class="tl-chat trace-conversation" title={e.payload.chat_id}>
                  {e.payload.chat_type === 'private' ? '私聊会话' : e.payload.chat_type === 'group' ? '群聊会话' : '会话'}
                </div> : null}
              </div>
            </button>))}
          </div> : (!loading.value && !eventsError.value) ? <NCard size="small"><EmptyState title="暂无匹配事件" /></NCard> : null}
          {(hasMore.value) ? <NButton block size="small" secondary style="margin-top: 10px" loading={loading.value} onClick={loadMore}>{" 加载更早记录 "}</NButton> : null}
        </section>
        <aside class="trace-detail">
          {(sel.value) ? <Fragment>
            <div class="detail-header">
              <NTag size="small" bordered={false} color={badgeStyleObj(sel.value.kind)}>{kindLabel(sel.value.kind)}</NTag>
              {(sel.value.ts) ? <span class="tl-chat" style="margin-top: 0">{fmtTs(sel.value.ts)}</span> : null}
            </div>
            {(sel.value.kind === 'DecisionMade') ? <Fragment>
              <NSpace size="small" style="margin-bottom: 10px">
                {(!sel.value.payload.fallback) ? <NTag size="small" bordered={false} color={actionTagColor(sel.value.payload.action)}>{actionLabel(sel.value.payload.action)}</NTag> : null}
                {(sel.value.payload.mood) ? <NTag size="small" bordered={false}>{sel.value.payload.mood}</NTag> : null}
                {(sel.value.payload.fallback) ? <NTag size="small" bordered={false} type="warning">{"判断未完成"}</NTag> : null}
              </NSpace>
              {(sel.value.payload.anchor_msg_id) ? <div class="decision-source">
                <strong>{sel.value.payload.sender_name || sel.value.payload.sender_pid}</strong>
                <span>
                  {triggerLabel(sel.value.payload.trigger)}
                  {(sel.value.payload.trigger === 'periodic') ? <Fragment>
                    {" · "}
                    {sel.value.payload.batch_message_ids?.length || 0}
                    {" 条"}
                  </Fragment> : null}
                </span>
                <span>
                  {"消息 #"}
                  {sel.value.payload.anchor_msg_id}
                  {" · "}
                  {sel.value.payload.chat_type === 'private' ? '私聊' : '群聊'}
                  {" "}
                  {sel.value.payload.chat_id}
                </span>
              </div> : null}
              {(sel.value.payload.reason) ? <NAlert type="info" bordered={false} style="margin-bottom: 10px">{sel.value.payload.reason}</NAlert> : null}
              {(sel.value.payload.policy?.activity) ? <div class="decision-policy">
                <NTag size="small" bordered={false}>{heatLabel(sel.value.payload.policy.activity.level)}</NTag>
                <span class="tl-chat">
                  {"近2分钟 "}
                  {sel.value.payload.policy.activity.human_messages_2min}
                  {" 条 · "}
                  {sel.value.payload.policy.activity.active_speakers_2min}
                  {" 人"}
                </span>
                {(sel.value.payload.policy.cooldown_secs) ? <span class="tl-chat">
                  {"参与间隔 "}
                  {sel.value.payload.policy.cooldown_secs}
                  {" 秒"}
                </span> : null}
              </div> : null}
              {(sel.value.payload.policy) ? <Fragment>
                <NSpace size="small" style="margin-bottom: 10px">
                  <NTag size="small" bordered={false}>
                    {"建议动作: "}
                    {sel.value.payload.policy.suggested_action}
                  </NTag>
                  {(sel.value.payload.policy.meme_plan) ? <NTag size="small" bordered={false}>
                    {"计划表情: "}
                    {memeScopeLabel(sel.value.payload.policy.meme_plan.scope)}
                    {" · "}
                    {sel.value.payload.policy.meme_plan.category}
                  </NTag> : null}
                  {(sel.value.payload.reply_mode) ? <NTag size="small" bordered={false}>
                    {"模式: "}
                    {replyModeLabel(sel.value.payload.reply_mode)}
                  </NTag> : null}
                  {(sel.value.payload.policy.evidence_valid === false) ? <NTag size="small" bordered={false} type="warning">{"依据未通过"}</NTag> : null}
                </NSpace>
                {(sel.value.payload.policy.notes?.length) ? <NAlert type="warning" bordered={false} style="margin-bottom: 10px">{sel.value.payload.policy.notes.join('；')}</NAlert> : null}
              </Fragment> : null}
            </Fragment> : null}
            <JsonView data={sel.value.payload} />
          </Fragment> : <EmptyState title="选择左侧事件查看详情" />}
        </aside>
      </div>}
    </div>
  )
})
