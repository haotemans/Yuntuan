// Per-instance state and cleanup for Native Shell's browser components.
import { signal, computed as derive, effect, batch, untracked } from '@preact/signals'
import { useMemo, useLayoutEffect } from 'preact/hooks'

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

/** @template T @param {T} initial @returns {{value:T}} */
export function ref(initial) {
  const state = signal(reactive(initial))
  return {
    get value() { return state.value },
    set value(next) { state.value = reactive(next) },
  }
}

export function computed(source) {
  if (typeof source === 'function') return derive(source)
  const result = derive(source.get)
  return { get value() { return result.value }, set value(next) { source.set(next) } }
}

let scope
export function onMounted(fn) { scope.mount.push(fn) }
export function onUnmounted(fn) { scope.dispose.push(fn) }
export const onBeforeUnmount = onUnmounted
export function nextTick(fn) { return Promise.resolve().then(() => {}).then(fn) }

export function watch(source, fn, options = {}) {
  let cleanup, previous
  const read = item => typeof item === 'function' ? item() : item.value
  const stop = effect(() => {
    const values = Array.isArray(source) ? source.map(read) : [read(source)]
    if (options.deep) JSON.stringify(values)
    const old = previous
    previous = values
    if (!old && !options.immediate) return
    if (old && !options.deep && values.every((v, i) => Object.is(v, old[i]))) return
    untracked(() => {
      cleanup?.()
      cleanup = undefined
      const unpack = args => Array.isArray(source) ? args : args?.[0]
      fn(unpack(values), unpack(old), dispose => { cleanup = dispose })
    })
  })
  onUnmounted(() => { stop(); cleanup?.() })
}

export function screen(setup, defaults = {}) {
  function BrowserView(input) {
    const state = useMemo(() => {
      const props = reactive({ ...defaults, ...input })
      const lifecycle = { mount: [], dispose: [], props }
      const outer = scope
      scope = lifecycle
      try {
        const emit = (name, ...args) => props['on' + name[0].toUpperCase() + name.slice(1)]?.(...args)
        lifecycle.draw = untracked(() => setup(props, emit))
      } finally {
        scope = outer
      }
      return lifecycle
    }, [])
    useLayoutEffect(() => {
      batch(() => {
        for (const key of Object.keys(state.props)) {
          if (!(key in input) && !(key in defaults)) delete state.props[key]
        }
        Object.assign(state.props, { ...defaults, ...input })
      })
    }, [input])
    useLayoutEffect(() => {
      state.mount.forEach(fn => fn())
      return () => state.dispose.forEach(fn => fn())
    }, [])
    return state.draw()
  }
  BrowserView.displayName = setup.name
  return BrowserView
}

export function classes(...items) {
  return items.flatMap(item => {
    if (!item) return []
    if (Array.isArray(item)) return classes(...item)
    return typeof item === 'string' ? item : Object.keys(item).filter(key => item[key])
  }).join(' ')
}
