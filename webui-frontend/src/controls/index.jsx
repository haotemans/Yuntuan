import { ref, screen } from '../screen'
import { classes, styleOf, tone } from './shared'
import './controls.css'

export { NButton, NForm, NFormItem, NInput, NInputNumber, NTimePicker, NSwitch, NCheckbox, NRadioGroup, NRadioButton } from './fields'
export { NSelect } from './select'
export { NPopconfirm } from './floating'
export { NImage, NModal, NDrawer, NDrawerContent } from './dialogs'
export { NTimeline, NTimelineItem, NPagination, NDataTable, NCollapse, NCollapseItem, NCollapseTransition, NTabs, NTab, NTabPane } from './collections'

export function NCard(props) {
  const { children, slots, title } = props
  const header = slots?.header?.() ?? title
  const extra = slots?.headerExtra || slots?.['header-extra']
  return (
    <div class={classes('n-card', props)} style={props.style}>
      {(header || extra) && <div class="n-card-header">
        <div class="n-card-header__main">{header}</div>
        {extra?.()}
      </div>}
      <div class="n-card__content">{children}</div>
    </div>
  )
}

export function NGrid({ cols, xGap, yGap, style, children }) {
  const columns = {}
  for (const spec of String(cols).split(/\s+/)) {
    const [key, n] = spec.split(':')
    columns[n ? '--cols-' + key : '--cols'] = n || key
  }
  return <div class="n-grid" style={{ columnGap: xGap, rowGap: yGap, ...columns, ...styleOf(style) }}>{children}</div>
}

export function NGi({ children }) {
  return <div class="n-grid-cell">{children}</div>
}

export function NSpace({ align, size, children, style }) {
  return <div class="n-space" style={{ alignItems: align, gap: size === 'small' ? 8 : size, ...styleOf(style) }}>{children}</div>
}

export function NDivider() {
  return <hr class="n-divider" />
}

export function NText({ children }) {
  return <span class="n-text">{children}</span>
}

export function NTag(props) {
  const { color, type, size, children, bordered } = props
  return (
    <span class={classes('n-tag', props, tone(type))} data-size={size}
      style={{ color: color?.textColor, backgroundColor: color?.color, border: bordered === false ? 'none' : undefined }}>
      {children}
    </span>
  )
}

export const NAlert = screen(function NAlert(props) {
  const closed = ref(false)
  return () => {
    const { type, bordered, role, children, closable, onClose } = props
    if (closed.value) return null
    return (
      <div class={classes('n-alert', props, tone(type))} role={role ?? (type === 'warning' || type === 'error' ? 'alert' : undefined)} aria-live={props['aria-live']}
        style={{ border: bordered === false ? 'none' : undefined, ...styleOf(props.style) }}>
        {children}
        {closable && <button type="button" class="n-close" aria-label="关闭" onClick={() => { if (onClose) onClose(); else closed.value = true }}>×</button>}
      </div>
    )
  }
})

export function NSpin(props) {
  const { show = true, children } = props
  const indicator = <span class="n-spin-body"><span class="n-spinner" aria-label="加载中" /></span>
  if (!children) return show ? indicator : null
  return (
    <div class="n-spin" aria-busy={show}>
      <div class="n-spin-content">{children}</div>
      {show && indicator}
    </div>
  )
}

export function NSkeleton({ repeat = 1, height, style }) {
  return Array.from({ length: repeat }, (_, i) =>
    <div key={i} class="n-skeleton" style={{ height, ...styleOf(style) }} aria-hidden="true" />)
}

function showMessage(type, message) {
  let region = document.querySelector('.n-messages')
  if (!region) {
    region = document.createElement('div')
    region.className = 'n-messages'
    region.setAttribute('aria-live', 'polite')
    document.body.append(region)
  }
  const item = document.createElement('div')
  item.className = 'n-message ' + tone(type)
  item.textContent = message
  region.append(item)
  setTimeout(() => {
    item.remove()
    if (!region.childElementCount) region.remove()
  }, 3500)
}

const messages = {
  success: message => showMessage('success', message),
  info: message => showMessage('info', message),
  warning: message => showMessage('warning', message),
  error: message => showMessage('error', message),
}

export function useMessage() {
  return messages
}
