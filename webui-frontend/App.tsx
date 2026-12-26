import { computed, effect, host, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { Head } from 'nsh/web'
import Login from './src/native/Login'
import Workspace, { type AppState } from './src/native/Workspace'
import { resolveRoute } from './src/native/routes'

function App() {
  const state = signal<AppState | null>(null)
  const error = signal(false)

  // The browser owns session storage and history. Only the authenticated
  // flag crosses the bridge. No bearer token is passed to a screen.
  host.on('app.state', value => state.set(value as AppState))
  host.call('app.state').then(value => {
    // History or a session change may have arrived before the initial read.
    if (!state()) state.set(value as AppState)
  }).catch(() => error.set(true))

  const route = computed(() => {
    const current = state()
    if (!current) return
    const requested = resolveRoute(current.url)
    if (!current.authenticated) return resolveRoute('/login')
    if (!requested || requested.name === 'login') return resolveRoute('/chat')
    return requested
  })
  effect(() => {
    const current = state()
    const screen = route()
    if (current && screen && screen !== resolveRoute(current.url)) {
      host.post('app.replace', { url: screen.path })
    }
  })

  return (
    <View style={{ flex: 1 }}>
      <If when={route()} else={<Text>{error() ? '无法读取登录状态，请刷新页面。' : ''}</Text>}>
        {screen => (
          <View style={{ flex: 1 }}>
            <Head title={screen().label + ' · 云团'} lang="zh-CN" />
            <If when={screen().name === 'login'} else={<Workspace state={state()!} route={screen()} />}>
              <Login brandIcon={state()!.brandIcon} preset={state()!.preset} dark={state()!.dark} onLogin={value => state.set(value)} />
            </If>
          </View>
        )}
      </If>
    </View>
  )
}

mount(() => <Window id="main"><App /></Window>)
