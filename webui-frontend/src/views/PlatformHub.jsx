import { useRoute, useRouter } from '../router'
import { api } from '../api'
import { PLATFORMS, STATUS_LABELS } from '../platforms'
import { NAlert, NButton, NTag } from '../controls'
import { onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './PlatformHub.css'

export default screen(function PlatformHub() {
  const route = useRoute()
  const router = useRouter()
  const statuses = ref([])
  const platformStats = ref([])
  const loading = ref(false)
  const loadedOnce = ref(false)
  const statsError = ref('')
  let controller
  let disposed = false

  function statusOf(id) {
    return statuses.value.find(item => item.id === id)
  }

  function statsOf(id) {
    return platformStats.value.find(item => item.id === id)
  }

  function countOf(id, key) {
    const entry = statsOf(id)
    if (!entry || entry[key] === undefined || entry[key] === null) {
      return loading.value && !loadedOnce.value ? '...' : '—'
    }
    return entry[key]
  }

  function statusTone(state) {
    if (state === 'online') return 'success'
    if (state === 'error') return 'error'
    return 'default'
  }

  function openPlatform(name, platform) {
    router.push({ name, params: { platform } })
  }

  function redirectDeepLink() {
    if (route.name !== 'relations' || typeof route.query.person !== 'string' || !route.query.person) return false
    const target = route.query.person.startsWith('qq-official_') ? 'qq_official' : 'onebot'
    void router.replace({
      name: 'relations-platform',
      params: { platform: target },
      query: route.query,
    })
    return true
  }

  async function load() {
    controller?.abort()
    const request = controller = new AbortController()
    loading.value = true
    statsError.value = ''
    try {
      const [statusResult, statsResult] = await Promise.allSettled([
        api.get('/platforms', { signal: request.signal }),
        api.get('/memories/platforms', { signal: request.signal }),
      ])
      if (request.signal.aborted || disposed) return
      statuses.value = statusResult.status === 'fulfilled' ? statusResult.value.data?.platforms || [] : []
      platformStats.value = statsResult.status === 'fulfilled' ? statsResult.value.data?.platforms || [] : []
      if (statsResult.status === 'rejected') statsError.value = statsResult.reason?.response?.data?.error || '无法读取平台统计数据'
      else if (statusResult.status === 'rejected') statsError.value = '无法读取渠道连接状态'
      loadedOnce.value = true
    } finally {
      if (controller === request) loading.value = false
    }
  }

  watch([() => route.name, () => route.query.person], redirectDeepLink)

  onMounted(() => {
    if (redirectDeepLink()) return
    void load()
  })

  onUnmounted(() => {
    disposed = true
    controller?.abort()
  })

  return () => (
    <div class="yt-page platform-hub">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>全部渠道</h1>
          <span class="yt-page-sub">按接入平台独立管理记忆与关系网络</span>
        </div>
        <NButton size="small" secondary loading={loading.value} onClick={load}>{"刷新"}</NButton>
      </div>
      {(statsError.value) ? <NAlert type="error" role="alert" bordered={false} class="hub-alert">
        {statsError.value}
        {" "}
        <NButton text size="tiny" onClick={load}>{"重试"}</NButton>
      </NAlert> : null}
      <div class="platform-grid">
        {PLATFORMS.map(({ id, title, memoriesDescription }) => (
          <article key={id} class="channel-card" data-platform={id}>
            <div class="channel-head">
              <h2 class="channel-title">{title}</h2>
              <NTag size="small" type={statusTone(statusOf(id)?.state)}>{STATUS_LABELS[statusOf(id)?.state] || '状态未知'}</NTag>
            </div>
            <p class="channel-description">{memoriesDescription}</p>
            <dl class="channel-facts">
              <div><dt>运行账号</dt><dd>{statusOf(id)?.account || '—'}</dd></div>
              <div><dt>人物画像</dt><dd>{countOf(id, 'people')}</dd></div>
              <div><dt>历史记忆 / 摘要</dt><dd>{countOf(id, 'memories')} / {countOf(id, 'summaries')}</dd></div>
              <div><dt>图谱节点</dt><dd>{countOf(id, 'nodes')}</dd></div>
              <div><dt>关系连线</dt><dd>{countOf(id, 'edges')}</dd></div>
            </dl>
            <div class="channel-footer">
              <NButton type="primary" size="small" aria-label={`进入 ${title}记忆库`}
                onClick={() => openPlatform('memories-platform', id)}>进入记忆库 ›</NButton>
              <NButton size="small" aria-label={`进入 ${title}关系图谱`}
                onClick={() => openPlatform('relations-platform', id)}>进入关系图谱 ›</NButton>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
})
