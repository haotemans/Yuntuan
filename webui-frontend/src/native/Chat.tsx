import { ChannelWatch, type Conversation, type Channel } from './ChannelWatch'
import { cleanup, computed, effect, host, Image, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog, Input, Link } from 'nsh/base'
import ChatComposer from './ChatComposer'
import { BrandIcon, Header } from './Navigation'
import { palette, type PaletteTokens } from './palette'

type Session = { id: string, title: string, preview: string }
type ChatState = {
  sessions: Session[]
  activeId: string
  loading: boolean
  empty: boolean
  waiting: boolean
  creating: boolean
  listError: string
  error: string
  warning: string
  reasoning: string
  panelOpen: boolean
}

const ChatControls = nativeComponent<{ drawerOpen: boolean }, { state: ChatState }>('yuntuan.ChatControls', {
  props: ['drawerOpen'], events: ['state'],
})

const paths = {
  sidebar: 'M6 4h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V7q0-3 3-3M9 4v16',
  write: 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 3l5 5M10 14l1-5 7-7 5 5-7 7-6 1Z',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M16 16l4 4',
  tune: 'M3 7h10m5 0h3M3 17h3m5 0h10M18 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5',
  moon: 'M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z',
}

function Icon(props: { name: keyof typeof paths, color: string, size?: number }) {
  const src = computed(() => 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    '<path fill="none" stroke="' + props.color + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="' +
    paths[props.name] + '"/></svg>'))
  return <Image src={src()} style={{ width: props.size || 20, height: props.size || 20 }} />
}

const filters = [
  { id: 'all', label: '全部' }, { id: 'web', label: 'WebChat' },
  { id: 'onebot', label: 'OneBot 11' }, { id: 'qq_official', label: 'QQ 官方' },
]
let directoryId = 0

