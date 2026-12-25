import { useRoute, useRouter } from '../router'
import { api } from '../api'
import { PLATFORMS, STATUS_LABELS } from '../platforms'
import { Fragment } from 'preact'
import { NAlert, NButton, NTag } from '../controls'
import { computed, onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './PlatformHub.css'

export default screen(function PlatformHub(props) {
  const route = useRoute()
  const router = useRouter()
  const isMemories = computed(() => props.section === 'memories')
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

  function openPlatform(id) {
    router.push({
      name: isMemories.value ? 'memories-platform' : 'relations-platform',
      params: { platform: id },
    })
  }

  function redirectDeepLink() {
    if (isMemories.value || typeof route.query.person !== 'string' || !route.query.person) return false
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
      if (statusResult.status === 'fulfilled') {
        statuses.value = statusResult.value.data?.platforms || []
      }
      if (statsResult.status === 'fulfilled') {
        platformStats.value = statsResult.value.data?.platforms || []
      } else {
        statsError.value = statsResult.reason?.response?.data?.error || '无法读取平台统计数据'
      }
      loadedOnce.value = true
    } finally {
      if (controller === request) loading.value = false
    }
  }

  watch(() => [props.section, route.query.person], () => {
    redirectDeepLink()
  })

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
          <h1 class="yt-page-title" tabindex="-1">{isMemories.value ? '记忆库' : '关系图谱'}</h1>
          <span class="yt-page-sub">{isMemories.value ? '按平台隔离浏览人物画像、记忆与原始发言' : '按平台独立查看人物关系图谱'}</span>
        </div>
        <NButton size="small" secondary loading={loading.value} onClick={load}>{"刷新"}</NButton>
      </div>
      {(statsError.value) ? <NAlert type="error" role="alert" bordered={false} class="hub-alert">
        {statsError.value}
        {" "}
        <NButton text size="tiny" onClick={load}>{"重试"}</NButton>
      </NAlert> : null}
      <div class="platform-grid">
        {((PLATFORMS) ?? []).map((platform) => (<article key={platform.id} class="channel-card" data-platform={platform.id}>
          <button
            type="button"
            class="channel-open"
            aria-label={`进入 ${platform.title}${isMemories.value ? '记忆库' : '关系图谱'}`}
            onClick={$event => { openPlatform(platform.id) }}
          >
            <div class="channel-head">
              <h2 class="channel-title">{platform.title}</h2>
              <NTag size="small" type={statusTone(statusOf(platform.id)?.state)}>{STATUS_LABELS[statusOf(platform.id)?.state] || '状态未知'}</NTag>
            </div>
            <p class="channel-description">
              {isMemories.value ? platform.memoriesDescription : platform.relationsDescription}
            </p>
            <dl class="channel-facts">
              <div>
                <dt>{"运行账号"}</dt>
                <dd class="mono">{statusOf(platform.id)?.account || '—'}</dd>
              </div>
              {(isMemories.value) ? <Fragment>
                <div>
                  <dt>{"人物画像"}</dt>
                  <dd class="mono">{countOf(platform.id, 'people')}</dd>
                </div>
                <div>
                  <dt>{"历史记忆"}</dt>
                  <dd class="mono">{countOf(platform.id, 'memories')}</dd>
                </div>
                <div>
                  <dt>{"每日摘要"}</dt>
                  <dd class="mono">{countOf(platform.id, 'summaries')}</dd>
                </div>
              </Fragment> : <Fragment>
                <div>
                  <dt>{"人物节点"}</dt>
                  <dd class="mono">{countOf(platform.id, 'nodes')}</dd>
                </div>
                <div>
                  <dt>{"关系连线"}</dt>
                  <dd class="mono">{countOf(platform.id, 'edges')}</dd>
                </div>
              </Fragment>}
            </dl>
            <div class="channel-footer">
              <span>{isMemories.value ? '进入记忆库' : '进入关系图谱'}</span>
              <span aria-hidden="true">{"›"}</span>
            </div>
          </button>
        </article>))}
      </div>
    </div>
  )
})
