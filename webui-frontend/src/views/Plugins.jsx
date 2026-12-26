import { bindPanel } from '../panel-host'
import { useRouter } from '../router'
import { api } from '../api'
import PluginCard from '../components/PluginCard'
import EmptyState from '../components/EmptyState'
import { pluginStatus } from '../plugin-ui'
import { STATUS_LABELS } from '../platforms'
import { Fragment } from 'preact'
import { RouterLink } from '../router'
import { NAlert, NButton, NSkeleton, NTag, useMessage } from '../controls'
import { computed, onMounted, onUnmounted, ref, screen } from '../screen'
import './Plugins.css'

export default screen(function Plugins(props) {
  const router = useRouter()
  const messages = useMessage()
  const plugins = ref([])
  const channels = ref([])
  const category = ref('all')
  const channelTitle = id => ({onebot:'OneBot 11',qq_official:'QQ 官方机器人',web_chat:'Web Chat'}[id] || id)
  const categoryOf = plugin => plugin.category === 'channel' ? 'channel' : 'core'
  const visibleChannels = computed(() => category.value === 'core' ? [] : channels.value.filter(c => {
    if (filter.value === 'enabled' && !['online','offline','connecting','reconnecting','error'].includes(c.state)) return false
    if (filter.value === 'attention' && !['offline','error','reconnecting'].includes(c.state)) return false
    return [c.id,channelTitle(c.id)].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())
  }))
  const pluginGroups = computed(() => [
    {value:'core',label:'通用工具',description:'供不同渠道复用的能力'},
    {value:'channel',label:'渠道专属能力',description:'依赖特定平台的交互与管理'},
  ].map(group => ({...group,plugins:filtered.value.filter(p => categoryOf(p) === group.value)})).filter(group => group.plugins.length))
  const loading = ref(true)
  const loadError = ref('')
  const actionError = ref('')
  const filter = ref('all')
  const query = ref('')
  const pending = ref({})
  const readyCount = computed(() => plugins.value.filter(p => p.enabled && p.loaded).length)
  const needsAttention = plugin => ['restart', 'attention', 'unavailable'].includes(pluginStatus(plugin).key)
  const scopedPlugins = computed(() => plugins.value.filter(p => category.value === 'all' || categoryOf(p) === category.value))
  const scopedChannels = computed(() => category.value === 'core' ? [] : channels.value)
  const channelEnabled = channel => ['online','offline','connecting','reconnecting','error'].includes(channel.state)
  const channelAttention = channel => ['offline','error','reconnecting'].includes(channel.state)
  const filters = computed(() => [
    { value:'all', count:scopedPlugins.value.length + scopedChannels.value.length },
    { value:'enabled', count:scopedPlugins.value.filter(p => p.enabled).length + scopedChannels.value.filter(channelEnabled).length },
    { value:'attention', count:scopedPlugins.value.filter(needsAttention).length + scopedChannels.value.filter(channelAttention).length },
  ])
  const filtered = computed(() => plugins.value.filter(p => {
    if (category.value !== 'all' && categoryOf(p) !== category.value) return false
    if (filter.value === 'enabled' && !p.enabled) return false
    if (filter.value === 'attention' && !needsAttention(p)) return false
    return [p.name, p.display_name, p.description, p.presentation?.purpose].join(' ').toLowerCase().includes(query.value.toLowerCase().trim())
  }))
  let disposed = false
  let inflight = false
  async function load() {
    if (inflight || disposed) return
    inflight = true
    try {
      const {data} = await api.get('/plugins/list')
      if (disposed) return
      plugins.value = data.plugins || []
      channels.value = Array.isArray(data.channels) ? data.channels : []
      loadError.value = ''
    } catch(e) {
      if (!disposed) loadError.value = e.response?.data?.error || '无法获取插件状态'
    } finally {
      loading.value = false
      inflight = false
    }
  }
  function openDetail(plugin, tab = 'overview') {
    router.push({ name:'plugin-settings', params:{name:plugin.name}, query:{tab} })
  }
  async function toggle(plugin, enabled) {
    if (pending.value[plugin.name]) return
    pending.value = {...pending.value, [plugin.name]:true}
    actionError.value = ''
    try {
      await api.post('/plugins/toggle', {name:plugin.name,enabled})
      messages.success('已提交插件状态更改')
      await load()
    } catch(e) {
      actionError.value = e.response?.data?.error || '更改插件状态失败'
    } finally {
      const next = {...pending.value}
      delete next[plugin.name]
      pending.value = next
    }
  }
  bindPanel(props, () => ({
    loaded: !loading.value && !loadError.value, readyCount: readyCount.value, channels: channels.value.length,
    category: category.value, filter: filter.value,
    counts: filters.value.map(item => item.count),
  }), {
    category: value => { if (['all', 'core', 'channel'].includes(value)) category.value = value },
    filter: value => { if (filters.value.some(item => item.value === value)) filter.value = value },
    query: value => { query.value = value || '' },
    poll: () => { if (!document.hidden) return load() },
  })
  onMounted(load)
  onUnmounted(() => { disposed = true })

  return () => (
    <div class="yt-page plugins-page">
      {(loadError.value) ? <NAlert type="error" bordered={false}>
        {loadError.value}
        {" "}
        <NButton size="small" text onClick={load}>{"重试"}</NButton>
      </NAlert> : null}
      {(actionError.value) ? <NAlert type="error" bordered={false} closable onClose={$event => { actionError.value = '' }}>{actionError.value}</NAlert> : null}
      {(loading.value) ? <div class="plugins-grid">
        {Array.from({length: 3}, (_, i) => i + 1).map((i) => (<NSkeleton key={i} height="300px" style="border-radius:16px" />))}
      </div> : <Fragment>
        {(visibleChannels.value.length) ? <section class="plugin-section" aria-label="渠道接入插件">
          <h2>
            {"渠道接入 "}
            <span>{"接收消息与发送回复"}</span>
          </h2>
          <div class="plugins-grid">
            {((visibleChannels.value) ?? []).map((channel) => (<article key={channel.id} class="channel-plugin-card">
              <div class="channel-plugin-head">
                <h3>{channelTitle(channel.id)}</h3>
                <NTag size="small" type={channel.state === 'online' ? 'success' : 'default'}>{STATUS_LABELS[channel.state] || '状态未知'}</NTag>
              </div>
              <p>{channel.detail || '会话接入、事件投递与回复发送。'}</p>
              <div class="channel-plugin-account">
                {"运行账号 "}
                <span class="mono">{channel.account || '—'}</span>
              </div>
              <RouterLink to={channel.id === 'web_chat' ? '/chat' : '/platform'}>
                {channel.id === 'web_chat' ? '打开聊天' : '配置渠道'}
                {" →"}
              </RouterLink>
            </article>))}
          </div>
        </section> : null}
        {((pluginGroups.value) ?? []).map((group) => (<section key={group.value} class="plugin-section" aria-label={group.label}>
          <h2>
            {group.label}
            {" "}
            <span>{group.description}</span>
          </h2>
          <div class="plugins-grid">
            {((group.plugins) ?? []).map((plugin) => (<PluginCard key={plugin.name} plugin={plugin} busy={!!pending.value[plugin.name]} onToggle={toggle} onOpen={openDetail} />))}
          </div>
        </section>))}
      </Fragment>}
      {(!loading.value && !loadError.value && !filtered.value.length && !visibleChannels.value.length) ? <div class="plugins-empty"><EmptyState title={plugins.value.length ? '未找到匹配插件' : '暂无已安装插件'} /></div> : null}
    </div>
  )
})
