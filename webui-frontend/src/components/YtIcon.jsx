import { ICONS } from './icons'
import { Fragment, computed, screen } from '../screen'

export default screen(function YtIcon(props) {
  const paths = computed(() => ICONS[props.name] || ICONS.spark)

  return () => (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={1.75}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {((paths.value) ?? []).map((d, i) => (<Fragment key={i}><path d={d} /></Fragment>))}
    </svg>
  )
}, { size: 18 })
