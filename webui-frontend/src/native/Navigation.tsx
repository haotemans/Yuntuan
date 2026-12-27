import { computed, effect, nativeComponent, Scroll, signal, Text, View, windowSize, type JSX } from 'nsh'
import { Button, Link } from 'nsh/base'
import { palette, THEME_PRESETS, type PaletteTokens } from './palette'
import { activeNavPath, domains } from './routes'

type Navigate = (target: { url: string, expand?: boolean }) => void
type RailProps = {
  menu: string, url: string, domain: string, collapsed: boolean, drawer: boolean,
  dark: boolean, preset?: string, onNavigate: Navigate
}

export const Icon = nativeComponent<{ name: string, color: string }>('yuntuan.NavigationIcon', { props: ['name', 'color'] })

// Keep the small local package icon inside the same Web component on every
// screen. NSH Image treats absolute URLs as remote network resources.
export function BrandIcon(props: { size: number, radius: number }) {
  return <Icon name="brand" color="transparent" style={{ width: props.size, height: props.size,
    borderRadius: props.radius, overflow: 'hidden' }} />
}

function Brand(props: { compact: boolean, colors: PaletteTokens, navigate: Navigate }) {
  return (
    <Button accessibilityLabel="返回聊天" onPress={() => props.navigate({ url: '/chat' })}
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minWidth: 36, height: 40, gap: 8 }}>
      <BrandIcon size={28} radius={8} />
      <If when={props.compact && windowSize().width > 315}>
        <Text style={{ fontSize: 15, color: props.colors.text, fontWeight: '600' }}>云团</Text>
      </If>
    </Button>
  )
}

export function NavRail(props: RailProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const domain = computed(() => domains.find(item => item.id === props.domain))
  const active = computed(() => activeNavPath(props.url, props.menu))
  const sections = computed(() => props.drawer ? domains.flatMap(item => item.sections) : domain()?.sections || [])
  return (
    <View web={{ element: 'nav' }} accessibilityLabel="主导航"
      style={{ flexDirection: 'row', minHeight: 0, backgroundColor: colors().surface,
        ...(props.drawer ? { flex: 1 } : { width: props.collapsed ? 64 : 276 }) }}>
      <If when={!props.drawer}>
        <View role="group" accessibilityLabel="功能域" style={{ width: 64, backgroundColor: colors().background,
          borderRightColor: colors().border, borderRightWidth: 1 }}>
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ alignItems: 'center', paddingVertical: 12, gap: 6 }}>
              <Brand compact={false} colors={colors()} navigate={props.onNavigate} />
              <Each of={domains} key={item => item.id}>
                {item => (
                  <Link href={item().defaultPath} openWith="app" accessibilityLabel={item().label}
                    current={props.domain === item().id}
                    onOpen={() => props.onNavigate({ url: item().defaultPath, expand: item().id !== 'chat' })}
                    hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                    style={{ width: 52, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, gap: 3,
                      backgroundColor: props.domain === item().id ? colors().primarySoft : 'transparent' }}>
                    <Icon name={item().icon} color={props.domain === item().id ? colors().primary : colors().secondary}
                      style={{ width: 19, height: 19 }} />
                    <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: props.domain === item().id ? '600' : '400',
                      color: props.domain === item().id ? colors().primary : colors().secondary }}>{item().label}</Text>
                  </Link>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </If>
      <If when={props.drawer || !props.collapsed}>
        <View role="group" accessibilityLabel="页面导航" style={{ flex: 1, minHeight: 0,
          borderRightWidth: props.drawer ? 0 : 1, borderRightColor: colors().border }}>
          <If when={!props.drawer}>
            <View style={{ height: 56, paddingHorizontal: 16, justifyContent: 'center',
              borderBottomWidth: 1, borderBottomColor: colors().border }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors().text }}>{domain()?.label || ''}</Text>
            </View>
          </If>
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingVertical: 10, paddingHorizontal: 8, gap: 14 }}>
              <Each of={sections()} key={section => section.label}>
                {section => (
                  <View role="region" accessibilityLabel={section().label} style={{ gap: 2 }}>
                    <Text role="header" accessibilityLevel={2} style={{ paddingHorizontal: 10, paddingVertical: 6,
                      fontSize: 11, fontWeight: '600', color: colors().muted }}>{section().label}</Text>
                    <Each of={section().items} key={item => item.key}>
                      {item => (
                        <Link href={item().path} openWith="app" accessibilityLabel={item().label} current={active() === item().path}
                          onOpen={() => props.onNavigate({ url: item().path })} hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                          style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 9,
                            height: props.drawer ? 44 : 36, borderRadius: 8,
                            backgroundColor: active() === item().path ? colors().primarySoft : 'transparent' }}>
                          <Icon name={item().icon} color={active() === item().path ? colors().primary : colors().secondary}
                            style={{ width: 17, height: 17 }} />
                          <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, lineHeight: 20,
                            color: active() === item().path ? colors().primary : colors().secondary,
                            fontWeight: active() === item().path ? '600' : '400' }}>{item().label}</Text>
                        </Link>
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </If>
    </View>
  )
}

