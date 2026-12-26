// Per-instance state and cleanup for Native Shell's browser components.
import { signal, computed as derive, effect, batch, untracked } from '@preact/signals-core'

import { reactive } from './model'
export { reactive }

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

// Each custom NSH editor owns its element subtree, effects and event handlers.
// JSX describes the HTML controls for the current pass. Keep live DOM nodes,
// rather than storing a second copy of the previous JSX tree.
export function Fragment(props) { return props.children }
let nextId = 0
export const uniqueId = () => 'yt-field-' + ++nextId
export const toChildArray = value => (Array.isArray(value) ? value.flat(Infinity) : [value])
  .filter(child => child != null && typeof child !== 'boolean')

class Template {
  constructor(type, props, key) {
    this.type = type
    this.props = props
    this.key = key
  }
}

export function jsx(type, props, key) {
  return new Template(type, props, key ?? props.key)
}
export { h as createElement, jsx as jsxs, jsx as jsxDEV }
export function h(type, attrs, ...children) {
  const props = { ...attrs }
  if (children.length) props.children = children.length === 1 ? children[0] : children
  return jsx(type, props)
}

export function screen(setup, defaults = {}) {
  return Object.assign(props => jsx(setup, props), { setup, defaults })
}

let contexts
export function createContext(fallback) {
  const Provider = Object.assign(props => props.children, { providesContext: true })
  return { Provider, fallback }
}
export function useContext(context) {
  const value = contexts?.get(context.Provider)
  return value ? value.value : context.fallback
}

const svgNS = 'http://www.w3.org/2000/svg'
const unitless = /^(?:opacity|zIndex|lineHeight|fontWeight|order|flex|flexGrow|flexShrink|gridColumn|gridRow|aspectRatio|strokeWidth|scale)$/
function style(node, value, previous) {
  if (!value || typeof value === 'string') {
    node.style.cssText = value || ''
    return
  }
  if (typeof previous === 'string') node.style.cssText = ''
  else for (const key in previous) {
    if (!(key in value)) {
      if (key.includes('-')) node.style.removeProperty(key)
      else node.style[key] = ''
    }
  }
  for (const [key, v] of Object.entries(value)) {
    if (previous?.[key] === v) continue
    if (key.includes('-')) node.style.setProperty(key, v ?? '')
    else node.style[key] = typeof v === 'number' && v && !unitless.test(key) ? v + 'px' : v ?? ''
  }
}

function attribute(node, key, value, previous) {
  if (key === 'children' || key === 'key' || key === 'ref') return
  if (key === 'value' || key === 'checked' || key === 'indeterminate') {
    const next = key === 'value' ? String(value ?? '') : !!value
    if (node[key] !== next) node[key] = next
    return
  }
  if (value === previous) return
  if (key === 'style') return style(node, value, previous)
  if (/^on[A-Z]/.test(key)) {
    const event = key.slice(2).toLowerCase()
    if (previous) node.removeEventListener(event, previous)
    if (value) node.addEventListener(event, value)
    return
  }
  if (key === 'className') key = 'class'
  if (key === 'htmlFor') key = 'for'
  if (value == null || (value === false && !key.startsWith('aria-') && !key.startsWith('data-'))) node.removeAttribute(key)
  else node.setAttribute(key, String(value))
}

function updateElement(part, props) {
  const { node, attrs } = part
  for (const key in attrs) {
    if (!(key in props)) attribute(node, key, undefined, attrs[key])
  }
  for (const key in props) attribute(node, key, props[key], attrs[key])
  if (props.ref && props.ref !== attrs.ref) untracked(() => props.ref(node))
  const { children, ...next } = props
  part.attrs = next
  if (children != null || part.children.length) reconcile(part, children)
}

// Nonempty components use their live child nodes as range boundaries.
// Only empty components need an anchor for a later asynchronous insertion.
function first(part) {
  return part.container && part.children.length ? first(part.children[0]) : part.node
}
function last(part) {
  return part.container && part.children.length ? last(part.children.at(-1)) : part.node
}
function release(part) {
  part.stop?.()
  if (part.dispose) for (const fn of part.dispose) fn()
  if (part.children) for (const child of part.children) release(child)
  part.attrs?.ref?.(null)
  part.node?.remove()
}

