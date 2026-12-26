import { api } from '../api'
import { fmtTs } from '../fmt'
import { pluginDuration, pluginStatus } from '../plugin-ui'
import { STATUS_LABELS } from '../platforms'

// Never expose the full /config response, provider keys, or plugin settings to
// the page. A legacy URL containing embedded credentials stays on the host.
function displayURL(value) {
  return /:\/\/[^/]*@|[?#]/.test(value) ? '***' : value
}

async function policy() {
  const { data } = await api.get('/config')
  const value = data.config.backup || {}
  return { enabled: !!value.enabled, repo_url: displayURL(value.repo_url || ''),
    pat_env: value.pat_env || 'YUANTUAN_BACKUP_PAT', daily_time: value.daily_time || '03:00',
    keep_days: String(value.keep_days ?? 7) }
}

async function savePolicy({ enabled, repo_url, pat_env, daily_time, keep_days }) {
  const days = Number(keep_days)
  if (typeof enabled !== 'boolean' || typeof repo_url !== 'string' || typeof pat_env !== 'string'
    || !Number.isInteger(days) || days < 1 || days > 90 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(daily_time)) {
    return { error: '请检查备份时间和保留天数' }
  }
  if (repo_url !== '***' && displayURL(repo_url) !== repo_url) {
    return { error: '仓库地址请勿包含凭据或查询参数，请通过 PAT 环境变量授权' }
  }
  const { config } = (await api.get('/config')).data
  config.backup = { ...config.backup, enabled, pat_env, daily_time, keep_days: days,
    repo_url: repo_url === '***' ? config.backup?.repo_url || '' : repo_url }
  const { data } = await api.post('/config', { config })
  return { message: '已保存（' + ((data.applied || []).join('、') || '已同步') + '）' }
}

function validArchive(file) {
  return typeof file === 'string' && /^yt-[^/\\]+\.tar\.gz$/.test(file) && !file.includes('..')
}

async function download(file) {
  if (!validArchive(file)) return { error: '归档文件名无效' }
  const { data } = await api.get('/backup/file/' + encodeURIComponent(file), { responseType: 'blob' })
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = file
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { message: '已请求下载 ' + file }
}

function pluginSummary(plugin) {
  const status = pluginStatus(plugin)
  const calls = plugin.invocations
  const note = calls?.active ? '正在处理请求，完成后自动更新'
    : calls?.last_status === 'failed' ? '最近一次调用未完成，查看原因'
    : calls?.last_status === 'succeeded' ? '最近调用成功 ' + pluginDuration(calls.last_duration_ms)
    : '等待第一次调用'
  const title = plugin.display_name || plugin.name
  const purpose = plugin.presentation?.purpose || plugin.description || ''
  return {
    name: plugin.name, title, purpose, note,
    search: [plugin.name, title, purpose, plugin.description].join(' ').toLowerCase(),
    category: plugin.category === 'channel' ? 'channel' : 'core',
    disabled: !!(plugin.updating || plugin.pending_restart), enabled: !!plugin.enabled, loaded: !!plugin.loaded,
    attention: ['restart', 'attention', 'unavailable'].includes(status.key), label: status.label, tone: status.tone,
  }
}

async function plugins(poll) {
  if (poll && document.hidden) return { skipped: true }
  const { data } = await api.get('/plugins/list')
  return {
    plugins: (data.plugins || []).map(pluginSummary),
    channels: (data.channels || []).map(({ id, account, state, detail }) => ({
      id, account: String(account || '—'), state, detail: detail || '会话接入、事件投递与回复发送。',
      title: ({ onebot: 'OneBot 11', qq_official: 'QQ 官方机器人', web_chat: 'Web Chat' })[id] || id,
      label: STATUS_LABELS[state] || '状态未知',
    })),
  }
}

let logRequest
async function readLogs({ session, live, level, target, search, date, before, after }) {
  if (live && document.hidden) return { skipped: true }
  const params = new URLSearchParams({ limit: '100' })
  if (level) params.set('level', level)
  if (target) params.set('target', target)
  if (search) params.set('search', search)
  if (date) {
    const start = new Date(date + 'T00:00:00'), end = new Date(start)
    end.setDate(end.getDate() + 1)
    params.set('from_ts', String(start.getTime()))
    params.set('until_ts', String(end.getTime()))
  }
  if (before) params.set('before_id', String(before))
  if (after) params.set('after_id', String(after))
  logRequest?.controller.abort()
  const request = { session, controller: new AbortController() }
  logRequest = request
  try {
    const { data } = await api.get('/logs?' + params, { signal: request.controller.signal })
    return {
      entries: (data.entries || []).map(entry => {
        const ts = new Date(entry.ts)
        return { entry, day: ts.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }),
          time: ts.toLocaleTimeString('zh-CN', { hour12: false }), full: ts.toLocaleString('zh-CN', { hour12: false }) }
      }),
      latest: data.latest_id || 0, more: !!data.has_more, gap: !!data.gap,
      storage: data.storage || {}, targets: data.targets || [],
    }
  } finally {
    if (logRequest === request) logRequest = null
  }
}

