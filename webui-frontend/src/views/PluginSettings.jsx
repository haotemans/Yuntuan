import { useRoute, useRouter } from '../router'
import { api } from '../api'
import { pluginDuration, pluginStatus } from '../plugin-ui'
import EmptyState from '../components/EmptyState'
import ConnectorAuth from '../components/ConnectorAuth'
import DouyinAuth from '../components/DouyinAuth'
import RuntimeExtensions from '../components/RuntimeExtensions'
import PluginHistory from '../components/PluginHistory'
import PluginPreflight from '../components/PluginPreflight'
import { Fragment } from 'preact'
import { NAlert, NButton, NCheckbox, NCollapse, NCollapseItem, NForm, NFormItem, NInput, NInputNumber, NModal, NSelect, NSkeleton, NSwitch, NTabPane, NTabs, NTag, useMessage } from '../controls'
import { computed, onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './PluginSettings.css'

export default screen(function PluginSettings(props) {
  const route = useRoute()
  const router = useRouter()
  const message = useMessage()
  const plugins = ref([])
  const capabilities = ref([])
  const loading = ref(true)
  const busy = ref(false)
  const loadError = ref('')
  const actionError = ref('')
  const saved = ref('')
  const checkingConnection = ref(false)
  const connectionResult = ref('')
  const connectionFailed = ref(false)
  const authBusy = ref(false)
  const showAdvanced = ref(false)
  const connectorGuides = {
    douyin: {help:'使用抖音官方 CLI 1.0.12，扫码授权后查询作品、收藏与作品文本。',url:'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md'},
    'tencent-docs': {
      help: '打开官方授权页取得个人 Token，回填后由云团验证并保存连接。',
      url: 'https://docs.qq.com/open/auth/mcp.html',
    },
    'quark-drive': {
      help: '发起账号授权，在官方页面登录后回填授权结果。',
      url: 'https://github.com/quark-clouddrive/quarkclouddrive_offical',
    },
    qzone: { help: '使用 NapCat 当前登录的 QQ 账号，无需另填 Cookie。发布由超级管理员授权。' },
  }
  const connectorGuide = computed(() => connectorGuides[detail.value?.name])
  const isConnector = computed(() => !!connectorGuide.value?.url)
  const canCheckConnection = computed(() => !!detail.value?.enabled && detail.value.loaded &&
    !detail.value.error && !detail.value.updating && !detail.value.pending_restart && !detail.value.pending_reload &&
    !busy.value && !authBusy.value && !checkingConnection.value && !formDirty.value)
  async function checkConnection() {
    if (!canCheckConnection.value) return
    const name = detail.value.name
    checkingConnection.value = true
    connectionResult.value = ''
    try {
      const {data} = await api.post('/plugins/connection/check',{name})
      if (detail.value?.name !== name) return
      connectionResult.value = data.summary || '连接检查已完成'
      connectionFailed.value = false
    } catch(e) {
      if (detail.value?.name !== name) return
      connectionResult.value = e.response?.data?.error || '连接失败，请检查安装、授权、网络及调用范围'
      connectionFailed.value = true
    } finally { checkingConnection.value = false }
  }

  const watches = ref([])
  const watchTitle = ref('')
  const watchUrl = ref('')
  const watchBusy = ref(false)
  const watchBusyId = ref(null)
  const watchError = ref('')
  const activeTab = computed({
    get() {
      const tab = typeof route.query.tab === 'string' ? route.query.tab : ''
      if (tab === 'links' && route.params.name === 'quark-drive') return tab
      return ['overview','config','skills','runtime'].includes(tab) ? tab : 'overview'
    },
    set(tab) { void router.replace({ query: { ...route.query, tab } }) },
  })
  const detail = computed(() => plugins.value.find(p => p.name === route.params.name))
  const detailStatus = computed(() => pluginStatus(detail.value || {}, busy.value))
  const stateTag = computed(() => ({ success:'success', error:'error', warning:'warning', working:'info' })[detailStatus.value.tone] || 'default')
  const watchLabels = { pending:'待首次检查', checking:'检查中', accessible:'链接可访问', check_failed:'检查失败（需核实）' }
  const watchStatus = status => watchLabels[status] || '状态未知'
  const fmtTime = stamp => stamp ? new Date(stamp * 1000).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai',hour12:false}) : '尚未安排'
  async function loadWatches() {
    if (detail.value?.name !== 'quark-drive') return
    try {
      const {data} = await api.get('/plugins/quark/watches')
      watches.value = data.watches || []
    } catch(e) { watchError.value = e.response?.data?.error || '无法获取分享守护列表' }
  }
  async function addWatch() {
    if (watchBusy.value) return
    watchBusy.value = true
    watchError.value = ''
    try {
      await api.post('/plugins/quark/watches',{url:watchUrl.value,title:watchTitle.value})
      watchUrl.value = ''
      watchTitle.value = ''
      message.success('已登记每日检查任务')
      await loadWatches()
    } catch(e) { watchError.value = e.response?.data?.error || '添加失败，请检查授权与链接' }
    finally { watchBusy.value = false }
  }
  async function checkWatch(item) {
    if (watchBusy.value) return
    watchBusy.value = true
    watchBusyId.value = item.id
    watchError.value = ''
    try {
      await api.post(`/plugins/quark/watches/${item.id}/check`,{})
      await loadWatches()
      message.success('检查结果已更新')
    } catch(e) { watchError.value = e.response?.data?.error || '检查失败' }
    finally { watchBusy.value = false; watchBusyId.value = null }
  }
  async function toggleWatch(item,enabled) {
    if (watchBusy.value) return
    watchBusy.value = true
    try {
      await api.post(`/plugins/quark/watches/${item.id}`,{enabled})
      await loadWatches()
    } catch(e) { watchError.value = e.response?.data?.error || '更改失败' }
    finally { watchBusy.value = false }
  }
  async function removeWatch(item) {
    if (watchBusy.value || !window.confirm('删除这条分享守护任务？不会删除网盘中的文件。')) return
    watchBusy.value = true
    try {
      await api.delete(`/plugins/quark/watches/${item.id}`)
      await loadWatches()
    } catch(e) { watchError.value = e.response?.data?.error || '删除失败' }
    finally { watchBusy.value = false }
  }
  const commands = computed(() => [...new Set((detail.value?.skills || []).flatMap(s => s.commands || []))])
  const configDraft = ref({})
  const clearSecrets = ref({})
  const limits = ref({timeout_ms:30000,max_concurrency:1,max_output_bytes:65536})
  const scopeMode = ref('all')
  const scopeText = ref('')
  const baseline = ref('')
  const signature = () => JSON.stringify([configDraft.value,clearSecrets.value,limits.value,scopeMode.value,scopeText.value])
  const formDirty = computed(() => !!baseline.value && signature() !== baseline.value)
  const saveFeedback = computed(() => {
    if (!saved.value || formDirty.value || !detail.value) return ''
    if (busy.value || detail.value.updating) return '已提交配置，正在后台应用'
    if (loadError.value) return '配置已提交，等待重新读取状态'
    if (detail.value.error || detail.value.pending_reload || detail.value.pending_restart) return '请查看插件当前状态'
    return '配置已应用'
  })
  const timeoutSeconds = computed({get:()=>limits.value.timeout_ms/1000,set:value=>{limits.value.timeout_ms=value==null?0:Math.round(value*1000)}})
  const outputKiB = computed({get:()=>limits.value.max_output_bytes/1024,set:value=>{limits.value.max_output_bytes=value==null?0:Math.round(value*1024)}})
  function capability(name,kind) { return capabilities.value.find(c => c.name===name && c.kind===kind) }
  function capabilityEnabled(name,kind) { return capability(name,kind)?.enabled ?? true }
  const capabilityBusy = ref(false)
  const scopeEditor = ref(null)
  let capabilityRevision = 0
  function scopeLabel(name,kind) {
    const count = capability(name,kind)?.scopes?.length || 0
    return count ? `${count} 个会话` : '全部会话'
  }
  function editCapabilityScope(name,kind) {
    const item = capability(name,kind)
    if (!item || capabilityBusy.value) return
    const scopes = item.scopes || []
    scopeEditor.value = {name, kind, mode:scopes.length ? 'selected' : 'all', text:scopes.join('\n'), error:''}
  }
  function closeCapabilityScope(show) {
    if (!show && !capabilityBusy.value) scopeEditor.value = null
  }
  async function saveCapabilityScope() {
    const editor = scopeEditor.value
    if (!editor || capabilityBusy.value) return
    editor.error = ''
    const scopes = editor.mode === 'all' ? [] : [...new Set(editor.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
    if (editor.mode === 'selected' && !scopes.length) {
      editor.error = '请填写至少一个会话，或选择全部会话。'
      return
    }
    const saved = await updateCapability(editor.name, editor.kind, {scopes}, editor)
    if (saved && scopeEditor.value === editor) scopeEditor.value = null
  }
  function toggleCapability(name,kind,enabled) {
    return updateCapability(name,kind,{enabled})
  }
  async function updateCapability(name,kind,change,editor = null) {
    if (!capability(name,kind) || busy.value || capabilityBusy.value) return false
    const plugin = route.params.name
    capabilityBusy.value = true
    actionError.value = ''
    try {
      const {data} = await api.patch('/capabilities',{name,kind,...change})
      capabilityRevision++
      const item = capability(name,kind)
      if (item) Object.assign(item,{enabled:data.enabled,scopes:data.scopes})
      if (!disposed && route.params.name === plugin) message.success(editor ? '已保存会话范围' : '已更新能力开关')
      return true
    } catch(e) {
      const error = e.response?.data?.error || '能力更新失败'
      if (editor) editor.error = error
      else if (route.params.name === plugin) actionError.value = error
      return false
    } finally { capabilityBusy.value = false }
  }
  function resetDraft(plugin) {
    configDraft.value = Object.fromEntries((plugin.config_fields || []).map(f => [f.key, f.secret ? '' : (plugin.settings?.config?.[f.key] ?? f.default)]))
    clearSecrets.value = {}
    limits.value = {timeout_ms:plugin.settings?.timeout_ms ?? 30000,max_concurrency:plugin.settings?.max_concurrency ?? 1,max_output_bytes:plugin.settings?.max_output_bytes ?? 65536}
    scopeMode.value=plugin.settings?.allowed_chats == null ? 'all' : 'selected'
    scopeText.value=(plugin.settings?.allowed_chats || []).join('\n')
    baseline.value=signature()
  }
  let disposed=false
  let timer
  let fetching=false
  let loadRevision = 0
  async function load(force = false) {
    if (disposed || (fetching && force !== true)) return
    const revision = ++loadRevision
    fetching=true
    const loadedCapabilityRevision = capabilityRevision
    try {
      const [pluginsResponse, capResponse] = await Promise.all([api.get('/plugins/list'),api.get('/capabilities')])
      if (disposed || revision !== loadRevision) return
      plugins.value=pluginsResponse.data.plugins || []
      if (loadedCapabilityRevision === capabilityRevision) capabilities.value=capResponse.data.capabilities || []
      if (detail.value && (!baseline.value || !formDirty.value)) resetDraft(detail.value)
      loadError.value=''
      if (activeTab.value === 'links' && !watchBusy.value) await loadWatches()
    } catch(e) {
      if (!disposed && revision === loadRevision) loadError.value=e.response?.data?.error || '无法获取插件详情'
    } finally {
      if (revision === loadRevision) { loading.value=false; fetching=false }
    }
  }
  watch(() => route.params.name, () => {
    baseline.value='';saved.value='';actionError.value='';connectionResult.value='';showAdvanced.value=false;authBusy.value=false;scopeEditor.value=null
    void load(true)
  })
  watch(activeTab, tab => { if (tab === 'links') void loadWatches() })
  async function saveConfig() {
    const plugin=detail.value
    if (!plugin || busy.value || authBusy.value || plugin.updating || plugin.pending_restart || !formDirty.value) return
    busy.value=true
    actionError.value=''
    saved.value=''
    try {
      const settings={...plugin.settings,...limits.value,config:{...plugin.settings?.config}}
      for (const field of plugin.config_fields || []) {
        const value=configDraft.value[field.key]
        if (field.secret) {
          delete settings.config[field.key]
          if (clearSecrets.value[field.key]) settings.config[field.key]=''
          else if (value) settings.config[field.key]=value
        } else settings.config[field.key]=value
      }
      settings.allowed_chats=scopeMode.value==='all'?null:[...new Set(scopeText.value.split(/[\s,，]+/).filter(Boolean))]
      await api.post('/plugins/config',{name:plugin.name,settings})
      if (disposed || route.params.name !== plugin.name) return
      saved.value='submitted'
      connectionResult.value=''
      baseline.value=signature()
      await load(true)
    } catch(e) {
      if (route.params.name === plugin.name) actionError.value=e.response?.data?.error || '保存配置失败'
    }
    finally {busy.value=false}
  }
  async function toggle(enabled) {
    if (!detail.value || busy.value || authBusy.value || formDirty.value || detail.value.updating || detail.value.pending_restart) return
    busy.value=true
    actionError.value=''
    try {
      const response=await api.post('/plugins/toggle',{name:detail.value.name,enabled})
      message.info(response.data.applying?'插件状态正在应用':'插件状态已更新')
      await load(true)
    } catch(e) {actionError.value=e.response?.data?.error || '更改启停状态失败'}
    finally {busy.value=false}
  }
  async function poll() {
    if (!disposed && !document.hidden && !busy.value && !capabilityBusy.value) await load()
    if (!disposed) timer=setTimeout(poll,2500)
  }
  onMounted(() => {void poll()})
  onUnmounted(() => {disposed=true;clearTimeout(timer)})

  return () => (
    <div class="yt-page plugin-settings">
      <div class="topbar">
        <NButton text onClick={$event => { router.push('/plugins') }} aria-label="返回插件列表">{"〈 返回插件"}</NButton>
      </div>
      {(loadError.value) ? <NAlert type="error" bordered={false}>
        {loadError.value}
        {" "}
        <NButton text onClick={load}>{"重试"}</NButton>
      </NAlert> : null}
      {(loading.value) ? <NSkeleton height="360px" /> : (detail.value) ? <Fragment>
        <header class="yt-page-head plugin-heading">
          <div>
            <h1 class="yt-page-title" tabindex="-1">{detail.value.display_name || detail.value.name}</h1>
            <p>{detail.value.presentation?.purpose || detail.value.description}</p>
          </div>
          <div class="heading-right">
            <NTag size="small" type={stateTag.value} bordered={false}>{detailStatus.value.label}</NTag>
            <NSwitch
              value={detail.value.enabled}
              loading={busy.value || detail.value.updating}
              disabled={busy.value || authBusy.value || formDirty.value || detail.value.updating || detail.value.pending_restart}
              aria-label="启用插件"
              onUpdateValue={toggle}
             />
          </div>
        </header>
        {(detail.value.error) ? <NAlert type="warning" bordered={false}>{detail.value.error}</NAlert> : null}
        {(detail.value.pending_reload && !detail.value.error) ? <NAlert type="warning" bordered={false}>{"配置尚未应用，请检查连接配置后重试。"}</NAlert> : null}
        {(detail.value.pending_restart) ? <NAlert type="error" bordered={false}>{"插件无法安全停止，需要重启云团服务。"}</NAlert> : null}
        {(actionError.value) ? <NAlert type="error" bordered={false} closable onClose={$event => { actionError.value = '' }}>{actionError.value}</NAlert> : null}
        <NTabs onUpdateValue={$event => { activeTab.value = $event }} value={activeTab.value} type="line" animated>
          <NTabPane name="overview" tab="概览">
            <div class="section-grid">
              <section class="panel">
                <h2>{"命令入口"}</h2>
                <div class="examples">
                  {((commands.value) ?? []).map((command) => (<code key={command}>{command}</code>))}
                  {(!commands.value.length) ? <span>{"启用插件后显示可用命令"}</span> : null}
                </div>
                {(detail.value.presentation?.examples?.length) ? <Fragment>
                  <div class="small-label">{"用法示例"}</div>
                  <div class="examples">
                    {((detail.value.presentation.examples) ?? []).map((example) => (<span key={example}>{example}</span>))}
                  </div>
                </Fragment> : null}
              </section>
              <section class="panel">
                <h2>{isConnector.value ? '连接与授权' : '使用设置'}</h2>
                {(connectorGuide.value) ? <p>{connectorGuide.value.help}</p> : (detail.value.requires_onebot) ? <p>{"通过 OneBot 执行，实际调用受当前 QQ 账号和所在会话的权限约束。"}</p> : null}
                <div class="overview-actions">
                  <NButton size="small" secondary onClick={$event => { activeTab.value='config' }}>{isConnector.value ? '前往连接账号' : '前往配置'}</NButton>
                  <NButton size="small" secondary onClick={$event => { activeTab.value='skills' }}>{"查看能力与授权"}</NButton>
                  {(connectorGuide.value?.url) ? <a href={connectorGuide.value.url} target="_blank" rel="noopener noreferrer" class="official-link">{"查看官方授权及安装说明 ↗"}</a> : null}
                </div>
              </section>
            </div>
          </NTabPane>
          <NTabPane name="config" tab="连接配置">
            {(detail.value.name === 'self-manager') ? <RuntimeExtensions disabled={!detail.value.loaded || busy.value || detail.value.updating || detail.value.pending_restart} /> : null}
            {(detail.value.name === 'douyin') ? <DouyinAuth
              disabled={formDirty.value || busy.value || detail.value.updating || detail.value.pending_restart}
              onConnected={$event => { load(true) }}
              onBusy={$event => { authBusy.value=$event }}
             /> : (isConnector.value) ? <ConnectorAuth
              key={detail.value.name}
              name={detail.value.name}
              disabled={formDirty.value || busy.value || detail.value.updating || detail.value.pending_restart}
              onConnected={$event => { load(true) }}
              onBusy={$event => { authBusy.value=$event }}
             /> : null}
            {(isConnector.value) ? <div class="yt-toolbar connector-actions">
              <NButton
                size="small"
                secondary
                loading={checkingConnection.value}
                disabled={!canCheckConnection.value}
                onClick={checkConnection}
              >{"检查连接"}</NButton>
              <NButton size="small" text onClick={$event => { showAdvanced.value=!showAdvanced.value }}>{showAdvanced.value ? '收起高级配置' : '高级配置与调用限制'}</NButton>
            </div> : null}
            {(connectionResult.value) ? <NAlert type={connectionFailed.value ? 'error' : 'success'} bordered={false} class="connection-result">{connectionResult.value}</NAlert> : null}
            <section style={(!isConnector.value || showAdvanced.value) ? undefined : { display: 'none' }} class="panel">
              <div class="config-heading">
                <h2>{"插件设置"}</h2>
                {(formDirty.value) ? <span class="unsaved">{"未保存"}</span> : null}
              </div>
              <NForm
                labelPlacement="top"
                showFeedback={false}
                disabled={busy.value || authBusy.value || detail.value.pending_restart}
                class="settings-form"
              >
                {((detail.value.config_fields || []) ?? []).map((field) => (<NFormItem key={field.key} label={field.label}>
                  {(field.kind === 'choice') ? <NSelect
                    onUpdateValue={$event => { configDraft.value[field.key] = $event }}
                    value={configDraft.value[field.key]}
                    options={field.options || []}
                   /> : (field.kind === 'boolean') ? <NSwitch
                    onUpdateValue={$event => { configDraft.value[field.key] = $event }}
                    value={configDraft.value[field.key]}
                    aria-label={field.label}
                   /> : (field.kind === 'integer') ? <NInputNumber
                    onUpdateValue={$event => { configDraft.value[field.key] = $event }}
                    value={configDraft.value[field.key]}
                    precision={0}
                   /> : <div class="field-input">
                    <NInput
                      onUpdateValue={$event => { configDraft.value[field.key] = $event }}
                      value={configDraft.value[field.key]}
                      type={field.secret ? 'password' : 'text'}
                      placeholder={field.secret ? (field.has_value ? '已保存，留空保持不变' : '尚未配置') : ''}
                      autocomplete={field.secret ? 'off' : 'on'}
                      inputProps={{'aria-label':field.label}}
                     />
                    {(field.secret) ? <div class="field-help">
                      {field.has_value ? '密钥已保存（不显示明文）' : '尚未设置密钥'}
                      {" "}
                      {(field.has_value) ? <NCheckbox onUpdateChecked={$event => { clearSecrets.value[field.key] = $event }} checked={clearSecrets.value[field.key]}>{"清除密钥"}</NCheckbox> : null}
                    </div> : null}
                  </div>}
                </NFormItem>))}
                <NCollapse>
                  <NCollapseItem title="调用限制及适用会话" name="advanced">
                    <NFormItem label="超时（秒）">
                      <NInputNumber onUpdateValue={$event => { timeoutSeconds.value = $event }} value={timeoutSeconds.value} min={0.1} max={360} />
                    </NFormItem>
                    <NFormItem label="最大并发数">
                      <NInputNumber
                        onUpdateValue={$event => { limits.value.max_concurrency = $event }}
                        value={limits.value.max_concurrency}
                        min={1}
                        max={16}
                        precision={0}
                       />
                    </NFormItem>
                    <NFormItem label="最大文字结果（KiB）">
                      <NInputNumber onUpdateValue={$event => { outputKiB.value = $event }} value={outputKiB.value} min={1} max={1024} />
                    </NFormItem>
                    <NFormItem label="会话范围">
                      <NSelect
                        onUpdateValue={$event => { scopeMode.value = $event }}
                        value={scopeMode.value}
                        options={[{label:'全部会话',value:'all'},{label:'仅指定会话',value:'selected'}]}
                       />
                    </NFormItem>
                    {(scopeMode.value === 'selected') ? <NInput
                      onUpdateValue={$event => { scopeText.value = $event }}
                      value={scopeText.value}
                      type="textarea"
                      placeholder="每行填写一个会话 ID"
                     /> : null}
                  </NCollapseItem>
                </NCollapse>
              </NForm>
              <div class="settings-actions">
                <span aria-live="polite">{saveFeedback.value}</span>
                <NButton
                  disabled={busy.value || authBusy.value || detail.value.updating || !formDirty.value}
                  onClick={$event => { resetDraft(detail.value) }}
                >{"撤销修改"}</NButton>
                <NButton
                  type="primary"
                  loading={busy.value}
                  disabled={busy.value || authBusy.value || detail.value.updating || detail.value.pending_restart || !formDirty.value}
                  onClick={saveConfig}
                >{"保存并应用"}</NButton>
              </div>
            </section>
          </NTabPane>
          <NTabPane name="skills" tab="Skills / Tools">
            <PluginPreflight key={detail.value.name} plugin={detail.value} capabilities={capabilities.value} />
            <section class="panel">
              <h2>{"已注册能力"}</h2>
              <p>{"管理技能与工具的启用状态和适用范围。"}</p>
              {((detail.value.skills || []) ?? []).map((skill) => (<div key={skill.name} class="capability">
                <div>
                  <code>{skill.name}</code>
                  <p>{skill.description}</p>
                  <small>{(skill.commands || []).join(' · ') || '自然语言调用'}</small>
                </div>
                <div class="capability-actions">
                  {(capability(skill.name,'skill')) ? <NButton
                    size="tiny"
                    secondary
                    disabled={busy.value || capabilityBusy.value}
                    aria-label={`编辑技能 ${skill.name} 的会话范围`}
                    onClick={$event => { editCapabilityScope(skill.name,'skill') }}
                  >{scopeLabel(skill.name,'skill')}</NButton> : null}
                  <NSwitch
                    value={capabilityEnabled(skill.name,'skill')}
                    disabled={busy.value || capabilityBusy.value || !capability(skill.name,'skill')}
                    aria-label={`技能 ${skill.name}`}
                    onUpdateValue={value => toggleCapability(skill.name,'skill',value)}
                   />
                </div>
              </div>))}
              {((detail.value.tools || []) ?? []).map((tool) => (<div key={tool.name} class="capability">
                <div>
                  <code>{tool.name}</code>
                  <p>{capability(tool.name,'tool')?.description || tool.description}</p>
                  <small>
                    {"Tool · 累计调用 "}
                    {capability(tool.name,'tool')?.calls || 0}
                    {" 次"}
                  </small>
                  {(capability(tool.name,'tool')?.tool_contract) ? <details class="tool-contract">
                    <summary>{"调用参数"}</summary>
                    <pre class="tool-schema">
                      {JSON.stringify(capability(tool.name,'tool').tool_contract.input_schema,null,2)}
                    </pre>
                    <small>
                      {capability(tool.name,'tool').tool_contract.policy?.effect || 'unknown'}
                      {" · "}
                      {capability(tool.name,'tool').tool_contract.policy?.timeout_ms || 0}
                      {" ms"}
                    </small>
                  </details> : null}
                </div>
                <div class="capability-actions">
                  {(capability(tool.name,'tool')) ? <NButton
                    size="tiny"
                    secondary
                    disabled={busy.value || capabilityBusy.value}
                    aria-label={`编辑工具 ${tool.name} 的会话范围`}
                    onClick={$event => { editCapabilityScope(tool.name,'tool') }}
                  >{scopeLabel(tool.name,'tool')}</NButton> : null}
                  <NSwitch
                    value={capabilityEnabled(tool.name,'tool')}
                    disabled={busy.value || capabilityBusy.value || !capability(tool.name,'tool')}
                    aria-label={`工具 ${tool.name}`}
                    onUpdateValue={value => toggleCapability(tool.name,'tool',value)}
                   />
                </div>
              </div>))}
              {(!detail.value.skills?.length && !detail.value.tools?.length) ? <p>{"启用插件并完成配置后，将在这里看到工具和 Skill。"}</p> : null}
            </section>
          </NTabPane>
          {(detail.value.name === 'quark-drive') ? <NTabPane name="links" tab="分享守护">
            <section class="panel">
              <h2>{"分享链接每日检查"}</h2>
              <p>
                {"默认每天北京时间 09:00，通过夸克官方 CLI 检查已登记的分享 URL。此功能只做只读检测、保存结果，不会在平台限制或链接异常时自动换链。网络失败不等于违规封禁。"}
              </p>
              <div class="watch-form">
                <NInput
                  onUpdateValue={$event => { watchTitle.value = $event }}
                  value={watchTitle.value}
                  placeholder="任务名称（可选）"
                  aria-label="守护任务名称"
                 />
                <NInput
                  onUpdateValue={$event => { watchUrl.value = $event }}
                  value={watchUrl.value}
                  placeholder="https://pan.quark.cn/s/..."
                  aria-label="夸克分享链接"
                 />
                <NButton type="primary" loading={watchBusy.value} disabled={watchBusy.value || !watchUrl.value.trim()} onClick={addWatch}>{"添加每日检查"}</NButton>
              </div>
              {(watchError.value) ? <NAlert type="error" bordered={false} closable onClose={$event => { watchError.value = '' }}>{watchError.value}</NAlert> : null}
              {(!watches.value.length) ? <div class="watch-empty">{"尚未登记分享链接。先在「连接配置」启用并授权夸克插件，然后添加链接。"}</div> : null}
              {((watches.value) ?? []).map((item) => (<div key={item.id} class="watch-item">
                <div class="watch-info">
                  <strong>{item.title}</strong>
                  <a href={item.resource_key} target="_blank" rel="noopener noreferrer">{item.resource_key}</a>
                  <small>
                    {"状态："}
                    {watchStatus(item.last_status)}
                    {" · 下次检查："}
                    {fmtTime(item.next_run_at)}
                  </small>
                  {(item.last_run_at) ? <small>
                    {"最近检查："}
                    {fmtTime(item.last_run_at)}
                  </small> : null}
                  {(item.last_summary) ? <small>{item.last_summary}</small> : null}
                </div>
                <div class="watch-actions">
                  <NSwitch
                    value={item.enabled}
                    disabled={watchBusy.value}
                    aria-label={`启用守护 ${item.id}`}
                    onUpdateValue={enabled => toggleWatch(item,enabled)}
                   />
                  <NButton
                    size="small"
                    loading={watchBusy.value && watchBusyId.value===item.id}
                    disabled={watchBusy.value || !item.enabled}
                    onClick={$event => { checkWatch(item) }}
                  >{"立即检查"}</NButton>
                  <NButton size="small" tertiary type="error" disabled={watchBusy.value} onClick={$event => { removeWatch(item) }}>{"删除"}</NButton>
                </div>
              </div>))}
              <p class="watch-caution">{"需要官方 CLI 已登录；定时检查复用云团已有 Tool 权限和插件调用统计。检查失败只记录异常，不会自动重新分享。"}</p>
            </section>
          </NTabPane> : null}
          <NTabPane name="runtime" tab="运行记录">
            <section class="panel">
              <h2>{"调用状态"}</h2>
              <p>{"本次服务启动后的调用统计。"}</p>
              <dl class="stats">
                <div>
                  <dt>{"执行中"}</dt>
                  <dd>{detail.value.invocations?.active || 0}</dd>
                </div>
                <div>
                  <dt>{"成功"}</dt>
                  <dd>{detail.value.invocations?.succeeded || 0}</dd>
                </div>
                <div>
                  <dt>{"失败"}</dt>
                  <dd>{detail.value.invocations?.failed || 0}</dd>
                </div>
                <div>
                  <dt>{"最近耗时"}</dt>
                  <dd>{pluginDuration(detail.value.invocations?.last_duration_ms)}</dd>
                </div>
              </dl>
              {(detail.value.invocations?.last_error) ? <NAlert type="warning" bordered={false}>{detail.value.invocations.last_error}</NAlert> : null}
            </section>
            <PluginHistory key={detail.value.name} name={detail.value.name} />
          </NTabPane>
        </NTabs>
        <NModal
          show={!!scopeEditor.value}
          preset="card"
          title="编辑会话范围"
          class="capability-scope-dialog"
          style={{ width: 'min(480px, calc(100vw - 32px))' }}
          closable={!capabilityBusy.value}
          maskClosable={!capabilityBusy.value}
          closeOnEsc={!capabilityBusy.value}
          onUpdateShow={closeCapabilityScope}
        >
          {(scopeEditor.value) ? <Fragment>
            <p>
              <code>{scopeEditor.value.name}</code>
              {" · "}
              {scopeEditor.value.kind === 'tool' ? 'Tool' : 'Skill'}
            </p>
            <p>{"此范围与插件设置、账号权限共同生效。"}</p>
            <NForm disabled={capabilityBusy.value} showFeedback={false}>
              <NFormItem label="允许调用的会话">
                <NSelect
                  onUpdateValue={$event => { scopeEditor.value.mode = $event }}
                  value={scopeEditor.value.mode}
                  aria-label="允许调用的会话"
                  options={[{label:'全部会话',value:'all'},{label:'仅指定会话',value:'selected'}]}
                 />
              </NFormItem>
              {(scopeEditor.value.mode === 'selected') ? <NFormItem label="会话 ID">
                <NInput
                  onUpdateValue={$event => { scopeEditor.value.text = $event }}
                  value={scopeEditor.value.text}
                  type="textarea"
                  inputProps={{'aria-label':'会话 ID'}}
                  placeholder="每行填写一项，如 group:123456 或 private:dm_123456"
                 />
              </NFormItem> : null}
            </NForm>
            {(scopeEditor.value.error) ? <NAlert type="error" bordered={false}>{scopeEditor.value.error}</NAlert> : null}
            <div class="settings-actions">
              <NButton disabled={capabilityBusy.value} onClick={$event => { closeCapabilityScope(false) }}>{"取消"}</NButton>
              <NButton type="primary" loading={capabilityBusy.value} onClick={saveCapabilityScope}>{"保存范围"}</NButton>
            </div>
          </Fragment> : null}
        </NModal>
      </Fragment> : (!loadError.value) ? <EmptyState title="该插件不存在或未编译安装" /> : null}
    </div>
  )
})
