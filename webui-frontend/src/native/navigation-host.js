import { ICONS } from '../components/icons'
import { THEME_PRESETS } from './palette'
import { brandIcon } from '../brand'
import './navigation.css'

const glyphs = {
  ...ICONS,
  menu: ['M4 6h16M4 12h16M4 18h16'],
  search: ['M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0M20 20l-3.5-3.5'],
  sun: ['M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42'],
  moon: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
}

function node(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text) el.textContent = text
  return el
}

function icon(name) {
  if (name === 'brand') {
    const image = node('img', 'yt-brand-logo')
    image.alt = ''
    image.src = brandIcon
    return image
  }
  if (name === 'theme') return node('span', 'yt-preset-dot')
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of glyphs[name] || glyphs.spark) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function navigationIcon() {
  const element = node('div', 'yt-nav-icon')
  element.setAttribute('aria-hidden', 'true')
  return {
    element,
    setProp(key, value) {
      if (key === 'name') element.replaceChildren(icon(value))
      if (key === 'color') element.style.color = value
    },
    destroy() {},
  }
}

function button(label, className, onClick) {
  const el = node('button', className, label)
  el.type = 'button'
  el.onclick = onClick
  return el
}

// Native dialog focus trapping, composition events and aria-activedescendant
// belong to the browser. NSH sends only the current filtered command list.
function commands(send) {
  const previous = document.activeElement
  const dialog = node('dialog', 'yt-cmdk-backdrop')
  dialog.setAttribute('aria-label', '快速跳转命令面板')
  const panel = node('div', 'yt-cmdk-panel')
  const bar = node('div', 'yt-cmdk-input-wrap')
  const list = node('div', 'yt-cmdk-list')
  list.id = 'yt-command-results'
  list.role = 'listbox'
  list.setAttribute('aria-label', '功能入口')
  const input = node('input', 'yt-cmdk-input')
  input.role = 'combobox'
  input.placeholder = '搜索页面、渠道或功能…'
  input.setAttribute('aria-label', '搜索页面、渠道或功能')
  input.setAttribute('aria-controls', list.id)
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-autocomplete', 'list')
  const close = button('Esc', 'yt-cmdk-kbd', () => send('close'))
  close.setAttribute('aria-label', '关闭命令面板')
  const empty = node('div', 'yt-cmdk-empty', '没有匹配的功能入口')
  empty.role = 'status'
  bar.append(icon('search'), input, close)
  panel.append(bar, list, empty)
  dialog.append(panel)
  let index = -1
  let active
  function highlight(i, scroll) {
    if (active) {
      active.classList.remove('is-selected')
      active.setAttribute('aria-selected', 'false')
    }
    index = i
    active = list.children[i]
    if (!active) return input.removeAttribute('aria-activedescendant')
    active.classList.add('is-selected')
    active.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', active.id)
    if (scroll) active.scrollIntoView({ block: 'nearest' })
  }
  let pendingEnter = false
  let rendered
  function update({ results }) {
    if (!results || results.query !== input.value || rendered === results.query) return
    rendered = results.query
    const items = results.items
    list.replaceChildren(...items.map((item, i) => {
      const row = button('', 'yt-cmdk-item', () => send('open', item.key))
      row.role = 'option'
      row.id = list.id + '-' + item.key
      row.tabIndex = -1
      row.setAttribute('aria-selected', 'false')
      row.onmousemove = () => { if (i !== index) highlight(i, false) }
      row.append(icon(item.icon), node('span', 'yt-cmdk-title', item.title), node('span', 'yt-cmdk-group', item.group))
      return row
    }))
    empty.hidden = !!items.length
    highlight(0, true)
    if (pendingEnter && active) active.click()
    pendingEnter = false
  }
  input.oninput = () => {
    pendingEnter = false
    send('query', input.value)
  }
  input.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return
    const size = list.children.length
    if (event.key === 'Enter') {
      event.preventDefault()
      if (rendered !== input.value) pendingEnter = true
      else active?.click()
    } else if (size && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      highlight((index + (event.key === 'ArrowDown' ? 1 : -1) + size) % size, true)
    }
  }
  dialog.oncancel = event => { event.preventDefault(); send('close') }
  dialog.onclick = event => { if (event.target === dialog) send('close') }
  document.body.append(dialog)
  dialog.showModal()
  input.focus()
  return {
    update,
    destroy() {
      dialog.close()
      dialog.remove()
      const target = previous?.isConnected && previous !== document.body ? previous : trigger('命令面板')
      target?.focus({ preventScroll: true })
    },
  }
}

