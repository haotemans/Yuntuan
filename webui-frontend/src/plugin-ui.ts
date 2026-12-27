export type Value = string | number | boolean | null
export type ConfigField = {
  key: string, label: string, kind: string, secret?: boolean, has_value?: boolean,
  default?: Value, options?: { label: string, value: string }[]
}
export type Ability = { name: string, description?: string, commands?: string[] }
export type Capability = Ability & {
  kind: string, enabled: boolean, scopes?: string[], calls?: number,
  tool_contract?: { input_schema?: unknown, policy?: { effect?: string, timeout_ms?: number } }
}
export type Plugin = {
  name: string, display_name?: string, description?: string, enabled: boolean, loaded: boolean,
  updating?: boolean, pending_restart?: boolean, pending_reload?: boolean, error?: string,
  requires_onebot?: boolean, requires_group?: boolean, presentation?: { purpose?: string, examples?: string[] },
  image_models?: { reference: string, provider: string, model: string, protocol: string, ready: boolean }[],
  skills?: Ability[], tools?: Ability[], config_fields?: ConfigField[],
  settings?: { config?: Record<string, Value>, allowed_chats?: string[] | null,
    timeout_ms?: number, max_concurrency?: number, max_output_bytes?: number },
  invocations?: { active?: number, succeeded?: number, failed?: number, last_duration_ms?: number, last_error?: string }
}

export function pluginStatus(plugin: Plugin, pending = false) {
  if (pending || plugin.updating) return { key: 'applying', label: '正在应用', tone: 'working' }
  if (plugin.pending_restart) return { key: 'restart', label: '需要重启服务', tone: 'error' }
  if (plugin.pending_reload || plugin.error) return { key: 'attention', label: '需要处理', tone: 'warning' }
  if (!plugin.enabled) return { key: 'disabled', label: '未启用', tone: 'muted' }
  if (!plugin.loaded) return { key: 'unavailable', label: '未加载', tone: 'warning' }
  if (plugin.invocations?.active) return { key: 'running', label: `${plugin.invocations.active} 个任务执行中`, tone: 'working' }
  return { key: 'ready', label: '已启用', tone: 'success' }
}

export function pluginDuration(milliseconds?: number) {
  if (milliseconds == null) return '—'
  if (milliseconds < 1000) return `${milliseconds} ms`
  return `${(milliseconds / 1000).toFixed(1)} s`
}

export function scopePreview(plugin: Plugin, capability: Capability | undefined, chatType: string, chatId: string, onebotState: string) {
  if (plugin.updating || plugin.pending_reload || plugin.pending_restart) return '等待插件配置生效'
  if (!plugin.enabled) return '插件未启用'
  if (!plugin.loaded || plugin.error) return '插件未加载'
  if (plugin.requires_group && chatType !== 'group') return '该插件只支持群聊'
  if (plugin.requires_onebot && chatId.startsWith('qq-official_')) return '该插件需要 OneBot'
  if (plugin.settings?.allowed_chats && !plugin.settings.allowed_chats.includes(chatId)) return '插件未授权此会话'
  if (!capability) return '能力配置不可用'
  if (!capability.enabled) return '能力已停用'
  if (capability.scopes?.length && !capability.scopes.includes(`${chatType}:${chatId}`)) return '能力未授权此会话'
  if (plugin.requires_onebot && onebotState !== 'online') {
    return onebotState ? 'OneBot 未连接' : 'OneBot 连接状态未知'
  }
  return ''
}
