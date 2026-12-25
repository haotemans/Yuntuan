import { api } from '../api'
import EmptyState from './EmptyState'
import { RouterLink } from '../router'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NForm, NFormItem, NInput, NInputNumber, NPopconfirm, NSelect, NTag, useMessage } from '../controls'
import { computed, onMounted, onUnmounted, reactive, ref, screen } from '../screen'
import './AgentSchedules.css'

export default screen(function AgentSchedules(props) {
  const message = useMessage()
  const capability = ref(null), probe = ref(null), tasks = ref([]), runs = ref(null), editing = ref(null)
  const loading = ref(false), saving = ref(false), checking = ref(false), error = ref('')
  const busy = reactive(new Set())
  const draft = reactive({title:'',goal:'',daily_time:'09:00',allowed_tools:[],max_calls:10,timeout_secs:900})
  const tools = computed(() => (capability.value?.tools || []).map(t => ({value:t.name,label:`${t.name === 'sandbox_exec' ? 'Bash 沙箱' : t.name}${t.available ? '' : `（${t.reason}）`}`,disabled:!t.available})))
  const canCreate = computed(() => capability.value?.model_configured && draft.title.trim() && draft.goal.trim() && draft.allowed_tools.length && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.daily_time) && !saving.value)
  const taskTime = t => `${String(t.local_hour).padStart(2,'0')}:${String(t.local_minute).padStart(2,'0')}`
  const time = ts => new Date(ts*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
  const active = phase => ['queued','executing','waiting_input','waiting_children','paused'].includes(phase)
  const phaseLabel = (phase,error) => ({queued:'已触发，排队中',executing:'执行中',waiting_input:'等待补充，请查看任务回放',waiting_children:'等待子任务',paused:'任务已暂停',finished:'执行完成',failed:'执行失败',cancelled:'已取消'})[phase] || (error ? '未能启动' : '等待执行')
  const bashLabel = state => ({disabled:'未启用',unavailable:'环境不可用',restricted:'权限受限',ready:'已注册'})[state] || '查询中'
  let stopped = false, timer, controller
  async function load() {
    if (loading.value || stopped) return
    loading.value = true; controller = new AbortController()
    try {
      const [caps,jobs] = await Promise.all([api.get('/runtime/agent',{signal:controller.signal}),api.get('/agent-schedules',{signal:controller.signal})])
      if (stopped) return
      capability.value = caps.data; tasks.value = jobs.data.tasks || []
    } catch(e) { if (!stopped) error.value = e.response?.data?.error || '无法读取云团定时任务' }
    finally { loading.value = false }
  }
  async function checkBash() {
    checking.value = true
    try { probe.value = (await api.post('/runtime/bash/check')).data }
    catch(e) { error.value = e.response?.data?.error || '环境检查失败' }
    finally { checking.value = false }
  }
  async function create() {
    if (!canCreate.value) return
    saving.value = true; error.value = ''
    try { await api.post('/agent-schedules',{...draft,allowed_tools:[...draft.allowed_tools]}); draft.title=''; draft.goal=''; await load(); message.success('云团任务计划已创建') }
    catch(e) { error.value=e.response?.data?.error || '创建失败' }
    finally { saving.value=false }
  }
  async function mutate(task,suffix,body) {
    if (busy.has(task.id)) return
    busy.add(task.id); error.value=''
    try { const {data}=await api.post(`/agent-schedules/${task.id}${suffix}`,body); if (data.message) message.info(data.message); await load() }
    catch(e) { error.value=e.response?.data?.error || '操作失败'; await load() }
    finally { busy.delete(task.id) }
  }
  async function saveTime(task) { await mutate(task,'/time',{daily_time:editing.value.time}); if (!error.value) editing.value=null }
  async function remove(task) { if(busy.has(task.id))return; busy.add(task.id); try {await api.delete(`/agent-schedules/${task.id}`); await load()}catch(e){error.value=e.response?.data?.error || '删除失败'}finally{busy.delete(task.id)} }
  async function history(task) { try { runs.value={id:task.id,items:(await api.get(`/agent-schedules/${task.id}/history`)).data.runs || []} } catch(e){ error.value=e.response?.data?.error || '执行记录读取失败' } }
  onMounted(()=>{void load(); timer=setInterval(()=>{if(!document.hidden && !saving.value && !busy.size)void load()},10000)})
  onUnmounted(()=>{stopped=true; clearInterval(timer); controller?.abort()})

  return () => (
    <section aria-label="云团定时任务" class="agent-schedules">
      {(error.value) ? <NAlert type="error" bordered={false}>{error.value}</NAlert> : null}
      <NCard size="small" title="执行能力" class="agent-capabilities">
        <div class="capability-row">
          <div>
            <strong>{"Agent 模型"}</strong>
            <p>
              {capability.value?.model_configured ? '已配置执行模型；实际调用结果以执行记录为准' : '尚未配置，请前往模型服务设置 Agent 执行模型'}
            </p>
          </div>
          <NTag size="small" bordered={false} type={capability.value?.model_configured ? 'success' : 'warning'}>{capability.value?.model_configured ? '已配置' : '未配置'}</NTag>
        </div>
        <div class="capability-row">
          <div>
            <strong>{"Bash 沙箱"}</strong>
            <p>{capability.value?.bash?.message || '正在查询执行环境'}</p>
          </div>
          <NTag size="small" bordered={false} type={capability.value?.bash?.state === 'ready' ? 'success' : 'default'}>{bashLabel(capability.value?.bash?.state)}</NTag>
        </div>
        <div class="capability-actions">
          <RouterLink to="/params">{"沙箱设置"}</RouterLink>
          <RouterLink to="/models">{"模型服务"}</RouterLink>
          <NButton size="small" secondary loading={checking.value} onClick={checkBash}>{"检查 Bash 环境"}</NButton>
        </div>
        {(probe.value) ? <NAlert type={probe.value.ok ? 'success' : 'warning'} bordered={false}>{probe.value.message}</NAlert> : null}
      </NCard>
      <div class="agent-grid">
        <NCard title="新建云团任务" size="small">
          <NForm
            labelPlacement="top"
            showFeedback={false}
            disabled={saving.value}
            onSubmit={$event => { $event.preventDefault(); (create)($event) }}
          >
            <NFormItem label="任务名称">
              <NInput
                onUpdateValue={$event => { draft.title = $event }}
                value={draft.title}
                maxlength="100"
                inputProps={{ 'aria-label': '云团任务名称' }}
                placeholder="例如：每日资料检查"
               />
            </NFormItem>
            <NFormItem label="让云团做什么">
              <NInput
                onUpdateValue={$event => { draft.goal = $event }}
                value={draft.goal}
                type="textarea"
                maxlength="4000"
                autosize={{minRows:4,maxRows:10}}
                inputProps={{ 'aria-label': '任务要求' }}
                placeholder="说明目标、需要处理的资料和希望得到的结果"
               />
            </NFormItem>
            <NFormItem label="允许使用的工具">
              <NSelect
                onUpdateValue={$event => { draft.allowed_tools = $event }}
                value={draft.allowed_tools}
                multiple
                options={tools.value}
                aria-label="允许使用的工具"
                placeholder="选择本任务可以调用的工具"
               />
            </NFormItem>
            <p class="agent-note">{"只展示只读工具与沙箱工作区工具。工具还需允许定时任务会话；任务不会获得未选工具的权限。"}</p>
            <NFormItem label="每日执行时间（北京时间）">
              <input
                onInput={$event => { draft.daily_time = $event.currentTarget.value }}
                value={draft.daily_time}
                type="time"
                aria-label="云团每日执行时间"
                required
                disabled={saving.value}
               />
            </NFormItem>
            <div class="budget-fields">
              <NFormItem label="最多执行轮数">
                <NInputNumber
                  onUpdateValue={$event => { draft.max_calls = $event }}
                  value={draft.max_calls}
                  min={1}
                  max={10}
                  precision={0}
                  aria-label="最多执行轮数"
                 />
              </NFormItem>
              <NFormItem label="任务时限（秒）">
                <NInputNumber
                  onUpdateValue={$event => { draft.timeout_secs = $event }}
                  value={draft.timeout_secs}
                  min={30}
                  max={900}
                  precision={0}
                  aria-label="任务时限"
                 />
              </NFormItem>
            </div>
            <p class="agent-note">{"到点后进入任务队列，浏览器关闭不影响执行。结果保存在后台，本版不自动推送 QQ。暂停计划不会取消已经启动的任务。"}</p>
            <NButton attrType="submit" type="primary" loading={saving.value} disabled={!canCreate.value}>{"创建云团任务"}</NButton>
          </NForm>
        </NCard>
        <NCard
          title="云团任务计划"
          size="small"
          slots={{ headerExtra: () => (<>
            <NButton size="small" text loading={loading.value} onClick={load}>{"刷新计划"}</NButton>
          </>) }}
        >
          {(!loading.value && !tasks.value.length) ? <EmptyState title="暂无云团任务" /> : null}
          {((tasks.value) ?? []).map((task) => (<article key={task.id} class="agent-job">
            <div class="job-head">
              <strong>{task.title}</strong>
              <NTag size="small" bordered={false} type={task.enabled ? 'success' : 'default'}>{task.enabled ? '已启用' : '已暂停'}</NTag>
            </div>
            <p class="job-goal">{task.goal}</p>
            <div class="job-tools">
              {((task.allowed_tools) ?? []).map((tool) => (<NTag key={tool} size="small" bordered={false}>{tool === 'sandbox_exec' ? 'Bash 沙箱' : tool}</NTag>))}
            </div>
            <p class="agent-note">
              {"每日 "}
              {taskTime(task)}
              {" · "}
              {task.max_calls}
              {" 轮 · "}
              {task.timeout_secs}
              {" 秒"}
              {(task.enabled) ? <Fragment>
                {" · 下次 "}
                {time(task.next_run_at)}
              </Fragment> : null}
            </p>
            {(task.triggered_at) ? <div class="job-result">
              <span>
                {time(task.triggered_at)}
                {" · "}
                {phaseLabel(task.phase, task.error)}
              </span>
              {(task.error) ? <p class="job-error">{task.error}</p> : null}
              {(task.result) ? <p>{task.result}</p> : null}
              {(task.task_id) ? <RouterLink to={{path:'/tasks',query:{task:task.task_id}}}>{"查看完整执行过程"}</RouterLink> : null}
            </div> : null}
            {(editing.value?.id === task.id) ? <div class="job-actions">
              <input
                onInput={$event => { editing.value.time = $event.currentTarget.value }}
                value={editing.value.time}
                type="time"
                aria-label="云团新的执行时间"
               />
              <NButton size="small" disabled={busy.has(task.id)} onClick={$event => { saveTime(task) }}>{"保存时间"}</NButton>
              <NButton size="small" text onClick={$event => { editing.value = null }}>{"取消"}</NButton>
            </div> : <div class="job-actions">
              <NButton
                size="small"
                secondary
                loading={busy.has(task.id)}
                disabled={busy.has(task.id) || !task.enabled || active(task.phase)}
                onClick={$event => { mutate(task,'/run') }}
              >{"立即执行"}</NButton>
              <NButton
                size="small"
                text
                disabled={busy.has(task.id)}
                onClick={$event => { editing.value = {id:task.id,time:taskTime(task)} }}
              >{"更改时间"}</NButton>
              <NButton size="small" text disabled={busy.has(task.id)} onClick={$event => { mutate(task,'',{enabled:!task.enabled}) }}>{task.enabled ? '暂停计划' : '启用计划'}</NButton>
              <NButton size="small" text onClick={$event => { history(task) }}>{"执行记录"}</NButton>
              <NPopconfirm
                onPositiveClick={$event => { remove(task) }}
                slots={{ trigger: () => (<>
                  <NButton size="small" text type="error" disabled={busy.has(task.id)}>{"删除计划"}</NButton>
                </>) }}
              >{"删除计划后保留已创建任务，正在执行的任务需在任务回放中取消。"}</NPopconfirm>
            </div>}
            {(runs.value?.id === task.id) ? <div class="run-list">
              {(!runs.value.items.length) ? <p>{"暂无执行记录"}</p> : null}
              {((runs.value.items) ?? []).map((run) => (<article key={run.id}>
                <span>
                  {time(run.triggered_at)}
                  {" · "}
                  {phaseLabel(run.phase,run.error)}
                </span>
                {(run.error) ? <p class="job-error">{run.error}</p> : null}
                {(run.task_id) ? <RouterLink to={{path:'/tasks',query:{task:run.task_id}}}>{"查看任务"}</RouterLink> : null}
              </article>))}
            </div> : null}
          </article>))}
        </NCard>
      </div>
    </section>
  )
})