function mountControl(part, input) {
  const { type } = part
  const outer = scope
  const inherited = contexts
  const props = reactive({ ...type.defaults, ...input })
  scope = part
  part.mount = []
  part.dispose = []
  part.props = props
  try {
    const emit = (name, ...args) => props['on' + name[0].toUpperCase() + name.slice(1)]?.(...args)
    const draw = untracked(() => type.setup(props, emit))
    const local = contexts
    part.stop = effect(() => {
      const before = contexts
      contexts = local
      try { reconcile(part, draw()) }
      finally { contexts = before }
    })
    untracked(() => { for (const fn of part.mount) fn() })
    part.mount = undefined
  } finally {
    scope = outer
    contexts = inherited
  }
}

function updatePart(part, child) {
  if (!(child instanceof Template)) {
    if (part.node.data !== String(child)) part.node.data = String(child)
    return
  }
  const { type, props } = child
  if (typeof type === 'string') updateElement(part, props)
  else if (type === Fragment) reconcile(part, props.children)
  else if (type.providesContext) {
    // A provider's value is its only dependency. Reuse its signal without
    // allocating another model proxy, render effect and teardown scope.
    const inherited = contexts
    if (!part.context) part.context = new Map(inherited).set(type, signal(props.value))
    else part.context.get(type).value = props.value
    contexts = part.context
    try { reconcile(part, props.children) }
    finally { contexts = inherited }
  } else if (!type.setup) reconcile(part, type(props))
  else if (!part.props) mountControl(part, props)
  else untracked(() => batch(() => {
    for (const key of Object.keys(part.props)) {
      if (!(key in props) && !(key in type.defaults)) delete part.props[key]
    }
    Object.assign(part.props, { ...type.defaults, ...props })
  }))
}

function reconcile(parent, output) {
  const container = parent.container || parent.node
  const end = parent.container ? last(parent)?.nextSibling ?? null : null
  const old = parent.children
  let keyed
  for (const part of old) {
    if (part.key != null) (keyed ??= new Map()).set(part.key, part)
  }
  let cursor = old.length ? first(old[0]) : parent.container ? parent.node || parent.before : null
  const next = []
  // A conditional label or validation message must not replace the input
  // that follows it. Count empty JSX slots without creating placeholder nodes.
  const items = Array.isArray(output) ? output.flat(Infinity) : [output]
  let index = 0
  for (let slot = 0; slot < items.length; slot++) {
    const child = items[slot]
    if (child == null || typeof child === 'boolean') continue
    const { type, key } = child instanceof Template ? child : { type: null }
    while (index < old.length && (old[index].key != null || old[index].slot < slot)) index++
    let part = key == null ? old[index] : keyed?.get(key)
    if (!part || part.type !== type || part.key !== key || (key == null && part.slot !== slot) || part.reused) {
      const group = type && typeof type !== 'string'
      const node = !type ? document.createTextNode('') : group ? null :
        type === 'svg' || container.namespaceURI === svgNS
          ? document.createElementNS(svgNS, type) : document.createElement(type)
      part = { node, key, type, slot }
      if (group) {
        part.container = container
        part.before = cursor
      }
      if (type) part.children = []
      if (typeof type === 'string') part.attrs = {}
      if (node) container.insertBefore(node, cursor)
    } else {
      part.reused = true
      let start = first(part)
      const tail = last(part)
      if (start === cursor) cursor = tail.nextSibling
      else {
        while (start !== tail) {
          const after = start.nextSibling
          container.insertBefore(start, cursor)
          start = after
        }
        container.insertBefore(tail, cursor)
      }
    }
    updatePart(part, child)
    next.push(part)
  }
  for (const part of old) {
    if (part.reused) part.reused = false
    else untracked(() => release(part))
  }
  if (parent.container) {
    if (next.length && parent.node) {
      parent.node.remove()
      parent.node = null
    } else if (!next.length && !parent.node) {
      parent.node = document.createComment('')
      container.insertBefore(parent.node, parent.before || end)
    }
    parent.before = null
  }
  parent.children = next
}

export function mountEditor(element, Editor, props) {
  const root = { node: element, children: [] }
  const stop = effect(() => reconcile(root, jsx(Editor, props)))
  return () => {
    stop()
    for (const part of root.children) release(part)
  }
}

export function classes(...items) {
  return items.flatMap(item => {
    if (!item) return []
    if (Array.isArray(item)) return classes(...item)
    return typeof item === 'string' ? item : Object.keys(item).filter(key => item[key])
  }).join(' ')
}
