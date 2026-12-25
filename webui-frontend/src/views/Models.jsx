import { api } from '../api'
import EmptyState from '../components/EmptyState'
import ProviderCard from '../components/ProviderCard'
import YtIcon from '../components/YtIcon'
import axios from 'axios'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NGi, NGrid, NInput, NSelect, NSkeleton, NSpace, NSpin, NTag } from '../controls'
import { classes, computed, onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './Models.css'

export default screen(function Models(props) {
  /** @type {import('@preact/signals').Signal<Record<string, { base_url: string, modelsText: string, api_key_env: string, api_key_present: boolean, protocol: string }>>} */
  const providers = ref({})
  const roles = ref({
    decision: { provider: null, model: '', reasoning_effort: null, tool_protocol: 'json' },
    bot_chat: { provider: null, model: '', reasoning_effort: null, tool_protocol: 'json' },
    agent_exec: { provider: null, model: '', reasoning_effort: null, tool_protocol: 'json' },
  })
  const toolProtocolOptions = [{ label: 'JSON 动作（兼容）', value: 'json' }, { label: '原生 tool_calls', value: 'native' }]
  const reasoningOptions = [
    { label: 'low · 轻量思考', value: 'low' },
    { label: 'medium · 平衡', value: 'medium' },
    { label: 'high · 深入思考', value: 'high' },
  ]
  const reasoningHints = {
    decision: '建议 low，优先快速判断是否回应及使用什么能力',
    bot_chat: '建议 high，为组织回答和核实依据留更多思考空间',
    agent_exec: '按任务复杂度选择，留空沿用服务商设置',
  }
  function applyRecommendedReasoning() {
    roles.value.decision.reasoning_effort = 'low'
    roles.value.bot_chat.reasoning_effort = 'high'
  }
  const roleNames = ['decision', 'bot_chat', 'agent_exec']
  const roleIcons = { decision: 'trace', bot_chat: 'chat', agent_exec: 'tasks' }
  const roleLabels = {
    decision: 'Router',
    bot_chat: 'Chat',
    agent_exec: 'Agent',
  }
  const newName = ref('')
  const saving = ref(false)
  const loading = ref(false)
  const loaded = ref(false)
  const savedSignature = ref('')
  const msg = ref('')
  const ok = ref(false)
  /** @type {import('@preact/signals').Signal<Record<string, { state: string, latency: number|null, model: string, error: string }>>} */
  const tests = ref({
    decision: { state: 'idle', latency: null, model: '', error: '' },
    bot_chat: { state: 'idle', latency: null, model: '', error: '' },
    agent_exec: { state: 'idle', latency: null, model: '', error: '' },
  })

  const providerOptions = computed(() => Object.keys(providers.value).map((n) => ({ label: n, value: n })))
  const providerList = computed(() => Object.entries(providers.value).map(([name, p]) => ({ name, p })))
  const dirty = computed(() => loaded.value && JSON.stringify(configPayload()) !== savedSignature.value)
  const testEpoch = { decision: 0, bot_chat: 0, agent_exec: 0 }
  const lifecycle = new AbortController()
  let disposed = false
  onUnmounted(() => { disposed = true; lifecycle.abort() })

  watch([providers, roles], () => {
    msg.value = ''
    for (const r of roleNames) {
      testEpoch[r]++
      tests.value[r] = { state: 'idle', latency: null, model: '', error: '' }
    }
  }, { deep: true, flush: 'sync' })

  function providerUsage(name) {
    return roleNames.filter((r) => roles.value[r].provider === name)
  }

  function modelOptions(role) {
    const provider = providers.value[roles.value[role].provider]
    const models = (provider?.modelsText || '').split(',').map((s) => s.trim()).filter(Boolean)
    const current = roles.value[role].model?.trim()
    if (current && !models.includes(current)) models.unshift(current)
    return [...new Set(models)].map((model) => ({ label: model, value: model }))
  }
  const roleModelOptions = computed(() => Object.fromEntries(roleNames.map(r => [r, modelOptions(r)])))

  function applyConfig(data) {
    const ps = data.providers?.provider || {}
    /** @type {Record<string, { base_url: string, modelsText: string, api_key_env: string, api_key_present: boolean, protocol: string }>} */
    const next = {}
    for (const [name, p] of Object.entries(ps)) {
      next[name] = {
        base_url: p.base_url || '',
        modelsText: (p.models || []).join(', '),
        api_key_env: '',
        api_key_present: !!p.api_key_present,
        protocol: 'openai_chat',
      }
    }
    providers.value = next
    const rs = data.providers?.roles || {}
    for (const r of roleNames) {
      roles.value[r] = rs[r]
        ? { provider: rs[r].provider, model: rs[r].model, reasoning_effort: rs[r].reasoning_effort ?? null, tool_protocol: rs[r].tool_protocol || 'json' }
        : { provider: null, model: '', reasoning_effort: null, tool_protocol: 'json' }
    }
    savedSignature.value = JSON.stringify(configPayload())
    loaded.value = true
  }

  async function load() {
    if (loading.value) return
    loading.value = true
    try {
      const { data } = await api.get('/config', { signal: lifecycle.signal })
      if (disposed) return
      applyConfig(data)
    } catch (e) {
      if (disposed) return
      ok.value = false
      msg.value = axios.isAxiosError(e) ? (e.response?.data?.error || '加载配置失败') : '加载配置失败'
    } finally {
      loading.value = false
    }
  }

  onMounted(load)

  async function testRole(r) {
    if (saving.value || tests.value[r].state === 'loading') return
    if (!await save()) {
      tests.value[r] = { state: 'fail', latency: null, model: roles.value[r].model, error: msg.value || '配置尚未保存，未发起测试' }
      return
    }
    const model = roles.value[r].model
    const effort = roles.value[r].reasoning_effort
    const protocol = roles.value[r].tool_protocol
    const epoch = ++testEpoch[r]
    tests.value[r] = { state: 'loading', latency: null, model: '', error: '' }
    try {
      const { data } = await api.post('/llm/test', { role: r }, { timeout: 65000 })
      if (epoch !== testEpoch[r]) return
      if (data.ok && data.model !== model) throw new Error(`实际测试模型 ${data.model} 与所选模型 ${model} 不一致`)
      if (data.ok && (data.reasoning_effort ?? null) !== effort) throw new Error('实际测试的思考强度与所选配置不一致')
      if (data.ok && (data.tool_protocol || 'json') !== protocol) throw new Error('实际测试的工具协议与所选配置不一致')
      tests.value[r] = {
        state: data.ok ? 'ok' : 'fail',
        latency: data.latency_ms ?? null,
        model: data.model || '',
        error: data.error || '',
      }
    } catch (e) {
      if (epoch !== testEpoch[r]) return
      const err = axios.isAxiosError(e) ? (e.response?.data?.error || '请求失败') : (e.message || '请求失败')
      tests.value[r] = { state: 'fail', latency: null, model, error: `测试 ${model}：${err}` }
    }
  }

  const newNameError = ref('')
  function addProvider() {
    const n = newName.value.trim()
    if (!n) {
      newNameError.value = '请先输入服务商标识名称（如 openai 或 deepseek）'
      return
    }
    if (providers.value[n]) {
      newNameError.value = `服务商 "${n}" 已存在`
      return
    }
    newNameError.value = ''
    providers.value[n] = { base_url: '', modelsText: '', api_key_env: '', api_key_present: false, protocol: 'openai_chat' }
    newName.value = ''
  }

  function delProvider(n) {
    delete providers.value[n]
    for (const r of roleNames) {
      if (roles.value[r].provider === n) roles.value[r].provider = null
    }
  }

  function configPayload() {
    const provider = {}
    for (const name of Object.keys(providers.value).sort()) {
      const p = providers.value[name]
      provider[name] = {
        base_url: p.base_url,
        api_key_env: p.api_key_env,
        models: p.modelsText.split(',').map((s) => s.trim()).filter(Boolean),
      }
    }
    const rolesOut = {}
    for (const r of roleNames) {
      if (roles.value[r].provider) {
        rolesOut[r] = { provider: roles.value[r].provider, model: roles.value[r].model }
        if (roles.value[r].reasoning_effort) rolesOut[r].reasoning_effort = roles.value[r].reasoning_effort
        if (r === 'agent_exec' && roles.value[r].tool_protocol === 'native') rolesOut[r].tool_protocol = 'native'
      }
    }
    return { provider, roles: rolesOut }
  }

  function routingSignature(config) {
    const provider = {}
    for (const name of Object.keys(config.provider || {}).sort()) {
      const p = config.provider[name]
      provider[name] = { base_url: p.base_url, models: p.models || [] }
    }
    const bindings = {}
    for (const r of roleNames) {
      const bind = config.roles?.[r]
      if (bind) {
        bindings[r] = { provider: bind.provider, model: bind.model }
        if (bind.reasoning_effort) bindings[r].reasoning_effort = bind.reasoning_effort
        if (bind.tool_protocol === 'native') bindings[r].tool_protocol = 'native'
      }
    }
    return JSON.stringify({ provider, roles: bindings })
  }

  async function save() {
    if (!loaded.value || loading.value || saving.value) return false
    for (const r of roleNames) {
      if (roles.value[r].provider && !roles.value[r].model?.trim()) {
        ok.value = false
        msg.value = `请为 ${roleLabels[r]} 选择模型`
        return false
      }
    }
    const requested = configPayload()
    const signature = JSON.stringify(requested)
    saving.value = true
    msg.value = ''
    try {
      const { data } = await api.post('/config', { providers: requested })
      const { data: saved } = await api.get('/config')
      if (routingSignature(requested) !== routingSignature(saved.providers || {})) {
        throw new Error('保存后回读的模型配置不一致，请重试')
      }
      if (JSON.stringify(configPayload()) !== signature) {
        ok.value = false
        msg.value = '提交的配置已保存，编辑中的新更改请再次保存'
        return false
      }
      applyConfig(saved)
      ok.value = true
      msg.value = `已保存（${(data.applied || []).join('、') || '已同步'}）`
      return true
    } catch (e) {
      ok.value = false
      msg.value = axios.isAxiosError(e) ? (e.response?.data?.error || '保存失败') : (e.message || '保存失败')
      return false
    } finally {
      saving.value = false
    }
  }

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>{"模型服务"}</h1>
          <span class="yt-page-sub mono">
            {loaded.value ? `${providerList.value.length} 个服务商` : (loading.value ? '加载中…' : '配置未加载')}
          </span>
        </div>
        <NSpace size={10}>
          {(dirty.value) ? <span class="save-msg">{"有未保存更改"}</span> : null}
          {(msg.value) ? <span class={classes(['save-msg', ok.value ? 'ok' : 'fail'])}>{msg.value}</span> : null}
          <NButton size="small" secondary loading={loading.value} disabled={saving.value || loading.value} onClick={load}>{"刷新"}</NButton>
          <NButton size="small" type="primary" loading={saving.value} disabled={!loaded.value || loading.value} onClick={save}>{"保存配置"}</NButton>
        </NSpace>
      </div>
      {(!loaded.value) ? <Fragment>
        {(loading.value) ? <div class="models-loading" role="status">
          <NSpin size="small" />
          <span>{"正在加载模型配置…"}</span>
        </div> : (msg.value) ? <NAlert type="error" bordered={false} role="alert">
          {msg.value}
          {" "}
          <NButton size="small" secondary onClick={load}>{"重新加载"}</NButton>
        </NAlert> : null}
        {(loading.value) ? <NSkeleton height="320px" sharp={false} /> : null}
      </Fragment> : null}
      {(loaded.value) ? <NCard
        title="角色模型路由"
        size="small"
        slots={{ headerExtra: () => (<>
          <NButton
            size="small"
            secondary
            disabled={!loaded.value || loading.value || saving.value}
            onClick={applyRecommendedReasoning}
          >{" 决策 low / 回复 high "}</NButton>
        </>) }}
      >
        <NGrid cols="1 m:3" xGap={16} yGap={16} responsive="screen">
          {((roleNames) ?? []).map((r) => (<NGi key={r}>
            <div class={classes("role-card", { bound: roles.value[r].provider })}>
              <div class="role-head">
                <div class="role-icon"><YtIcon name={roleIcons[r]} size={16} /></div>
                <div class="role-meta">
                  <span class="role-name mono">{roleLabels[r]}</span>
                  <span class="role-label">
                    {({ decision: '路由与任务分发', bot_chat: '自然语言回复', agent_exec: '工具与多步执行' }[r])}
                  </span>
                </div>
                <NTag size="tiny" bordered={false} type={roles.value[r].provider ? 'success' : 'default'}>{roles.value[r].provider ? '已绑定' : '未绑定'}</NTag>
              </div>
              <div class="role-fields">
                <div class="field-item">
                  <label class="field-label">{"服务商"}</label>
                  <NSelect
                    onUpdateValue={$event => { roles.value[r].provider = $event }}
                    value={roles.value[r].provider}
                    options={providerOptions.value}
                    size="small"
                    placeholder="选择 Provider"
                    clearable
                   />
                </div>
                <div class="field-item">
                  <label class="field-label">{"模型 ID"}</label>
                  <NSelect
                    onUpdateValue={$event => { roles.value[r].model = $event }}
                    value={roles.value[r].model}
                    options={roleModelOptions.value[r]}
                    size="small"
                    filterable
                    tag
                    clearable
                    placeholder="输入或选择模型 ID"
                   />
                </div>
                <div class="field-item">
                  <label class="field-label">{"思考强度"}</label>
                  <NSelect
                    onUpdateValue={$event => { roles.value[r].reasoning_effort = $event }}
                    value={roles.value[r].reasoning_effort}
                    options={reasoningOptions}
                    size="small"
                    placeholder="服务商默认"
                    clearable
                   />
                  <span class="field-label">
                    {reasoningHints[r]}
                    {"；实际效果取决于模型和服务商。"}
                  </span>
                </div>
                {(r === 'agent_exec') ? <div class="field-item">
                  <label class="field-label">{"工具协议"}</label>
                  <NSelect
                    onUpdateValue={$event => { roles.value[r].tool_protocol = $event }}
                    value={roles.value[r].tool_protocol}
                    options={toolProtocolOptions}
                    size="small"
                   />
                  <span class="field-label">{"原生模式需要服务商支持 tool_calls；连通测试不验证工具执行。"}</span>
                </div> : null}
              </div>
              <div class="role-foot">
                <NButton
                  size="tiny"
                  secondary
                  loading={tests.value[r].state === 'loading'}
                  disabled={!roles.value[r].provider || !roles.value[r].model || !loaded.value || loading.value || saving.value}
                  onClick={$event => { testRole(r) }}
                >{" 保存并测试 "}</NButton>
                {(tests.value[r].state === 'ok') ? <span class="test-badge ok mono">
                  {tests.value[r].model}
                  {roles.value[r].reasoning_effort ? ` · ${roles.value[r].reasoning_effort}` : ''}
                  {" · "}
                  {tests.value[r].latency}
                  {"ms "}
                </span> : (tests.value[r].state === 'fail') ? <span class="test-badge fail" title={tests.value[r].error}>{tests.value[r].error || '连接失败'}</span> : null}
              </div>
            </div>
          </NGi>))}
        </NGrid>
      </NCard> : null}
      {(loaded.value) ? <NCard
        title="服务端点 (Providers)"
        size="small"
        slots={{ headerExtra: () => (<>
          <div class="header-actions">
            <NInput
              onUpdateValue={$event => { newName.value = $event }}
              value={newName.value}
              size="small"
              placeholder="输入新服务商标识"
              status={newNameError.value ? 'error' : undefined}
              style="width: 190px"
              onKeyUp={$event => { if ($event.key !== 'Enter') return; (addProvider)($event) }}
             />
            <NButton size="small" type="primary" secondary onClick={addProvider}>{"新增服务商"}</NButton>
          </div>
        </>) }}
      >
        {(newNameError.value) ? <NAlert type="warning" bordered={false} size="small" style="margin-bottom: 12px">{newNameError.value}</NAlert> : null}
        {(providerList.value.length) ? <div class="provider-list">
          {((providerList.value) ?? []).map((item) => (<ProviderCard
            key={item.name}
            name={item.name}
            p={item.p}
            usage={providerUsage(item.name)}
            onDelete={$event => { delProvider(item.name) }}
           />))}
        </div> : <EmptyState title="尚未添加模型服务商" />}
      </NCard> : null}
    </div>
  )
})
