import { galleryCall, galleryImage } from './meme-host'
import { receipt, taskCall, taskPreview } from './task-host'
import { effect } from '@preact/signals-core'
import { api, isLoggedIn } from '../api'
import { subscribeWs, wsConnected } from '../ws'
import { eventSummary, fmtTs, kindLabel } from '../fmt'
import { messageEventKey } from '../event-feed'
import { queueStates, taskKinds, taskStates } from './data-options'

function taskPath(id) {
  if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[\\/]/.test(id)) throw Error()
  return '/tasks/' + encodeURIComponent(id)
}

async function ledger(days) {
  if (![1, 7, 30].includes(days)) throw Error()
  const { data } = await api.get('/capabilities/ledger', { params: { days } })
  const nonnegative = n => Number.isSafeInteger(n) && n >= 0
  const counts = row => ['succeeded', 'failed', 'pending', 'unknown'].every(k => nonnegative(row?.[k]))
  const time = row => row === null || (nonnegative(row?.count) && row.count > 0
    && Number.isFinite(row.median_secs) && row.median_secs >= 0
    && nonnegative(row.p90_secs) && row.p90_secs >= row.median_secs)
  const roles = ['decision', 'chat', 'agent', 'other']
  const names = list => Array.isArray(list) && list.every(value => typeof value === 'string' && value.length)
  if (data?.days !== days || !nonnegative(data.to) || !counts(data.self?.calls) || !counts(data.unclassified)
    || !['memories','pending_memories','models','timed','files','images','reviews','failed_images','failed_reviews']
      .every(k => nonnegative(data.self[k]))
    || ![...roles, 'tokens'].every(k => nonnegative(data.self.usage?.[k]))
    || !['truncation', 'chat_truncation'].every(name =>
      ['recovered', 'failed'].every(k => nonnegative(data.self[name]?.[k])))
    || roles.reduce((n, k) => n + data.self.usage[k], 0) !== data.self.models
    || !['decision','chat','agent','sandbox'].every(k => typeof data.configured?.[k] === 'boolean')
    || !Array.isArray(data.channels) || !data.channels.every(row => names([row.id, row.state])
      && (row.declared === null || names(row.declared)) && counts(row.calls) && counts(row.deliveries)
      && nonnegative(row.incoming) && nonnegative(row.replies) && nonnegative(row.turns) && row.turns <= row.replies
      && time(row.response?.addressed) && time(row.response?.other)
      && (row.response.addressed?.count ?? 0) + (row.response.other?.count ?? 0) === row.turns)
    || !Array.isArray(data.inventory) || !data.inventory.every(row => names([row.name]) && names(row.requires)
      && ['core','channel'].includes(row.category) && ['skill','tool'].includes(row.kind)
      && typeof row.enabled === 'boolean' && typeof row.scoped === 'boolean')
    || !Array.isArray(data.handoffs) || !data.handoffs.every(row => names([row.task_id, row.channel, row.delivery])
      && nonnegative(row.files) && nonnegative(row.revision) && nonnegative(row.ts))) throw Error()
  return {
    ...data, updated: fmtTs(data.to),
    self: { ...data.self, tokensLabel: data.self.usage.tokens.toLocaleString('zh-CN') },
    handoffs: data.handoffs.map(row => ({
      ...row, date: fmtTs(row.ts), url: '/tasks?task=' + encodeURIComponent(row.task_id),
    })),
  }
}

