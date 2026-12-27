import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog, Input } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'

type ServiceInfo = {
  name: string, command: string, args: string[], keys: string[], enabled: boolean, running: boolean, tools: string[],
}
type Service = ServiceInfo & { keep: string[], env: Record<string, string> }

function stored(item: ServiceInfo): Service {
  return { ...item, env: {}, keep: item.keys }
}

function ServiceEditor(props: {
  original: Service, colors: PaletteTokens, exists: (name: string) => boolean,
  close: () => void, remove: () => void, apply: (service: Service) => void,
}) {
  const old = props.original
  const fresh = !old.name
  const title = fresh ? '新增 MCP 服务' : '配置 ' + old.name
  const name = signal(old.name), command = signal(old.command), enabled = signal(old.enabled)
  const args = signal(old.args.join(' ')), keys = signal(old.keys.map(key => key + '=').join('\n'))
  const error = signal('')
  const valid = computed(() => !!(name().trim() && command().trim()))
  const input = computed(() => ({
    paddingHorizontal: 10, height: 34, fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted,
    backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border, borderRadius: 8,
  }))
  function submit() {
    if (!valid()) return
    const id = name().trim()
    if (fresh && props.exists(id)) { error.set('服务标识已存在'); return }
    // The list only returns key names. Blank entries retain values, removing
    // a line drops a key, and an explicit value replaces the masked one.
    const env: Record<string, string> = Object.create(null)
    const keep = new Set<string>()
    for (const line of keys().split('\n')) {
      const text = line.trim()
      if (!text || text.startsWith('#')) continue
      const separator = text.indexOf('=')
      if (separator <= 0) { error.set('请按每行 KEY=VALUE 填写环境变量'); return }
      const key = text.slice(0, separator), value = text.slice(separator + 1)
      if (!value && old.keep.includes(key)) {
        keep.add(key)
        delete env[key]
      } else {
        keep.delete(key)
        env[key] = value || (Object.prototype.hasOwnProperty.call(old.env, key) ? old.env[key] : '')
      }
    }
    props.apply({
      name: id, command: command().trim(), args: old.args.join(' ') === args() ? old.args : args().split(/\s+/).filter(Boolean),
      enabled: enabled(), running: false, tools: [], env, keep: [...keep], keys: [...keep, ...Object.keys(env)],
    })
  }
  return (
    <Dialog open accessibilityLabel={title} onOpenChange={({ open }) => { if (!open) props.close() }}
      backdropStyle={{ backgroundColor: 'rgba(15,23,42,.32)' }}
      style={{ width: Math.min(500, windowSize().width), height: windowSize().height,
        position: 'absolute', right: 0, top: 0, backgroundColor: props.colors.surface, padding: 18, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text role="header" accessibilityLevel={2} style={{ flex: 1, fontSize: 16, fontWeight: '600', color: props.colors.text }}>{title}</Text>
        <Button accessibilityLabel="关闭" onPress={props.close} style={{ padding: 6 }}>
          <Text style={{ fontSize: 17, color: props.colors.muted }}>×</Text>
        </Button>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 9 }}>
          <If when={error()}>
            <Text role="alert" style={{ fontSize: 13, color: props.colors.danger }}>{error()}</Text>
          </If>
          <Text style={{ fontSize: 13, color: props.colors.secondary }}>服务标识</Text>
          <Input value={name()} disabled={!fresh} onChange={({ value }) => name.set(value)}
            accessibilityLabel="服务标识" placeholder="如 filesystem 或 fetch" style={input()} />
          <Text style={{ fontSize: 13, color: props.colors.secondary }}>启动命令</Text>
          <Input value={command()} onChange={({ value }) => command.set(value)}
            accessibilityLabel="启动命令" placeholder="如 npx 或 uvx" style={input()} />
          <Text style={{ fontSize: 13, color: props.colors.secondary }}>命令参数</Text>
          <Input value={args()} onChange={({ value }) => args.set(value)}
            accessibilityLabel="命令参数" placeholder="空格分隔参数" style={input()} />
          <Text style={{ fontSize: 13, color: props.colors.secondary }}>环境变量</Text>
          <Input multiline value={keys()} onChange={({ value }) => keys.set(value)} autoComplete="off"
            accessibilityLabel="环境变量" placeholder="每行一条 KEY=VALUE" style={{ ...input(), paddingVertical: 6, height: 74 }} />
          <Text style={{ fontSize: 12, lineHeight: 18, color: props.colors.muted }}>
            已设变量留空保留原值，删除整行将移除变量。更换服务标识请新增服务并重新录入环境变量。
          </Text>
          <View role="switch" accessibilityLabel="启用状态" accessibilityState={{ checked: enabled() }}
            onPress={() => enabled.set(!enabled())} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 6 }}>
            <Text style={{ fontSize: 13, color: props.colors.secondary }}>启用状态</Text>
            <View style={{ padding: 3, width: 38, borderRadius: 12, alignItems: enabled() ? 'flex-end' : 'flex-start',
              backgroundColor: enabled() ? props.colors.primary : props.colors.muted }}>
              <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
            </View>
          </View>
        </View>
      </Scroll>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <If when={!fresh}>
          <Button onPress={props.remove} style={{ paddingVertical: 10 }}>
            <Text style={{ color: props.colors.secondary, fontSize: 13 }}>删除服务</Text>
          </Button>
        </If>
        <View style={{ flex: 1 }} />
        <Button onPress={props.close} style={{ padding: 10 }}>
          <Text style={{ color: props.colors.secondary, fontSize: 13 }}>取消</Text>
        </Button>
        <Button disabled={!valid()} onPress={submit} style={{ opacity: valid() ? 1 : .5,
          padding: 10, borderRadius: 8, backgroundColor: props.colors.primary }}>
          <Text style={{ color: props.colors.onPrimary, fontSize: 13 }}>{fresh ? '添加' : '确认修改'}</Text>
        </Button>
      </View>
    </Dialog>
  )
}

