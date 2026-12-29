import { api } from '../api'
import { normalizePlatform } from '../platforms'
import { fmtTs } from '../fmt'
import mascot from '../assets/mascot.png'

const requests = new Map()

function cancel(session, slot) {
  for (const [key, request] of requests) {
    if (session === request.session && (!slot || slot === request.slot)) {
      request.controller.abort()
      requests.delete(key)
    }
  }
}

// Keep local dates, timezone calculations and display timestamps in the browser.
function today() {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

function person(p) {
  return {
    id: p.id, name: p.name || '未知用户', qq: p.qq, platform: p.platform, avatar: p.id === 'self' ? mascot : p.avatar_url,
    imported_only: p.imported_only, can_refresh: p.can_refresh,
  }
}

function requestFor(args) {
  const { page, personId, search, conversation, resource } = args
  const platform = normalizePlatform(args.platform)
  if (!platform) throw Error()
  const query = new URLSearchParams({ platform })
  const endpoint = (path, map) => ({ url: path + '?' + query, map })
  const personPath = '/memories/people/' + encodeURIComponent(personId)
  if (['people', 'history', 'messages', 'memories', 'summaries'].includes(resource)) {
    query.set('page', String(page || 1))
    query.set('page_size', '24')
  }
  if (['people', 'messages', 'memories', 'summaries'].includes(resource)) {
    if (search?.trim()) query.set('search', search.trim())
    if (conversation?.id) {
      query.set('chat_id', conversation.id)
      if (conversation.chat_type) query.set('chat_type', conversation.chat_type)
    }
  }
  if (personId && ['conversations', 'messages', 'memories', 'summaries'].includes(resource)) query.set('person_id', personId)
  if (resource === 'activity' || resource === 'messages') query.set('utc_offset_minutes', String(-new Date().getTimezoneOffset()))
  switch (resource) {
    case 'people': return endpoint('/memories/people', data => ({
      total: data.total || 0, page: data.page || 1, more: !!data.has_more,
      people: (data.people || []).map(p => ({
        ...person(p), preview: p.portrait_preview || p.profile?.map(f => f.content).join('；') || '',
        updated: p.profile_updated_at ? fmtTs(p.profile_updated_at) : '',
      })),
    }))
    case 'conversations': return endpoint('/memories/conversations', data => data.conversations || [])
    case 'profile': return endpoint('/relations/person/' + encodeURIComponent(personId), data => ({
      profile: (data.profile || []).map(f => ({ field: f.field, content: f.content, quote: f.evidence_quote, updated: fmtTs(f.updated_at) })),
      portrait: data.portrait || [],
    }))
    case 'history': return endpoint(personPath + '/profile-history', data => ({
      total: data.total || 0, page: data.page || 1,
      versions: (data.versions || []).map(v => ({ ...v, time: fmtTs(v.source_ts) })),
    }))
    case 'messages':
      if (args.date) query.set('date', args.date)
      return endpoint(personPath + '/messages', data => ({
        total: data.total || 0, page: data.page || 1,
        messages: (data.messages || []).map(m => ({ ...m, time: fmtTs(m.ts) })),
      }))
    case 'summaries':
    case 'memories': return endpoint('/' + resource, data => ({
      total: data.total || 0, page: data.page || 1,
      records: (data[resource] || []).map(r => ({
        id: r.id, owner: person(r.owner), owner_type: r.owner_type, content: r.content, source: r.source,
        source_msg_id: r.source_msg_id, source_end_msg_id: r.source_end_msg_id,
        conversation: r.conversation, group_card: r.group_card, time: resource === 'summaries' ? r.date : fmtTs(r.updated_at),
      })),
    }))
    case 'activity': return endpoint(personPath + '/activity', a => {
      const run = a.last_run, refresh = a.profile_refresh || {}
      const success = refresh.last_success_at || refresh.completed_at
      return {
        ...a, profile_refresh: refresh, last_seen: a.last_seen ? fmtTs(a.last_seen) : '',
        success: success ? fmtTs(success) : a.legacy_baseline ? '时间未记录' : '尚未整理',
        last_run: run && { ...run, time: fmtTs(run.started_at), range: run.source_start_ts && run.source_end_ts
          ? fmtTs(run.source_start_ts) + ' 至 ' + fmtTs(run.source_end_ts) : '' },
      }
    })
    case 'source':
      if (!Number.isSafeInteger(args.id) || !['memory', 'summary', 'profile'].includes(args.kind)) throw Error()
      query.set('kind', args.kind)
      return endpoint('/memories/' + args.id + '/source', data => ({
        ...data, messages: (data.messages || []).map(m => ({ ...m, time: fmtTs(m.ts) })),
      }))
    case 'refresh': return endpoint(personPath + '/refresh', data => ({ status: data.status }))
    default: throw Error()
  }
}

export async function memoriesCall(name, args) {
  if (name === 'memories.self' || name === 'memories.changeSelf') {
    try {
      if (name === 'memories.changeSelf') return (await api.post('/memories/self', args)).data
      const { data } = await api.get('/memories/self', { params: { search: args.search, status: args.status, page: args.page, view: args.view } })
      if (args.view === 'growth') {
        const day = seconds => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10)
        return { ...data, range: day(data.start) + ' 至 ' + day(data.end) }
      }
      if (args.view === 'recall') return data
      const review = data.last_review
      return { ...data, last_review: review && { ...review, time: fmtTs(review.finished_at || review.started_at) },
        items: data.items.map(item => ({ important: false, cues: [], ...item, time: fmtTs(item.created_at) })) }
    } catch (error) {
      return { error: error.response?.data?.error || '云团记忆库暂时不可用，请重试' }
    }
  }
  const { session, slot } = args
  if (name === 'memories.cancel') { cancel(session, slot); return true }
  if (name !== 'memories.read' && name !== 'memories.refresh') throw Error()
  if (args.poll && document.hidden) return { skipped: true }
  if (args.resource === 'today') return { data: today() }
  const key = session + ':' + slot
  const controller = new AbortController()
  requests.get(key)?.controller.abort()
  requests.set(key, { controller, session, slot })
  try {
    const refresh = name === 'memories.refresh'
    if (refresh !== (args.resource === 'refresh')) throw Error()
    const { url, map } = requestFor(args)
    const { data } = refresh
      ? await api.post(url, {}, { signal: controller.signal, timeout: 120000 })
      : await api.get(url, { signal: controller.signal })
    return { data: map(data) }
  } catch (error) {
    return controller.signal.aborted ? { skipped: true } : { error: error.response?.data?.error || '加载失败，请重试' }
  } finally {
    if (requests.get(key)?.controller === controller) requests.delete(key)
  }
}

// A single image leaf retains lazy loading and avoids leaking the panel URL to QQ.
export function registerMemories(player) {
  player.registerComponent('yuntuan.MemoryAvatar', ctx => {
    const element = document.createElement('img')
    element.alt = ''
    element.referrerPolicy = 'no-referrer'
    element.loading = 'lazy'
    element.style.objectFit = 'cover'
    element.onerror = () => ctx.emit('failed', { src: element.getAttribute('src') })
    return {
      element,
      setProp(key, value) { if (key === 'src' && value) element.src = value },
      destroy() { element.onerror = null; element.removeAttribute('src') },
    }
  })
}