function trigger(label) {
  return document.querySelector('[aria-label="工作区顶栏"] [aria-label="' + label + '"]')
}

function position(el, anchor, right = false) {
  const box = anchor.getBoundingClientRect()
  const x = right ? box.right + 8 : box.right - el.offsetWidth
  const y = right ? box.top + (box.height - el.offsetHeight) / 2 : box.bottom + 8
  el.style.left = Math.max(6, Math.min(x, innerWidth - el.offsetWidth - 6)) + 'px'
  el.style.top = Math.max(6, Math.min(y, innerHeight - el.offsetHeight - 6)) + 'px'
}

function menu(type, send) {
  const theme = type === 'preset'
  const anchor = trigger(theme ? '主题风格' : '管理员菜单')
  if (!anchor) return
  const controller = new AbortController()
  const { signal } = controller
  const panel = node('div', 'yt-nav-popover')
  const choices = []
  const modes = []
  function restore() { anchor.focus({ preventScroll: true }) }
  if (theme) {
    const menu = node('div', 'yt-preset-menu')
    menu.role = 'menu'
    menu.setAttribute('aria-label', '选择主题风格')
    const head = node('div', 'yt-preset-head')
    const row = node('div')
    row.role = 'group'
    row.setAttribute('aria-label', '明暗模式')
    for (const mode of ['light', 'dark']) {
      const b = button(mode === 'dark' ? '深色' : '浅色', 'yt-mode-option', () => send('mode', mode))
      b.role = 'menuitem'
      modes.push(b)
      row.append(b)
    }
    head.append('主题风格', row)
    menu.append(head)
    for (const item of THEME_PRESETS) {
      const b = button('', 'yt-preset-option', () => { send('preset', item.id); restore() })
      b.role = 'menuitemradio'
      b.dataset.presetId = item.id
      b.setAttribute('aria-label', item.name)
      const ribbon = node('span', 'yt-preset-ribbon')
      ribbon.style.background = item.gradient
      const info = node('span', 'yt-preset-meta')
      info.append(node('span', 'yt-preset-name', item.name), node('span', 'yt-preset-tag', item.tagline))
      b.append(ribbon, info)
      choices.push(b)
      menu.append(b)
    }
    panel.append(menu)
  } else panel.append(button('退出登录', 'yt-logout', () => send('logout')))
  document.body.append(panel)
  position(panel, anchor)
  window.addEventListener('resize', () => position(panel, anchor), { signal })
  document.addEventListener('pointerdown', e => {
    if (!panel.contains(e.target) && !anchor.contains(e.target)) send('close')
  }, { signal, capture: true })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      send('close')
      restore()
      return
    }
    if (!theme || !panel.contains(e.target)) return
    const options = [...modes, ...choices]
    const i = options.indexOf(e.target)
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: options.length - 1 }[e.key]
    if (next == null) return
    e.preventDefault()
    options[(next + options.length) % options.length].focus()
  }, { signal })
  panel.addEventListener('focusout', e => {
    if (e.relatedTarget && !panel.contains(e.relatedTarget) && !anchor.contains(e.relatedTarget)) send('close')
  })
  let initial = true
  return {
    update({ dark, preset }) {
      modes.forEach((b, i) => b.setAttribute('aria-disabled', String(Boolean(i) === dark)))
      for (const b of choices) {
        const checked = b.dataset.presetId === preset
        b.classList.toggle('is-active', checked)
        b.setAttribute('aria-checked', String(checked))
      }
      if (initial) {
        initial = false
        panel.querySelector('[aria-checked="true"],.yt-logout')?.focus()
      }
    },
    destroy() {
      controller.abort()
      panel.remove()
    },
  }
}

