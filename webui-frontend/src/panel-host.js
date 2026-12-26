import { effect } from '@preact/signals-core'
import { onMounted, onUnmounted } from './screen'

// Each editor exposes only its own named actions and explicitly selected
// display values. Keep credentials, drafts and raw records in the browser.
export function bindPanel(props, snapshot, actions = {}) {
  let stop, detach
  onMounted(() => {
    let last
    stop = effect(() => {
      const data = snapshot()
      const key = JSON.stringify(data)
      if (key === last) return
      last = key
      props.onPanelState(data)
    })
    detach = props.onPanelMount((name, value) => {
      if (Object.hasOwn(actions, name)) return actions[name](value)
    })
  })
  onUnmounted(() => {
    stop?.()
    detach?.()
  })
}