type ServiceSummary = {
  name: string, executable: string, args: number, env: number, tools: string[],
  enabled: boolean, running: boolean,
}

function ServiceCard(props: {
  item: ServiceSummary, busy: boolean, dirty: boolean, width: number, colors: PaletteTokens,
  send: (action: string, name: string) => void,
}) {
  const edit = () => props.send('edit', props.item.name)
  return (
    <View role="group" accessibilityLabel={props.item.name} style={{ width: props.width, minHeight: 184, gap: 10,
      borderWidth: 1, borderRadius: 18, borderColor: props.dirty ? props.colors.primary : props.colors.border,
      backgroundColor: props.colors.surface, paddingVertical: 16, paddingHorizontal: 18, opacity: props.item.enabled ? 1 : .65 }}>
      <Button accessibilityLabel={'编辑 ' + props.item.name} onPress={edit} disabled={props.busy}
        style={{ gap: 10, flex: 1, alignItems: 'stretch' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ borderRadius: 9, width: 36, height: 36, backgroundColor: props.colors.primarySoft,
            alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 15, color: props.colors.primary, fontWeight: '600' }}>{props.item.name.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 14, color: props.colors.text, fontWeight: '600', numberOfLines: 1 }}>{props.item.name}</Text>
            <Text style={{ fontSize: 12, color: props.item.running ? props.colors.ok : props.colors.muted }}>
              {props.item.running ? '运行中' : props.item.enabled ? '待重启' : '已禁用'}
            </Text>
          </View>
        </View>
        <Text style={{ color: props.colors.secondary, backgroundColor: props.colors.surfaceSoft, borderRadius: 6,
          paddingHorizontal: 8, paddingVertical: 6, numberOfLines: 1, fontSize: 12 }}>
          {props.item.executable + (props.item.args ? ' · ' + props.item.args + ' 个参数' : '')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Text style={{ fontSize: 12, color: props.colors.secondary }}>{'已注册 ' + props.item.tools.length + ' 个工具'}</Text>
          <If when={props.item.env > 0}>
            <Text style={{ fontSize: 12, color: props.colors.secondary }}>{'Env ' + props.item.env}</Text>
          </If>
        </View>
      </Button>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Each of={props.item.tools} key="index">
          {tool => <Text style={{ fontSize: 12, color: props.colors.primary, backgroundColor: props.colors.primarySoft,
            paddingHorizontal: 10, paddingVertical: 5, maxWidth: '100%', borderRadius: 16 }}>{tool()}</Text>}
        </Each>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderTopWidth: 1, borderColor: props.colors.border, paddingTop: 8 }}>
        <View role="switch" accessibilityLabel={'启用 ' + props.item.name}
          accessibilityState={{ checked: props.item.enabled, disabled: props.busy }}
          onPress={() => { if (!props.busy) props.send('toggle', props.item.name) }}
          style={{ padding: 3, width: 38, borderRadius: 12, alignItems: props.item.enabled ? 'flex-end' : 'flex-start',
            backgroundColor: props.item.enabled ? props.colors.primary : props.colors.muted }}>
          <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
        </View>
        <Button accessibilityLabel={'配置 ' + props.item.name} onPress={edit} disabled={props.busy} style={{ padding: 4 }}>
          <Text style={{ fontSize: 13, color: props.colors.primary }}>配置</Text>
        </Button>
      </View>
    </View>
  )
}

