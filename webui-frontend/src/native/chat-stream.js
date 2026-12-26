import { computed, effect } from '@preact/signals-core'

function node(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text != null) el.textContent = text
  return el
}

function createRow() {
  const article = node('article')
  const bubble = node('div', 'chat-bubble')
  const text = node('div', 'chat-text')
  const meta = node('div', 'chat-meta')
  bubble.append(text, meta)
  article.append(bubble)
  return { article, bubble, text, meta }
}

// A delivery receipt or a new usage sample must not restart a playing video.
function syncMedia(row, message, mediaSrc) {
  const images = message.images || []
  const videos = message.media?.filter(m => m.mime?.startsWith('video/')) || []
  const key = images.length || videos.length ? JSON.stringify([images, videos.map(v => v.url)]) : ''
  if (key === row.mediaKey) return
  row.mediaKey = key
  while (row.text.nextSibling !== row.meta) row.text.nextSibling.remove()
  if (images.length) {
    const group = node('div', 'chat-images')
    for (const url of images) {
      const image = node('img', 'chat-image')
      image.alt = '聊天图片'
      image.loading = 'lazy'
      image.referrerPolicy = 'no-referrer'
      image.src = mediaSrc(url)
      group.append(image)
    }
    row.meta.before(group)
  }
  for (const { url } of videos) {
    const video = node('video', 'chat-image')
    video.controls = true
    video.preload = 'metadata'
    video.src = mediaSrc(url)
    row.meta.before(video)
  }
}

function updateRow(row, message, call, session) {
  if (row.message === message && row.model === call?.model && row.speed === call?.tokens_per_second) return
  row.message = message
  row.model = call?.model
  row.speed = call?.tokens_per_second
  const bot = message.sender === 'bot'
  row.article.className = bot ? 'chat-row is-bot' : 'chat-row is-user'
  row.article.setAttribute('aria-label', bot ? '云团的回复' : '你的消息')
  if (row.text.textContent !== message.text) row.text.textContent = message.text || ''
  syncMedia(row, message, session.mediaSrc)
  const facts = []
  if (message.has_image && !message.images?.length) facts.push(node('span', '', '图片'))
  facts.push(node('span', '', session.fmtClock(message.ts)))
  const label = session.stateLabel(message)
  if (label) facts.push(node('span', 'chat-state ' + message.state, label))
  if (call) {
    const speed = node('span', 'mono', session.speed(row.speed))
    speed.title = '输出 token / 完整请求耗时，包含首 token 等待，不含排队'
    facts.push(node('span', '', row.model), speed)
  }
  row.meta.replaceChildren(...facts)
}

export function mountStream(container, session) {
  const stream = node('div', 'chat-stream')
  const inner = node('div', 'chat-stream-inner')
  const thinking = node('div', 'chat-row is-bot')
  const status = node('div', 'chat-thinking', '云团正在思考…')
  status.setAttribute('role', 'status')
  status.prepend(node('span'))
  thinking.append(status)
  stream.append(inner)
  container.prepend(stream)

  const calls = computed(() => {
    const index = new Map()
    for (const call of session.runtime.value?.calls || []) {
      if (call.role === 'chat' && !index.has(call.anchor_msg_id)) index.set(call.anchor_msg_id, call)
    }
    return index
  })
  const rows = new Map()
  let chatId, lastId, frame, previous, previousCalls
  const stop = effect(() => {
    const id = session.activeId.value
    const loading = session.messagesLoading.value
    const messages = session.messages.value
    const empty = !messages.length && !loading
    if (id !== chatId || loading || empty) {
      rows.clear()
      previous = previousCalls = undefined
      inner.replaceChildren()
      chatId = id
      lastId = undefined
    }
    if (loading || empty) return
    const index = calls.value
    const append = previous && previousCalls === index && previous.length <= messages.length &&
      previous.every((row, i) => row === messages[i])
    if (!append) {
      // Evict before inserting so shifting the 300-message window never moves
      // the remaining rows (including focused or playing media).
      const ids = new Set(messages.map(message => message.msg_id))
      for (const [key, row] of rows) {
        if (!ids.has(key)) {
          row.article.remove()
          rows.delete(key)
        }
      }
    }
    let cursor = append ? (thinking.parentNode ? thinking : null) : inner.firstElementChild
    for (let i = append ? previous.length : 0; i < messages.length; i++) {
      const message = messages[i]
      const key = message.msg_id
      let row = rows.get(key)
      if (!row) {
        row = createRow()
        rows.set(key, row)
      }
      updateRow(row, message, message.sender === 'bot' && index.get(message.reply_anchor_id), session)
      if (row.article === cursor) cursor = cursor.nextElementSibling
      else inner.insertBefore(row.article, cursor)
    }
    previous = messages
    previousCalls = index
    if (session.thinking.value) {
      if (!thinking.parentNode) inner.append(thinking)
    } else thinking.remove()
    const next = messages[messages.length - 1].msg_id
    if (lastId !== next) {
      lastId = next
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => { stream.scrollTop = stream.scrollHeight })
    }
  })
  return {
    destroy() {
      stop()
      cancelAnimationFrame(frame)
      stream.remove()
    },
  }
}
