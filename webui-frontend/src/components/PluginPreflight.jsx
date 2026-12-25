import { api } from '../api'
import { scopePreview } from '../plugin-ui'
import { NButton, NCard, NInput, NSelect, NTag } from '../controls'
import { computed, onUnmounted, ref, screen, watch } from '../screen'
import './PluginPreflight.css'

export default screen(function PluginPreflight(props) {
  /** @typedef {{name:string, kind:string, enabled:boolean, scopes?:string[]}} Capability */

  const chatTypes = [{ label:'群聊', value:'group' }, { label:'私聊', value:'private' }]
  const chatType = ref('group')
  const chatId = ref('')
  const checked = ref(false)
  const loading = ref(false)
  const onebot = ref(null)
  let request
  const validId = computed(() => /^\S{1,192}$/.test(chatId.value.trim()))
  const rows = computed(() => [['skill', props.plugin.skills], ['tool', props.plugin.tools]].flatMap(([kind, entries]) =>
    (entries || []).map(({ name }) => {
      const capability = props.capabilities.find(item => item.kind === kind && item.name === name)
      return { name, kind, reason: scopePreview(props.plugin, capability, chatType.value, chatId.value.trim(), onebot.value) }
    }),
  ))

  function clearPreview() {
    request?.abort()
    checked.value = false
    loading.value = false
    onebot.value = null
  }
  async function check() {
    if (!validId.value) return
    clearPreview()
    const active = new AbortController()
    request = active
    if (props.plugin.requires_onebot && !chatId.value.trim().startsWith('qq-official_')) {
      loading.value = true
      try {
        const { data } = await api.get('/platforms', { signal: active.signal })
        if (!active.signal.aborted) onebot.value = data.platforms?.find(item => item.id === 'onebot')?.state || null
      } catch {
        if (!active.signal.aborted) onebot.value = null
      } finally {
        if (!active.signal.aborted) loading.value = false
      }
    }
    if (!active.signal.aborted) checked.value = true
  }
  watch([chatId, chatType, () => props.plugin.name], clearPreview)
  onUnmounted(clearPreview)

  return () => (
    <NCard size="small" title="会话授权预检">
      <form class="yt-toolbar preflight-form" onSubmit={$event => { $event.preventDefault(); (check)($event) }}>
        <NSelect
          onUpdateValue={$event => { chatType.value = $event }}
          value={chatType.value}
          options={chatTypes}
          size="small"
          aria-label="预检会话类型"
         />
        <NInput
          onUpdateValue={$event => { chatId.value = $event }}
          value={chatId.value}
          size="small"
          placeholder="填写会话 ID"
          inputProps={{ 'aria-label': '预检会话 ID' }}
         />
        <NButton attrType="submit" size="small" secondary loading={loading.value} disabled={!validId.value}>{"检查会话"}</NButton>
      </form>
      {(checked.value) ? <div class="preflight-result" aria-live="polite">
        <p>{"预检读取插件状态和会话授权。调用时还会核验发起人、平台权限和参数。"}</p>
        {(!rows.value.length) ? <p>{"当前没有已注册的能力。"}</p> : <ul>
          {((rows.value) ?? []).map((row) => (<li key={`${row.kind}:${row.name}`}>
            <code>
              {row.name}
              {" "}
              <small>{row.kind === 'skill' ? 'Skill' : 'Tool'}</small>
            </code>
            <NTag size="small" type={row.reason ? 'warning' : 'success'} bordered={false}>{row.reason || '会话配置允许'}</NTag>
          </li>))}
        </ul>}
      </div> : null}
    </NCard>
  )
})
