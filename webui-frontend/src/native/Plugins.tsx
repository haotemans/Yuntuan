import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { Button, Input, Link } from 'nsh/base'
import { Panel, nativeBridge, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { Action, Toggle, request } from './OpsControls'

type Plugin = {
  name: string, title: string, purpose: string, note: string, search: string, category: string,
  disabled: boolean, enabled: boolean, loaded: boolean, attention: boolean, label: string, tone: string,
}
type Channel = { id: string, title: string, account: string, state: string, detail: string, label: string }
type Snapshot = { plugins: Plugin[], channels: Channel[] }

function channelEnabled(channel: Channel) {
  return ['online', 'offline', 'connecting', 'reconnecting', 'error'].includes(channel.state)
}
function channelAttention(channel: Channel) {
  return ['offline', 'error', 'reconnecting'].includes(channel.state)
}
function navigate(url: string) {
  host.post('app.navigate', { url })
}
function PluginCard(props: { item: Plugin, busy: boolean, width: number, colors: PaletteTokens, toggle: () => void }) {
  const link = computed(() => '/plugins/' + encodeURIComponent(props.item.name) + '?tab=')
  const tint = computed(() => props.busy || props.item.tone === 'working' ? props.colors.primary
    : props.item.tone === 'success' ? props.colors.ok : props.item.tone === 'muted' ? props.colors.muted : props.colors.danger)
  return (
    <View web={{ element: 'article' }} accessibilityLabel={props.item.title}
      style={{ width: props.width, borderRadius: 14, borderWidth: 1, backgroundColor: props.colors.surface,
        borderColor: props.item.attention ? props.colors.danger : props.colors.border }}>
      <Button accessibilityLabel={'查看' + props.item.title + '详情'} onPress={() => navigate(link() + 'overview')}
        style={{ padding: 18, gap: 12, flexGrow: 1, alignItems: 'stretch', borderRadius: 14 }}
        hoverStyle={{ backgroundColor: props.colors.surfaceSoft }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
            backgroundColor: props.colors.primarySoft }}>
            <Text style={{ fontSize: 19, fontWeight: '600', color: props.colors.primary }}>{props.item.title[0]}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint() }} />
            <Text style={{ color: tint(), fontSize: 12 }}>{props.busy ? '正在应用' : props.item.label}</Text>
          </View>
        </View>
        <Text role="header" accessibilityLevel={2} style={{ color: props.colors.text, fontSize: 18, fontWeight: '600' }}>{props.item.title}</Text>
        <Text style={{ color: props.colors.secondary, fontSize: 13, lineHeight: 21, minHeight: 42, flexGrow: 1 }}>{props.item.purpose}</Text>
        <Text style={{ color: props.colors.muted, fontSize: 12 }}>{props.item.note}</Text>
      </Button>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        marginHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: props.colors.border }}>
        <Button accessibilityLabel="配置与用法" style={{ paddingVertical: 6 }} onPress={() => navigate(link() + 'config')}>
          <Text style={{ color: props.colors.primary, fontSize: 13 }}>配置与用法 →</Text>
        </Button>
        <Toggle colors={props.colors} label={'启用' + props.item.title} checked={props.item.enabled}
          disabled={props.busy || props.item.disabled} onPress={props.toggle} />
      </View>
    </View>
  )
}

function SectionTitle(props: { title: string, description: string, colors: PaletteTokens }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
      <Text role="header" accessibilityLevel={2} style={{ color: props.colors.text, fontSize: 16, fontWeight: '600' }}>{props.title}</Text>
      <Text style={{ color: props.colors.muted, fontSize: 12 }}>{props.description}</Text>
    </View>
  )
}

const categories = [
  { id: 'all', label: '全部类型' }, { id: 'core', label: '核心插件' }, { id: 'channel', label: '渠道插件' },
]
const filters = [
  { id: 'all', label: '全部' }, { id: 'enabled', label: '已启用' }, { id: 'attention', label: '待处理' },
]

