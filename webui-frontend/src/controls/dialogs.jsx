import { createContext, useContext, onMounted, onUnmounted, ref, screen } from '../screen'
import { classes, styleOf } from './shared'

const CloseDialog = createContext(null)

// Browser forms and media need the native modal top layer and focus trap.
const ModalSurface = screen(function ModalSurface(props) {
  let element
  const close = () => props.onUpdateShow(false)
  onMounted(() => element.showModal())
  onUnmounted(() => element.close())
  function cancel(event) {
    event.preventDefault()
    if (props.closeOnEsc !== false) close()
  }
  function outside(event) {
    if (event.target !== element || props.maskClosable === false) return
    const rect = element.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
  }
  return () => (
    <dialog ref={node => { element = node }} aria-label={props.title} class={props.className}
      style={props.style} onCancel={cancel} onClick={outside}>
      <CloseDialog.Provider value={close}>{props.children}</CloseDialog.Provider>
    </dialog>
  )
})

function Dialog(props) {
  return props.show ? <ModalSurface {...props} /> : null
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

export const NImage = screen(function NImage(props) {
  const preview = ref(false)
  const setPreview = open => { preview.value = open }
  return () => (
    <>
      <button type="button" class="n-image" onClick={() => setPreview(true)}>
        <img src={props.src} alt={props.alt} {...props.imgProps} onError={props.onError} />
      </button>
      <Dialog show={preview.value} title={props.alt} onUpdateShow={setPreview} className="n-preview">
        <CloseButton />
        <img src={props.src} alt={props.alt} />
      </Dialog>
    </>
  )
})
