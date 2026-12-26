import { api } from '../api'

// A selected archive stays in this browser control. Never send its contents
// to the NSH VM or retain an old selection after route changes.
const files = new Map()
let nextFile = 0
function fileInput(ctx) {
  const element = document.createElement('input')
  element.type = 'file'
  element.setAttribute('aria-label', '上传扩展文件')
  element.style.color = 'var(--yt-ink-2)'
  let key
  element.onchange = () => {
    files.delete(key)
    const file = element.files?.[0]
    if (!file || file.size > 32 * 1024 * 1024) {
      element.value = ''
      ctx.emit('change', { key: 0, name: '', error: file ? '文件不能超过32MiB' : '' })
      return
    }
    files.set(key = ++nextFile, file)
    ctx.emit('change', { key, name: file.name + ' · ' + (file.size / 1024).toFixed(0) + ' KiB' })
  }
  return {
    element,
    setProp(k, v) { if (k === 'disabled') element.disabled = !!v },
    destroy() { files.delete(key); element.onchange = null },
  }
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function qrImage(ctx) {
  const element = document.createElement('img')
  element.alt = '抖音账号登录二维码'
  let url, request, current
  function release() {
    request?.abort()
    element.removeAttribute('src')
    if (url) URL.revokeObjectURL(url)
    url = undefined
  }
  return {
    element,
    async setProp(key, id) {
      if (key !== 'job' || current === id) return
      current = id
      release()
      if (!id) return
      const { signal } = request = new AbortController()
      try {
        const { data } = await api.get('/plugins/douyin/auth/qr/' + encodeURIComponent(id), { responseType: 'blob', signal })
        if (signal.aborted) return
        if (data.type !== 'image/png' || data.size > 512000) throw Error('invalid QR')
        element.src = url = URL.createObjectURL(data)
      } catch { if (!signal.aborted) ctx.emit('error', { job: id }) }
    },
    destroy: release,
  }
}

function externalLink() {
  const element = document.createElement('a')
  element.target = '_blank'
  element.rel = 'noopener noreferrer'
  element.style.cssText = 'font-size:14px;color:var(--yt-primary);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
  return {
    element,
    setProp(key, value) {
      if (key === 'label') element.textContent = value
      if (key === 'url') {
        element.removeAttribute('href')
        try {
          const u = new URL(value)
          if (u.protocol === 'https:' && !u.username && !u.password) element.href = u.href
        } catch {}
      }
    },
  }
}

export function registerExtras(player) {
  player.registerComponent('yuntuan.ExtensionFile', fileInput)
  player.registerComponent('yuntuan.LoginQR', qrImage)
  player.registerComponent('yuntuan.ExternalLink', externalLink)
}

function quarkLink(value) {
  try {
    const u = new URL(value)
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port &&
        (u.hostname === 'quark.cn' || u.hostname.endsWith('.quark.cn')) && u.searchParams.has('client_id')) return u.href
  } catch {}
  return ''
}

export async function extrasCall(name, args) {
  try {
    if (name === 'extras.inventory') {
      const { data } = await api.get('/extensions')
      return { configured: !!data.sandbox?.configured, tools: data.tools?.length || 0,
        items: Object.entries(data.extensions || {}).map(([id, item]) => ({
          id, enabled: item.enabled, previous: !!item.previous, kind: item.current.kind,
          description: item.current.description, sha256: item.current.sha256,
        })) }
    }
    if (name === 'extras.operate') {
      const { body, key } = args
      if (key) {
        const file = files.get(key)
        if (!file) return { error: '请重新选择扩展文件' }
        body.source.filename = file.name
        body.source.content_base64 = await readFile(file)
      }
      const { data } = await api.post('/extensions', body, { timeout: 120000 })
      const result = data.data
      return { failed: result?.success !== true,
        receipt: [result?.error, result?.stdout, result?.stderr].filter(Boolean).map(s => s.slice(0, 2000)).join('\n') }
    }
    const path = { douyin: '/plugins/douyin/auth', 'quark-drive': '/plugins/auth/quark-drive',
      'tencent-docs': '/plugins/auth/tencent-docs' }[args.plugin]
    if (typeof path !== 'string') throw Error()
    let response
    if (name === 'extras.status') {
      if (document.hidden) return { hidden: true }
      response = await api.get(path)
    } else if (name === 'extras.begin') response = await api.post(path, {})
    else if (name === 'extras.complete') response = await api.post(path + '/complete', args.plugin === 'douyin' ? {} : { value: args.value })
    else throw Error()
    const d = response.data
    return { phase: d.phase, message: d.message, qr: d.qr_id, expires: d.expires_in, retry: d.retry_after_seconds,
      link: args.plugin === 'quark-drive' ? quarkLink(d.authorization_url) : '' }
  } catch (e) {
    return { error: e.response?.data?.error || (name === 'extras.status' ? '无法读取授权进度，请刷新页面检查' :
      name === 'extras.inventory' ? '无法读取扩展状态' : name === 'extras.operate' ? '扩展操作失败' : '授权操作失败，请稍后重试') }
  }
}
