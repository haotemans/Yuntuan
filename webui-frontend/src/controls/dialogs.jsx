import { createContext } from 'preact'
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { classes, styleOf } from './shared'

const CloseDialog = createContext(null)

function Dialog({ show, className, style, title, onUpdateShow, closeOnEsc = true, maskClosable = true, children }) {
  const dialog = useRef(null)
  const close = () => onUpdateShow(false)
  useLayoutEffect(() => {
    if (!show) return
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [show])
  if (!show) return null
  const onCancel = event => {
    event.preventDefault()
    if (closeOnEsc) close()
  }
  const outside = event => {
    if (event.target !== dialog.current || !maskClosable) return
    const rect = dialog.current.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
  }
  // A native modal is already in the browser's top layer. Keep it inside the
  // owning screen so scoped styles and variables still apply to its contents.
  return (
    <dialog ref={dialog} aria-label={title} class={className} style={style} onCancel={onCancel} onClick={outside}>
      <CloseDialog.Provider value={close}>{children}</CloseDialog.Provider>
    </dialog>
  )
}

function CloseButton() {
  const close = useContext(CloseDialog)
  return <button type="button" class="n-close" aria-label="关闭" onClick={close}>×</button>
}

export function NModal(props) {
  return (
    <Dialog {...props} className={classes('n-modal', props)}>
      <header class="n-dialog-header">
        <span>{props.title}</span>
        {props.closable !== false && <CloseButton />}
      </header>
      <div class="n-dialog-body">{props.children}</div>
      {props.slots?.footer && <footer>{props.slots.footer()}</footer>}
    </Dialog>
  )
}

export function NDrawer(props) {
  return (
    <Dialog {...props} title={props.children?.props?.title} className={classes('n-drawer', props, 'n-' + (props.placement || 'right'))}
      style={{ width: props.width, ...styleOf(props.style) }} />
  )
}

export function NDrawerContent(props) {
  const { title, slots, bodyContentStyle, closable, children } = props
  return (
    <>
      <header class="n-dialog-header">
        {slots?.header ? slots.header() : <span>{title}</span>}
        {closable && <CloseButton />}
      </header>
      <div class="n-dialog-body" style={bodyContentStyle}>{children}</div>
    </>
  )
}

export function NImage({ src, alt, imgProps, onError }) {
  const [preview, setPreview] = useState(false)
  return (
    <>
      <button type="button" class="n-image" onClick={() => setPreview(true)}>
        <img src={src} alt={alt} {...imgProps} onError={onError} />
      </button>
      <Dialog show={preview} title={alt} onUpdateShow={setPreview} className="n-preview">
        <CloseButton />
        <img src={src} alt={alt} />
      </Dialog>
    </>
  )
}
