import { api } from '../api'
import { NAlert, NButton, NCard, NForm, NFormItem, NInput, NSwitch, NTag } from '../controls'
import { classes, computed, onMounted, onUnmounted, ref, screen } from '../screen'
import './Platform.css'

export default screen(function Platform(props) {
  const platforms = [
    {
      id:'onebot', title:'OneBot 11', description:'通过 NapCat 连接 QQ。',
      configKey:'napcat', addressKey:'listen_addr', secretKey:'token',
      defaultEnabled:true, defaultAddress:'127.0.0.1:6199',
      addressLabel:'监听地址', addressPlaceholder:'127.0.0.1:6199', secretLabel:'连接 Token',
      endpoint:{label:'反向 WebSocket', format:address => `ws://${address}/ws`},
    },
    {
      id:'qq_official', title:'QQ 官方机器人', description:'接收单聊和群消息，支持文字、单张图片、表情与生图结果回复。图片最多 8MiB；群全量消息由 QQ 群授权。',
      configKey:'qq_official', addressKey:'app_id', secretKey:'app_secret',
      defaultEnabled:false, defaultAddress:'',
      addressLabel:'AppID', addressPlaceholder:'开放平台的机器人 AppID', secretLabel:'AppSecret',
      help:{url:'https://q.qq.com/',label:'QQ 开放平台'},
    },
  ]
  const byId = Object.fromEntries(platforms.map(platform => [platform.id,platform]))
  const labels = {online:'已连接', offline:'未连接', disabled:'未启用', connecting:'连接中', reconnecting:'重连中', error:'连接异常'}
  const statuses = ref([])
  const status = id => statuses.value.find(item => item.id === id)
  const forms = ref(Object.fromEntries(platforms.map(platform => [platform.id,{
    enabled:platform.defaultEnabled,address:platform.defaultAddress,secret:'',hasSecret:false,
  }])))
  const feedback = ref({})
  const savedAddresses = ref(Object.fromEntries(platforms.map(platform => [platform.id,platform.defaultAddress])))
  const loading = ref(false)
  const saving = ref('')
  const restarting = ref(false)
  const busy = computed(() => !!saving.value || restarting.value)
  const configReady = ref(false)
  const loadError = ref('')
  const statusError = ref('')

  async function loadStatuses() {
    try {
      const {data} = await api.get('/platforms')
      statuses.value = data.platforms || []
      statusError.value = ''
    } catch {
      statuses.value = []
      statusError.value = '无法获取运行状态'
    }
  }

  function readSection(config, id) {
    const platform = byId[id]
    const section = config[platform.configKey] || {}
    forms.value[id] = {
      enabled: section.enabled ?? platform.defaultEnabled,
      address: section[platform.addressKey] ?? platform.defaultAddress,
      secret: '',
      hasSecret: !!section[platform.secretKey],
    }
    savedAddresses.value[id] = forms.value[id].address
  }

  async function load() {
    if (loading.value) return
    loading.value = true
    const statusRequest = loadStatuses()
    try {
      const {data} = await api.get('/config')
      for (const {id} of platforms) readSection(data.config || {}, id)
      configReady.value = true
      loadError.value = ''
    } catch (e) {
      loadError.value = e.response?.data?.error || '无法读取平台配置'
    } finally {
      await statusRequest
      loading.value = false
    }
  }

  async function save(id, restart) {
    if (busy.value || !configReady.value) return
    saving.value = id
    delete feedback.value[id]
    const {configKey:key,addressKey,secretKey} = byId[id]
    const form = forms.value[id]
    try {
      const response = await api.get('/config')
      const config = response.data.config || {}
      const section = {...config[key], enabled:form.enabled, [addressKey]:form.address.trim()}
      delete section.memory_links
      if (form.secret) section[secretKey] = form.secret.trim()
      const {data} = await api.post('/config', {config:{...config,[key]:section}})
      if (form.secret) section[secretKey] = '***'
      readSection({[key]:section}, id)
      const needsRestart = (data.requires_restart || []).some(item => item.includes(key))
      feedback.value[id] = {ok:true,message:needsRestart ? '已保存，重启云团后生效。' : '配置已保存。'}
    } catch (e) {
      feedback.value[id] = {ok:false,message:e.response?.data?.error || e.message || '保存失败'}
      return
    } finally { saving.value = '' }
    if (!restart) return
    restarting.value = true
    try {
      await api.post('/config/restart')
      feedback.value[id] = {ok:true,message:'正在重启云团…'}
      restartTimer = setTimeout(() => window.location.reload(), 3200)
    } catch (e) {
      restarting.value = false
      feedback.value[id] = {ok:false,message:e.response?.data?.error || '配置已保存，重启请求未确认。'}
    }
  }

  let timer
  let restartTimer
  onMounted(() => {
    void load()
    timer = setInterval(() => { if (!document.hidden && !busy.value && !loading.value) void loadStatuses() }, 5000)
  })
  onUnmounted(() => { clearInterval(timer); clearTimeout(restartTimer) })

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <h1 class="yt-page-title" tabindex="-1">{"平台接入"}</h1>
        <NButton size="small" secondary loading={loading.value} disabled={busy.value} onClick={load}>{"刷新"}</NButton>
      </div>
      {(loadError.value) ? <NAlert type="error" bordered={false}>{loadError.value}</NAlert> : null}
      {(statusError.value) ? <NAlert type="warning" bordered={false}>{statusError.value}</NAlert> : null}
      <div class="platform-grid">
        {((platforms) ?? []).map((platform) => (<NCard
          key={platform.id}
          size="small"
          title={platform.title}
          slots={{ headerExtra: () => (<>
            <NTag
              size="small"
              type={status(platform.id)?.state === 'online' ? 'success' : status(platform.id)?.state === 'error' ? 'error' : 'default'}
            >{labels[status(platform.id)?.state] || '状态未知'}</NTag>
          </>) }}
        >
          <p class="platform-description">{platform.description}</p>
          <dl class="platform-facts">
            <div>
              <dt>{"运行账号"}</dt>
              <dd class="mono">{status(platform.id)?.account || '—'}</dd>
            </div>
            {(platform.endpoint) ? <div>
              <dt>{platform.endpoint.label}</dt>
              <dd class="mono">{platform.endpoint.format(savedAddresses.value[platform.id])}</dd>
            </div> : null}
          </dl>
          {(status(platform.id)?.detail) ? <NAlert type="warning" bordered={false} class="platform-detail">{status(platform.id)?.detail}</NAlert> : null}
          <NForm showFeedback={false} disabled={busy.value || !configReady.value}>
            <NFormItem label="启用接入">
              <NSwitch
                onUpdateValue={$event => { forms.value[platform.id].enabled = $event }}
                value={forms.value[platform.id].enabled}
                aria-label={`启用 ${platform.title}`}
               />
            </NFormItem>
            <NFormItem label={platform.addressLabel}>
              <NInput
                onUpdateValue={$event => { forms.value[platform.id].address = $event }}
                value={forms.value[platform.id].address}
                placeholder={platform.addressPlaceholder}
                inputProps={{'aria-label':platform.addressLabel}}
               />
            </NFormItem>
            <NFormItem label={platform.secretLabel}>
              <NInput
                onUpdateValue={$event => { forms.value[platform.id].secret = $event }}
                value={forms.value[platform.id].secret}
                type="password"
                showPasswordOn="click"
                inputProps={{'aria-label':platform.secretLabel,autocomplete:'new-password'}}
                placeholder={forms.value[platform.id].hasSecret ? '已设置，留空保留原值' : '尚未设置'}
               />
            </NFormItem>
          </NForm>
          {(platform.help) ? <a href={platform.help.url} target="_blank" rel="noopener noreferrer">
            {platform.help.label}
            {" ↗"}
          </a> : null}
          <div class="form-actions">
            <NButton
              type="primary"
              size="small"
              loading={saving.value === platform.id}
              disabled={busy.value || !configReady.value}
              onClick={$event => { save(platform.id, false) }}
            >{"保存配置"}</NButton>
            <NButton size="small" secondary disabled={busy.value || !configReady.value} onClick={$event => { save(platform.id, true) }}>{"保存并重启云团"}</NButton>
          </div>
          {(feedback.value[platform.id]) ? <p role="status" class={classes(['save-msg', feedback.value[platform.id].ok ? 'ok' : 'fail'])}>{feedback.value[platform.id].message}</p> : null}
        </NCard>))}
      </div>
    </div>
  )
})
