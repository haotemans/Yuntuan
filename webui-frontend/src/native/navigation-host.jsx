import { render } from 'preact'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Floating } from '../controls/floating'
import YtIcon from '../components/YtIcon'
import fullMascot from '../assets/mascot.png'
import { THEME_PRESETS } from './palette'
import { activeNavPath, domains } from './routes'
import { createPortal } from 'preact/compat'
import './navigation.css'

// The NSH package already contains a 180 px render of the same application icon.
const mascot = document.querySelector('link[rel="apple-touch-icon"]')?.href || fullMascot

// Preserve native browser anchor actions, keyboard hints and tab order. NSH
// owns the active page, drawer, rail width and session; the host sends intents.
function Hint({ label, placement = 'right', children }) {
  const id = 'nav-hint-' + useId()
  const anchor = useRef(null)
  const timer = useRef()
  const focus = useRef(false)
  const [shown, setShown] = useState(false)
  function close() {
    clearTimeout(timer.current)
    setShown(false)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { if (!label) close() }, [label])
  const visible = !!label && shown
  return <>
    {children({
      ref: anchor,
      'aria-describedby': visible ? id : undefined,
      onPointerEnter(event) {
        if (!label || event.pointerType === 'touch') return
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setShown(true), 160)
      },
      onPointerLeave() { if (!focus.current) close() },
      onFocus(event) {
        focus.current = event.currentTarget.matches(':focus-visible')
        if (focus.current && label) setShown(true)
      },
      onBlur() { focus.current = false; close() },
      onKeyDown(event) { if (event.key === 'Escape') close() },
      onPointerDown: close,
    })}
    {visible && <Floating anchor={anchor} placement={placement} className="n-tooltip">
      <span id={id} role="tooltip">{label}</span>
    </Floating>}
  </>
}

function Brand({ compact, emit }) {
  return <Hint label={!compact && '返回聊天'}>{hint =>
    <button {...hint} type="button" class="yt-brand" aria-label="返回聊天"
      onClick={() => emit('navigate', { url: '/chat' })}>
      <img src={mascot} class="yt-brand-logo" alt="" />
      {compact && <span class="yt-brand-name">云团</span>}
    </button>
  }</Hint>
}

