import { onUnmounted, ref, screen, watch } from '../screen'

export default screen(function CountUp(props) {
  // 数字滚动：状态变化时在老值 ↔ 新值之间做 350ms 插值，避免硬跳




  const display = ref(props.fallback)
  let raf = null
  let current = null

  function animateTo(target) {
    if (raf) cancelAnimationFrame(raf)
    if (current == null || !Number.isFinite(current) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      current = target
      display.value = String(Math.round(target))
      return
    }
    const from = current
    const t0 = performance.now()
    const step = (now) => {
      const k = Math.min((now - t0) / props.duration, 1)
      const eased = 1 - Math.pow(1 - k, 3)
      const v = from + (target - from) * eased
      display.value = String(Math.round(v))
      if (k < 1) {
        raf = requestAnimationFrame(step)
      } else {
        current = target
        raf = null
      }
    }
    raf = requestAnimationFrame(step)
  }

  watch(() => props.value, (v) => {
    if (v == null || Number.isNaN(v)) {
      display.value = props.fallback
      return
    }
    animateTo(v)
  }, { immediate: true })

  onUnmounted(() => { if (raf) cancelAnimationFrame(raf) })

  return () => (
    <span class="mono">{display.value}</span>
  )
}, { value: null, duration: 350, fallback: '—' })
