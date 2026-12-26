export function fmtAgo(ts?: number, now = Date.now() / 1000) {
  if (!ts) return '—'
  const s = Math.max(0, Math.floor(now - ts))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}
