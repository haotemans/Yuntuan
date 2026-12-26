import { signal } from '@preact/signals-core'
import { resolveRoute, routes } from '../native/routes'

function readLocation() {
  // Canonicalize old person links before mounting a screen or fetching its data.
  const query = Object.fromEntries(new URLSearchParams(location.search))
  if (location.pathname.replace(/\/$/, '') === '/relations' && query.person) {
    const channel = query.person.startsWith('qq-official_') ? 'qq_official' : 'onebot'
    history.replaceState(history.state, '', '/relations/' + channel + location.search + location.hash)
  }
  const url = location.pathname + location.search
  const screen = resolveRoute(url)
  return { url, name: screen?.name }
}

export const currentRoute = signal(readLocation())
window.addEventListener('popstate', () => { currentRoute.value = readLocation() })

export function href(to) {
  if (typeof to === 'string') return to
  const route = to.name && routes.find(item => item.name === to.name)
  const path = route ? route.path.replace(/:(\w+)/g, (_, key) => encodeURIComponent(to.params[key])) : to.path || location.pathname
  const query = new URLSearchParams(to.query).toString()
  return path + (query ? '?' + query : '')
}

function navigate(to, replace = false) {
  const path = href(to)
  if (!path.startsWith('/') || new URL(path, location.href).origin !== location.origin) throw Error('无效的面板路径')
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  currentRoute.value = readLocation()
}

const router = { currentRoute, push: to => navigate(to), replace: to => navigate(to, true) }
export default router