function Sidebar(props: {
  state: ChatState, colors: PaletteTokens, dark: boolean, compact: boolean,
  rooms: Conversation[], filter: string, setFilter: (id: string) => void, observe: (room: Conversation) => void,
  failed: boolean, retry: () => void, search: string, onSearch: (query: string) => void, onClose: () => void,
}) {
  const limit = signal(20)
  const external = computed(() => props.rooms.filter(r => (props.filter === 'all' || props.filter === r.platform)
    && r.label.toLowerCase().includes(props.search.trim().toLowerCase())))
  const rows = computed(() => {
    if (!['web', 'all'].includes(props.filter)) return []
    const term = props.search.trim().toLowerCase()
    if (!term) return props.state.sessions
    return props.state.sessions.filter(row => [row.title, row.preview, row.id].some(value => value.toLowerCase().includes(term)))
  })
  function create() {
    if (props.state.creating) return
    props.setFilter('web')
    props.onSearch('')
    if (props.compact) props.onClose()
    host.post('chat.create', {})
  }
  function choose(id: string) {
    if (props.compact) props.onClose()
    host.post('chat.select', { id })
  }

  return (
    <View web={{ element: 'aside' }} accessibilityLabel={props.compact ? undefined : '会话列表'}
      style={{ width: props.compact ? '100%' : 260, height: '100%', minHeight: 0, backgroundColor: props.colors.background,
        paddingHorizontal: 12, paddingTop: 14, paddingBottom: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: 8, marginBottom: 20 }}>
        <Link href="/chat" openWith="app" accessibilityLabel="云团" current onOpen={() => { if (props.compact) props.onClose() }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 9, borderRadius: 8 }}>
          <If when={props.compact}><BrandIcon size={30} radius={10} /></If>
          <Text style={{ fontSize: 17, fontWeight: '700', color: props.colors.text }}>对话</Text>
        </Link>
        <Button accessibilityLabel="收起会话列表" onPress={() => props.onClose()} hoverStyle={{ backgroundColor: props.colors.primarySoft }}
          style={{ width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="sidebar" color={props.colors.muted} />
        </Button>
      </View>
      <Button onPress={create} disabled={props.state.creating} busy={props.state.creating}
        style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 42, gap: 12, borderRadius: 9 }}
        hoverStyle={{ backgroundColor: props.colors.primarySoft }}>
        <Icon name="write" color={props.colors.text} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: props.colors.text }}>{props.state.creating ? '正在创建…' : '新建会话'}</Text>
      </Button>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 12, marginBottom: 20 }}>
        <Icon name="search" color={props.colors.muted} />
        <Input value={props.search} accessibilityLabel="搜索会话" placeholder="搜索会话"
          onChange={({ value }) => props.onSearch(value)}
          style={{ flex: 1, minWidth: 0, height: 40, fontSize: 13, color: props.colors.text,
            placeholderColor: props.colors.muted, caretColor: props.colors.primary }} />
      </View>
      <View role="group" accessibilityLabel="会话渠道" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 12 }}>
        <Each of={filters} key={f => f.id}>
          {f => <Button accessibilityLabel={f().label} accessibilityState={{ pressed: props.filter === f().id }}
            onPress={() => { limit.set(20); props.setFilter(f().id) }} style={{ paddingHorizontal: 7, paddingVertical: 7,
              borderRadius: 16, backgroundColor: props.filter === f().id ? props.colors.primary : props.colors.surface }}>
            <Text style={{ fontSize: 11, color: props.filter === f().id ? props.colors.onPrimary : props.colors.secondary }}>{f().label}</Text>
          </Button>}
        </Each>
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View web={{ element: 'section' }} accessibilityLabel="历史会话" style={{ gap: 3 }}>
          <If when={props.state.loading}>
            <Each of={[1, 2, 3, 4]}>
              {() => <View style={{ height: 38, borderRadius: 8, backgroundColor: props.colors.surfaceSoft }} />}
            </Each>
          </If>
          <If when={props.state.listError}>
            <Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{props.state.listError}</Text>
            <Button onPress={() => host.post('chat.select', { refresh: true })} style={{ padding: 10 }}>
              <Text style={{ fontSize: 13, color: props.colors.primary }}>重新加载</Text>
            </Button>
          </If>
          <If when={!props.state.loading && !props.state.listError && !rows().length && !external().length && !(props.failed && props.filter !== 'web')}>
            <Text style={{ padding: 12, fontSize: 13, color: props.colors.muted }}>{props.search ? '没有匹配的会话' : '暂无会话'}</Text>
          </If>
          <Each of={rows()} key={row => row.id}>
            {row => (
              <Button selected={row().id === props.state.activeId} accessibilityLabel={row().title} accessibilityHint={row().preview}
                onPress={() => choose(row().id)} hoverStyle={{ backgroundColor: props.colors.surfaceSoft }}
                selectedStyle={{ backgroundColor: props.colors.primarySoft }}
                style={{ flexDirection: 'row', gap: 9, alignItems: 'center', height: 40, borderRadius: 8, paddingRight: 12 }}>
                <View style={{ width: 3, height: 22, borderRadius: 2,
                  backgroundColor: row().id === props.state.activeId ? props.colors.primary : 'transparent' }} />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 13,
                  fontWeight: row().id === props.state.activeId ? '600' : '400',
                  color: row().id === props.state.activeId ? props.colors.primary : props.colors.text }}>{row().title}</Text>
              </Button>
            )}
          </Each>
          <If when={props.filter !== 'web' && props.failed}>
            <Button onPress={props.retry} style={{ padding: 8 }}>
              <Text style={{ fontSize: 12, color: props.colors.danger }}>外部会话载入失败，重试</Text>
            </Button>
          </If>
          <Each of={external().slice(0, limit())} key={r => r.key}>
            {r => <Button accessibilityLabel={(r().platform === 'onebot' ? 'OneBot 11 ' : 'QQ 官方 ') + r().label}
              onPress={() => props.observe(r())} hoverStyle={{ backgroundColor: props.colors.primarySoft }}
              style={{ padding: 11, gap: 5, borderRadius: 12 }}>
              <Text style={{ fontSize: 13, numberOfLines: 1, color: props.colors.text }}>{r().label}</Text>
              <Text style={{ fontSize: 11, color: props.colors.secondary }}>{(r().platform === 'onebot' ? 'OneBot 11' : 'QQ 官方') + ' · 只读'}</Text>
            </Button>}
          </Each>
          <If when={external().length > limit()}>
            <Button onPress={() => limit.set(limit() + 20)} style={{ padding: 10 }}>
              <Text style={{ color: props.colors.primary, fontSize: 13 }}>更多外部会话</Text>
            </Button>
          </If>
        </View>
      </Scroll>
      <Link href="/dashboard" openWith="app" accessibilityLabel="管理控制台" onOpen={() => host.post('app.navigate', { url: '/dashboard' })}
        style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 12, height: 40, marginTop: 12, borderRadius: 8 }}
        hoverStyle={{ backgroundColor: props.colors.primarySoft }}>
        <Icon name="tune" color={props.colors.secondary} size={18} />
        <Text style={{ flex: 1, fontSize: 13, color: props.colors.text }}>管理控制台</Text>
        <Text style={{ fontSize: 16, color: props.colors.muted }}>↗</Text>
      </Link>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10, paddingVertical: 8 }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: props.colors.primarySoft }}>
          <Text style={{ fontSize: 12, color: props.colors.primary, fontWeight: '600' }}>管</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 12, color: props.colors.text, fontWeight: '600' }}>管理员</Text>
          <Text style={{ fontSize: 11, color: props.colors.muted }}>云团工作空间</Text>
        </View>
        <If when={props.compact}>
          <Button onPress={() => host.post('app.theme', { dark: !props.dark })} accessibilityLabel="切换主题"
            style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}
            hoverStyle={{ backgroundColor: props.colors.primarySoft }}>
            <Icon name={props.dark ? 'sun' : 'moon'} color={props.colors.secondary} />
          </Button>
        </If>
      </View>
    </View>
  )
}

