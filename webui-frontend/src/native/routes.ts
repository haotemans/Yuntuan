export interface Route {
  name: string
  path: string
  view: string
  label: string
  menu: string
  icon: string
}

function page(name: string, view: string, label: string, icon = name): Route {
  return { name, path: '/' + name, view, label, menu: name, icon }
}

// One manifest feeds both NSH's screen selection and the browser's named links.
export const groups = [
  { label: '对话', items: [
    page('chat', 'Chat', '聊天'),
    page('trace', 'Trace', '决策追踪'),
    page('tasks', 'Tasks', '任务回放'),
  ] },
  { label: '数据', items: [
    page('dashboard', 'Dashboard', '总览'),
    page('memories', 'PlatformHub', '记忆库'),
    page('relations', 'PlatformHub', '关系图谱'),
    page('meme', 'Meme', '表情图库'),
    page('kb', 'Kb', '知识库'),
  ] },
  { label: '接入与扩展', items: [
    page('platform', 'Platform', '平台接入'),
    page('plugins', 'Plugins', '插件管理'),
    page('mcp', 'Mcp', 'MCP 服务'),
  ] },
  { label: '模型与配置', items: [
    page('models', 'Models', '模型服务'),
    page('personality', 'Personality', '人设设置'),
    page('params', 'Params', '运行参数', 'tune'),
    page('management', 'Management', '机器人管理', 'tune'),
  ] },
  { label: '系统', items: [
    page('logs', 'Logs', '运行控制台', 'terminal'),
    page('schedules', 'Schedules', '定时任务', 'schedule'),
    page('backup', 'Backup', '数据备份'),
  ] },
]

const topLevel = groups.flatMap(group => group.items)
function detail(menu: string, param: string, name: string, view: string): Route {
  const parent = topLevel.find(item => item.name === menu)!
  return { ...parent, name, view, path: parent.path + '/:' + param }
}

export const routes = [
  page('login', 'Login', '管理员登录'),
  ...topLevel,
  detail('memories', 'platform', 'memories-platform', 'Memories'),
  detail('relations', 'platform', 'relations-platform', 'Relations'),
  detail('plugins', 'name', 'plugin-settings', 'PluginSettings'),
]

export function resolveRoute(url: string): Route | undefined {
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '')
  const segments = path.split('/')
  return routes.find(route => {
    const parts = route.path.split('/')
    return parts.length === segments.length && parts.every((part, i) =>
      part.startsWith(':') ? !!segments[i] : part === segments[i])
  })
}
