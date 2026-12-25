import { computed, effect, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog } from 'nsh/base'
import Kb from './Kb'
import { palette } from './palette'
import { resolveRoute, type Route } from './routes'

export interface AppState {
  url: string
  authenticated: boolean
  dark: boolean
  collapsed: boolean
  connected: boolean
  mood?: string
}

type Navigate = { navigate: { url: string } }
const NavRail = nativeComponent<{
  menu: string, collapsed: boolean, drawer: boolean
}, Navigate>('yuntuan.NavRail', {
  props: ['menu', 'collapsed', 'drawer'],
  events: ['navigate'],
})
const Header = nativeComponent<{
  page: string, compact: boolean, expanded: boolean, dark: boolean, connected: boolean, mood: string
}, Navigate & { toggleMenu: {}, toggleTheme: {}, logout: {} }>('yuntuan.Header', {
  props: ['page', 'compact', 'expanded', 'dark', 'connected', 'mood'],
  events: ['navigate', 'toggleMenu', 'toggleTheme', 'logout'],
})

function Page(props: { route: Route, url: string, dark: boolean }) {
  if (props.route.view === 'Kb') return <Kb dark={props.dark} />
  const Screen = nativeComponent<{ route: string }>('yuntuan.' + props.route.view, { props: ['route'] })
  return <Screen route={props.url} style={{ flex: 1, minHeight: 0, minWidth: 0 }} />
}

export default function Workspace(props: { state: AppState, route: Route }) {
  const compact = computed(() => windowSize().width < 900)
  const chat = computed(() => props.route.name === 'chat')
  const colors = computed(() => palette(props.state.dark))
  const drawer = signal(false)
  const navigate = ({ url }: { url: string }) => {
    drawer.set(false)
    host.post('app.navigate', { url })
  }
  function toggleMenu() {
    if (compact()) drawer.set(!drawer())
    else host.post('app.collapse', { collapsed: !props.state.collapsed })
  }
  effect(() => {
    if (!compact() || chat()) drawer.set(false)
  })

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors().background }}>
      <If when={!chat() && !compact()}>
        <NavRail menu={props.route.menu} drawer={false} collapsed={props.state.collapsed}
          onNavigate={navigate} style={{ width: props.state.collapsed ? 56 : 208 }} />
      </If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <If when={!chat()}>
          <Header page={props.route.label} compact={compact()}
            expanded={compact() ? drawer() : !props.state.collapsed}
            connected={props.state.connected} mood={props.state.mood || ''} dark={props.state.dark}
            onNavigate={navigate} onToggleMenu={toggleMenu}
            onToggleTheme={() => host.post('app.theme', { dark: !props.state.dark })}
            onLogout={() => host.post('auth.logout', {})}
            style={{ height: 56 }} />
        </If>
        {/* A history query change updates the current component in place.
            A new screen destroys the old view and its subscriptions. */}
        <Each of={[props.route]} key={route => route.name}>
          {route => (
            <Page route={route()} dark={props.state.dark}
              url={resolveRoute(props.state.url) === props.route ? props.state.url : props.route.path} />
          )}
        </Each>
      </View>
      <If when={compact() && !chat()}>
        <Dialog open={drawer()} onOpenChange={event => drawer.set(event.open)}
          accessibilityLabel="导航" backdropStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.42)' }}
          style={{ width: 260, maxWidth: '100%', height: '100%', backgroundColor: colors().surface }}>
          <View style={{ height: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text role="header" accessibilityLevel={2} style={{ fontSize: 16, color: colors().text, fontWeight: '600' }}>导航</Text>
            <Button accessibilityLabel="关闭导航" onPress={() => drawer.set(false)}
              style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 22, color: colors().secondary }}>×</Text>
            </Button>
          </View>
          <NavRail menu={props.route.menu} drawer collapsed={false}
            onNavigate={navigate} style={{ flex: 1, minHeight: 0 }} />
        </Dialog>
      </If>
    </View>
  )
}
