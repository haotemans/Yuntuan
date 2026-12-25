import { api } from '../api'
import { NAlert, NButton } from '../controls'
import { computed, onMounted, onUnmounted, ref, screen, watch } from '../screen'
import './DouyinAuth.css'

export default screen(function DouyinAuth(props, emit) {
  const terms = 'https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html'
  const status = ref({phase:'idle',message:'',qr_id:''})
  const error = ref(''), qrError = ref(''), qrUrl = ref('')
  const submitting = ref(false), now = ref(Date.now()), expiry = ref(0), retryAt = ref(0)
  const phase = computed(() => status.value.phase)
  const working = computed(() => submitting.value || ['preparing','connecting'].includes(phase.value))
  const remaining = computed(() => Math.max(0,Math.ceil((expiry.value - now.value)/1000)))
  const retryRemaining = computed(() => Math.max(0,Math.ceil((retryAt.value - now.value)/1000)))
  let disposed=false, timer, clock, generation=0
  function clearQr() { if(qrUrl.value) URL.revokeObjectURL(qrUrl.value); qrUrl.value='' }
  async function loadQr(id) {
    const current=++generation;clearQr();qrError.value=''
    if (!id || phase.value!=='waiting') return
    try {
      // Bearer header supplied by api; credentials never appear in image URLs.
      const {data}=await api.get(`/plugins/douyin/auth/qr/${encodeURIComponent(id)}`,{responseType:'blob'})
      if (disposed || current!==generation || phase.value!=='waiting') return
      if (data.type!=='image/png' || data.size>512000) throw new Error('invalid QR')
      qrUrl.value=URL.createObjectURL(data)
    } catch { if(!disposed && current===generation) qrError.value='二维码无法加载，请重新获取' }
  }
  watch([phase,() => status.value.qr_id],() => { void loadQr(status.value.qr_id) })
  watch(() => working.value || ['waiting','occupied'].includes(phase.value),v=>emit('busy',v))
  function apply(data) {
    const connected=data.phase==='connected' && phase.value!=='connected'
    status.value=data;expiry.value=Date.now()+(data.expires_in||0)*1000;retryAt.value=Date.now()+(data.retry_after_seconds||0)*1000
    if(connected) emit('connected')
  }
  async function refresh() {
    try { const {data}=await api.get('/plugins/douyin/auth');if(!disposed) apply(data) }
    catch { if(!disposed) error.value='无法读取抖音授权进度，请刷新重试' }
  }
  async function submit(path) {
    if (working.value || props.disabled || phase.value==='occupied') return
    submitting.value=true;error.value=''
    try { const {data}=await api.post(path,{});if(!disposed) apply(data) }
    catch(e) { if(!disposed) error.value=e.response?.data?.error || '抖音授权操作失败，请重试' }
    finally { submitting.value=false }
  }
  function begin() { return submit('/plugins/douyin/auth') }
  function complete() { if(remaining.value>0 && retryRemaining.value<=0) return submit('/plugins/douyin/auth/complete') }
  async function poll() { if(!disposed && !document.hidden && !submitting.value) await refresh();if(!disposed) timer=setTimeout(poll,2000) }
  onMounted(() => {void poll();clock=setInterval(()=>{now.value=Date.now();if(phase.value==='waiting' && remaining.value<=0){++generation;clearQr()}},1000)})
  onUnmounted(()=>{disposed=true;++generation;clearTimeout(timer);clearInterval(clock);clearQr();emit('busy',false)})

  return () => (
    <section class="douyin-auth">
      <div class="auth-heading">
        <div>
          <h2>{"连接抖音账号"}</h2>
          <p>{"扫码授权后，云团可查询你的作品、收藏和作品文本。"}</p>
        </div>
        <span class="read-only">{"只读接入"}</span>
      </div>
      {(props.disabled) ? <NAlert type="info" bordered={false}>{"请先保存或撤销尚未应用的修改。"}</NAlert> : null}
      {(phase.value === 'waiting') ? <div class="scan-card">
        <div class="qr-frame">
          {(qrUrl.value) ? <img src={qrUrl.value} alt="抖音账号登录二维码" /> : <span>{qrError.value || '正在加载二维码…'}</span>}
        </div>
        <div class="scan-instructions">
          <h3>{"用抖音「扫一扫」"}</h3>
          <p>
            {"扫描二维码，在抖音中确认登录授权。使用前请阅读"}
            <a href={terms} target="_blank" rel="noopener noreferrer">{"CLI 使用说明"}</a>
            {"并知悉相关风险。"}
          </p>
          <p class="expiry">
            {remaining.value > 0 ? `二维码约 ${remaining.value} 秒后过期` : '二维码已过期，请重新获取'}
          </p>
          <NButton
            type="primary"
            disabled={props.disabled || working.value || remaining.value <= 0 || retryRemaining.value > 0}
            onClick={complete}
          >
            {retryRemaining.value > 0 ? `稍候 ${retryRemaining.value} 秒` : '已扫码，检查登录'}
          </NButton>
        </div>
      </div> : null}
      <div class="auth-actions">
        <NButton
          type={phase.value === 'waiting' ? 'default' : 'primary'}
          loading={working.value}
          disabled={props.disabled || working.value || phase.value === 'occupied'}
          onClick={begin}
        >
          {phase.value === 'waiting' || phase.value === 'error' ? '重新获取二维码' : phase.value === 'connected' ? '检查现有登录' : '开始扫码连接'}
        </NButton>
        <span>{"官方 CLI 1.0.12 · 凭据保存在服务器专用目录"}</span>
      </div>
      {(error.value || status.value.message) ? <NAlert
        type={error.value || phase.value === 'error' ? 'error' : phase.value === 'connected' ? 'success' : 'info'}
        bordered={false}
      >{error.value || status.value.message}</NAlert> : null}
    </section>
  )
})