async function tasks({ page, kind, state, initial, focus }) {
  if (!Number.isSafeInteger(page) || page < 1 || !taskKinds.some(item => item.value === kind)
      || (state && !taskStates.some(item => item.value === state))) throw Error()
  const params = { page, kind, limit: 24, state: state || undefined }
  const { data } = await api.get('/tasks', { params })
  const rows = [...(data.tasks || [])]
  const total = data.total ?? rows.length
  const requested = focus || (initial ? new URLSearchParams(location.search).get('task') : null)
  if (requested && !rows.some(item => item.task_id === requested)) {
    const exact = await api.get('/tasks', { params: { kind: 'all', task_id: requested } })
    rows.unshift(...(exact.data.tasks || []))
  }
  return {
    requested, total, page: data.page || 1, workspace: data.workspace,
    rows: rows.map(({ task_id, goal, state, used_calls, budget_max_calls, execution_kind, created_at }) => ({
      id: task_id, goal, state, skill: execution_kind === 'skill', manual: execution_kind === 'workspace', date: fmtTs(created_at),
      calls: (used_calls ?? '—') + '/' + (budget_max_calls ?? '—'),
    })),
  }
}

const toolStates = {
  started: '执行结果待确认', succeeded: '执行成功', rejected: '未执行', failed: '执行失败', unknown: '结果待核实', cancelled: '已中止',
}

function message(event) {
  const value = event.payload
  const activity = { workspace_created: '创建手动工作区', workspace_finished: '结束工作区并归档',
    browser_waiting: '等待管理员接管浏览器', browser_resolved: '浏览器接管结束', artifact_saved: '已保存任务成果' }
  if (activity[event.kind]) return { title: activity[event.kind],
    body: event.kind === 'artifact_saved' ? value?.artifact_id || '' : '' }
  if (event.kind === 'skill_started') {
    return { title: '开始技能执行', body: (value?.skill || '') + (value?.anchor_id ? ' · 来源消息 #' + value.anchor_id : '') }
  }
  if (event.kind === 'skill_receipt') {
    return { title: '收到执行回执', body: [toolStates[value?.state] || value?.state, value?.summary].filter(Boolean).join('\n') }
  }
  return { title: '#' + event.seq + ' ' + event.kind, body: value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value) }
}

async function detail(id) {
  const path = taskPath(id)
  const [history, { data }] = await Promise.all([api.get(path + '/events'), api.get(path + '/runtime')])
  const { runtime, brief } = data
  return {
    phase: runtime?.phase || '', child: !!runtime?.parent_id, delivery: runtime?.delivery_state || '',
    revision: runtime?.revision || brief?.revision || 0, workspace: data.workspace || {},
    archives: (data.archives || []).map(a => ({ ...a, date: fmtTs(a.created_at) })),
    deliveries: (data.deliveries || []).map(receipt),
    stop: runtime?.stop_reason || '', result: runtime?.final_text || '',
    files: (data.artifacts || []).map(file => ({
      id: file.artifact_id || '', name: file.original_name, index: file.source_index,
      source: ({ workspace: '沙箱', 'browser:screenshot': '网页截图', 'browser:download': '网页下载' })[file.created_by] || '附件',
      revision: file.task_revision, parent: file.parent_artifact_id
        ? data.artifacts.find(other => other.artifact_id === file.parent_artifact_id)?.task_revision : null,
      hash: file.sha256 || '', type: file.media_type || '',
      size: !file.size_bytes ? '' : file.size_bytes < 1024 ? file.size_bytes + ' B' : file.size_bytes < 1048576
        ? (file.size_bytes / 1024).toFixed(1) + ' KiB' : (file.size_bytes / 1048576).toFixed(1) + ' MiB',
    })),
    brief: !brief ? null : {
      goal: brief.goal, revision: brief.revision,
      conditions: (brief.working_context || []).flatMap(work => (work.conditions || []).map(c => ({
        label: c.key, quote: c.quote, source: '#' + c.source_msg_id,
      }))),
      request: brief.request && {
        text: brief.request.text, source: '#' + brief.request.msg_id + ' · ' + fmtTs(brief.request.ts),
      },
      changes: (brief.changes || []).map(c => ({ text: c.text, source: c.source ? '#' + c.source.msg_id : '管理员调整' })),
      versions: (data.brief_versions || []).map(v => ({ revision: v.revision, kind: v.event_kind, source: v.source_msg_id })),
    },
    calls: (data.invocations || []).map(c => ({
      title: [c.tool, toolStates[c.status || c.state] || c.status || c.state, fmtTs(c.started_at)].join(' · '),
      source: !c.call_id ? '' : c.protocol + ' / ' + c.call_id + ' / v' + c.revision + ' · ' + c.elapsed_ms + 'ms',
      error: c.error?.message || '',
    })),
    events: (history.data.events || []).map(event => ({ ...message(event), date: fmtTs(event.ts) })),
  }
}

