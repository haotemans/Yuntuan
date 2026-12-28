import { computed, effect, host, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog } from 'nsh/base'
import PlatformHub, { type Overview } from './PlatformHub'
import { Memories, Relations, Meme, Trace, Tasks } from './DataPages'
import { Models } from './Models'
import { SelfMemory } from './SelfMemory'
import { Params } from './Params'
import { Mcp } from './Mcp'
import { Platform } from './Platform'
import { Management } from './Management'
import { Personality } from './Personality'
import { Logs, Schedules, Backup, Plugins, PluginSettings } from './OpsPages'
import { NavRail, Header } from './Navigation'
import Chat from './Chat'
import Dashboard from './Dashboard'
import Kb from './Kb'
import { palette } from './palette'
import { domainForRoute, resolveRoute, type Route } from './routes'

export type AppState = {
  url: string
  authenticated: boolean
  channels?: Overview
  dark: boolean
  preset?: string
  collapsed: boolean
  connected: boolean
  mood?: string
}

type Navigate = { navigate: { url: string, expand?: boolean } }

function Page(props: { connected: boolean, route: Route, url: string, dark: boolean, preset?: string, collapsed: boolean, channels?: Overview }) {
  if (props.route.view === 'Dashboard') return <Dashboard dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Chat') return <Chat connected={props.connected} dark={props.dark} preset={props.preset} />
  if (props.route.view === 'PlatformHub') return <PlatformHub initial={props.channels} dark={props.dark} preset={props.preset} />
  if (props.route.view === 'Kb') return <Kb dark={props.dark} preset={props.preset} />
  if (props.route.view === 'SelfMemory') return <SelfMemory view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Memories') return <Memories view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Relations') return <Relations view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Meme') return <Meme view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Trace') return <Trace view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Tasks') return <Tasks view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Models') return <Models view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Params') return <Params view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Personality') return <Personality view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Platform') return <Platform view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Management') return <Management view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Mcp') return <Mcp view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Logs') return <Logs view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Schedules') return <Schedules view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Backup') return <Backup view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Plugins') return <Plugins view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'PluginSettings') return <PluginSettings view={props.route.view} url={props.url} dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  return <Text role="alert">页面不存在</Text>
}

export default function Workspace(props: { state: AppState, route: Route }) {
  const compact = computed(() => windowSize().width < 900)
  const chat = computed(() => props.route.name === 'chat')
  const colors = computed(() => palette(props.state.dark, props.state.preset))
  const currentDomain = computed(() => domainForRoute(props.route))
  const drawer = signal(false)
  const navigate = ({ url, expand }: Navigate['navigate']) => {
    drawer.set(false)
    if (expand && props.state.collapsed && !compact()) host.post('app.collapse', { collapsed: false })
    if (url !== props.state.url) host.post('app.navigate', { url })
  }
  function toggleMenu() {
    if (compact()) drawer.set(!drawer())
    else host.post('app.collapse', { collapsed: !props.state.collapsed })
  }
  // Changing channel or plugin invalidates pending requests. Query changes
  // (tab, selected person, search) must keep the current page and its draft.
  const screens = computed(() => {
    const route = props.route
    const url = resolveRoute(props.state.url) === route ? props.state.url : route.path
    return [{ route, url, key: route.path.includes(':') ? url.split('?')[0] : route.name }]
  })
  const currentUrl = computed(() => props.state.url)
  effect(() => {
    currentUrl()
    compact()
    drawer.set(false)
  })

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors().background }}>
      <If when={!compact()}>
        <NavRail dark={props.state.dark} preset={props.state.preset} menu={props.route.menu} url={props.state.url} domain={currentDomain().id}
          drawer={false} collapsed={chat() || props.state.collapsed}
          onNavigate={navigate} />
      </If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <If when={!chat()}>
          <Header domain={currentDomain().label} page={props.route.label} url={props.state.url} compact={compact()}
            expanded={compact() ? drawer() : !props.state.collapsed}
            connected={props.state.connected} mood={props.state.mood || ''} dark={props.state.dark}
            preset={props.state.preset || 'cobalt-crimson'}
            onNavigate={navigate} onToggleMenu={toggleMenu}
            onToggleTheme={() => host.post('app.theme', { dark: !props.state.dark })}
            onSelectPreset={({ preset }) => host.post('app.preset', { preset })}
            onLogout={() => host.post('auth.logout', {})} />
        </If>
        {/* A history query change updates the current component in place.
            A new screen destroys the old view and its subscriptions. */}
        <Each of={screens()} key={item => item.key}>
          {route => (
            <Page connected={props.state.connected} route={route().route} collapsed={props.state.collapsed} channels={props.state.channels} dark={props.state.dark} preset={props.state.preset}
              url={route().url} />
          )}
        </Each>
      </View>
      <If when={compact() && !chat()}>
        <Dialog open={drawer()} onOpenChange={event => drawer.set(event.open)}
          accessibilityLabel="导航" backdropStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.42)' }}
          style={{ width: 280, maxWidth: '100%', height: '100%', backgroundColor: colors().surface }}>
          <View style={{ height: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text role="header" accessibilityLevel={2} style={{ fontSize: 16, color: colors().text, fontWeight: '600' }}>导航</Text>
            <Button accessibilityLabel="关闭导航" onPress={() => drawer.set(false)}
              style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 22, color: colors().secondary }}>×</Text>
            </Button>
          </View>
          <NavRail dark={props.state.dark} preset={props.state.preset} menu={props.route.menu} url={props.state.url} domain={currentDomain().id}
            drawer collapsed={false} onNavigate={navigate} />
        </Dialog>
      </If>
    </View>
  )
}
