// Keep the one-use ticket, JPEG and local File on the authenticated host.
// NSH receives a frame number and control labels. No HTML from the remote site
// enters the panel DOM. Nothing here is written to session or local storage.
import { api } from '../api'
import { fmtTs } from '../fmt'

let active, serial = 0, expiry, generation = 0
const views = new Set()

export function clearTaskBrowser() {
  ++generation
  clearTimeout(expiry)
  active = undefined
  for (const image of views) image.removeAttribute('src')
}

export function taskPreview(ctx) {
  const element = document.createElement('div')
  const viewport = document.createElement('div')
  viewport.style.cssText = 'position:absolute;inset:0;overflow:auto;overscroll-behavior:contain'
  const image = document.createElement('img')
  image.alt = '浏览器当前页面'
  image.draggable = false
  image.style.cssText = 'display:block;position:absolute;max-width:100%;max-height:100%;width:auto;height:auto;inset:0;margin:auto;cursor:crosshair'
  element.append(viewport)
  viewport.append(image)
  views.add(image)
  let frame
  image.onclick = event => {
    if (!active || frame !== active.frame) return
    const box = image.getBoundingClientRect()
    const x = Math.floor((event.clientX - box.left) * 1024 / box.width)
    const y = Math.floor((event.clientY - box.top) * 640 / box.height)
    ctx.emit('point', { x, y, frame })
  }
  return {
    element,
    setProp(key, value) {
      if (key === 'zoom') {
        image.style.maxWidth = image.style.maxHeight = value ? 'none' : '100%'
        image.style.position = value ? 'relative' : 'absolute'
        viewport.scrollTo(0, 0)
        return
      }
      if (key !== 'frame') return
      frame = value
      if (active?.frame === frame && active.src) image.src = active.src
      else image.removeAttribute('src')
    },
    destroy() { image.onclick = null; views.delete(image); image.removeAttribute('src') },
  }
}

async function browser(path, { revision, command, frame }) {
  const key = path + '@' + revision
  const previous = active?.key === key ? active : null
  const owner = generation
  if (frame && previous?.frame !== frame) return { error: '当前画面已失效，请重新连接' }
  // The browser survives switching to Files. Re-enter only the current
  // workspace's existing session, without starting a browser or replaying a command.
  if (command.op === 'restore' && !previous?.ticket) return { closed: true }
  if (['claim', 'restore'].includes(command.op) && previous?.ticket) {
    if (!previous.src) return { connected: true, frame: previous.frame,
      expires: Math.max(1, Math.ceil((previous.until - Date.now()) / 1000)) }
    command = { op: 'observe' }
  }
  let reply
  try {
    reply = await api.post(path + '/browser', { revision, command, ticket: previous?.ticket }, { timeout: 50000 })
  } catch (e) {
    if (previous && previous === active && (e.response?.status === 401 || /过期|已失效|会话中断/.test(e.response?.data?.error))) clearTaskBrowser()
    throw e
  }
  // A late response from a prior login must not restore its ticket or pixels.
  if (owner !== generation) return { error: '原浏览器会话已失效' }
  const { preview, ticket, expires_in, error, ...result } = reply.data
  if (result.closed) {
    if (previous) clearTaskBrowser()
    return result
  }
  if (!ticket) throw Error()
  clearTimeout(expiry)
  const src = preview && /^\/9j\/[a-zA-Z0-9+/=]+$/.test(preview) ? 'data:image/jpeg;base64,' + preview : null
  const expires = Math.min(180, expires_in || 180)
  active = { key, ticket, src, frame: ++serial, until: Date.now() + expires * 1000 }
  expiry = setTimeout(clearTaskBrowser, expires * 1000)
  return { ...result, frame: serial, image: !!src, expires, warning: error || '' }
}

function chooseFile() {
  return new Promise(resolve => {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.onchange = () => resolve(picker.files[0])
    picker.oncancel = () => resolve(null)
    picker.click()
  })
}

async function upload(path, { revision, directory }) {
  const file = await chooseFile()
  if (!file) return { cancelled: true }
  if (file.size > 8388608) return { error: '单个文件不能超过 8 MiB' }
  const name = directory ? directory + '/' + file.name : file.name
  await api.post(path + '/files/upload', file, {
    headers: { 'Content-Type': 'application/octet-stream' }, timeout: 50000,
    params: { revision, path: name },
  })
  return { name: file.name }
}

async function search(args) {
  const params = { limit: 12, page: args.page }
  for (const key of ['q', 'state', 'task_id', 'chat_id', 'actor', 'chat_type']) {
    if (args[key]?.trim()) params[key] = args[key].trim()
  }
  if (args.start) params.from_ts = new Date(args.start + 'T00:00:00').getTime() / 1000
  if (args.end) params.until_ts = new Date(args.end + 'T23:59:59').getTime() / 1000
  const { data } = await api.get('/tasks/archives', { params })
  return { ...data, archives: data.archives.map(a => ({
    ...a, finishedDate: fmtTs(a.finished_at), date: a.archived_at ? fmtTs(a.archived_at) : '',
  })) }
}

async function archive(path, { id, version, download }) {
  if (!Number.isSafeInteger(version) || version < 1) throw Error()
  const { data } = await api.get(path + '/archives/' + version, { responseType: 'blob', timeout: 30000 })
  if (!download) {
    const doc = JSON.parse(await data.text())
    return {
      initial: doc.initial_goal, goal: doc.goal, scope: { ...doc.scope, channel_label: channelName(doc.scope?.channel) },
      requirements: doc.requirements || [], stop: doc.stop_reason, summary: doc.summary,
      source: doc.summary_source, budget: doc.budget, files: doc.artifacts || [],
      receipts: (doc.deliveries || []).map(receipt), tools: (doc.calls || []).length,
    }
  }
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = 'task-' + id + '-v' + version + '.json'
  try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
  return true
}

function channelName(key) {
  return ({ onebot: 'QQ · OneBot', qq_official: 'QQ 官方', web_chat: 'Web 聊天',
    scheduled: '定时任务', admin: '管理员', unknown: '渠道未记录' })[key] || key || ''
}

export function receipt(item) {
  return { revision: item.revision, status: item.state, channel: channelName(item.channel), date: fmtTs(item.attempted_at || item.updated_at),
    attempted: !!item.attempted_at, message: item.message_id || '' }
}

export async function taskCall(name, args, taskPath) {
  if (name === 'data.archives') return search(args)
  if (name === 'data.createWorkspace') return (await api.post('/tasks/workspaces', { title: args.title })).data
  const path = taskPath(args.id)
  if (name === 'data.archive') return archive(path, args)
  const revision = args.revision
  if (!Number.isSafeInteger(revision) || revision < 1) throw Error()
  switch (name) {
    case 'data.finishWorkspace': {
      const result = await api.post(path + '/finish', { revision, summary: args.summary })
      if (active?.key === path + '@' + revision) clearTaskBrowser()
      return result.data
    }
    case 'data.workspaceFile':
      return (await api.post(path + '/files', { revision, action: args.action, arguments: args.arguments }, { timeout: 50000 })).data
    case 'data.uploadWorkspaceFile': return upload(path, args)
    case 'data.taskBrowser': return browser(path, args)
    default: throw Error()
  }
}