async function downloadArtifact({ id, artifact }) {
  if (typeof artifact !== 'string' || !/^[a-f0-9]{32}$/.test(artifact)) throw Error()
  const response = await api.get(taskPath(id) + '/artifacts/' + artifact, { responseType: 'blob', timeout: 60000 })
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers['content-disposition'] || '')?.[1]
  const name = encoded ? decodeURIComponent(encoded) : artifact
  if (!response.data.size || !/^[\p{L}\p{N}_. ()-]{1,200}$/u.test(name)) throw Error()
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
  return true
}

let player, current, liveId = 0

// Keep the system calendar and selectable, syntax-highlighted code as two
// leaf controls. Filtering, selection and clipboard feedback live in NSH.
function calendar(ctx) {
  const element = document.createElement('input')
  element.type = 'date'
  element.style.colorScheme = 'var(--yt-controls-scheme)'
  element.style.color = 'var(--yt-ink-1)'
  element.setAttribute('aria-label', '决策日期')
  element.oninput = () => ctx.emit('change', { value: element.value })
  return {
    element,
    setProp(key, value) {
      if (key === 'type' && value === 'time') element.type = 'time'
      if (key === 'label' && value) element.setAttribute('aria-label', value)
      if (key === 'value' && element.value !== value) element.value = value
    },
    destroy() { element.oninput = null },
  }
}

function codeBlock() {
  const element = document.createElement('pre')
  element.style.cssText = 'margin:0;color:var(--yt-ink-2);white-space:pre-wrap;word-break:break-all;overflow:auto;font:12px/1.65 var(--yt-code-font)'
  const token = /("(?:\\.|[^\\"])*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\btrue\b|\bfalse\b|\bnull\b/g
  return {
    element,
    setProp(key, value) {
      if (key !== 'source') return
      const code = document.createElement('code')
      let start = 0
      for (const part of value.matchAll(token)) {
        if (start < part.index) code.append(value.slice(start, part.index))
        const span = document.createElement('span')
        const color = part[1] ? (part[2] ? 'key' : 'str') : part[0] === 'null' ? 'null' : /^[tf]/.test(part[0]) ? 'bool' : 'num'
        span.style.color = 'var(--yt-jk-' + color + ')'
        span.textContent = part[0]
        code.append(span)
        start = part.index + part[0].length
      }
      code.append(value.slice(start))
      element.replaceChildren(code)
      element.scrollTop = 0
    },
  }
}

export function registerData(instance) {
  player = instance
  player.registerComponent('yuntuan.GalleryImage', galleryImage)
  player.registerComponent('yuntuan.TaskPreview', taskPreview)
  player.registerComponent('yuntuan.Calendar', calendar)
  player.registerComponent('yuntuan.JsonCode', codeBlock)
}

function eventRow(item) {
  const payload = item.payload ?? item
  const ts = item.ts ?? Math.floor(Date.now() / 1000)
  return {
    id: item.id, key: messageEventKey(item) ?? (item.id != null ? 'event:' + item.id : 'live:' + ++liveId),
    kind: item.kind, title: kindLabel(item.kind), ts, date: fmtTs(ts), payload,
    detail: ['ChatLengthRecovery', 'ImageReviewCompleted'].includes(item.kind)
      ? eventSummary({ kind: item.kind, payload }) : undefined,
  }
}

