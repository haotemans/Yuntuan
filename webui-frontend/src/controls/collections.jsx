import { Fragment, ref, screen, toChildArray, uniqueId } from '../screen'
import { classes } from './shared'

export function NTab(props) { return props.children }
export function NTabPane(props) { return props.children }

function tabItems(children) {
  return toChildArray(children).flatMap(node => {
    if (node.type === Fragment) return tabItems(node.props.children)
    return node.type === NTab || node.type === NTabPane ? [node] : []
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
              aria-controls={tab.type === NTabPane && tab === current ? id : undefined}
              onKeyDown={event => navigate(event, i)} onClick={() => select(tab)}>
              {tab.props.tab ?? tab.props.children}
            </button>
          ))}
        </div>
        {current?.type === NTabPane &&
          <div role="tabpanel" id={id} aria-labelledby={id + '-' + current.props.name} key={current.props.name}>
            {current.props.children}
          </div>}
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

export const NDataTable = screen(function NDataTable(props) {
  const requested = ref(1)
  return () => {
    const { columns, data, pagination } = props
    const size = pagination?.pageSize || data.length || 1
    const page = Math.min(requested.value, Math.max(1, Math.ceil(data.length / size)))
    return (
      <>
        <div class="n-table-scroll">
          <table class="n-data-table">
            <thead>
              <tr>{columns.map(column => <th key={column.key} style={{ width: column.width }}>{column.title}</th>)}</tr>
            </thead>
            <tbody>
              {data.slice((page - 1) * size, page * size).map(row =>
                <tr key={row.name}>{columns.map(column =>
                  <td key={column.key}>{column.render ? column.render(row) : row[column.key]}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        {size < data.length && <NPagination itemCount={data.length} pageSize={size} page={page} onUpdatePage={next => { requested.value = next }} />}
      </>
    )
  }
})

export function NTimeline({ children }) {
  return <ol class="n-timeline">{children}</ol>
}

export function NTimelineItem({ time, title, content }) {
  return (
    <li class="n-timeline-item">
      <strong>{title}</strong>
      <div class="n-timeline-item-content__content">{content}</div>
      <time>{time}</time>
    </li>
  )
}

export function NCollapse(props) {
  return <div class={classes('n-collapse', props)}>{props.children}</div>
}

export function NCollapseItem(props) {
  const { title, children } = props
  return <details class="n-collapse-item"><summary>{title}</summary>{children}</details>
}

export function NCollapseTransition({ show, children }) {
  return show ? <div class="n-collapse-transition">{children}</div> : null
}
