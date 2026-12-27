import { api, TOKEN_KEY } from '../api'
import { fmtTs } from '../fmt'

const fields = {
  onebot: ['napcat', 'listen_addr', 'token'],
  qq_official: ['qq_official', 'app_id', 'app_secret'],
}

function publicForm(config, id) {
  const [key, address, secret] = fields[id]
  const section = config[key] || {}
  return {
    enabled: section.enabled ?? (id === 'onebot'),
    address: String(section[address] ?? (id === 'onebot' ? '127.0.0.1:6199' : '')),
    hasSecret: !!section[secret],
  }
}

async function savePlatform({ id, enabled, address, secret }) {
  if (!Object.hasOwn(fields, id) || typeof enabled !== 'boolean' || typeof address !== 'string' || typeof secret !== 'string') {
    throw Error('平台参数错误')
  }
  const [key, addressKey, secretKey] = fields[id]
  // Read at save time so credentials and unrelated configuration stay on the host.
  const { data: { config } } = await api.get('/config')
  const section = { ...config[key], enabled, [addressKey]: address.trim() }
  delete section.memory_links
  if (secret) section[secretKey] = secret
  const next = { ...config, [key]: section }
  const { data } = await api.post('/config', { config: next })
  return { form: publicForm(next, id), restart: data.requires_restart?.some(item => item.includes(key)) || false }
}

export async function profileCall(name, args = {}) {
  try {
    switch (name) {
      case 'management.read': {
        if (args.poll && document.hidden) return { skipped: true }
        const { data } = await api.get('/management')
        return { ...data, history: (data.history || []).map(item => ({ ...item, time: fmtTs(item.ts) })) }
      }
      case 'management.grants': return (await api.post('/management/permissions', { grants: args.grants })).data
      case 'management.owner': return (await api.post('/management/owner', { qq: args.qq })).data
      case 'management.official': return (await api.post('/management/owner', { official_owners: args.owners })).data
      case 'management.apply': {
        const { plugin, operation, revision } = args
        if (!['enable', 'disable', 'reload'].includes(operation)) throw Error('未知插件操作')
        return (await api.post('/management/plugins', { plugin, operation, revision })).data
      }
      case 'management.restart': {
        const { data } = await api.post('/config/restart')
        localStorage.removeItem(TOKEN_KEY)
        return data
      }
      case 'platform.read': {
        const { data: { config } } = await api.get('/config')
        return { onebot: publicForm(config, 'onebot'), qq_official: publicForm(config, 'qq_official') }
      }
      case 'platform.status': {
        if (!args.force && document.hidden) return { skipped: true }
        const { data } = await api.get('/platforms')
        return { rows: (data.platforms || []).map(({ id, state, account, detail }) => ({
          id, state, account: account ? String(account) : '—', detail,
        })) }
      }
      case 'platform.save': return await savePlatform(args)
      case 'platform.restart': await api.post('/config/restart'); return { ok: true }
      case 'platform.reload': location.reload(); return true
      case 'platform.help': window.open('https://q.qq.com/', '_blank', 'noopener,noreferrer'); return true
      case 'personality.list': {
        const { data } = await api.get('/personality/versions')
        return { versions: (data.versions || []).map(row => ({ ...row, time: fmtTs(row.created_at) })) }
      }
      case 'personality.template': return (await api.get('/personality/defaults')).data
      case 'personality.experience': {
        const { data } = await api.get('/personality/experience')
        return { items: (data.items || []).map(item => ({ ...item, time: fmtTs(item.updated_at) })) }
      }
      case 'personality.toggleExperience':
        return (await api.post('/personality/experience', { key: args.key, enabled: args.enabled })).data
      case 'personality.review':
        return (await api.post('/personality/experience/review', {}, { timeout: 195000 })).data
      case 'personality.read':
      case 'personality.rollback':
        if (!Number.isSafeInteger(args.no) || args.no < 1) throw Error('人设版本号无效')
        return name === 'personality.read'
          ? (await api.get('/personality/versions/' + args.no)).data
          : (await api.post('/personality/rollback/' + args.no)).data
      case 'personality.save': {
        const { content, reply_examples, note } = args
        return (await api.post('/personality/versions', { content, reply_examples, note })).data
      }
      default: throw Error('未知设置操作')
    }
  } catch (error) {
    return { error: error.response?.data?.error || '', failed: true }
  }
}