export function Mcp(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const services = signal<Service[]>([])
  const editing = signal<Service | null>(null)
  const loading = signal(false), saving = signal(false), dirty = signal(false), ok = signal(true)
  const error = signal(''), message = signal('')
  const busy = computed(() => loading() || saving() || !!editing())
  const summaries = computed(() => services().map(s => ({
    name: s.name, enabled: s.enabled, running: s.running, tools: s.tools, env: s.keys.length, args: s.args.length,
    executable: s.command.split(/\s+/)[0].split(/[\\/]/).pop() || '',
  })))
  let disposed = false
  cleanup(() => { disposed = true })

  async function refresh() {
    if (busy()) return
    loading.set(true)
    error.set('')
    message.set('')
    try {
      const response = await host.call('config.mcpRead', {}) as { items?: ServiceInfo[], error?: string }
      if (disposed) return
      if (!response.items) { error.set(response.error || '无法读取 MCP 服务列表，请重试'); return }
      services.set(response.items.map(stored))
      dirty.set(false)
    } catch {
      if (!disposed) error.set('无法读取 MCP 服务列表，请重试')
    } finally { if (!disposed) loading.set(false) }
  }

  function apply(next: Service[]) {
    services.set(next)
    dirty.set(true)
    message.set('')
    editing.set(null)
  }

  function update(service: Service) {
    apply(editing()?.name
      ? services().map(row => row.name === service.name ? service : row)
      : [...services(), service])
  }

  function select(action: string, name: string) {
    if (busy() || error()) return
    const row = services().find(item => item.name === name)
    if (!row) return
    if (action === 'edit') editing.set(row)
    if (action === 'toggle') apply(services().map(item => item === row ? { ...row, enabled: !row.enabled } : item))
  }

  function add() {
    editing.set(stored({ name: '', command: '', args: [], keys: [], enabled: true, running: false, tools: [] }))
  }

  async function save() {
    if (busy() || !dirty() || error()) return
    saving.set(true)
    message.set('')
    try {
      const result = await host.call('config.mcpSave', { items: services() }) as { ok?: boolean, error?: string }
      if (disposed) return
      ok.set(!!result.ok)
      if (!result.ok) { message.set(result.error || '保存失败，请检查服务配置'); return }
      services.set(services().map(stored))
      dirty.set(false)
      message.set('已保存（重启服务后生效）')
    } catch {
      if (!disposed) { ok.set(false); message.set('保存失败，请检查服务配置') }
    } finally { if (!disposed) saving.set(false) }
  }
  refresh()
  const width = computed(() => {
    const viewport = windowSize().width
    const padding = viewport < 900 ? 16 : Math.min(40, viewport * .025)
    const available = Math.min(1360, viewport - 2 * padding - (viewport < 900 ? 0 : props.collapsed ? 64 : 276))
    const columns = Math.max(1, Math.floor((available + 16) / (260 + 16)))
    return Math.floor((available + 16) / columns) - 16
  })
  const locked = computed(() => busy() || !!error())
  return (
    <Panel page={props} title="MCP 服务" subtitle={summaries().length + ' 个服务'}
      notice={message()} tone={ok() ? 'ok' : 'danger'} alert={error()}
      warning={dirty() ? 'MCP 配置存在未保存修改，点击右上角「保存配置」写入配置文件，重启服务后生效。' : ''}
      actions={[
        { label: dirty() ? '放弃修改并刷新' : '刷新工具列表', disabled: busy(), onPress: refresh },
        { label: '新增服务', disabled: locked(), onPress: add },
        { label: '保存配置', primary: true, disabled: locked() || !dirty(), onPress: save },
      ]}>
      <Text style={{ fontSize: 12, color: colors().secondary }}>显示运行时已注册的工具。主动探测未接入。</Text>
      <View role="region" accessibilityLabel="MCP 服务列表" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
        <If when={!summaries().length && !error()}>
          <Text style={{ color: colors().muted, padding: 28, fontSize: 14, borderRadius: 12, flex: 1,
            backgroundColor: colors().surface }}>{loading() ? '正在读取服务…' : '暂未配置 MCP 服务'}</Text>
        </If>
        <Each of={summaries()} key={item => item.name}>
          {item => <ServiceCard item={item()} colors={colors()} width={width()} send={select}
            busy={locked()} dirty={dirty()} />}
        </Each>
        <If when={editing()}>
          {service => (
            <ServiceEditor original={service()} colors={colors()} close={() => editing.set(null)} apply={update}
              exists={name => services().some(s => s.name === name)}
              remove={() => apply(services().filter(s => s.name !== service().name))} />
          )}
        </If>
      </View>
    </Panel>
  )
}
