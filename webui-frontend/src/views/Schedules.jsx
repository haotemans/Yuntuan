import { api } from '../api'
import EmptyState from '../components/EmptyState'
import AgentSchedules from '../components/AgentSchedules'
import { NAlert, NButton, NCard, NForm, NFormItem, NInput, NPagination, NPopconfirm, NSelect, NSkeleton, NTab, NTabs, NTag, useMessage } from '../controls'
import { computed, onMounted, onUnmounted, reactive, ref, screen, watch } from '../screen'
import './Schedules.css'

export default screen(function Schedules(props) {
  const mode = ref('agent')

  const tasks = ref([])
  const options = ref([])
  const message = useMessage()
  const page = ref(1)
  const pageSize = 10
  const visibleTasks = computed(() => tasks.value.slice((page.value - 1) * pageSize, page.value * pageSize))
  const loading = ref(false)
  const loaded = ref(false)
  const creating = ref(false)
  const busy = reactive(new Set())
  const draft = reactive({ tool: null, input: '', title: '', time: '09:00' })
  const editing = ref(null)
  const loadError = ref('')
  const createError = ref('')
  const actionError = ref('')
  watch(() => draft.tool, () => { draft.input = ''; createError.value = '' })
  const selected = computed(() => options.value.find(item => item.tool_name === draft.tool))
  const toolOptions = computed(() => options.value.map(item => ({
    value: item.tool_name,
    label: item.unavailable ? `${item.label}（${item.unavailable}）` : item.label,
    disabled: !!item.unavailable,
  })))
  const inputLabel = computed(() => selected.value?.input === 'url' ? '夸克分享链接' : '搜索关键词')
  const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  const canCreate = computed(() => !!selected.value && !selected.value.unavailable && validTime(draft.time)
    && (!selected.value.input || !!draft.input.trim()) && !creating.value)
  const taskTime = task => `${String(task.local_hour).padStart(2, '0')}:${String(task.local_minute).padStart(2, '0')}`
  const resourceLabel = task => task.resource_key.startsWith('https://') ? task.resource_key.split('?')[0] : task.resource_key
  const formatTime = timestamp => timestamp ? new Date(timestamp * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'
  const resultLabel = status => ({ accessible: '执行成功', check_failed: '执行失败', checking: '等待恢复' })[status] || '等待执行'
  let request
  let timer
  let disposed = false

  async function load() {
    if (disposed) return
    request?.abort()
    const current = new AbortController()
    request = current
    loading.value = true
    try {
      const { data } = await api.get('/schedules', { signal: current.signal })
      if (current.signal.aborted) return
      tasks.value = data.tasks || []
      options.value = data.options || []
      page.value = Math.min(page.value, Math.max(1, Math.ceil(tasks.value.length / pageSize)))
      loaded.value = true
      loadError.value = ''
    } catch (error) {
      if (!current.signal.aborted) loadError.value = error.response?.data?.error || '无法读取定时任务'
    } finally {
      if (request === current) loading.value = false
    }
  }
  async function createTask() {
    if (!canCreate.value) return
    creating.value = true
    createError.value = ''
    try {
      await api.post('/schedules', { tool_name: draft.tool, title: draft.title, daily_time: draft.time,
        input: selected.value.input ? draft.input.trim() : '' })
      draft.tool = null
      draft.input = ''
      draft.title = ''
      page.value = 1
      await load()
      if (!disposed) message.success('定时任务已创建')
    } catch (error) {
      createError.value = error.response?.data?.error || '创建任务失败'
    } finally {
      creating.value = false
    }
  }
  async function mutate(task, operation) {
    if (busy.has(task.id)) return false
    busy.add(task.id)
    actionError.value = ''
    try {
      await operation(`/schedules/${task.id}`)
      await load()
      return true
    } catch (error) {
      actionError.value = error.response?.data?.error || '操作失败'
      return false
    } finally {
      busy.delete(task.id)
    }
  }
  function runNow(task) { return mutate(task, url => api.post(`${url}/run`)) }
  function toggle(task) { return mutate(task, url => api.post(url, { enabled: !task.enabled })) }
  function remove(task) { return mutate(task, url => api.delete(url)) }
  async function saveTime(task) {
    if (!editing.value || !validTime(editing.value.time)) return
    if (await mutate(task, url => api.post(`${url}/time`, { daily_time: editing.value.time }))) editing.value = null
  }
  onMounted(() => {
    void load()
    timer = setInterval(() => {
      if (!document.hidden && !loading.value && !creating.value && !busy.size) void load()
    }, 10000)
  })
  onUnmounted(() => { disposed = true; clearInterval(timer); request?.abort() })

  return () => (
    <main class="yt-page schedules-page">
      <header class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabindex="-1">{"定时任务"}</h1>
          <span class="yt-page-sub">{"北京时间"}</span>
        </div>
        <NButton size="small" secondary loading={loading.value} onClick={load}>{"刷新"}</NButton>
      </header>
      {(loadError.value) ? <NAlert type="error" bordered={false}>{loadError.value}</NAlert> : null}
      <NTabs onUpdateValue={$event => { mode.value = $event }} value={mode.value} type="line" class="schedule-tabs">
        <NTab name="agent">{"云团任务"}</NTab>
        <NTab name="tool">{"固定工具"}</NTab>
      </NTabs>
      {(mode.value === 'agent') ? <AgentSchedules /> : <div class="schedules-grid">
        <NCard title="新建任务" size="small" class="schedule-editor">
          <NForm
            labelPlacement="top"
            showFeedback={false}
            disabled={creating.value}
            onSubmit={$event => { $event.preventDefault(); (createTask)($event) }}
          >
            <NFormItem label="执行工具">
              <NSelect
                onUpdateValue={$event => { draft.tool = $event }}
                value={draft.tool}
                options={toolOptions.value}
                placeholder="选择只读工具"
                aria-label="执行工具"
               />
            </NFormItem>
            {(options.value.length && !options.value.some(item => !item.unavailable)) ? <p class="field-note">{"在插件页启用工具，并检查是否允许定时任务会话。"}</p> : null}
            {(selected.value?.input) ? <NFormItem label={inputLabel.value}>
              <NInput
                onUpdateValue={$event => { draft.input = $event }}
                value={draft.input}
                maxlength={selected.value.input === 'url' ? 1024 : 50}
                inputProps={{'aria-label':inputLabel.value}}
               />
            </NFormItem> : null}
            <NFormItem label="任务名称（可选）">
              <NInput
                onUpdateValue={$event => { draft.title = $event }}
                value={draft.title}
                maxlength="100"
                inputProps={{'aria-label':'任务名称'}}
               />
            </NFormItem>
            <NFormItem label="每日执行时间">
              <input
                onInput={$event => { draft.time = $event.currentTarget.value }}
                value={draft.time}
                class="time-input"
                type="time"
                aria-label="每日执行时间"
                required
                disabled={creating.value}
               />
            </NFormItem>
            {(createError.value) ? <NAlert type="error" bordered={false}>{createError.value}</NAlert> : null}
            <div class="create-actions">
              <NButton type="primary" attrType="submit" loading={creating.value} disabled={!canCreate.value}>{"创建定时任务"}</NButton>
            </div>
          </NForm>
        </NCard>
        <NCard
          size="small"
          class="schedule-list"
          slots={{ header: () => (<>
            {"已登记任务"}
          </>), headerExtra: () => (<>
            <span class="yt-page-sub">
              {tasks.value.length}
              {" 个"}
            </span>
          </>) }}
        >
          {(actionError.value) ? <NAlert type="error" bordered={false}>{actionError.value}</NAlert> : null}
          {(loading.value && !loaded.value) ? <NSkeleton text repeat={5} /> : (!tasks.value.length && !loadError.value) ? <EmptyState title="暂无定时任务" /> : null}
          {((visibleTasks.value) ?? []).map((task) => (<article key={task.id} class="schedule-row">
            <div class="schedule-row-head">
              <div class="schedule-name">
                <strong>{task.title}</strong>
                <span>
                  {options.value.find(option => option.tool_name === task.tool_name)?.label || task.tool_name}
                </span>
                {(task.resource_key) ? <span>{resourceLabel(task)}</span> : null}
              </div>
              <NTag size="small" type={task.running ? 'info' : task.enabled ? 'success' : 'default'} bordered={false}>{task.running ? '执行中' : task.enabled ? '已启用' : '已暂停'}</NTag>
            </div>
            <dl class="schedule-times">
              <div>
                <dt>{"每日"}</dt>
                <dd>{taskTime(task)}</dd>
              </div>
              {(task.enabled) ? <div>
                <dt>{"下次执行"}</dt>
                <dd>{formatTime(task.next_run_at)}</dd>
              </div> : null}
              {(task.last_run_at) ? <div>
                <dt>{"最近一次"}</dt>
                <dd>
                  {formatTime(task.last_run_at)}
                  {" · "}
                  {resultLabel(task.last_status)}
                </dd>
              </div> : null}
            </dl>
            {(task.last_summary) ? <details class="schedule-result">
              <summary>{"查看最近结果"}</summary>
              <p>{task.last_summary}</p>
            </details> : null}
            {(editing.value?.id === task.id) ? <div class="schedule-actions">
              <input
                onInput={$event => { editing.value.time = $event.currentTarget.value }}
                value={editing.value.time}
                class="time-input"
                type="time"
                aria-label="新的每日执行时间"
               />
              <NButton
                size="small"
                type="primary"
                disabled={busy.has(task.id) || task.running || !validTime(editing.value.time)}
                onClick={$event => { saveTime(task) }}
              >{"保存时间"}</NButton>
              <NButton size="small" text onClick={$event => { editing.value = null }}>{"取消"}</NButton>
            </div> : <div class="schedule-actions">
              <NButton
                size="small"
                secondary
                loading={busy.has(task.id)}
                disabled={busy.has(task.id) || task.running || !task.enabled}
                onClick={$event => { runNow(task) }}
              >{"立即执行"}</NButton>
              <NButton
                size="small"
                text
                disabled={busy.has(task.id) || task.running}
                onClick={$event => { editing.value = {id: task.id, time: taskTime(task)} }}
              >{"更改时间"}</NButton>
              <NButton size="small" text disabled={busy.has(task.id)} onClick={$event => { toggle(task) }}>{task.enabled ? '暂停' : '启用'}</NButton>
              <NPopconfirm
                positiveText="删除任务"
                negativeText="取消"
                onPositiveClick={$event => { remove(task) }}
                slots={{ trigger: () => (<>
                  <NButton size="small" text type="error" disabled={busy.has(task.id) || task.running}>{"删除"}</NButton>
                </>) }}
              >
                {" 删除定时任务「"}
                {task.title}
                {"」？ "}
              </NPopconfirm>
            </div>}
          </article>))}
          {(tasks.value.length > pageSize) ? <NPagination
            onUpdatePage={$event => { page.value = $event }}
            page={page.value}
            pageSize={pageSize}
            itemCount={tasks.value.length}
            pageSlot={5}
           /> : null}
        </NCard>
      </div>}
    </main>
  )
})
