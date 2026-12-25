import { render } from 'preact'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { Floating } from '../controls/floating'
import YtIcon from '../components/YtIcon'
import mascot from '../assets/mascot.png'
import { groups } from './routes'
import './navigation.css'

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

function Brand({ collapsed, emit }) {
  return <Hint label={collapsed && '返回聊天'}>{hint =>
    <button {...hint} type="button" class="yt-brand" aria-label="返回聊天"
      onClick={() => emit('navigate', { url: '/chat' })}>
      <img src={mascot} class="yt-brand-logo" alt="" />
      {!collapsed && <span class="yt-brand-name">云团</span>}
    </button>
  }</Hint>
}

function NavRail({ menu, drawer, collapsed, emit }) {
  return (
    <nav class={'yt-rail ' + (drawer ? 'is-drawer' : 'is-rail') + (collapsed ? ' is-collapsed' : '')} aria-label="主导航">
      {!drawer && <div class="yt-rail-top"><Brand collapsed={collapsed} emit={emit} /></div>}
      <div class="yt-rail-scroll">
        {groups.map(group => (
          <section key={group.label} class="yt-rail-group" aria-label={group.label}>
            <h2 class="yt-rail-group-title">{group.label}</h2>
            <ul class="yt-rail-list">
              {group.items.map(item => (
                <li key={item.name}>
                  <Hint label={collapsed && item.label}>{hint =>
                    <a {...hint} href={item.path} aria-label={item.label} class="yt-rail-item"
                      aria-current={menu === item.name ? 'page' : undefined}
                      onClick={event => {
                        if (event.button || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return
                        event.preventDefault()
                        emit('navigate', { url: item.path })
                      }}>
                      <YtIcon name={item.icon} size={18} />
                      <span class="yt-rail-label">{item.label}</span>
                    </a>
                  }</Hint>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  )
}

function Header({ compact, expanded, page, dark, connected, mood, emit }) {
  const [menu, setMenu] = useState(false)
  const admin = useRef(null)
  return (
    <header class="yt-header">
      <div class="yt-header-left">
        <Hint label={compact ? '打开导航' : expanded ? '收起导航' : '展开导航'} placement="bottom">{hint =>
          <button {...hint} type="button" class="yt-icon-btn" aria-label="切换导航栏" aria-expanded={expanded}
            onClick={() => emit('toggleMenu', {})}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        }</Hint>
        {compact ? <Brand emit={emit} /> : <div class="yt-location">
          <span>云团工作空间</span><span aria-hidden="true">/</span><span>{page}</span>
        </div>}
      </div>
      <div class="yt-header-right">
        <div class={'yt-status-pill' + (connected ? ' online' : '')}>
          <span class="yt-status-dot" /><span>{connected ? '实时在线' : '重连中'}</span>
        </div>
        {mood && <div class="yt-mood-pill">
          <span class="yt-mood-label">状态</span><span class="yt-mood-val mono">{mood}</span>
        </div>}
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
            onClick={() => setMenu(!menu)}>
            <YtIcon name="personality" size={18} />
          </button>
        }</Hint>
        {menu && <Floating anchor={admin} className="n-popover" onDismiss={() => setMenu(false)}>
          <button type="button" class="yt-logout" autoFocus onClick={() => emit('logout', {})}>退出登录</button>
        </Floating>}
      </div>
    </header>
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
