<template>
  <section class="douyin-auth">
    <div class="auth-heading"><div><h2>连接抖音账号</h2><p>扫码授权后，云团可查询你的作品、收藏和作品文本。</p></div><span class="read-only">只读接入</span></div>
    <n-alert v-if="disabled" type="info" :bordered="false">请先保存或撤销尚未应用的修改。</n-alert>
    <div v-if="phase === 'waiting'" class="scan-card">
      <div class="qr-frame"><img v-if="qrUrl" :src="qrUrl" alt="抖音账号登录二维码" /><span v-else>{{ qrError || '正在加载二维码…' }}</span></div>
      <div class="scan-instructions"><h3>用抖音「扫一扫」</h3><p>扫描二维码，在抖音中确认登录授权。使用前请阅读<a :href="terms" target="_blank" rel="noopener noreferrer">CLI 使用说明</a>并知悉相关风险。</p><p class="expiry">{{ remaining > 0 ? `二维码约 ${remaining} 秒后过期` : '二维码已过期，请重新获取' }}</p>
        <n-button type="primary" :disabled="disabled || working || remaining <= 0 || retryRemaining > 0" @click="complete">{{ retryRemaining > 0 ? `稍候 ${retryRemaining} 秒` : '已扫码，检查登录' }}</n-button>
      </div>
    </div>
    <div class="auth-actions"><n-button :type="phase === 'waiting' ? 'default' : 'primary'" :loading="working" :disabled="disabled || working || phase === 'occupied'" @click="begin">{{ phase === 'waiting' || phase === 'error' ? '重新获取二维码' : phase === 'connected' ? '检查现有登录' : '开始扫码连接' }}</n-button><span>官方 CLI 1.0.12 · 凭据保存在服务器专用目录</span></div>
    <n-alert v-if="error || status.message" :type="error || phase === 'error' ? 'error' : phase === 'connected' ? 'success' : 'info'" :bordered="false">{{ error || status.message }}</n-alert>
  </section>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { api } from '../api'
const props = defineProps({disabled:Boolean})
const emit = defineEmits(['connected','busy'])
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
watch(() => [phase.value,status.value.qr_id],() => { void loadQr(status.value.qr_id) })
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
</script>
<style scoped>
.douyin-auth{background:var(--yt-surface);border:1px solid var(--yt-card-border);border-radius:18px;padding:24px;margin:18px 0}.auth-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}h2{font-size:16px;margin:0;color:var(--yt-ink-1)}p{font-size:13px;line-height:1.8;color:var(--yt-ink-2);margin:8px 0}.read-only{white-space:nowrap;background:var(--yt-primary-soft);color:var(--yt-primary);font-size:12px;padding:4px 10px;border-radius:20px}.scan-card{display:flex;align-items:center;gap:28px;margin:24px 0;padding:24px;background:var(--yt-surface-muted);border:1px solid var(--yt-card-border);border-radius:14px}.qr-frame{flex-shrink:0;width:192px;height:192px;background:white;border-radius:12px;display:flex;align-items:center;justify-content:center;padding:12px;color:#64748b;font-size:12px}.qr-frame img{display:block;width:100%;height:100%;object-fit:contain}.scan-instructions{max-width:440px;min-width:0}h3{font-size:15px;margin:0;color:var(--yt-ink-1)}a{color:var(--yt-primary)}.expiry{font-variant-numeric:tabular-nums;color:var(--yt-ink-3)}.auth-actions{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin:18px 0}.auth-actions span{font-size:12px;color:var(--yt-ink-3)}@media(max-width:700px){.douyin-auth{padding:18px}.scan-card{flex-direction:column;padding:18px;gap:18px}.scan-instructions{width:100%}}
</style>
