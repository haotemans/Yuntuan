export type DomainId = 'chat' | 'overview' | 'trace' | 'memory' | 'config'

export interface Route {
  name: string
  path: string
  view: string
  label: string
  menu: string
  icon: string
  domain: DomainId
}

export interface NavLink {
  key: string
  path: string
  label: string
  icon: string
  menu: string
  keywords?: string
}

export interface NavSection {
  label: string
  items: NavLink[]
  channel?: string
}

export interface DomainSpec {
  id: DomainId
  label: string
  icon: string
  defaultPath: string
  sections: NavSection[]
}

function page(name: string, view: string, label: string, domain: DomainId, icon = name): Route {
  return { name, path: '/' + name, view, label, menu: name, icon, domain }
}

// Navigation domains and the channel-first Memory & Relations hierarchy.
export const domains: DomainSpec[] = [
  {
    id: 'chat',
    label: '对话',
    icon: 'chat',
    defaultPath: '/chat',
    sections: [
      {
        label: '对话工作台',
        items: [{ key: 'chat', path: '/chat', label: '聊天', icon: 'chat', menu: 'chat', keywords: 'chat dui hua 聊天 对话' }],
      },
    ],
  },
  {
    id: 'overview',
    label: '总览',
    icon: 'dashboard',
    defaultPath: '/dashboard',
    sections: [
      {
        label: '运行总览',
        items: [
          { key: 'dashboard', path: '/dashboard', label: '总览', icon: 'dashboard', menu: 'dashboard', keywords: 'dashboard token heatmap 总览 仪表盘 热力图' },
          { key: 'capabilities', path: '/capabilities', label: '能力账本', icon: 'ledger', menu: 'capabilities', keywords: 'ledger capabilities 渠道 云团 工具 技能 交付 回执' },
          { key: 'schedules', path: '/schedules', label: '定时任务', icon: 'schedule', menu: 'schedules', keywords: 'schedule cron 定时任务 调度' },
          { key: 'backup', path: '/backup', label: '数据备份', icon: 'backup', menu: 'backup', keywords: 'backup restore 备份 恢复' },
        ],
      },
    ],
  },
  {
    id: 'trace',
    label: '追踪',
    icon: 'trace',
    defaultPath: '/trace',
    sections: [
      {
        label: '可观测性',
        items: [
          { key: 'trace', path: '/trace', label: '决策追踪', icon: 'trace', menu: 'trace', keywords: 'trace decision 决策 追踪' },
          { key: 'tasks', path: '/tasks', label: '任务回放', icon: 'tasks', menu: 'tasks', keywords: 'tasks replay 任务 回放' },
          { key: 'logs', path: '/logs', label: '运行控制台', icon: 'terminal', menu: 'logs', keywords: 'logs console terminal 日志 控制台' },
        ],
      },
    ],
  },
  {
    id: 'memory',
    label: '记忆',
    icon: 'relations',
    defaultPath: '/memories',
    sections: [
      {
        label: '全部渠道',
        items: [
          { key: 'self-memory', path: '/memories/self', label: '云团记忆', icon: 'memories', menu: 'memories', keywords: 'self 云团自己 偏好 心得' },
          { key: 'memories', path: '/memories', label: '记忆库', icon: 'memories', menu: 'memories', keywords: 'memories hub 记忆库 渠道' },
          { key: 'relations', path: '/relations', label: '关系图谱', icon: 'relations', menu: 'relations', keywords: 'relations graph 关系图谱 渠道' },
        ],
      },
      {
        label: 'OneBot 11', channel: 'onebot',
        items: [
          { key: 'memories-onebot', path: '/memories/onebot', label: '记忆库', icon: 'memories', menu: 'memories', keywords: 'onebot qq 记忆库' },
          { key: 'relations-onebot', path: '/relations/onebot', label: '关系图谱', icon: 'relations', menu: 'relations', keywords: 'onebot qq 关系图谱' },
        ],
      },
      {
        label: 'QQ 官方机器人', channel: 'qq_official',
        items: [
          { key: 'memories-qq_official', path: '/memories/qq_official', label: '记忆库', icon: 'memories', menu: 'memories', keywords: 'qq official 官方 记忆库' },
          { key: 'relations-qq_official', path: '/relations/qq_official', label: '关系图谱', icon: 'relations', menu: 'relations', keywords: 'qq official 官方 关系图谱' },
        ],
      },
      {
        label: '资产',
        items: [
          { key: 'kb', path: '/kb', label: '知识库', icon: 'kb', menu: 'kb', keywords: 'kb knowledge 知识库' },
          { key: 'meme', path: '/meme', label: '表情图库', icon: 'meme', menu: 'meme', keywords: 'meme 表情 图库' },
        ],
      },
    ],
  },
  {
    id: 'config',
    label: '配置',
    icon: 'tune',
    defaultPath: '/models',
    sections: [
      {
        label: '接入与扩展',
        items: [
          { key: 'platform', path: '/platform', label: '平台接入', icon: 'platform', menu: 'platform', keywords: 'platform adapter 平台 接入' },
          { key: 'plugins', path: '/plugins', label: '插件管理', icon: 'plugins', menu: 'plugins', keywords: 'plugins 插件 管理' },
          { key: 'mcp', path: '/mcp', label: 'MCP 服务', icon: 'mcp', menu: 'mcp', keywords: 'mcp tools 服务' },
        ],
      },
      {
        label: '模型与参数',
        items: [
          { key: 'models', path: '/models', label: '模型服务', icon: 'models', menu: 'models', keywords: 'models llm provider 模型' },
          { key: 'personality', path: '/personality', label: '人设设置', icon: 'personality', menu: 'personality', keywords: 'personality persona 人设' },
          { key: 'params', path: '/params', label: '运行参数', icon: 'tune', menu: 'params', keywords: 'params config 参数' },
          { key: 'management', path: '/management', label: '机器人管理', icon: 'tune', menu: 'management', keywords: 'management owner 权限 机器人管理' },
        ],
      },
    ],
  },
]