function overlays(ctx) {
  const element = node('div')
  const props = Object.create(null)
  const controller = new AbortController()
  const { signal } = controller
  const send = (action, value = '') => ctx.emit('intent', { action, value })
  const hint = node('div', 'yt-nav-hint')
  hint.role = 'tooltip'
  hint.id = 'yt-navigation-hint'
  let timer, source, surface, popup, pending = false

  function clear() {
    clearTimeout(timer)
    source?.removeAttribute('aria-describedby')
    source = undefined
    hint.remove()
  }
  function target(event) {
    return event.target.closest?.('a, button, [role="button"]')
  }
  function show(event, keyboard) {
    if (event.pointerType === 'touch' || props.popup) return
    const anchor = target(event)
    if (!anchor || anchor === source || (keyboard && !anchor.matches(':focus-visible'))) return
    const domain = anchor.closest('[aria-label="功能域"]')
    const label = anchor.getAttribute('aria-label')
    let text
    if (domain && (label === '返回聊天' || !props.expanded)) text = label
    if (anchor.closest('[aria-label="工作区顶栏"]')) {
      text = {
        切换导航栏: props.compact ? '打开导航' : props.expanded ? '收起次级栏' : '展开次级栏',
        主题风格: '主题风格',
        切换主题: props.dark ? '切换到浅色主题' : '切换到深色主题',
        管理员菜单: '管理员菜单',
      }[label]
    }
    if (!text) return
    clear()
    source = anchor
    const reveal = () => {
      if (!anchor.isConnected) return clear()
      hint.textContent = text
      document.body.append(hint)
      position(hint, anchor, !!domain)
      anchor.setAttribute('aria-describedby', hint.id)
    }
    if (keyboard) reveal()
    else timer = setTimeout(reveal, 160)
  }
  document.addEventListener('pointerover', event => show(event, false), { signal })
  document.addEventListener('pointerout', event => {
    if (source && target(event) === source && !source.contains(event.relatedTarget) && !source.matches(':focus-visible')) clear()
  }, { signal })
  document.addEventListener('focusin', event => show(event, true), { signal })
  document.addEventListener('focusout', clear, { signal })
  document.addEventListener('pointerdown', clear, { signal, capture: true })
  window.addEventListener('resize', clear, { signal })
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') clear()
    if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || (props.compact && props.expanded)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog:modal:not(.yt-cmdk-backdrop)')) {
      e.preventDefault()
      send('shortcut')
    }
  }, { signal })

  function sync() {
    pending = false
    if (signal.aborted) return
    if (popup !== props.popup) {
      clear()
      surface?.destroy()
      popup = props.popup
      surface = popup === 'command' ? commands(send) : popup ? menu(popup, send) : undefined
    }
    surface?.update(props)
    trigger('命令面板')?.setAttribute('aria-keyshortcuts', 'Control+K Meta+K')
    trigger('命令面板')?.setAttribute('aria-haspopup', 'dialog')
    trigger('主题风格')?.setAttribute('aria-haspopup', 'menu')
  }
  return {
    element,
    setProp(key, value) {
      props[key] = value
      if (pending) return
      pending = true
      queueMicrotask(sync)
    },
    destroy() {
      controller.abort()
      clear()
      surface?.destroy()
    },
  }
}

export function registerNavigation(player) {
  player.registerComponent('yuntuan.ProviderMark', () => {
    const element = node('img', 'yt-provider-mark')
    element.alt = ''
    return { element, setProp(key, value) { if (key === 'src' && value) element.src = value }, destroy() {} }
  })
  player.registerComponent('yuntuan.SettingRange', ctx => {
    const element = node('input', 'yt-setting-range')
    element.type = 'range'
    element.oninput = () => ctx.emit('slide', { value: element.valueAsNumber })
    return {
      element,
      setProp(key, value) {
        if (key !== 'setting' || !value) return
        element.setAttribute('aria-label', value.label)
        element.min = value.min
        element.max = value.max
        element.step = value.step
        element.value = value.value
        element.disabled = value.disabled
      },
      destroy() { element.oninput = null },
    }
  })
  player.registerComponent('yuntuan.NavigationIcon', navigationIcon)
  player.registerComponent('yuntuan.NavigationOverlays', overlays)
}
