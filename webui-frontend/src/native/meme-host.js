import { api } from '../api'

let pending
export async function galleryCall(name, args) {
  if (name === 'data.cancelMemes') {
    if (pending?.session === args.session) pending.controller.abort()
    return true
  }
  if (name === 'data.memes') {
    const { session, status, search, category, pack, sort, page } = args
    pending?.controller.abort()
    const request = { session, controller: new AbortController() }
    pending = request
    try {
      const { data } = await api.get('/memes', { signal: request.controller.signal, params: {
        status, search, category: category || undefined, pack: pack || undefined, sort, page, page_size: 24,
      } })
      return data
    } finally { if (pending === request) pending = null }
  }
  const { action, ids, batch } = args
  if (!['approve', 'reject', 'category'].includes(action) || !Array.isArray(ids) ||
      !ids.length || ids.length > 24 || !ids.every(id => Number.isSafeInteger(id) && id > 0)) throw Error()
  const category = args.category?.trim() || undefined
  if (batch) return (await api.post('/memes/batch', { ids, action, category })).data
  await api.post('/memes/' + ids[0] + '/' + action, action === 'reject' ? undefined : { category })
  return { updated: ids, failed: [] }
}

// Blob URLs and authorization stay in the browser. Each tile owns its own
// request and URL, including while its original-size preview is open.
export function galleryImage(ctx) {
  const element = document.createElement('button')
  element.type = 'button'
  element.style.cssText = 'width:100%;height:100%;cursor:zoom-in;padding:0;border:0;background:transparent'
  const image = document.createElement('img')
  image.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block'
  let url, request, dialog, id, visible = false
  function release() {
    dialog?.close()
    request?.abort()
    image.onerror = null
    image.removeAttribute('src')
    element.replaceChildren()
    if (url) URL.revokeObjectURL(url)
    url = request = undefined
  }
  function fail() {
    release()
    ctx.emit('error', { failed: true })
  }
  async function load() {
    release()
    if (!Number.isSafeInteger(id) || id <= 0) return
    const controller = new AbortController()
    request = controller
    try {
      const { data } = await api.get('/meme-file/' + id, { responseType: 'blob', signal: controller.signal })
      if (controller.signal.aborted) return
      url = URL.createObjectURL(data)
      image.onerror = fail
      image.src = url
      element.append(image)
    } catch { if (!controller.signal.aborted) fail() }
  }
  element.onclick = () => {
    if (!url || dialog) return
    const preview = document.createElement('dialog')
    dialog = preview
    preview.setAttribute('aria-label', image.alt)
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '关闭'
    close.onclick = () => preview.close()
    const original = image.cloneNode()
    original.style.cssText = 'max-width:90vw;max-height:80vh;display:block;object-fit:contain'
    preview.append(close, original)
    preview.onclose = () => { preview.remove(); dialog = undefined }
    document.body.append(preview)
    preview.showModal()
  }
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    visible = true
    observer.disconnect()
    load()
  }, { rootMargin: '200px' })
  observer.observe(element)
  return {
    element,
    setProp(key, value) {
      if (key === 'alt') image.alt = value
      if (key === 'id' && value !== id) { id = value; if (visible) load() }
    },
    destroy() { observer.disconnect(); release() },
  }
}
