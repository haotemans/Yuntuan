import { onMounted, onUnmounted, screen, toChildArray } from '../screen'

// A searchable picker may be inside a native modal. The HTML popover top
// layer keeps its scroll/focus context without moving its DOM to the body.
export const Floating = screen(function Floating(props) {
  let box
  const target = props.anchor
  function position() {
    if (!box?.isConnected || !target?.isConnected) return
    const rect = target.getBoundingClientRect()
    const gap = 8
    const below = rect.bottom + gap
    const above = below + box.offsetHeight > innerHeight - gap && rect.top > innerHeight - rect.bottom
    const top = above ? rect.top - box.offsetHeight - gap : below
    box.style.left = Math.max(gap, Math.min(rect.left, innerWidth - box.offsetWidth - gap)) + 'px'
    box.style.top = Math.max(gap, Math.min(top, innerHeight - box.offsetHeight - gap)) + 'px'
  }
  function outside(event) {
    if (!box?.contains(event.target) && !target.contains(event.target)) props.onDismiss()
  }
  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    props.onDismiss()
    target.focus()
  }
  const events = new AbortController()
  const observer = new ResizeObserver(position)
  onMounted(() => {
    box.showPopover()
    observer.observe(box)
    observer.observe(target)
    position()
    const { signal } = events
    document.addEventListener('pointerdown', outside, { capture: true, signal })
    document.addEventListener('keydown', escape, { signal })
    window.addEventListener('scroll', position, { capture: true, signal })
    window.addEventListener('resize', position, { signal })
  })
  onUnmounted(() => {
    events.abort()
    observer.disconnect()
  })
  return () => (
    <div popover="manual" ref={node => { box = node }} class={'n-floating ' + props.className}
      style={{ width: props.width, margin: 0, inset: 'auto' }}>{props.children}</div>
  )
})

// NSH owns the confirmation surface. Never send the callback or an editor
// model across the bridge, and disregard answers after the trigger is gone.
export function NPopconfirm(props) {
  const content = props.slots || props.children
  function request(event) {
    const anchor = event.currentTarget.firstElementChild
    if (!anchor || anchor.disabled || props.disabled) return
    const message = content.default ? content.default() : toChildArray(props.children).join('')
    anchor.dispatchEvent(new CustomEvent('yt-confirm', {
      bubbles: true,
      detail: { message: message.trim(), accept: props.positiveText || '确认', cancel: props.negativeText || '取消',
        confirm: () => props.onPositiveClick() },
    }))
  }
  return <span style={{ display: 'contents' }} onClick={request}>{content.trigger()}</span>
}
