import { createPortal } from 'preact/compat'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { NButton } from './fields'
import { styleOf } from './shared'

// Float outside scroll containers, but stay in the top layer of an open native dialog.
export function Floating({ anchor, placement, width, style, className, onDismiss, children }) {
  const panel = useRef(null)
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useLayoutEffect(() => {
    const target = anchor.current
    const box = panel.current
    if (!target) return
    function position() {
      const rect = target.getBoundingClientRect()
      const w = box.offsetWidth, h = box.offsetHeight
      const gap = 8
      let left = rect.left, top = rect.bottom + gap
      if (placement === 'right') {
        left = rect.right + gap
        top = rect.top + (rect.height - h) / 2
      } else if (placement === 'bottom') {
        left += (rect.width - w) / 2
      } else if (placement === 'top-start' || (top + h > innerHeight - gap && rect.top > innerHeight - rect.bottom)) {
        top = rect.top - h - gap
      }
      box.style.left = Math.max(gap, Math.min(left, innerWidth - w - gap)) + 'px'
      box.style.top = Math.max(gap, Math.min(top, innerHeight - h - gap)) + 'px'
    }
    const observer = new ResizeObserver(position)
    observer.observe(box)
    observer.observe(target)
    position()
    function outside(event) {
      if (box.contains(event.target) || target.contains(event.target)) return
      if (event.target.closest('.n-base-select-menu') && !box.matches('.n-base-select-menu')) return
      dismiss.current?.()
    }
    function escape(event) {
      if (!dismiss.current || event.key !== 'Escape' || event.defaultPrevented) return
      if (!box.matches('.n-base-select-menu') && document.querySelector('.n-base-select-menu')) return
      event.preventDefault()
      dismiss.current()
      target.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [anchor, placement])

  return createPortal(
    <div ref={panel} class={'n-floating ' + className} data-screen={anchor.current?.closest('[data-screen]')?.dataset.screen}
      style={{ width, ...styleOf(style) }}>{children}</div>,
    anchor.current?.closest('dialog') || document.body,
  )
}

export function NPopover({ slots, children, placement, show, onUpdateShow, style, width }) {
  const host = useRef(null)
  const anchor = useRef(null)
  useLayoutEffect(() => { anchor.current = host.current.firstElementChild })
  return (
    <>
      <span ref={host} style={{ display: 'contents' }} onClick={() => onUpdateShow(!show)}>
        {slots.trigger()}
      </span>
      {show && <Floating anchor={anchor} className="n-popover"
        width={width} style={style} placement={placement} onDismiss={() => onUpdateShow(false)}>
        {children}
      </Floating>}
    </>
  )
}

export function NPopconfirm(props) {
  const { slots, children, positiveText, negativeText, disabled, onPositiveClick } = props
  const [open, setOpen] = useState(false)
  const content = slots || children
  return (
    <NPopover show={open && !disabled} slots={content} onUpdateShow={next => setOpen(next && !disabled)}>
      <div class="n-confirm-body">{content.default ? content.default() : children}</div>
      <div class="n-confirm-actions">
        <NButton size="small" onClick={() => setOpen(false)}>{negativeText ?? '取消'}</NButton>
        <NButton size="small" type="primary" onClick={() => { setOpen(false); onPositiveClick() }}>{positiveText ?? '确认'}</NButton>
      </div>
    </NPopover>
  )
}