function follow(event, emit, url, expand = false) {
  if (event.button || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return
  event.preventDefault()
  emit('navigate', { url, expand })
}

function NavRail({ menu, url = '', domain = 'overview', drawer, collapsed, emit }) {
  const activePath = activeNavPath(url, menu)
  const selected = domains.find(item => item.id === domain)
  const sections = drawer ? domains.flatMap(item => item.sections) : selected?.sections || []
  const links = <div class="yt-rail-scroll">
    {sections.map(section => (
      <section key={section.label} class="yt-rail-group" aria-label={section.label}>
        <h2 class="yt-rail-group-title">{section.label}</h2>
        <ul class="yt-rail-list">
          {section.items.map(item => (
            <li key={item.key}>
              <a href={item.path} aria-label={item.label} class="yt-rail-item"
                aria-current={item.path === activePath ? 'page' : undefined}
                onClick={event => follow(event, emit, item.path)}>
                <YtIcon name={item.icon} size={17} />
                <span class="yt-rail-label">{item.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </div>
  if (drawer) return <nav class="yt-rail is-drawer" aria-label="主导航">{links}</nav>
  return (
    <nav class={'yt-rail is-dual' + (collapsed ? ' is-collapsed' : '')} aria-label="主导航">
      <div class="yt-icon-rail" role="group" aria-label="功能域">
        <div class="yt-icon-rail-top"><Brand compact={false} emit={emit} /></div>
        <div class="yt-icon-rail-list">
          {domains.map(item => (
            <Hint key={item.id} label={collapsed ? item.label : undefined}>{hint =>
              <a {...hint} href={item.defaultPath} aria-label={item.label}
                class={'yt-domain-btn' + (domain === item.id ? ' is-active' : '')}
                aria-current={domain === item.id ? 'true' : undefined}
                onClick={event => follow(event, emit, item.defaultPath, item.id !== 'chat')}>
                <YtIcon name={item.icon} size={19} />
                <span class="yt-domain-label">{item.label}</span>
              </a>
            }</Hint>
          ))}
        </div>
      </div>
      {!collapsed && <div class="yt-sub-rail">
        <div class="yt-sub-rail-head"><span class="yt-sub-rail-title">{selected?.label}</span></div>
        {links}
      </div>}
    </nav>
  )
}

const commands = domains.flatMap(domain => domain.sections.flatMap(section =>
  section.items.map(item => ({
    ...item,
    channel: section.channel ? section.label : null,
    title: section.channel ? section.label + ' · ' + item.label : item.label,
    group: section.channel ? domain.label : domain.label + ' / ' + section.label,
    search: [domain.label, section.label, item.label, item.path, item.keywords].join(' ').toLowerCase(),
  })),
))

function CommandPalette({ onClose, onSelect, trigger }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const input = useRef(null)
  const panel = useRef(null)
  const list = useRef(null)
  const id = useId()
  const terms = query.trim().toLowerCase().split(/\s+/)
  const results = commands.filter(item => terms.every(term => item.search.includes(term)))

  useLayoutEffect(() => {
    const previous = document.activeElement
    const dialog = panel.current
    dialog.showModal()
    input.current.focus()
    return () => {
      dialog.close()
      const target = previous?.isConnected && previous !== document.body ? previous : trigger.current
      target?.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    list.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, query])

  function handleKeyDown(event) {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const step = event.key === 'ArrowUp' ? -1 : 1
      setIndex(i => results.length ? (i + step + results.length) % results.length : 0)
    } else if (event.key === 'Enter' && results[index]) {
      event.preventDefault()
      onSelect(results[index].path)
    }
  }

  return createPortal(
    <dialog class="yt-cmdk-backdrop" aria-label="快速跳转命令面板" ref={panel}
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div class="yt-cmdk-panel">
        <div class="yt-cmdk-input-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input ref={input} type="text" role="combobox" aria-label="搜索页面、渠道或功能"
            aria-controls={id} aria-expanded="true" aria-autocomplete="list"
            aria-activedescendant={results[index] ? id + '-' + results[index].key : undefined}
            class="yt-cmdk-input" value={query} placeholder="搜索页面、渠道或功能…"
            onKeyDown={handleKeyDown}
            onInput={event => { setQuery(event.currentTarget.value); setIndex(0) }} />
          <button type="button" class="yt-cmdk-kbd" aria-label="关闭命令面板" onClick={onClose}>Esc</button>
        </div>
        <div class="yt-cmdk-list" id={id} ref={list} role="listbox" aria-label="功能入口">
          {results.map((item, i) => (
            <button key={item.key} type="button" role="option" tabIndex={-1} id={id + '-' + item.key}
              aria-selected={i === index} class={'yt-cmdk-item' + (i === index ? ' is-selected' : '')}
              onMouseMove={() => setIndex(i)} onClick={() => onSelect(item.path)}>
              <YtIcon name={item.icon} size={16} />
              <span class="yt-cmdk-title">{item.title}</span>
              <span class="yt-cmdk-group">{item.group}</span>
            </button>
          ))}
        </div>
        {!results.length && <div class="yt-cmdk-empty" role="status">没有匹配的功能入口</div>}
      </div>
    </dialog>, document.body,
  )
}

function Header({ url, compact, expanded, domain = '总览', page, dark, preset = 'cobalt-crimson', connected, mood, emit }) {
  const [popup, setPopup] = useState(null)
  const menu = popup === 'admin'
  const presetMenu = popup === 'preset'
  const admin = useRef(null)
  const presetBtn = useRef(null)
  const commandBtn = useRef(null)
  const presets = useRef(null)
  const active = THEME_PRESETS.find(item => item.id === preset) || THEME_PRESETS[0]
  const channel = commands.find(item => item.path === activeNavPath(url || '', ''))?.channel
  const close = () => setPopup(null)
  const toggle = name => setPopup(open => open === name ? null : name)

  useLayoutEffect(close, [url, compact])
  useLayoutEffect(() => {
    if (presetMenu) presets.current?.querySelector('[aria-checked="true"]')?.focus()
  }, [presetMenu])

  useEffect(() => {
    function onKeyDown(e) {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || (compact && expanded)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (document.querySelector('dialog:modal:not(.yt-cmdk-backdrop)')) return
        e.preventDefault()
        toggle('command')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [compact, expanded])

  function movePreset(event) {
    const options = Array.from(presets.current.querySelectorAll('button'))
    const i = options.indexOf(event.target)
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: options.length - 1 }[event.key]
    if (next == null) return
    event.preventDefault()
    options[(next + options.length) % options.length].focus()
  }

  return (
    <>
      <header class="yt-header">
        <div class="yt-header-left">
          <Hint label={compact ? '打开导航' : expanded ? '收起次级栏' : '展开次级栏'} placement="bottom">{hint =>
            <button {...hint} type="button" class="yt-icon-btn" aria-label="切换导航栏" aria-expanded={expanded}
              onClick={() => emit('toggleMenu', {})}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          }</Hint>
          {compact ? <Brand compact emit={emit} /> : (
            <div class="yt-location">
              {domain !== page && <>
                <span class="yt-location-domain">{domain}</span>
                <span aria-hidden="true" class="yt-location-sep">/</span>
              </>}
              {channel && <>
                <span class="yt-location-domain">{channel}</span>
                <span aria-hidden="true" class="yt-location-sep">/</span>
              </>}
              <span class="yt-location-page">{page}</span>
            </div>
          )}
        </div>
        <div class="yt-header-right">
          <button ref={commandBtn} type="button" class="yt-cmdk-trigger" aria-label="命令面板"
            aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={() => setPopup('command')}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
            </svg>
            {!compact && <><span>快速跳转</span><kbd class="yt-cmdk-kbd">Ctrl+K</kbd></>}
          </button>
          <div class={'yt-status-pill' + (connected ? ' online' : '')}>
            <span class="yt-status-dot" /><span>{connected ? '实时在线' : '重连中'}</span>
          </div>
          {mood && <div class="yt-mood-pill">
            <span class="yt-mood-label">状态</span><span class="yt-mood-val mono">{mood}</span>
          </div>}
          <Hint label={!presetMenu && '主题风格'} placement="bottom">{hint =>
            <button {...hint} ref={element => { presetBtn.current = element; hint.ref.current = element }}
              type="button" class="yt-icon-btn yt-preset-trigger" aria-label="主题风格" aria-haspopup="menu" aria-expanded={presetMenu}
              onClick={() => toggle('preset')}>
              <span class="yt-preset-dot" /><span class="yt-preset-current">{active.name}</span>
            </button>
          }</Hint>
          {presetMenu && <Floating anchor={presetBtn} className="n-popover yt-preset-popover" onDismiss={close}>
            <div ref={presets} class="yt-preset-menu" role="menu" aria-label="选择主题风格" onKeyDown={movePreset}
              onFocusOut={event => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== presetBtn.current) close()
              }}>
              <div class="yt-preset-head">
                <span>主题风格</span>
                <div role="group" aria-label="明暗模式">
                  {['浅色', '深色'].map((label, i) =>
                    <button key={label} type="button" role="menuitem" class="yt-mode-option"
                      aria-disabled={Boolean(i) === dark}
                      onClick={() => { if (Boolean(i) !== dark) emit('toggleTheme', {}) }}>{label}</button>)}
                </div>
              </div>
              {THEME_PRESETS.map(item => (
                <button key={item.id} type="button" role="menuitemradio" aria-label={item.name} data-preset-id={item.id} aria-checked={preset === item.id}
                  class={'yt-preset-option' + (preset === item.id ? ' is-active' : '')}
                  onClick={() => { emit('selectPreset', { preset: item.id }); close(); presetBtn.current?.focus() }}>
                  <span class="yt-preset-ribbon" style={{ background: item.gradient }} />
                  <span class="yt-preset-meta">
                    <span class="yt-preset-name">{item.name}</span>
                    <span class="yt-preset-tag">{item.tagline}</span>
                  </span>
                </button>
              ))}
            </div>
          </Floating>}
          <Hint label={dark ? '切换到浅色主题' : '切换到深色主题'} placement="bottom">{hint =>
            <button {...hint} type="button" class="yt-theme-btn" aria-label="切换主题" onClick={() => emit('toggleTheme', {})}>
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                {dark ? <>
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                </> : <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />}
              </svg>
            </button>
          }</Hint>
          <Hint label={!menu && '管理员菜单'} placement="bottom">{hint =>
            <button {...hint} ref={element => { admin.current = element; hint.ref.current = element }}
              type="button" class="yt-icon-btn" aria-label="管理员菜单" aria-expanded={menu}
              onClick={() => toggle('admin')}>
              <YtIcon name="personality" size={18} />
            </button>
          }</Hint>
          {menu && <Floating anchor={admin} className="n-popover" onDismiss={close}>
            <button type="button" class="yt-logout" autoFocus onClick={() => { close(); emit('logout', {}) }}>退出登录</button>
          </Floating>}
        </div>
      </header>
      {popup === 'command' && <CommandPalette onClose={close} trigger={commandBtn}
        onSelect={url => { close(); emit('navigate', { url }) }} />}
    </>
  )
}

export function registerNavigation(player) {
  for (const Component of [NavRail, Header]) {
    const name = Component === NavRail ? 'yuntuan.NavRail' : 'yuntuan.Header'
    player.registerComponent(name, ctx => {
      const element = document.createElement('div')
      element.className = 'yt-nav-host'
      const props = { emit: (event, data) => ctx.emit(event, data) }
      return {
        element,
        setProp(key, value) {
          props[key] = value
          render(<Component {...props} />, element)
        },
        destroy() { render(null, element) },
      }
    })
  }
}
