import { api } from '../api'

const time = value => value ? new Date(value * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'
const label = name => name === 'sandbox_exec' ? 'Bash 沙箱' : name

function schedule(item) {
  const { resource_key, task_id, allowed_tools, ...rest } = item
  return {
    ...rest, tools: (allowed_tools || []).map(label).join('、'),
    resource: resource_key?.startsWith('https://') ? resource_key.split('?')[0] : resource_key,
    time: String(item.local_hour).padStart(2, '0') + ':' + String(item.local_minute).padStart(2, '0'),
    next: time(item.next_run_at), last: time(item.triggered_at || item.last_run_at),
    url: task_id ? '/tasks?task=' + encodeURIComponent(task_id) : '',
  }
}

export async function scheduleCall(name, args) {
  const { agent, id } = args
  const base = agent ? '/agent-schedules' : '/schedules'
  try {
    if (name === 'schedules.list') {
      if (args.poll && document.hidden) return { skipped: true }
      const [jobs, caps] = await Promise.all([api.get(base), agent ? api.get('/runtime/agent') : null])
      const options = agent ? (caps.data.tools || []).map(t => ({
        name: t.name, title: label(t.name), unavailable: t.available ? '' : t.reason || '不可用',
      })) : (jobs.data.options || []).map(t => ({
        name: t.tool_name, title: t.label, input: t.input, unavailable: t.unavailable,
      }))
      return { options, jobs: (jobs.data.tasks || []).map(schedule),
        model: !!caps?.data.model_configured, bash: caps?.data.bash }
    }
    if (name === 'schedules.probe') return (await api.post('/runtime/bash/check')).data
    if (name === 'schedules.create') {
      const { title, daily_time, allowed_tools, goal, max_calls, timeout_secs, tool_name, input } = args
      await api.post(base, agent ? { title, daily_time, allowed_tools, goal, max_calls, timeout_secs } :
        { title, daily_time, tool_name, input })
      return { message: agent ? '云团任务计划已创建' : '定时任务已创建' }
    }
    if (!Number.isSafeInteger(id) || id < 1) throw Error()
    const url = base + '/' + id
    if (name === 'schedules.history' && agent) {
      const { data } = await api.get(url + '/history')
      return { runs: (data.runs || []).map(schedule) }
    }
    if (name !== 'schedules.update') throw Error()
    switch (args.action) {
      case 'time': return (await api.post(url + '/time', { daily_time: args.time })).data
      case 'run': return (await api.post(url + '/run')).data
      case 'enable': return (await api.post(url, { enabled: !!args.enabled })).data
      case 'delete': await api.delete(url); return {}
      default: throw Error()
    }
  } catch (error) { return { error: error.response?.data?.error || '定时任务操作失败，请重试' } }
}
