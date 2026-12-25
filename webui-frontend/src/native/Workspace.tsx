import { computed, effect, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog } from 'nsh/base'
import PlatformHub, { type Overview } from './PlatformHub'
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
const NavRail = nativeComponent<{
  menu: string, url: string, domain: string, collapsed: boolean, drawer: boolean
}, Navigate>('yuntuan.NavRail', {
  props: ['menu', 'url', 'domain', 'collapsed', 'drawer'],
  events: ['navigate'],
})
const Header = nativeComponent<{
  domain: string, page: string, url: string, compact: boolean, expanded: boolean, dark: boolean, preset: string, connected: boolean, mood: string
}, Navigate & { toggleMenu: {}, toggleTheme: {}, selectPreset: { preset: string }, logout: {} }>('yuntuan.Header', {
  props: ['domain', 'page', 'url', 'compact', 'expanded', 'dark', 'preset', 'connected', 'mood'],
  events: ['navigate', 'toggleMenu', 'toggleTheme', 'selectPreset', 'logout'],
})

function Page(props: { route: Route, url: string, dark: boolean, preset?: string, collapsed: boolean, channels?: Overview }) {
  if (props.route.view === 'Dashboard') return <Dashboard dark={props.dark} preset={props.preset} collapsed={props.collapsed} />
  if (props.route.view === 'Chat') return <Chat dark={props.dark} preset={props.preset} />
  if (props.route.view === 'PlatformHub') return <PlatformHub initial={props.channels} dark={props.dark} preset={props.preset} />
  if (props.route.view === 'Kb') return <Kb dark={props.dark} preset={props.preset} />
  const Screen = nativeComponent<{ route: string }>('yuntuan.' + props.route.view, { props: ['route'] })
  return <Screen route={props.url} style={{ flex: 1, minHeight: 0, minWidth: 0 }} />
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
  const currentUrl = computed(() => props.state.url)
  effect(() => {
    currentUrl()
    compact()
    drawer.set(false)
  })

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors().background }}>
      <If when={!chat() && !compact()}>
        <NavRail menu={props.route.menu} url={props.state.url} domain={currentDomain().id}
          drawer={false} collapsed={props.state.collapsed}
          onNavigate={navigate} style={{ width: props.state.collapsed ? 64 : 276 }} />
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
            onLogout={() => host.post('auth.logout', {})}
            style={{ height: 56 }} />
        </If>
        {/* A history query change updates the current component in place.
            A new screen destroys the old view and its subscriptions. */}
        <Each of={[props.route]} key={route => route.name}>
          {route => (
            <Page route={route()} collapsed={props.state.collapsed} channels={props.state.channels} dark={props.state.dark} preset={props.state.preset}
              url={resolveRoute(props.state.url) === props.route ? props.state.url : props.route.path} />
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
          <NavRail menu={props.route.menu} url={props.state.url} domain={currentDomain().id}
            drawer collapsed={false} onNavigate={navigate} style={{ flex: 1, minHeight: 0 }} />
        </Dialog>
      </If>
    </View>
  )
}
