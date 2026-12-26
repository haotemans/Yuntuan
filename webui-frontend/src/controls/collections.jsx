import { Fragment, screen, toChildArray, uniqueId } from '../screen'
import { classes } from './shared'

export function NTab(props) { return props.children }

function tabItems(children) {
  return toChildArray(children).flatMap(node => {
    if (node.type === Fragment) return tabItems(node.props.children)
    return node.type === NTab ? [node] : []
  })
}

export const NTabs = screen(function NTabs(props) {
  const id = uniqueId()
  return () => {
    const tabs = tabItems(props.children)
    const current = tabs.find(tab => tab.props.name === props.value)
    function select(tab) {
      if (!props.disabled && current !== tab) props.onUpdateValue?.(tab.props.name)
    }
    function navigate(event, index) {
      const next = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key]
      if (next == null) return
      event.preventDefault()
      event.currentTarget.parentElement.children[next].focus()
      select(tabs[next])
    }
    return (
      <div class={classes('n-tabs', props)} data-size={props.size}>
        <div class="n-tabs-nav" role="tablist" aria-label={props['aria-label']}>
          {tabs.map((tab, i) => (
            <button key={tab.props.name} type="button" role="tab" disabled={props.disabled}
              id={id + '-' + tab.props.name} tabIndex={!current || tab === current ? 0 : -1} aria-selected={tab === current}
              onKeyDown={event => navigate(event, i)} onClick={() => select(tab)}>
              {tab.props.tab ?? tab.props.children}
            </button>
          ))}
        </div>
      </div>
    )
  }
})

export function NPagination(props) {
  const { page, pageSize, itemCount, disabled, onUpdatePage, pageSlot = 7 } = props
  const pages = Math.max(1, Math.ceil(itemCount / pageSize))
  const count = Math.min(pageSlot, pages)
  const first = Math.max(1, Math.min(pages - count + 1, page - Math.floor(count / 2)))
  return (
    <nav class={classes('n-pagination', props)} aria-label="分页">
      <button type="button" aria-label="上一页" disabled={disabled || page <= 1} onClick={() => onUpdatePage(page - 1)}>‹</button>
      {first > 1 && <button type="button" aria-label="第一页" disabled={disabled} onClick={() => onUpdatePage(1)}>«</button>}
      {Array.from({ length: count }, (_, i) => first + i).map(n =>
        <button type="button" key={n} class="n-pagination-item" aria-current={page === n ? 'page' : undefined}
          disabled={disabled} onClick={() => { if (n !== page) onUpdatePage(n) }}>{n}</button>)}
      {first + count <= pages && <button type="button" aria-label="最后一页" disabled={disabled} onClick={() => onUpdatePage(pages)}>»</button>}
      <button type="button" aria-label="下一页" disabled={disabled || page >= pages} onClick={() => onUpdatePage(page + 1)}>›</button>
    </nav>
  )
}

export function NCollapse(props) {
  return <div class={classes('n-collapse', props)}>{props.children}</div>
}

export function NCollapseItem(props) {
  const { title, children } = props
  return <details class="n-collapse-item"><summary>{title}</summary>{children}</details>
}