const commands = domains.flatMap(domain => domain.sections.flatMap(section =>
  section.items.map(item => ({
    key: item.key, path: item.path, icon: item.icon,
    channel: section.channel ? section.label : '',
    title: section.channel ? section.label + ' · ' + item.label : item.label,
    group: section.channel ? domain.label : domain.label + ' / ' + section.label,
    search: [domain.label, section.label, item.label, item.path, item.keywords].join(' ').toLowerCase(),
  })),
))

type Popup = 'command' | 'admin' | 'preset' | ''
type Command = { key: string, title: string, group: string, icon: string }
type PopupEvent = { action: string, value?: string }

// The web player hosts the anchored floating surfaces, focus restoration and
// native combobox semantics. Routing, filtering and open state stay in NSH.
const Overlays = nativeComponent<{
  popup: Popup, results: { query: string, items: Command[] }, compact: boolean, expanded: boolean, dark: boolean, preset: string
}, { intent: PopupEvent }>('yuntuan.NavigationOverlays', {
  props: ['popup', 'results', 'compact', 'expanded', 'dark', 'preset'], events: ['intent'],
})

type HeaderProps = {
  chat?: boolean, chatTools?: JSX.Element,
  domain: string, page: string, url: string, compact: boolean, expanded: boolean, dark: boolean,
  preset: string, connected: boolean, mood: string,
  onNavigate: Navigate, onToggleMenu: () => void, onToggleTheme: () => void,
  onSelectPreset: (data: { preset: string }) => void, onLogout: () => void,
}

