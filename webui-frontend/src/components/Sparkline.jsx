import { computed, screen } from '../screen'
import './Sparkline.css'

export default screen(function Sparkline(props) {
  let seq = 0
  const gid = `sg-${++seq}`

  // 纯 SVG 手写迷你趋势：归一化到画布，首尾留 1px 呼吸边；单点/全等退化为平线
  const coords = computed(() => {
    const raw = props.points.length ? props.points : [0, 0]
    const vals = raw.length === 1 ? [raw[0], raw[0]] : raw
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    const span = hi - lo || 1
    const n = Math.max(vals.length, 2)
    const pad = 1
    return vals.map((v, i) => {
      const x = pad + (i / (n - 1)) * (props.width - pad * 2)
      const y = props.height - pad - ((v - lo) / span) * (props.height - pad * 2 - 4) - 2
      return [Number(x.toFixed(2)), Number(y.toFixed(2))]
    })
  })

  const linePoints = computed(() => coords.value.map((p) => p.join(',')).join(' '))
  const lastPt = computed(() => (coords.value.length ? coords.value[coords.value.length - 1] : null))
  const areaPath = computed(() => {
    const cs = coords.value
    if (!cs.length) return ''
    const first = cs[0]
    const last = cs[cs.length - 1]
    const mids = cs.map((p) => `L${p[0]},${p[1]}`).join(' ')
    return `M${first[0]},${props.height - 1} ${mids} L${last[0]},${props.height - 1} Z`
  })

  return () => (
    <svg
      width={props.width}
      height={props.height}
      viewBox={`0 0 ${props.width} ${props.height}`}
      class="sparkline"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color={props.color} stop-opacity="0.25" />
          <stop offset="100%" stop-color={props.color} stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath.value} fill={`url(#${gid})`} />
      <polyline
        points={linePoints.value}
        fill="none"
        stroke={props.color}
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
       />
      {(lastPt.value) ? <circle cx={lastPt.value[0]} cy={lastPt.value[1]} r="2.4" fill={props.color} /> : null}
    </svg>
  )
}, { points: [], color: '#2563eb', width: 116, height: 34 })
