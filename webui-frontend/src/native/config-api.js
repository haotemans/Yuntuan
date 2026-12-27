import { api } from '../api'
import { sections, validField } from './runtime-fields'

// Only fetch the local, bundled brand assets on the models route.
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import novelai from '@lobehub/icons-static-svg/icons/novelai.svg'
const marks = { 'gemini-color': gemini, 'claude-color': claude, openai, 'deepseek-color': deepseek, 'qwen-color': qwen, novelai }
function providerMark(name, url) {
  let domain = ''
  try { domain = new URL(url).hostname } catch {}
  const text = (name + ' ' + domain).toLowerCase()
  const brand = [['gemini-color', /gemini|google/], ['claude-color', /claude|anthropic/],
    ['deepseek-color', /deepseek/], ['qwen-color', /qwen|dashscope/], ['novelai', /novelai/], ['openai', /openai/]]
    .find(([, pattern]) => pattern.test(text))?.[0]
  return brand && marks[brand]
}

const fields = sections.flatMap(s => s.fields)

async function readConfig() {
  const { data } = await api.get('/config')
  if (!data?.config || typeof data.config !== 'object' || Array.isArray(data.config)) throw Error()
  return data.config
}

async function readParams() {
  const config = await readConfig()
  const values = {}
  for (const field of fields) {
    const [group, key] = field.key.split('.')
    const value = config[group]?.[key]
    if (typeof value !== typeof field.fallback) continue
    values[field.key] = field.scale > 1 ? Math.round(value / field.scale) : value
  }
  return { values }
}

async function saveParams(changes) {
  // Keep the latest settings from other editors and never send unrelated
  // configuration (especially channel credentials) to the NSH form.
  const config = await readConfig()
  for (const field of fields) {
    const [group, key] = field.key.split('.')
    const section = config[group] ??= {}
    if (!Object.hasOwn(changes, field.key) && section[key] != null) continue
    const value = Object.hasOwn(changes, field.key) ? changes[field.key] : field.fallback
    if (!validField(field, value)) return { error: field.label + '格式错误或超出允许范围' }
    section[key] = field.scale ? value * field.scale : value
  }
  const { data } = await api.post('/config', { config })
  return { applied: data.applied || [], restart: data.requires_restart || [] }
}

async function readStatus() {
  const [agent, decisions] = await Promise.all([
    api.get('/runtime/agent').catch(() => null),
    api.get('/decisions/status?limit=0').catch(() => null),
  ])
  const p = decisions?.data?.policy
  return { bash: agent?.data?.bash?.message || '', policy: p ? {
    group_interval_secs: p.group_interval_secs, periodic_concurrency: p.periodic_concurrency,
    max_batch_messages: p.max_batch_messages, max_batch_chars: p.max_batch_chars,
    max_failures: p.max_failures, max_pending_age_secs: p.max_pending_age_secs,
  } : null }
}

async function readMcp() {
  const { data } = await api.get('/mcp/list')
  if (!Array.isArray(data.servers)) throw Error()
  return { items: data.servers.map(s => ({
    name: s.name, command: s.command, args: s.args || [], enabled: !!s.enabled, running: !!s.running,
    keys: s.env_keys || [], tools: (s.tools || []).map(t => typeof t === 'string' ? t : t.name).filter(Boolean),
  })) }
}

async function saveMcp(items) {
  const servers = items.map(({ name, command, args, enabled, env }) => ({ name, command, args, enabled, env }))
  const preserve_env_keys = Object.fromEntries(items.filter(s => s.keep.length).map(s => [s.name, s.keep]))
  const { data } = await api.post('/mcp/save', { servers, preserve_env_keys })
  if (!data.ok) throw Error()
  return { ok: true }
}

const roleNames = ['decision', 'bot_chat', 'agent_exec']

async function readModels() {
  const { data } = await api.get('/config')
  const { provider = {}, roles = {} } = data.providers || {}
  return {
    bindings: data.nai_bindings || [],
    providers: Object.entries(provider).map(([name, p]) => ({
      name, logo: providerMark(name, p.base_url), url: p.base_url || '', key: '', present: !!p.api_key_present, models: p.models || [],
      images: p.image_models || [], imageProtocol: p.image_protocol || 'nai',
    })),
    roles: Object.fromEntries(roleNames.map(name => {
      const role = roles[name] || {}
      return [name, { provider: role.provider || '', model: role.model || '',
        effort: role.reasoning_effort || '', protocol: role.tool_protocol || 'json' }]
    })),
  }
}

function routing(draft, withKeys) {
  const provider = Object.fromEntries([...draft.providers].sort((a, b) => a.name.localeCompare(b.name))
    .map(p => [p.name, {
      base_url: p.url, models: p.models, image_models: p.images, image_protocol: p.imageProtocol, ...(withKeys ? { api_key_env: p.key } : {}),
    }]))
  const roles = {}
  for (const name of roleNames) {
    const role = draft.roles[name]
    if (!role.provider) continue
    const bound = roles[name] = { provider: role.provider, model: role.model }
    if (role.effort) bound.reasoning_effort = role.effort
    if (name === 'agent_exec' && role.protocol === 'native') bound.tool_protocol = 'native'
  }
  return { provider, roles }
}

async function saveModels(draft) {
  const { data } = await api.post('/config', { providers: routing(draft, true) })
  const saved = await readModels()
  if (JSON.stringify(routing(draft, false)) !== JSON.stringify(routing(saved, false))) {
    return { error: '保存后回读的模型配置不一致，请重试' }
  }
  return { ...saved, applied: data.applied || [] }
}

async function probeModels({ name, url, key, present }) {
  const { data } = !key && present
    ? await api.get('/llm/models', { params: { provider: name } })
    : await api.post('/llm/models/probe', { base_url: url, api_key_env: key || '' })
  return { models: data.models || [] }
}

export async function configCall(name, args) {
  try {
    switch (name) {
      case 'config.modelsRead': return await readModels()
      case 'config.modelsSave': return await saveModels(args)
      case 'config.modelsProbe': return await probeModels(args)
      case 'config.modelsTest': {
        if (!roleNames.includes(args.role)) throw Error()
        const { data } = await api.post('/llm/test', { role: args.role }, { timeout: 65000 })
        return { ok: !!data.ok, model: data.model, latency: data.latency_ms, effort: data.reasoning_effort || '',
          protocol: data.tool_protocol || 'json', error: data.error || '' }
      }
      case 'config.paramsRead': return await readParams()
      case 'config.paramsSave': return await saveParams(args.changes)
      case 'config.paramsStatus': return await readStatus()
      case 'config.paramsProbe': {
        const { data } = await api.post('/runtime/bash/check')
        return { ok: !!data.ok, message: data.message }
      }
      case 'config.mcpRead': return await readMcp()
      case 'config.mcpSave': return await saveMcp(args.items)
    }
  } catch (error) {
    if (name === 'config.modelsProbe') return { error: '探测失败，请检查端点与凭据' }
    if (name === 'config.mcpSave') return { error: error.response?.status === 409
      ? 'MCP 环境变量已变更，请刷新后重试' : '保存失败，请检查服务配置' }
    if (name === 'config.mcpRead') return { error: '无法读取 MCP 服务列表，请重试' }
    return { error: error.response?.data?.error || '请求失败，请重试' }
  }
  throw Error('不支持的配置操作')
}