export function Plugins(props: PageProps) {
  const data = signal<Snapshot>({ plugins: [], channels: [] })
  const loading = signal(true)
  const pending = signal<string[]>([])
  const loadError = signal(''), actionError = signal(''), notice = signal('')
  const category = signal('all'), filter = signal('all'), query = signal('')
  const colors = computed(() => palette(props.dark, props.preset))
  const compact = computed(() => windowSize().width < 900)
  const width = computed(() => {
    const viewport = windowSize().width
    const padding = viewport < 900 ? 16 : Math.min(40, viewport * .025)
    const available = Math.min(1360, viewport - 2 * padding - (viewport < 900 ? 0 : props.collapsed ? 64 : 276))
    const columns = viewport <= 720 ? 1 : viewport <= 1100 ? 2 : 3
    return Math.floor((available + 16) / columns) - 16
  })
  const readyCount = computed(() => data().plugins.filter(p => p.enabled && p.loaded).length)
  const scoped = computed(() => data().plugins.filter(p => category() === 'all' || p.category === category()))
  const channels = computed(() => category() === 'core' ? [] : data().channels)
  const counts = computed(() => [
    scoped().length + channels().length,
    scoped().filter(p => p.enabled).length + channels().filter(channelEnabled).length,
    scoped().filter(p => p.attention).length + channels().filter(channelAttention).length,
  ])
  const options = computed(() => filters.map((item, index) => ({
    id: item.id, label: item.label + ' ' + counts()[index], selected: filter() === item.id,
  })))
  const term = computed(() => query().trim().toLowerCase())
  const visibleChannels = computed(() => channels().filter(c => {
    if (filter() === 'enabled' && !channelEnabled(c)) return false
    if (filter() === 'attention' && !channelAttention(c)) return false
    return (c.id + ' ' + c.title).toLowerCase().includes(term())
  }))
  const visiblePlugins = computed(() => scoped().filter(p => {
    if (filter() === 'enabled' && !p.enabled) return false
    if (filter() === 'attention' && !p.attention) return false
    return p.search.includes(term())
  }))
  const groups = computed(() => [
    { id: 'core', title: '通用工具', description: '供不同渠道复用的能力' },
    { id: 'channel', title: '渠道专属能力', description: '依赖特定平台的交互与管理' },
  ].map(g => ({ ...g, plugins: visiblePlugins().filter(p => p.category === g.id) })).filter(g => g.plugins.length))
  let disposed = false, inflight = false, revision = 0
  async function load(poll = false) {
    if (disposed || (poll && (inflight || pending().length))) return
    const version = ++revision
    inflight = true
    try {
      const response = await request<Snapshot & { skipped?: boolean }>('ops.plugins.list', { poll })
      if (disposed || version !== revision || response.skipped) return
      data.set(response)
      loadError.set('')
    } catch (e) {
      if (!disposed && version === revision) loadError.set(e instanceof Error ? e.message : '无法获取插件状态')
    } finally {
      if (!disposed && version === revision) {
        inflight = false
        loading.set(false)
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  async function toggle(p: Plugin) {
    if (p.disabled || pending().includes(p.name)) return
    pending.set([...pending(), p.name])
    actionError.set('')
    notice.set('')
    try {
      const result = await request<{ message: string }>('ops.plugins.toggle', { name: p.name, enabled: !p.enabled })
      if (disposed) return
      notice.set(result.message)
      clearTimeout(timer)
      timer = setTimeout(() => notice.set(''), 3000)
      await load()
    } catch (e) {
      if (!disposed) actionError.set(e instanceof Error ? e.message : '更改插件状态失败')
    } finally {
      if (!disposed) pending.set(pending().filter(name => name !== p.name))
    }
  }
  void load()
  const polling = setInterval(() => void load(true), 2500)
  cleanup(() => { disposed = true; clearInterval(polling); clearTimeout(timer) })
  return (
    <Panel page={props} bridge={nativeBridge} title="插件" notice={notice()} tone="ok"
      subtitle={loading() || loadError() ? '' : readyCount() + ' 个工具插件已加载 · ' + data().channels.length + ' 个接入通道'}>
      <View style={{ gap: 16 }}>
        <View role="group" accessibilityLabel="插件分类" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6,
          borderBottomWidth: 1, borderBottomColor: colors().border }}>
          <Each of={categories} key={item => item.id}>
            {item => (
              <View role="button" accessibilityLabel={item().label} onPress={() => category.set(item().id)}
                accessibilityState={{ pressed: category() === item().id }}
                hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                style={{ paddingHorizontal: compact() ? 10 : 16, paddingVertical: 12, borderBottomWidth: 2,
                  borderBottomColor: category() === item().id ? colors().text : 'transparent' }}>
                <Text style={{ fontSize: 14, color: category() === item().id ? colors().text : colors().muted }}>{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <View role="group" accessibilityLabel="筛选插件" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Each of={options()} key={item => item.id}>
              {item => (
                <View role="button" accessibilityLabel={item().label} onPress={() => filter.set(item().id)}
                  accessibilityState={{ pressed: item().selected }}
                  hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                  style={{ paddingHorizontal: 13, paddingVertical: 8, borderRadius: 9, borderWidth: 1,
                    backgroundColor: colors().surface, borderColor: item().selected ? colors().primary : colors().border }}>
                  <Text style={{ fontSize: 12, color: item().selected ? colors().primary : colors().secondary }}>{item().label}</Text>
                </View>
              )}
            </Each>
          </View>
          <View style={{ flexDirection: 'row', width: compact() ? '100%' : 260, alignItems: 'center', height: 36,
            backgroundColor: colors().surface, borderRadius: 8, borderWidth: 1, borderColor: colors().border }}>
            <Input accessibilityLabel="搜索插件" placeholder="搜索插件名称或用途" value={query()}
              onChange={({ value }) => query.set(value)}
              style={{ flex: 1, minWidth: 0, height: 34, paddingHorizontal: 10, fontSize: 13,
                color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
            <If when={query()}>
              <Button accessibilityLabel="清空插件搜索" onPress={() => query.set('')}
                style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors().muted, fontSize: 18 }}>×</Text>
              </Button>
            </If>
          </View>
        </View>
        <If when={loadError()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text role="alert" style={{ flex: 1, color: colors().danger, fontSize: 13 }}>{loadError()}</Text>
            <Action label="重试" colors={colors()} onPress={() => void load()} />
          </View>
        </If>
        <If when={actionError()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text role="alert" style={{ flex: 1, color: colors().danger, fontSize: 13 }}>{actionError()}</Text>
            <Action label="关闭" colors={colors()} onPress={() => actionError.set('')} />
          </View>
        </If>
        <If when={loading()}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
            <Each of={[1, 2, 3]} key={i => i}>
              {() => <View style={{ width: width(), height: 300, borderRadius: 16, backgroundColor: colors().surfaceSoft }} />}
            </Each>
          </View>
        </If>
        <If when={visibleChannels().length > 0}>
          <View role="region" accessibilityLabel="渠道接入插件" style={{ gap: 12 }}>
            <SectionTitle title="渠道接入" description="接收消息与发送回复" colors={colors()} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
              <Each of={visibleChannels()} key={c => c.id}>
                {c => (
                  <View web={{ element: 'article' }} accessibilityLabel={c().title}
                    style={{ width: width(), padding: 18, gap: 14, borderRadius: 14, borderWidth: 1,
                      backgroundColor: colors().surface, borderColor: colors().border }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <Text role="header" accessibilityLevel={3} style={{ color: colors().text, fontSize: 15, fontWeight: '600' }}>{c().title}</Text>
                      <Text style={{ color: c().state === 'online' ? colors().ok : colors().muted, fontSize: 12 }}>{c().label}</Text>
                    </View>
                    <Text style={{ color: colors().secondary, fontSize: 13, flexGrow: 1 }}>{c().detail}</Text>
                    <Text style={{ color: colors().muted, fontSize: 12 }}>{'运行账号 ' + c().account}</Text>
                    <Link href={c().id === 'web_chat' ? '/chat' : '/platform'} openWith="app"
                      onOpen={() => navigate(c().id === 'web_chat' ? '/chat' : '/platform')}>
                      <Text style={{ color: colors().primary, fontSize: 13 }}>{c().id === 'web_chat' ? '打开聊天 →' : '配置渠道 →'}</Text>
                    </Link>
                  </View>
                )}
              </Each>
            </View>
          </View>
        </If>
        <If when={groups().length > 0}>
          <View role="region" accessibilityLabel="工具插件" style={{ gap: 18 }}>
            <Each of={groups()} key={g => g.id}>
              {group => (
                <View role="region" accessibilityLabel={group().title} style={{ gap: 12 }}>
                  <SectionTitle title={group().title} description={group().description} colors={colors()} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                    <Each of={group().plugins} key={p => p.name}>
                      {p => (
                        <PluginCard item={p()} busy={pending().includes(p().name)} width={width()}
                          colors={colors()} toggle={() => void toggle(p())} />
                      )}
                    </Each>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={!loading() && !loadError() && !visiblePlugins().length && !visibleChannels().length}>
          <Text style={{ color: colors().muted, paddingVertical: 36, textAlign: 'center', fontSize: 14 }}>
            {data().plugins.length ? '未找到匹配插件' : '暂无已安装插件'}
          </Text>
        </If>
      </View>
    </Panel>
  )
}
