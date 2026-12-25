import { api } from '../api'
import { useRoute } from '../router'
import { fmtTs } from '../fmt'
import EmptyState from '../components/EmptyState'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NCollapse, NCollapseItem, NGi, NGrid, NPagination, NSelect, NSkeleton, NTag, NTimeline, NTimelineItem } from '../controls'
import { classes, onMounted, ref, screen } from '../screen'
import './Tasks.css'

export default screen(function Tasks(props) {
  const route = useRoute()



  const list = ref([])
  const cur = ref(null)
  const events = ref([])
  const state = ref(null)
  const runtime=ref(null)
  const invocations=ref([])
  const brief=ref(null)
  const briefVersions=ref([])
  const loadError=ref('')
  const controlling=ref(false)
  let requestVersion=0
  let listVersion=0
  const firstLoaded = ref(false)
  const kind=ref('all')
  const page=ref(1)
  const pageSize=24
  const total=ref(0)
  const listError=ref('')
  const kindOptions=[{label:'全部执行',value:'all'},{label:'Agent 任务',value:'agent'},{label:'技能直派',value:'skill'}]
  const stateLabel=s=>({pending:'待执行',running:'执行中',finished:'已完成',failed:'失败',archived:'已归档',unknown:'结果待核实'})[s] || s
  const stateOptions = ['pending', 'running', 'finished', 'failed', 'archived','unknown'].map((s) => ({ label: stateLabel(s), value: s }))

  function stateTag(s) {
    return ({ running: 'success', finished: 'info', failed: 'error', archived: 'default', pending: 'warning' })[s] || 'default'
  }
  function textOf(e) {
    if(e.kind==='skill_started')return `${e.payload?.skill || ''}${e.payload?.anchor_id ? ` · 来源消息 #${e.payload.anchor_id}` : ''}`
    if(e.kind==='skill_receipt')return `${toolStatus(e.payload?.state)}${e.payload?.summary ? `\n${e.payload.summary}` : ''}`
    if (e.payload == null) return ''
    return typeof e.payload === 'string' ? e.payload : JSON.stringify(e.payload)
  }
  function eventTitle(e){return ({skill_started:'开始技能执行',skill_receipt:'收到执行回执'})[e.kind] || `#${e.seq} ${e.kind}`}
  function changeFilters(){page.value=1;cur.value=null;++requestVersion;void load()}
  function changePage(value){page.value=value;cur.value=null;++requestVersion;void load()}

  async function load() {
    const version=++listVersion
    listError.value=''
    const initial=!firstLoaded.value
    const params = new URLSearchParams({ limit: String(pageSize),page:String(page.value),kind:kind.value })
    if (state.value) params.set('state', state.value)
    try {
    const { data } = await api.get(`/tasks?${params}`)
    if(version!==listVersion)return
    list.value = data.tasks || []
    total.value=data.total ?? list.value.length;page.value=data.page || 1
    firstLoaded.value = true
    const requested=cur.value?.task_id || (initial ? route.query.task : null)
    if (initial && requested && !list.value.some(t=>t.task_id===requested)) {
      const exact=await api.get(`/tasks?kind=all&task_id=${encodeURIComponent(String(requested))}`)
      if(version!==listVersion)return
      list.value.unshift(...(exact.data.tasks || []))
    }
    const selected=list.value.find(t=>t.task_id===requested) || list.value[0]
    if(selected) await open(selected)
    else {++requestVersion;cur.value=null;runtime.value=null;brief.value=null;briefVersions.value=[];events.value=[];invocations.value=[]}
    }catch(e){if(version===listVersion){firstLoaded.value=true;listError.value=e.response?.data?.error || '执行记录加载失败'}}
  }
  function toolStatus(value) { return ({started:'执行结果待确认',succeeded:'执行成功',rejected:'未执行',failed:'执行失败',unknown:'结果待核实',cancelled:'已中止'})[value] || value }
  function phaseLabel(value) { return ({queued:'排队中',executing:'执行中',waiting_input:'等待补充',waiting_children:'等待子任务',paused:'已暂停',cancelled:'已取消',finished:'已完成',failed:'已停止',unknown:'结果待核实'})[value] || value }
  function deliveryLabel(value) { return ({none:'尚无待发送结果',pending:'等待整理回复',preparing:'整理回复中',sent:'已发送',failed:'回复失败',unknown:'送达待核实'})[value] || value }
  function changeLabel(value) { return ({create:'创建',amend:'补充要求',pause:'暂停',resume:'继续',cancel:'取消',delegate:'子任务',ancestor_control:'父任务变更'})[value] || value }
  async function control(action) {
    if (!cur.value || controlling.value) return
    controlling.value=true;loadError.value=''
    try { await api.post(`/tasks/${cur.value.task_id}/control`,{action}); await load() }
    catch(e) {loadError.value=e.response?.data?.error || '操作失败'}
    finally {controlling.value=false}
  }
  async function open(t) {
    cur.value=t;const version=++requestVersion;runtime.value=null;invocations.value=[];events.value=[];brief.value=null;briefVersions.value=[];loadError.value=''
    try {
      const [eventResponse,runtimeResponse]=await Promise.all([api.get(`/tasks/${t.task_id}/events`),api.get(`/tasks/${t.task_id}/runtime`)])
      if(version!==requestVersion)return
      events.value=eventResponse.data.events || [];runtime.value=runtimeResponse.data.runtime;invocations.value=runtimeResponse.data.invocations || [];brief.value=runtimeResponse.data.brief || null;briefVersions.value=runtimeResponse.data.brief_versions || []
    } catch(e) {if(version===requestVersion)loadError.value=e.response?.data?.error || '加载失败'}
  }
  onMounted(load)

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabindex="-1">{"任务回放"}</h1>
          <span class="yt-page-sub mono">
            {total.value}
            {" 条执行记录"}
          </span>
        </div>
        <NButton size="small" secondary onClick={load}>{"刷新"}</NButton>
      </div>
      <div class="yt-toolbar">
        <NSelect
          onUpdateValue={$event => { kind.value = $event; changeFilters($event) }}
          value={kind.value}
          options={kindOptions}
          aria-label="执行类型"
          size="small"
          style="width: 180px"
         />
        <NSelect
          onUpdateValue={$event => { state.value = $event; changeFilters($event) }}
          value={state.value}
          options={stateOptions}
          clearable
          placeholder="执行状态"
          aria-label="执行状态"
          size="small"
          style="width: 160px"
         />
      </div>
      {(listError.value) ? <NAlert type="error" class="list-error">
        {listError.value}
        {" "}
        <NButton text size="tiny" onClick={load}>{"重试"}</NButton>
      </NAlert> : null}
      <NGrid cols="1 l:2" xGap={16} yGap={16} responsive="screen">
        <NGi>
          <NCard title="执行记录" size="small">
            {(!firstLoaded.value) ? <NSkeleton text repeat={6} /> : (list.value.length) ? <div class="task-list">
              {((list.value) ?? []).map((t) => (<button
                key={t.task_id}
                type="button"
                class={classes("task-row", { active: cur.value?.task_id === t.task_id })}
                aria-pressed={cur.value?.task_id === t.task_id}
                onClick={$event => { open(t) }}
              >
                <NTag size="tiny" type={stateTag(t.state)} bordered={false}>{stateLabel(t.state)}</NTag>
                <span class="task-goal">
                  <strong>{t.goal}</strong>
                  <span class="task-source">
                    {t.execution_kind === 'skill' ? '技能直派' : 'Agent 任务'}
                    {" · "}
                    {fmtTs(t.created_at)}
                  </span>
                </span>
                {(t.execution_kind !== 'skill') ? <span class="task-budget mono">
                  {t.used_calls}
                  {"/"}
                  {t.budget_max_calls}
                </span> : null}
              </button>))}
            </div> : <EmptyState title="暂无执行记录" />}
            {(total.value > pageSize) ? <NPagination
              class="execution-pagination"
              page={page.value}
              pageSize={pageSize}
              itemCount={total.value}
              pageSlot={5}
              onUpdatePage={changePage}
             /> : null}
          </NCard>
        </NGi>
        <NGi>
          <NCard title={cur.value ? brief.value?.goal || cur.value.goal : '执行时间轴'} size="small">
            {(cur.value) ? <Fragment>
              {(loadError.value) ? <NAlert type="error">{loadError.value}</NAlert> : null}
              {(runtime.value) ? <div class="yt-toolbar">
                <NTag>{cur.value.execution_kind === 'skill' ? '技能直派' : 'Agent 任务'}</NTag>
                <NTag>{phaseLabel(runtime.value.phase)}</NTag>
                {(cur.value.execution_kind !== 'skill') ? <NTag>{deliveryLabel(runtime.value.delivery_state)}</NTag> : null}
                {(cur.value.execution_kind !== 'skill' && cur.value.state === 'running' && !runtime.value.parent_id && !['cancelled','finished','failed'].includes(runtime.value.phase)) ? <NButton
                  size="small"
                  disabled={controlling.value}
                  onClick={$event => { control(['paused','waiting_input'].includes(runtime.value.phase) ? 'resume' : 'pause') }}
                >
                  {['paused','waiting_input'].includes(runtime.value.phase) ? '继续' : '暂停'}
                </NButton> : null}
                {(cur.value.execution_kind !== 'skill' && cur.value.state === 'running' && !runtime.value.parent_id && !['cancelled','finished','failed'].includes(runtime.value.phase)) ? <NButton size="small" disabled={controlling.value} onClick={$event => { control('cancel') }}>{"取消任务"}</NButton> : null}
              </div> : null}
              <p class="execution-id mono">{cur.value.task_id}</p>
              {(runtime.value?.stop_reason) ? <p>{runtime.value.stop_reason}</p> : null}
              {(runtime.value?.final_text) ? <p class="execution-summary">{runtime.value.final_text}</p> : null}
              {(brief.value) ? <section class="task-brief">
                <div class="brief-head">
                  <strong>{"任务说明"}</strong>
                  <NTag size="small">
                    {"v"}
                    {brief.value.revision}
                  </NTag>
                </div>
                <p>{brief.value.goal}</p>
                {((brief.value.working_context || []) ?? []).map((work) => (<Fragment key={work.context_id}>
                  {((work.conditions || []) ?? []).map((condition) => (<div key={condition.key} class="brief-condition">
                    <strong>{condition.key}</strong>
                    <span>{condition.quote}</span>
                    <span class="mono source">
                      {"#"}
                      {condition.source_msg_id}
                    </span>
                  </div>))}
                </Fragment>))}
                <NCollapse>
                  {(brief.value.request) ? <NCollapseItem title="原始要求" name="request">
                    <p class="brief-text">{brief.value.request.text}</p>
                    <span class="mono source">
                      {"#"}
                      {brief.value.request.msg_id}
                      {" · "}
                      {fmtTs(brief.value.request.ts)}
                    </span>
                  </NCollapseItem> : null}
                  {(brief.value.changes?.length) ? <NCollapseItem title={`补充要求（${brief.value.changes.length}）`} name="changes">
                    {((brief.value.changes) ?? []).map((change, index) => (<div key={index}>
                      <p class="brief-text">{change.text}</p>
                      <span class="source">{change.source ? `#${change.source.msg_id}` : '管理员调整'}</span>
                    </div>))}
                  </NCollapseItem> : null}
                  {(briefVersions.value.length) ? <NCollapseItem title="版本记录" name="versions">
                    {((briefVersions.value) ?? []).map((version) => (<p key={version.revision}>
                      {"v"}
                      {version.revision}
                      {" · "}
                      {changeLabel(version.event_kind)}
                      {" "}
                      {(version.source_msg_id) ? <span class="mono source">
                        {"#"}
                        {version.source_msg_id}
                      </span> : null}
                    </p>))}
                  </NCollapseItem> : null}
                </NCollapse>
              </section> : null}
              {(invocations.value.length) ? <NCollapse>
                <NCollapseItem title={cur.value.execution_kind === 'skill' ? '技能执行回执' : '工具执行记录'} name="calls">
                  {((invocations.value) ?? []).map((call) => (<p key={call.id}>
                    {call.tool}
                    {" · "}
                    {toolStatus(call.status || call.state)}
                    {" · "}
                    {fmtTs(call.started_at)}
                    {(call.call_id) ? <span class="mono source">
                      {" · "}
                      {call.protocol}
                      {" / "}
                      {call.call_id}
                      {" / v"}
                      {call.revision}
                      {" · "}
                      {call.elapsed_ms}
                      {"ms"}
                    </span> : null}
                    {(call.error?.message) ? <span class="tool-error">{call.error.message}</span> : null}
                  </p>))}
                </NCollapseItem>
              </NCollapse> : null}
              {(events.value.length) ? <NTimeline>
                {((events.value) ?? []).map((e) => (<NTimelineItem key={e.id} title={eventTitle(e)} content={textOf(e)} time={fmtTs(e.ts)} />))}
              </NTimeline> : <EmptyState title="暂无执行事件" />}
            </Fragment> : <EmptyState title="选择左侧任务查看执行流水" />}
          </NCard>
        </NGi>
      </NGrid>
    </div>
  )
})