async function runtimeStatus() {
  const { data } = await api.get('/runtime/status')
  const process = data.process || {}
  return {
    pid: String(process.pid ?? '—'), cpu: process.cpu_percent, memory: process.memory_bytes, uptime: data.uptime_secs,
    restarts: data.total_restarts, bash: !!data.bash_registered,
    children: (process.children || []).map(({ pid, name, run_time_secs, memory_bytes }) => ({ pid, name, run_time_secs, memory_bytes })),
    components: (data.components || []).map(({ name, state, restarts, reason, changed_at }) =>
      ({ name, state, restarts, reason, changed: new Date(changed_at * 1000).toLocaleString('zh-CN', { hour12: false }) })),
    platforms: (data.platforms || []).map(({ id, state }) => ({ id, state })),
  }
}

export async function opsCall(name, args) {
  try {
    switch (name) {
      case 'ops.logs.read': return await readLogs(args)
      case 'ops.logs.status': return await runtimeStatus()
      case 'ops.logs.cancel':
        if (logRequest?.session === args.session) logRequest?.controller.abort()
        return {}
      case 'ops.logs.copy':
        await navigator.clipboard.writeText(JSON.stringify(args.entry, null, 2))
        return {}
      case 'ops.backup.config': return await policy()
      case 'ops.backup.save': return await savePolicy(args)
      case 'ops.backup.list': {
        const { data } = await api.get('/backup/list')
        return { archives: (data.backups || []).map(({ name, size_bytes, created_at }) =>
          ({ name, size: size_bytes || 0, time: created_at, date: fmtTs(created_at) })) }
      }
      case 'ops.backup.run': {
        const { data } = await api.post('/backup/run')
        return { file: data.file, size: data.size_bytes || 0, pushed: !!data.pushed, pushFailed: !!data.push_error }
      }
      case 'ops.backup.restore': {
        if (!validArchive(args.file)) return { error: '归档文件名无效' }
        const { data } = await api.post('/backup/restore', { file: args.file })
        return { message: data.message || '已标记待恢复归档，重启服务后生效' }
      }
      case 'ops.backup.download': return await download(args.file)
      case 'ops.plugins.list': return await plugins(args.poll)
      case 'ops.plugins.toggle':
        if (!args.name || typeof args.name !== 'string' || typeof args.enabled !== 'boolean') return { error: '无效的插件状态' }
        await api.post('/plugins/toggle', { name: args.name, enabled: args.enabled })
        return { message: '已提交插件状态更改' }
      default: throw new Error('未知的运维操作')
    }
  } catch (error) {
    if (name.startsWith('ops.logs.')) return { error: error.response?.data?.error || '读取运行日志失败，请稍后刷新' }
    if (name.startsWith('ops.plugins.')) return { error: error.response?.data?.error || '插件请求失败' }
    return { error: '请求失败，请检查服务状态' }
  }
}
