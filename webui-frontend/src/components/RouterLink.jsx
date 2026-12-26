import router, { href } from '../router'

export function RouterLink({ to, ...props }) {
  return <a {...props} href={href(to)} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    router.push(to)
  }} />
}