function watch(session) {
  current?.dispose()
  const emit = message => {
    if (isLoggedIn() && current?.session === session) player.hostEvent('data.live', { session, ...message })
  }
  const lifetime = new AbortController()
  const off = subscribeWs(event => {
    if (event?.kind) emit({ row: eventRow({ kind: event.kind, ts: event.ts, payload: event.payload ?? event }) })
  })
  current = {
    session, lifetime,
    dispose() { off(); stop(); lifetime.abort() },
  }
  const stop = effect(() => emit({ connected: wsConnected.value }))
}

async function trace(name, args) {
  if (!current || current.session !== args.session) throw Error()
  const params = new URLSearchParams()
  if (args.chat?.trim()) params.set('chat_id', args.chat.trim())
  if (name === 'data.status') {
    if (args.poll && document.hidden) return { skipped: true }
    if (args.state && queueStates.some(s => s.key === args.state)) params.set('state', args.state)
    const { data } = await api.get('/decisions/status?' + params, { signal: current.lifetime.signal })
    return {
      counts: data.counts, policy: data.policy, warning: data.blocked_reason || '',
      messages: (data.messages || []).map(m => ({
        name: m.sender_name, sender: (m.sender_pid || '').replace(/^p_/, ''), state: m.state, text: m.text || '图片或表情',
        source: (m.chat_type === 'private' ? '私聊 ' : '群聊 ') + m.chat_id + ' · #' + m.msg_id + ' · ' + fmtTs(m.ts),
        retry: m.state === 'pending' && m.retry_at > Date.now() / 1000 ? fmtTs(m.retry_at) + ' 后重试' : '',
        attempts: m.attempts, error: m.error,
      })),
    }
  }
  params.set('limit', '50')
  if (args.kind) params.set('kind', args.kind)
  if (args.before) params.set('before_id', String(args.before))
  if (args.date) {
    // Local day boundaries may span 23 or 25 hours.
    const start = new Date(args.date + 'T00:00:00')
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    params.set('from_ts', String(start.getTime() / 1000))
    params.set('until_ts', String(end.getTime() / 1000))
  }
  current.events?.abort()
  const request = current.events = new AbortController()
  const signal = AbortSignal.any([current.lifetime.signal, request.signal])
  const { data } = await api.get('/events?' + params, { signal })
  return { rows: data.events.map(eventRow), more: data.has_more ?? (data.events.length === 50) }
}

export async function dataCall(name, args) {
  try {
    switch (name) {
      case 'data.memes':
      case 'data.changeMeme':
      case 'data.cancelMemes': return await galleryCall(name, args)
      case 'data.ledger': return await ledger(args.days)
      case 'data.tasks': return await tasks(args)
      case 'data.task': return await detail(args.id)
      case 'data.createWorkspace':
      case 'data.finishWorkspace':
      case 'data.workspaceFile':
      case 'data.uploadWorkspaceFile':
      case 'data.taskBrowser':
      case 'data.archives':
      case 'data.archive': return await taskCall(name, args, taskPath)
      case 'data.saveArtifact':
        if (!Number.isSafeInteger(args.revision) || !Number.isSafeInteger(args.index)) throw Error()
        await api.post(taskPath(args.id) + '/artifacts', { revision: args.revision, source_index: args.index })
        return true
      case 'data.downloadArtifact': return await downloadArtifact(args)
      case 'data.control':
        if (!['pause', 'resume', 'cancel'].includes(args.action)) throw Error()
        await api.post(taskPath(args.id) + '/control', { action: args.action })
        return true
      case 'data.watch': watch(args.session); return true
      case 'data.unwatch':
        if (current?.session === args.session) { current.dispose(); current = null }
        return true
      case 'data.events':
      case 'data.status': return await trace(name, args)
      case 'data.copy':
        if (typeof args.text !== 'string') throw Error()
        await navigator.clipboard.writeText(args.text)
        return true
      default: throw Error()
    }
  } catch (error) {
    return { error: error.response?.data?.error || true }
  }
}