export function Header(props: HeaderProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const width = computed(() => windowSize().width - (props.compact ? 0 : props.expanded ? (props.chat ? 324 : 276) : 64))
  const gap = computed(() => width() <= 340 ? 2 : width() <= 780 ? 6 : 10)
  const size = computed(() => props.compact ? 44 : 34)
  const button = computed(() => ({ height: size(), minWidth: size(), borderRadius: 8,
    alignItems: 'center' as const, justifyContent: 'center' as const }))
  const active = computed(() => THEME_PRESETS.find(item => item.id === props.preset) || THEME_PRESETS[0])
  const channel = computed(() => commands.find(item => item.path === activeNavPath(props.url, ''))?.channel)
  const popup = signal<Popup>('')
  const query = signal('')
  const results = computed(() => {
    if (popup() !== 'command') return []
    const terms = query().trim().toLowerCase().split(/\s+/)
    return commands.filter(item => terms.every(term => item.search.includes(term)))
      .map(({ key, title, group, icon }) => ({ key, title, group, icon }))
  })

  function close() { popup.set(''); query.set('') }
  function toggle(name: Popup) {
    if (popup() === name) close()
    else popup.set(name)
  }
  function handle({ action, value }: PopupEvent) {
    if (action === 'close') close()
    if (action === 'shortcut' && !(props.compact && props.expanded)) toggle('command')
    if (action === 'query') query.set(value || '')
    if (action === 'open') {
      const item = results().some(item => item.key === value) ? commands.find(item => item.key === value) : undefined
      close()
      if (item) props.onNavigate({ url: item.path })
    }
    if (action === 'mode' && (value === 'dark') !== props.dark) props.onToggleTheme()
    if (action === 'preset' && value && THEME_PRESETS.some(item => item.id === value)) {
      close()
      props.onSelectPreset({ preset: value })
    }
    if (action === 'logout') { close(); props.onLogout() }
  }
  effect(() => { props.url; props.compact; close() })

  return (
    <View web={{ element: 'header' }} accessibilityLabel="工作区顶栏"
      style={{ flexDirection: 'row', alignItems: 'center', height: 56, minWidth: 0, gap: gap(),
        paddingHorizontal: width() <= 390 ? 6 : props.compact ? 12 : 20, backgroundColor: colors().surface,
        borderBottomWidth: 1, borderBottomColor: colors().border }}>
      <If when={!props.chat} else={props.chatTools}>
        <Button accessibilityLabel="切换导航栏" expanded={props.expanded} onPress={props.onToggleMenu}
          style={button()} hoverStyle={{ backgroundColor: colors().surfaceSoft }}>
          <Icon name="menu" color={colors().secondary} style={{ width: 18, height: 18 }} />
        </Button>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
          <If when={props.compact}>
            <Brand compact colors={colors()} navigate={props.onNavigate} />
          </If>
          <If when={!props.compact}>
            <Text style={{ fontSize: 13, color: colors().muted, numberOfLines: 1, flexShrink: 1 }}>
              {(props.domain !== props.page && (!channel() || width() > 780) ? props.domain + '  /  ' : '') + (channel() ? channel() + '  /  ' : '')}
            </Text>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors().text, numberOfLines: 1 }}>{props.page}</Text>
          </If>
        </View>
      </If>
      <If when={!props.chat || !props.compact}>
        <Button accessibilityLabel="命令面板" onPress={() => toggle('command')}
          style={{ ...button(), flexDirection: 'row', gap: 8, paddingHorizontal: 9, borderWidth: 1,
            borderColor: colors().border, backgroundColor: colors().surfaceSoft }}>
          <Icon name="search" color={colors().secondary} style={{ width: 16, height: 16 }} />
          <If when={!props.compact && (!props.chat || width() > 850)}>
            <Text style={{ fontSize: 13, color: colors().secondary }}>快速跳转</Text>
            <If when={width() > 780}>
              <Text style={{ fontSize: 11, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5, color: colors().muted,
                backgroundColor: colors().surface }}>Ctrl+K</Text>
            </If>
          </If>
        </Button>
        <If when={width() > (props.chat ? 740 : 600)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16, paddingHorizontal: 10,
            paddingVertical: 5, backgroundColor: props.connected ? colors().dangerSoft : colors().surfaceSoft }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: props.connected ? colors().danger : colors().muted }} />
            <Text style={{ fontSize: 12, color: props.connected ? colors().danger : colors().muted }}>{props.connected ? '实时在线' : '重连中'}</Text>
          </View>
        </If>
        <If when={width() > 880 && props.mood}>
          <Text style={{ maxWidth: 130, numberOfLines: 1, fontSize: 12, paddingHorizontal: 10,
            paddingVertical: 5, borderRadius: 16, color: colors().secondary, backgroundColor: colors().surfaceSoft }}>{'状态  ' + props.mood}</Text>
        </If>
        <Button accessibilityLabel="主题风格" expanded={popup() === 'preset'} onPress={() => toggle('preset')}
          hoverStyle={{ backgroundColor: colors().surfaceSoft }} style={{ ...button(), flexDirection: 'row', gap: 7,
            paddingHorizontal: 8, borderWidth: 1, borderColor: colors().border }}>
          <Icon name="theme" color={colors().primary} style={{ width: 16, height: 16 }} />
          <If when={width() > (props.chat ? 1210 : 1050)}>
            <Text style={{ fontSize: 12, color: colors().secondary }}>{active().name}</Text>
          </If>
        </Button>
        <Button accessibilityLabel="切换主题" onPress={props.onToggleTheme}
          style={button()} hoverStyle={{ backgroundColor: colors().surfaceSoft }}>
          <Icon name={props.dark ? 'sun' : 'moon'} color={colors().secondary} style={{ width: 16, height: 16 }} />
        </Button>
        <Button accessibilityLabel="管理员菜单" expanded={popup() === 'admin'} onPress={() => toggle('admin')}
          style={button()} hoverStyle={{ backgroundColor: colors().surfaceSoft }}>
          <Icon name="personality" color={colors().secondary} style={{ width: 18, height: 18 }} />
        </Button>
      </If>
      <Overlays popup={popup()} results={{ query: query(), items: results() }} compact={props.compact} expanded={props.expanded}
        dark={props.dark} preset={props.preset} onIntent={handle} style={{ width: 0, height: 0 }} />
    </View>
  )
}
