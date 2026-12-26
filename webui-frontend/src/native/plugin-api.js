import { api } from '../api'
import { fmtTs } from '../fmt'

const reads = new Map()
const failures = {
  read: '无法获取插件详情', config: '保存配置失败', toggle: '更改启停状态失败',
  capability: '能力更新失败', probe: '连接失败，请检查安装、授权、网络及调用范围',
  history: '读取插件调用记录失败', watches: '无法获取分享守护列表',
  add: '添加失败，请检查授权与链接', check: '检查失败', toggleWatch: '更改失败', delete: '删除失败',
}

async function load({ name, skills }, signal) {
  const [list, access] = await Promise.all([
    api.get('/plugins/list', { signal }),
    skills ? api.get('/capabilities', { signal }) : null,
  ])
  // Only the current plugin crosses the NSH boundary. Never put a previously
  // configured secret (or its mask) in the form, even on a legacy server.
  const plugin = list.data.plugins?.find(item => item.name === name)
  if (!plugin) return { plugin: null }
  for (const field of plugin.config_fields || []) {
    if (field.secret) {
      delete plugin.settings?.config?.[field.key]
      delete field.default
    }
  }
  if (!access) return { plugin }
  const names = new Set()
  for (const skill of plugin.skills || []) names.add('skill:' + skill.name)
  for (const tool of plugin.tools || []) names.add('tool:' + tool.name)
  const capabilities = (access.data.capabilities || []).filter(c => names.has(c.kind + ':' + c.name))
  return { plugin, capabilities }
}

async function history({ name, date }, signal) {
  const params = {}
  if (date) {
    const start = new Date(date + 'T00:00:00')
    const end = new Date(start)
    end.setDate(start.getDate() + 1)
    params.from_ts = start.getTime() / 1000
    params.until_ts = end.getTime() / 1000
  }
  const { data } = await api.get('/plugins/' + encodeURIComponent(name) + '/history', { params, signal })
  return { items: (data.items || []).map(({ kind, id, name, status, started_at, chat_type, chat_id, anchor_id, task_id, elapsed_ms }) =>
    ({ kind, id, name, status, date: fmtTs(started_at), chat_type, chat_id, anchor_id, task_id, elapsed_ms })) }
}

const watches = '/plugins/quark/watches'
function fmtTime(stamp) {
  return stamp ? new Date(stamp * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '尚未安排'
}
async function changeWatch({ action, id, enabled, title, url }) {
  if (action === 'add') return api.post(watches, { title, url })
  if (!Number.isSafeInteger(id) || id <= 0) throw Error()
  const path = watches + '/' + id
  if (action === 'delete') return api.delete(path)
  if (action === 'check') return api.post(path + '/check', {})
  if (action === 'toggleWatch') return api.post(path, { enabled })
  throw Error()
}

async function read(action, args, signal) {
  if (action === 'read') return load(args, signal)
  if (action === 'history') return history(args, signal)
  if (action === 'platform') {
    const { data } = await api.get('/platforms', { signal })
    return { onebot: data.platforms?.find(item => item.id === 'onebot')?.state || '' }
  }
  const { data } = await api.get(watches, { signal })
  return { watches: (data.watches || []).map(item => ({
    ...item, next: fmtTime(item.next_run_at), last: item.last_run_at ? fmtTime(item.last_run_at) : '',
  })) }
}

export async function pluginCall(method, args) {
  const action = method.slice('plugin.'.length)
  const { name, session } = args
  try {
    switch (action) {
      case 'config':
        await api.post('/plugins/config', { name, settings: args.settings })
        return {}
      case 'toggle': {
        const { data } = await api.post('/plugins/toggle', { name, enabled: args.enabled })
        return { applying: data.applying }
      }
      case 'capability': {
        const { data } = await api.patch('/capabilities', args)
        return { enabled: data.enabled, scopes: data.scopes }
      }
      case 'probe': {
        const { data } = await api.post('/plugins/connection/check', { name })
        return { summary: data.summary }
      }
      case 'watch':
        await changeWatch(args)
        return {}
      case 'cancel':
        reads.get(session)?.abort()
        return {}
      case 'read':
      case 'platform':
      case 'history':
      case 'watches': {
        if (args.poll && document.hidden) return { skipped: true }
        reads.get(session)?.abort()
        const request = new AbortController()
        reads.set(session, request)
        try {
          return await read(action, args, request.signal)
        } finally {
          if (reads.get(session) === request) reads.delete(session)
        }
      }
      default: throw Error()
    }
  } catch (err) {
    return { error: err.response?.data?.error || failures[action === 'watch' ? args.action : action] || '操作失败' }
  }
}
