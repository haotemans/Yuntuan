import { signal } from '@preact/signals-core'

const proxies = new WeakMap()

// Track mutations of JSON models (including in-place edits of nested forms).
// Native DOM references, files and request controllers must retain their identity.
export function reactive(value) {
  if (!value || typeof value !== 'object') return value
  if (proxies.has(value)) return proxies.get(value)
  const version = signal(0)
  const notify = () => { version.value = version.peek() + 1 }
  let proxy
  if (value instanceof Set) {
    proxy = new Proxy(value, {
      get(set, key) {
        version.value
        if (['add', 'delete', 'clear'].includes(key)) return (...args) => {
          const before = set.size
          const result = set[key](...args)
          if (set.size !== before) notify()
          return result === set ? proxy : result
        }
        const item = set[key]
        return typeof item === 'function' ? item.bind(set) : item
      },
    })
  } else {
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value
    proxy = new Proxy(value, {
      get(target, key) {
        version.value
        return reactive(target[key])
      },
      ownKeys(target) { version.value; return Reflect.ownKeys(target) },
      set(target, key, item) {
        if (!Object.is(target[key], item)) {
          target[key] = item
          notify()
        }
        return true
      },
      deleteProperty(target, key) {
        if (Object.hasOwn(target, key)) { delete target[key]; notify() }
        return true
      },
    })
  }
  proxies.set(value, proxy)
  proxies.set(proxy, proxy)
  return proxy
}
