import { api } from '../api'
import { Fragment } from 'preact'
import { NAlert, NButton, NInput } from '../controls'
import { computed, onMounted, onUnmounted, ref, screen } from '../screen'
import './ConnectorAuth.css'

export default screen(function ConnectorAuth(props, emit) {
  const quark = computed(() => props.name === 'quark-drive')
  const inputId = computed(() => `auth-result-${props.name}`)
  const value = ref('')
  const error = ref('')
  const status = ref({phase:'idle',message:'',authorization_url:''})
  const submitting = ref(false)
  const phase = computed(() => status.value.phase)
  const working = computed(() => submitting.value || ['preparing','connecting'].includes(phase.value))
  const occupied = computed(() => phase.value === 'occupied')
  // Defense in depth: only the backend's official HTTPS Quark authorization link.
  const safeLink = computed(() => {
    try {
      const u=new URL(status.value.authorization_url)
      return u.protocol==='https:' && !u.username && !u.password && (!u.port || u.port==='443') &&
        (u.hostname==='quark.cn' || u.hostname.endsWith('.quark.cn')) && u.searchParams.has('client_id') ? u.href : ''
    } catch { return '' }
  })
  let disposed=false
  let timer
  async function refresh() {
    try {
      const {data}=await api.get(`/plugins/auth/${props.name}`)
      if (disposed) return
      const connected=data.phase==='connected' && phase.value!=='connected'
      status.value=data
      emit('busy',working.value || occupied.value)
      if (connected) {value.value='';emit('connected')}
    } catch { if (!disposed) error.value='无法读取授权进度，请刷新页面检查' }
  }
  async function begin() {
    if (working.value || props.disabled) return
    submitting.value=true;error.value='';value.value='';emit('busy',true)
    try {
      const {data}=await api.post(`/plugins/auth/${props.name}`,{})
      status.value={...data,message:'正在准备官方组件及授权链接，请稍候'}
    } catch(e) {error.value=e.response?.data?.error || '无法发起授权，请稍后重试'}
    finally {submitting.value=false;emit('busy',working.value)}
  }
  async function complete() {
    if (working.value || props.disabled || !value.value.trim()) return
    submitting.value=true;error.value='';emit('busy',true)
    const submitted=value.value
    value.value=''
    try {
      const {data}=await api.post(`/plugins/auth/${props.name}/complete`,{value:submitted})
      status.value={...data,message:'正在检查账号并保存连接，请稍候'}
    } catch(e) {error.value=e.response?.data?.error || '授权结果未能提交，请重新回填'}
    finally {submitting.value=false;emit('busy',working.value)}
  }
  async function poll() {
    if (!disposed && !document.hidden && !submitting.value) await refresh()
    if (!disposed) timer=setTimeout(poll,2000)
  }
  onMounted(() => {void poll()})
  onUnmounted(() => {disposed=true;value.value='';clearTimeout(timer);emit('busy',false)})

  return () => (
    <section class="auth-panel">
      <h2>{quark.value ? '连接夸克账号' : '连接腾讯文档'}</h2>
      {(quark.value) ? <p>{"先检查夸克官方工具是否支持当前运行环境，通过后打开 OAuth 授权页登录并回填结果。"}</p> : <p>{"打开腾讯文档授权页获取个人 Token，回填后由云团检查并保存连接。"}</p>}
      {(props.disabled) ? <NAlert type="info" bordered={false}>{"请先保存或撤销下方尚未应用的修改。"}</NAlert> : null}
      <div class="auth-actions">
        {(quark.value) ? <NButton type="primary" loading={working.value} disabled={props.disabled || working.value || occupied.value} onClick={begin}>
          {phase.value === 'unsupported' ? '重新检查运行环境' : phase.value === 'waiting' || phase.value === 'error' ? '重新获取授权链接' : '开始授权登录'}
        </NButton> : <a href="https://docs.qq.com/open/auth/mcp.html" target="_blank" rel="noopener noreferrer">{"打开腾讯文档授权页 ↗"}</a>}
        {(phase.value === 'waiting' && safeLink.value) ? <a href={safeLink.value} target="_blank" rel="noopener noreferrer">{"打开夸克授权页 ↗"}</a> : null}
      </div>
      {(!quark.value || phase.value === 'waiting') ? <Fragment>
        <label for={inputId.value}>{quark.value ? '跳转链接或授权码' : '个人 Token'}</label>
        <NInput
          onUpdateValue={$event => { value.value = $event }}
          value={value.value}
          type="password"
          autocomplete="off"
          inputProps={{id:inputId.value,'aria-label':quark.value ? '跳转链接或授权码' : '授权页个人 Token'}}
          disabled={props.disabled || working.value || occupied.value}
          placeholder={quark.value ? '粘贴授权完成后的完整跳转链接或授权码' : '粘贴官方授权页生成的个人 Token'}
         />
        {(quark.value) ? <p class="hint">{"跳转页面无法打开时，也可复制地址栏链接回填。授权码仅使用一次。"}</p> : null}
        {(quark.value) ? <p class="hint">{"若授权页显示 OpenCode，它对应卷耳的工具运行服务。"}</p> : null}
        <NButton
          type="primary"
          loading={working.value}
          disabled={props.disabled || working.value || occupied.value || !value.value.trim()}
          onClick={complete}
        >{"保存并连接"}</NButton>
      </Fragment> : null}
      {(error.value || status.value.message) ? <NAlert
        type={error.value || ['error','unsupported'].includes(phase.value) ? 'error' : phase.value === 'connected' ? 'success' : 'info'}
        bordered={false}
        class="auth-status"
      >{error.value || status.value.message}</NAlert> : null}
    </section>
  )
})