export default function Chat(props: { connected: boolean, dark: boolean, preset?: string }) {
  const colors = computed(() => palette(props.dark, props.preset))
  const compact = computed(() => windowSize().width < 900)
  const hidden = signal(false)
  const width = computed(() => windowSize().width - (compact() ? 0 : hidden() ? 64 : 324))
  const drawer = signal(false)
  const search = signal(''), filter = signal('all')
  const rooms = signal<Conversation[]>([]), room = signal<Conversation | null>(null), failed = signal(false)
  const session = 'chat-directory-' + ++directoryId
  let generation = 0
  async function directory() {
    const id = ++generation
    failed.set(false)
    const results = await Promise.all((['onebot', 'qq_official'] as Channel[]).map(async platform => {
      try {
        const r = await host.call('memories.read', { session, slot: platform, resource: 'conversations', platform }) as {
          data?: Pick<Conversation, 'id' | 'chat_type' | 'label'>[]
        }
        return r.data?.map(row => ({ ...row, platform, key: platform + ':' + row.chat_type + ':' + row.id }))
      } catch { return undefined }
    }))
    if (id !== generation) return
    failed.set(results.some(result => !result))
    rooms.set(results.flatMap(result => result || []))
  }
  function observe(next: Conversation) { drawer.set(false); room.set(next) }
  directory()
  cleanup(() => { generation++; host.post('memories.cancel', { session }) })
  const state = signal<ChatState>({
    sessions: [], activeId: '', loading: true, empty: false, waiting: true, creating: false, listError: '', error: '', warning: '', reasoning: '', panelOpen: false,
  })
  effect(() => { if (!compact()) drawer.set(false) })

  return (
    <View web={{ element: 'main' }} accessibilityLabel="聊天工作台"
      style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: 'row', backgroundColor: colors().surface }}>
      <If when={!compact() && !hidden()}>
        <Sidebar colors={colors()} state={state()} dark={props.dark} compact={false} search={search()}
          rooms={rooms()} failed={failed()} retry={directory} filter={filter()} setFilter={id => filter.set(id)} observe={observe}
          onSearch={value => search.set(value)} onClose={() => hidden.set(true)} />
      </If>
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <Header chat domain="对话" page="聊天" url="/chat" compact={compact()} expanded={compact() ? drawer() : !hidden()}
          dark={props.dark} preset={props.preset || 'cobalt-crimson'} mood="" connected={props.connected}
          onNavigate={target => host.post('app.navigate', { url: target.url })}
          onToggleMenu={() => hidden.set(!hidden())}
          onToggleTheme={() => host.post('app.theme', { dark: !props.dark })}
          onSelectPreset={({ preset }) => host.post('app.preset', { preset })}
          onLogout={() => host.post('auth.logout', {})}
          chatTools={
            <View role="group" accessibilityLabel="聊天操作" style={{ flexDirection: 'row', alignItems: 'center',
              flex: 1, minWidth: 0, gap: compact() ? 4 : 8 }}>
              <If when={compact() || hidden()}>
                <Button accessibilityLabel="切换会话列表" expanded={drawer()}
                  onPress={() => { if (compact()) drawer.set(true); else hidden.set(false) }}
                  style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}
                  hoverStyle={{ backgroundColor: colors().primarySoft }}>
                  <Icon name="sidebar" color={colors().secondary} />
                </Button>
              </If>
              <Text role="header" accessibilityLevel={1} style={{ fontSize: 18, fontWeight: '600', color: colors().text, paddingHorizontal: 10 }}>云团</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <If when={width() > 820}>
                  <Text style={{ fontSize: 13, color: colors().secondary, numberOfLines: 1 }}>
                    {state().sessions.find(s => s.id === state().activeId)?.title || 'WebChat'}
                  </Text>
                </If>
              </View>
              <If when={state().reasoning}>
                <Button accessibilityLabel={'思考强度 · ' + state().reasoning + '，查看会话信息'}
                  onPress={() => host.post('chat.panel', { open: true })}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 30, borderRadius: 15, backgroundColor: colors().primarySoft }}>
                  <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors().primary,
                    borderLeftColor: state().reasoning === '高' ? colors().primary : colors().border,
                    borderBottomColor: state().reasoning === '低' || state().reasoning === '默认' ? colors().border : colors().primary }} />
                  <Text style={{ color: colors().primary, fontSize: 12 }}>{'思考 · ' + state().reasoning}</Text>
                </Button>
              </If>
              <Button accessibilityLabel="切换上下文面板" expanded={state().panelOpen}
                onPress={() => host.post('chat.panel', { open: !state().panelOpen })}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 40, paddingHorizontal: 10, borderRadius: 8 }}
                hoverStyle={{ backgroundColor: colors().primarySoft }}>
                <Icon name="tune" color={colors().secondary} size={18} />
                <If when={width() > 760}>
                  <Text style={{ color: colors().secondary, fontSize: 12 }}>会话信息</Text>
                </If>
              </Button>
            </View>
          } />
        <If when={state().warning || state().error}>
          <View style={{ alignSelf: 'center', width: '100%', maxWidth: 816, paddingHorizontal: compact() ? 12 : 24, paddingBottom: 10 }}>
            <Text role="alert" style={{ fontSize: 13, padding: 12, borderRadius: 8, color: colors().danger, backgroundColor: colors().dangerSoft }}>
              {[state().warning, state().error].filter(Boolean).join('\n')}
            </Text>
          </View>
        </If>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, justifyContent: 'center',
          paddingBottom: state().empty ? Math.min(140, Math.max(0, (windowSize().height - 500) * .25)) : 0 }}>
          <ChatControls drawerOpen={drawer()} onState={next => state.set(next)}
            style={{ flex: state().empty || state().waiting ? 0 : 1, minWidth: 0, minHeight: 0 }} />
          <If when={state().waiting}>
            <View style={{ flex: 1, minHeight: 0, width: '100%', maxWidth: 816, alignSelf: 'center', gap: 15, padding: 24 }}>
              <Each of={[0, 1, 2]}>
                {() => <View style={{ height: 44, borderRadius: 12, backgroundColor: colors().surfaceSoft }} />}
              </Each>
            </View>
          </If>
          <If when={state().empty}>
            <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
              <View style={{ alignItems: 'center', paddingHorizontal: 16, paddingBottom: 28, paddingTop: 20, gap: 14 }}>
                <BrandIcon size={52} radius={18} />
                <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontSize: compact() ? 25 : 30,
                  fontWeight: '600', textAlign: 'center' }}>今天想聊些什么？</Text>
                <Text style={{ color: colors().muted, fontSize: 13 }}>
                  {state().activeId ? '从一个想法开始，和云团一起聊聊。' : '新建一个会话，开始和云团对话。'}
                </Text>
                <If when={!state().activeId}>
                  <Button disabled={state().creating} onPress={() => host.post('chat.create', {})}
                    style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: colors().surfaceSoft }}>
                    <Text style={{ fontSize: 14, color: colors().primary }}>新建会话</Text>
                  </Button>
                </If>
              </View>
            </Scroll>
          </If>
          <ChatComposer colors={colors()} dark={props.dark} width={width()} />
        </View>
      </View>
      <If when={compact()}>
        <Dialog open={drawer()} accessibilityLabel="会话列表" onOpenChange={({ open }) => drawer.set(open)}
          backdropStyle={{ backgroundColor: 'rgba(0, 0, 0, 0.32)' }}
          style={{ width: Math.min(300, windowSize().width * 0.85), height: '100%', backgroundColor: colors().background }}>
          <Sidebar colors={colors()} state={state()} dark={props.dark} compact search={search()}
            rooms={rooms()} failed={failed()} retry={directory} filter={filter()} setFilter={id => filter.set(id)} observe={observe}
          onSearch={value => search.set(value)} onClose={() => drawer.set(false)} />
        </Dialog>
      </If>
      <If when={room()}>
        {r => <ChannelWatch room={r()} colors={colors()} close={() => room.set(null)} />}
      </If>
    </View>
  )
}
