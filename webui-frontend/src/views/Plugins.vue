<template>
  <div class="yt-page plugins-page">
    <header class="yt-page-head">
      <h1 class="yt-page-title" tabindex="-1">插件</h1>
      <div v-if="!loading && !loadError" class="yt-page-sub" aria-live="polite">{{ readyCount }} 个工具插件已加载 · {{ channels.length }} 个接入通道</div>
    </header>
    <div class="plugin-categories" role="group" aria-label="插件分类">
      <button v-for="item in categories" :key="item.value" :class="{ selected: category === item.value }" :aria-pressed="category === item.value" @click="category = item.value">{{ item.label }}</button>
    </div>
    <div class="yt-toolbar plugins-toolbar">
      <div class="plugin-filters" role="group" aria-label="筛选插件">
        <button v-for="item in filters" :key="item.value" :class="{ selected: filter === item.value }"
          :aria-pressed="filter === item.value" @click="filter = item.value">{{ item.label }} <span>{{ item.count }}</span></button>
      </div>
      <n-input v-model:value="query" class="plugin-search" clearable placeholder="搜索插件名称或用途" aria-label="搜索插件" />
    </div>
    <n-alert v-if="loadError" type="error" :bordered="false">{{ loadError }}
      <n-button size="small" text @click="load">重试</n-button>
    </n-alert>
    <n-alert v-if="actionError" type="error" :bordered="false" closable @close="actionError = ''">{{ actionError }}</n-alert>
    <div v-if="loading" class="plugins-grid"><n-skeleton v-for="i in 3" :key="i" height="300px" style="border-radius:16px" /></div>
    <template v-else>
      <section v-if="visibleChannels.length" class="plugin-section" aria-label="渠道接入插件">
        <h2>渠道接入 <span>接收消息与发送回复</span></h2>
        <div class="plugins-grid">
          <article v-for="channel in visibleChannels" :key="channel.id" class="channel-plugin-card">
            <div class="channel-plugin-head"><h3>{{ channelTitle(channel.id) }}</h3><n-tag size="small" :type="channel.state === 'online' ? 'success' : 'default'">{{ STATUS_LABELS[channel.state] || '状态未知' }}</n-tag></div>
            <p>{{ channel.detail || '会话接入、事件投递与回复发送。' }}</p>
            <div class="channel-plugin-account">运行账号 <span class="mono">{{ channel.account || '—' }}</span></div>
            <router-link :to="channel.id === 'web_chat' ? '/chat' : '/platform'">{{ channel.id === 'web_chat' ? '打开聊天' : '配置渠道' }} →</router-link>
          </article>
        </div>
      </section>
      <section v-for="group in pluginGroups" :key="group.value" class="plugin-section" :aria-label="group.label">
        <h2>{{ group.label }} <span>{{ group.description }}</span></h2>
        <div class="plugins-grid"><PluginCard v-for="plugin in group.plugins" :key="plugin.name" :plugin="plugin" :busy="!!pending[plugin.name]" @toggle="toggle" @open="openDetail" /></div>
      </section>
    </template>
    <div v-if="!loading && !loadError && !filtered.length && !visibleChannels.length" class="plugins-empty">
      <EmptyState :title="plugins.length ? '未找到匹配插件' : '暂无已安装插件'" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useMessage } from 'naive-ui'
import { api } from '../api'
import PluginCard from '../components/PluginCard.vue'
import EmptyState from '../components/EmptyState.vue'
import { pluginStatus } from '../plugin-ui'
import { STATUS_LABELS } from '../platforms'

const router = useRouter()
const messages = useMessage()
const plugins = ref([])
const channels = ref([])
const category = ref('all')
const categories = [{value:'all',label:'全部类型'}, {value:'core',label:'核心插件'}, {value:'channel',label:'渠道插件'}]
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
  { value:'all', label:'全部', count:scopedPlugins.value.length + scopedChannels.value.length },
  { value:'enabled', label:'已启用', count:scopedPlugins.value.filter(p => p.enabled).length + scopedChannels.value.filter(channelEnabled).length },
  { value:'attention', label:'待处理', count:scopedPlugins.value.filter(needsAttention).length + scopedChannels.value.filter(channelAttention).length },
])
const filtered = computed(() => plugins.value.filter(p => {
  if (category.value !== 'all' && categoryOf(p) !== category.value) return false
  if (filter.value === 'enabled' && !p.enabled) return false
  if (filter.value === 'attention' && !needsAttention(p)) return false
  return [p.name, p.display_name, p.description, p.presentation?.purpose].join(' ').toLowerCase().includes(query.value.toLowerCase().trim())
}))
let disposed = false
let timer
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
async function poll() {
  if (!disposed && !document.hidden) await load()
  if (!disposed) timer = setTimeout(poll, 2500)
}
onMounted(() => { void poll() })
onUnmounted(() => { disposed = true; clearTimeout(timer) })
</script>

<style scoped>
.plugins-page { max-width:1280px; padding-bottom:32px; }
.plugin-categories { display:flex; gap:8px; margin:20px 0; border-bottom:1px solid var(--yt-card-border); }
.plugin-categories button { background:none; color:var(--yt-ink-3); border:0; border-bottom:2px solid transparent; padding:12px 16px; font:inherit; cursor:pointer; }
.plugin-categories button.selected { color:var(--yt-ink-1); border-bottom-color:var(--yt-ink-1); }
.plugin-section { margin:24px 0 32px; }
.plugin-section > h2 { font-size:15px; font-weight:600; margin-bottom:16px; }
.plugin-section > h2 span { font-size:12px; font-weight:400; color:var(--yt-ink-3); margin-left:12px; }
.channel-plugin-card { border:1px solid var(--yt-card-border); border-radius:16px; padding:22px; background:var(--yt-surface); min-width:0; }
.channel-plugin-head { display:flex; align-items:center; justify-content:space-between; gap:10px; }
.channel-plugin-head h3 { margin:0; font-size:16px; }
.channel-plugin-card p { color:var(--yt-ink-3); min-height:44px; font-size:12px; overflow-wrap:anywhere; }
.channel-plugin-account { display:flex; justify-content:space-between; gap:8px; font-size:11px; margin:20px 0; overflow-wrap:anywhere; }
.channel-plugin-card a { font-size:12px; color:var(--yt-primary); text-decoration:none; }
.yt-page-title { margin: 0; }
.plugins-toolbar { justify-content:space-between; }
.plugin-filters { display:flex; flex-wrap:wrap; gap:8px; }
.plugin-filters button { color:var(--yt-ink-2); background:var(--yt-surface); border:1px solid var(--yt-card-border); padding:8px 13px; border-radius:9px; font:inherit; cursor:pointer; font-size:12px; }
.plugin-filters button.selected { color:var(--yt-primary); border-color:var(--yt-primary); }
.plugin-filters span { opacity:.6; margin-left:6px; }
.plugin-search { max-width:260px; }
.plugins-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:18px; }
.plugins-empty { padding:40px 0; }
@media(max-width:1100px) { .plugins-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:720px) {
  .plugins-toolbar {align-items:stretch;}
  .plugin-search {max-width:none;}
  .plugins-grid {grid-template-columns:1fr;}
}
</style>