// Backwards-compatible flat group manifest for legacy callers.
export const groups = [
  { label: '对话', items: [
    page('chat', 'Chat', '聊天', 'chat'),
    page('trace', 'Trace', '决策追踪', 'trace'),
    page('tasks', 'Tasks', '任务回放', 'trace'),
  ] },
  { label: '数据', items: [
    page('dashboard', 'Dashboard', '总览', 'overview'),
    page('capabilities', 'CapabilityLedger', '能力账本', 'overview', 'ledger'),
    page('memories', 'PlatformHub', '记忆库', 'memory'),
    page('relations', 'PlatformHub', '关系图谱', 'memory'),
    page('meme', 'Meme', '表情图库', 'memory'),
    page('kb', 'Kb', '知识库', 'memory'),
  ] },
  { label: '接入与扩展', items: [
    page('platform', 'Platform', '平台接入', 'config'),
    page('plugins', 'Plugins', '插件管理', 'config'),
    page('mcp', 'Mcp', 'MCP 服务', 'config'),
  ] },
  { label: '模型与配置', items: [
    page('models', 'Models', '模型服务', 'config'),
    page('personality', 'Personality', '人设设置', 'config'),
    page('params', 'Params', '运行参数', 'config', 'tune'),
    page('management', 'Management', '机器人管理', 'config', 'tune'),
  ] },
  { label: '系统', items: [
    page('logs', 'Logs', '运行控制台', 'trace', 'terminal'),
    page('schedules', 'Schedules', '定时任务', 'overview', 'schedule'),
    page('backup', 'Backup', '数据备份', 'overview'),
  ] },
]

const topLevel = groups.flatMap(group => group.items)
function detail(menu: string, param: string, name: string, view: string): Route {
  const parent = topLevel.find(item => item.name === menu)!
  return { ...parent, name, view, path: parent.path + '/:' + param }
}

export const routes = [
  page('login', 'Login', '管理员登录', 'chat'),
  ...topLevel,
  { ...page('self-memory', 'SelfMemory', '云团记忆', 'memory', 'memories'), path: '/memories/self', menu: 'memories' },
  detail('memories', 'platform', 'memories-platform', 'Memories'),
  detail('relations', 'platform', 'relations-platform', 'Relations'),
  detail('plugins', 'name', 'plugin-settings', 'PluginSettings'),
]

export function domainForRoute(route?: Route): DomainSpec {
  const id = route?.domain || 'overview'
  return domains.find(d => d.id === id) || domains.find(d => d.id === 'overview')!
}

export function resolveRoute(url: string): Route | undefined {
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '')
  const segments = path.split('/')
  return routes.find(route => {
    const parts = route.path.split('/')
    return parts.length === segments.length && parts.every((part, i) =>
      part.startsWith(':') ? !!segments[i] : part === segments[i])
  })
}

// Match query-bearing history entries and deep links without highlighting the
// channel overview alongside the selected channel.
export function activeNavPath(url: string, menu: string): string {
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '')
  if (menu === 'plugins') return '/plugins'
  try { return decodeURI(path) } catch { return path }
}
