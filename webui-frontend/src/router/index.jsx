import { signal } from '@preact/signals'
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
  const params = {}
  const parts = location.pathname.split('/')
  screen?.path.split('/').forEach((part, i) => {
    if (part.startsWith(':')) {
      try { params[part.slice(1)] = decodeURIComponent(parts[i]) } catch { /* invalid escape */ }
    }
  })
  return { url, name: screen?.name, params, query }
}

export const currentRoute = signal(readLocation())
window.addEventListener('popstate', () => { currentRoute.value = readLocation() })

function href(to) {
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
export const useRouter = () => router
export function useRoute() {
  return {
    get name() { return currentRoute.value.name },
    get params() { return currentRoute.value.params },
    get query() { return currentRoute.value.query },
  }
}

export function RouterLink({ to, ...props }) {
  return <a {...props} href={href(to)} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }} />
}
