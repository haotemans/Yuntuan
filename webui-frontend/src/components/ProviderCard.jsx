import axios from 'axios'
import { api } from '../api'
import { NButton, NCollapseTransition, NInput, NPopconfirm, NSelect, NSpace, NTag } from '../controls'
import { classes, computed, ref, screen } from '../screen'
import './ProviderCard.css'

export default screen(function ProviderCard(props, emit) {
  const expanded = ref(false)
  const fetching = ref(false)
  const fetchError = ref('')
  const fetchOk = ref(false)
  const newModel = ref('')
  const availableModels = ref([])

  const protocolOptions = [
    { label: 'OpenAI Chat Completions', value: 'openai_chat' },
  ]

  const selectedModels = computed(() =>
    props.p.modelsText.split(',').map(s => s.trim()).filter(Boolean)
  )
  function isSelected(m) { return selectedModels.value.includes(m) }
  function toggleModel(m) {
    const cur = new Set(selectedModels.value)
    if (cur.has(m)) cur.delete(m); else cur.add(m)
    props.p.modelsText = [...cur].join(', ')
  }
  function addModel() {
    const m = newModel.value.trim()
    if (!m) return
    if (!selectedModels.value.includes(m)) {
      props.p.modelsText = [...selectedModels.value, m].join(', ')
    }
    newModel.value = ''
  }
  function removeModel(m) {
    props.p.modelsText = selectedModels.value.filter(x => x !== m).join(', ')
  }

  async function fetchModels() {
    fetching.value = true
    fetchError.value = ''
    fetchOk.value = false
    try {
      const { data } = props.p.api_key_env
        ? await api.post('/llm/models/probe', {
            base_url: props.p.base_url,
            api_key_env: props.p.api_key_env,
          })
        : props.p.api_key_present
          ? await api.get('/llm/models', { params: { provider: props.name } })
          : await api.post('/llm/models/probe', { base_url: props.p.base_url, api_key_env: '' })
      availableModels.value = data.models || []
      fetchOk.value = true
      if (!availableModels.value.length) fetchError.value = '远端返回空模型列表'
    } catch (e) {
      fetchError.value = axios.isAxiosError(e) ? (e.response?.data?.error || '探测失败') : '探测失败'
      availableModels.value = []
    } finally {
      fetching.value = false
    }
  }

  return () => (
    <div class="pc-wrap">
      <div class={classes("pc-row", { active: expanded.value })} onClick={$event => { expanded.value = !expanded.value }}>
        <div class="pc-icon">
          <span class={classes("pc-status-dot", { ok: props.p.api_key_present })} />
        </div>
        <div class="pc-info">
          <div class="pc-headline">
            <span class="pc-name mono">{props.name}</span>
            <NTag size="tiny" bordered={false} class="pc-tint">
              {props.p.protocol === 'openai_chat' ? 'OpenAI Chat' : props.p.protocol}
            </NTag>
            {((props.usage) ?? []).map((r) => (<NTag key={r} size="tiny" type="info" bordered={false}>{r}</NTag>))}
          </div>
          <div class="pc-sub mono">{props.p.base_url || '未配置端点地址'}</div>
        </div>
        <div class="pc-actions" onClick={$event => { $event.stopPropagation();  }}>
          <NButton size="small" secondary onClick={$event => { expanded.value = !expanded.value }}>{expanded.value ? '收起' : '编辑'}</NButton>
          <NPopconfirm
            onPositiveClick={$event => { emit('delete') }}
            slots={{ trigger: () => (<>
              <NButton size="small" quaternary type="error">{"删除"}</NButton>
            </>) }}
          >
            {" 确认删除服务商 "}
            {props.name}
            {"？ "}
          </NPopconfirm>
        </div>
      </div>
      <NCollapseTransition show={expanded.value}>
        <div class="pc-edit">
          <div class="edit-grid">
            <div class="field-block">
              <label class="field-label">{"标识名称"}</label>
              <NInput value={props.name} disabled size="small" />
            </div>
            <div class="field-block">
              <label class="field-label">{"接口协议"}</label>
              <NSelect
                onUpdateValue={$event => { props.p.protocol = $event }}
                value={props.p.protocol}
                options={protocolOptions}
                size="small"
               />
            </div>
            <div class="field-block">
              <label class="field-label">{"Base URL"}</label>
              <NInput
                onUpdateValue={$event => { props.p.base_url = $event }}
                value={props.p.base_url}
                placeholder="https://api.example.com/v1"
                size="small"
               />
            </div>
            <div class="field-block">
              <label class="field-label">{"API Key / 环境变量"}</label>
              <NInput
                onUpdateValue={$event => { props.p.api_key_env = $event }}
                value={props.p.api_key_env}
                type="password"
                showPasswordOn="click"
                placeholder={props.p.api_key_present ? '已配置，留空保持不变' : 'sk-... 或环境变量名'}
                size="small"
               />
            </div>
          </div>
          <div class="models-block">
            <div class="models-head">
              <span class="models-title">
                {"可用模型（"}
                {selectedModels.value.length}
                {"）"}
              </span>
              <NSpace size="small">
                <NInput
                  onUpdateValue={$event => { newModel.value = $event }}
                  value={newModel.value}
                  size="small"
                  placeholder="输入模型 ID"
                  style="width: 180px"
                  onKeyUp={$event => { if ($event.key !== 'Enter') return; (addModel)($event) }}
                 />
                <NButton size="small" secondary onClick={$event => { $event.stopPropagation(); (addModel)($event) }}>{"添加"}</NButton>
                <NButton
                  size="small"
                  secondary
                  loading={fetching.value}
                  disabled={!props.p.base_url}
                  onClick={$event => { $event.stopPropagation(); (fetchModels)($event) }}
                >{" 探测远端模型 "}</NButton>
              </NSpace>
            </div>
            {(fetchError.value) ? <div class="fetch-msg fail">{fetchError.value}</div> : (fetchOk.value && availableModels.value.length) ? <div class="models-cloud">
              {((availableModels.value) ?? []).map((m) => (<span
                key={m}
                class={classes("model-chip mono", { on: isSelected(m) })}
                onClick={$event => { $event.stopPropagation(); toggleModel(m) }}
              >{m}</span>))}
            </div> : null}
            {(selectedModels.value.length) ? <div class="sel-cloud">
              {((selectedModels.value) ?? []).map((m) => (<span key={m} class="model-chip sel mono" onClick={$event => { $event.stopPropagation(); removeModel(m) }}>
                {m}
                {" "}
                <span class="x">{"×"}</span>
              </span>))}
            </div> : null}
          </div>
        </div>
      </NCollapseTransition>
    </div>
  )
}, { usage: [] })
