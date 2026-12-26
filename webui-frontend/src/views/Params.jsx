import { bindPanel } from '../panel-host'
import { api } from '../api'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NForm, NFormItem, NGi, NGrid, NInput, NInputNumber, NSelect, NSkeleton, NSwitch, NTimePicker } from '../controls'
import { computed, onUnmounted, ref, screen } from '../screen'
import './Params.css'

export default screen(function Params(props) {
  /** @type {import('@preact/signals').Signal<any>} */
  const policy = ref(null)
  const loaded = ref(false)
  const saving = ref(false)
  const text = ref('')
  const ok = ref(false)
  const restartList = ref([])

  const f = ref({
    sandbox: { enabled:false,docker_command:'docker',image:'yuantuan-sandbox:local',namespace:'yuantuan',network:'none',memory_mb:512,cpus:1,pids_limit:128,timeout_secs:60,max_output_bytes:16384 },
    consolidation: { enabled: true, daily_time: '03:00', run_on_startup: false, portrait_daily_limit: 10, portrait_interval_secs: 60, conversation_daily_limit: 20 },
    context: { budget_chars: 40000, k: 20, roster_mem_per: 3 },
    reply: {
      first_delay_min_ms: 300, first_delay_max_ms: 800, base_delay_ms: 600,
      per_char_ms: 40, jitter_ratio: 0.3, min_delay_ms: 800, max_delay_ms: 4000,
      total_budget_ms: 8000, bubble_cap: 3, bubble_char_cap: 500,
    },
    prefilter: { window_secs: 60, self_msg_cap: 12, decision_cost_per_min: 30 },
    pipeline: {
      per_chat_queue_cap: 32,
      self_msg_ids_cap: 512,
      decision_cost_per_min_init: 30,
    },
    meme: { steal_enabled: true },
  })
  const whole = ref({})
  const agentStatus = ref(null), bashProbe = ref(null), probing = ref(false)
  async function probeBash() {
    probing.value = true
    try { bashProbe.value = (await api.post('/runtime/bash/check')).data }
    catch(e) { bashProbe.value = {ok:false,message:e.response?.data?.error || '环境检查失败'} }
    finally { probing.value = false }
  }

  const totalBudgetSecs = computed({
    get: () => Math.round(f.value.reply.total_budget_ms / 1000),
    set: (v) => { f.value.reply.total_budget_ms = Math.max(1, v || 1) * 1000 },
  })

  const loadError = ref('')
  const lifetime = new AbortController()
  onUnmounted(() => lifetime.abort())
  async function load() {
    loadError.value = ''
    try {
      const { data } = await api.get('/config', { signal: lifetime.signal })
      const c = data.config
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw Error()
      whole.value = c
      for (const k of ['consolidation', 'context', 'reply', 'prefilter', 'pipeline', 'meme', 'sandbox']) {
        if (c[k]) f.value[k] = { ...f.value[k], ...c[k] }
      }
      loaded.value = true
    } catch (e) {
      loadError.value = e.response?.data?.error || '读取运行参数失败'
      return
    }
    try { agentStatus.value = (await api.get('/runtime/agent', { signal: lifetime.signal })).data } catch { /* Keep configuration usable when status is unavailable. */ }
    try { policy.value = (await api.get('/decisions/status?limit=0', { signal: lifetime.signal })).data.policy } catch { /* unknown policy stays explicit */ }
  }

  async function save() {
    if (!loaded.value || saving.value) return
    saving.value = true
    text.value = ''
    restartList.value = []
    try {
      const config = {
        ...whole.value,
        consolidation: { ...f.value.consolidation },
        context: { ...f.value.context },
        reply: { ...f.value.reply },
        prefilter: { ...f.value.prefilter },
        pipeline: { ...f.value.pipeline },
        meme: { ...f.value.meme },
        sandbox: { ...f.value.sandbox },
      }
      const { data } = await api.post('/config', { config })
      ok.value = true
      whole.value = config
      text.value = `已保存（${(data.applied || []).join('、') || '已同步'}）`
      restartList.value = data.requires_restart || []
    } catch (e) {
      ok.value = false
      text.value = e.response?.data?.error || '保存失败'
    } finally {
      saving.value = false
    }
  }

  bindPanel(props, () => ({
    loaded: loaded.value, error: loadError.value, saving: saving.value, message: text.value, ok: ok.value,
    restart: restartList.value.join('、'),
  }), { refresh: load, save })

  return () => (
    <div class="yt-page">
      {!loaded.value ? (loadError.value ? null : <NSkeleton text repeat={10} />) : <Fragment>
        <NGrid cols="1 m:2" xGap={16} yGap={16} responsive="screen">
          <NGi>
            <div class="param-col">
              <NCard title="Bash 执行沙箱" size="small">
                <p class="sandbox-note">
                  {agentStatus.value?.bash?.message || '沙箱配置保存后重启云团生效。请先部署专用 Docker 环境与沙箱镜像。'}
                </p>
                <NForm labelPlacement="top" showFeedback={false} class="clean-form">
                  <NFormItem label="启用 Bash 沙箱">
                    <NSwitch
                      onUpdateValue={$event => { f.value.sandbox.enabled = $event }}
                      value={f.value.sandbox.enabled}
                      aria-label="启用 Bash 沙箱"
                     />
                  </NFormItem>
                  <NFormItem label="沙箱镜像">
                    <NInput
                      onUpdateValue={$event => { f.value.sandbox.image = $event }}
                      value={f.value.sandbox.image}
                      inputProps={{'aria-label':'沙箱镜像'}}
                     />
                  </NFormItem>
                  <NFormItem label="网络访问">
                    <NSelect
                      onUpdateValue={$event => { f.value.sandbox.network = $event }}
                      value={f.value.sandbox.network}
                      options={[{label:'禁用网络',value:'none'},{label:'允许网络（含服务器可达内网）',value:'bridge'}]}
                      aria-label="沙箱网络"
                     />
                  </NFormItem>
                  <NFormItem label="单次命令时限（秒）">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.sandbox.timeout_secs = $event }}
                      value={f.value.sandbox.timeout_secs}
                      min={1}
                      max={90}
                      precision={0}
                     />
                  </NFormItem>
                  <NFormItem label="内存上限（MiB）">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.sandbox.memory_mb = $event }}
                      value={f.value.sandbox.memory_mb}
                      min={128}
                      max={4096}
                      precision={0}
                     />
                  </NFormItem>
                </NForm>
                <p class="sandbox-note">
                  {"命令在独立容器的任务工作区执行。检查仅验证当前进程加载的 Docker 连接和镜像，不执行 Bash，也不安装依赖。修改配置后需重启，再检查。"}
                </p>
                <NButton size="small" secondary loading={probing.value} onClick={probeBash}>{"检查当前环境"}</NButton>
                {(bashProbe.value) ? <NAlert type={bashProbe.value.ok ? 'success' : 'warning'} bordered={false} style="margin-top:12px">{bashProbe.value.message}</NAlert> : null}
              </NCard>
              <NCard title="夜间记忆归纳" size="small">
                <NForm labelPlacement="left" labelWidth="150" showFeedback={false} class="clean-form">
                  <NFormItem label="启用定时归纳">
                    <NSwitch onUpdateValue={$event => { f.value.consolidation.enabled = $event }} value={f.value.consolidation.enabled} />
                  </NFormItem>
                  <NFormItem label="执行时刻（北京时间）">
                    <NTimePicker
                      formattedValue={f.value.consolidation.daily_time}
                      format="HH:mm"
                      valueFormat="HH:mm"
                      style="width: 160px"
                      onUpdateFormattedValue={(v) => (f.value.consolidation.daily_time = v || '03:00')}
                     />
                  </NFormItem>
                  <NFormItem label="每晚画像人数上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.consolidation.portrait_daily_limit = $event }}
                      value={f.value.consolidation.portrait_daily_limit}
                      min={0}
                      max={100}
                      precision={0}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="每晚会话批次上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.consolidation.conversation_daily_limit = $event }}
                      value={f.value.consolidation.conversation_daily_limit}
                      min={0}
                      max={200}
                      precision={0}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="画像间隔（秒）">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.consolidation.portrait_interval_secs = $event }}
                      value={f.value.consolidation.portrait_interval_secs}
                      min={60}
                      max={3600}
                      precision={0}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="启动时立即执行">
                    <NSwitch
                      onUpdateValue={$event => { f.value.consolidation.run_on_startup = $event }}
                      value={f.value.consolidation.run_on_startup}
                     />
                  </NFormItem>
                </NForm>
              </NCard>
              <NCard title="上下文预算" size="small">
                <NForm labelPlacement="left" labelWidth="150" showFeedback={false} class="clean-form">
                  <NFormItem label="字符预算上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.context.budget_chars = $event }}
                      value={f.value.context.budget_chars}
                      min={4000}
                      max={200000}
                      step={1000}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="近期会话窗口 (条)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.context.k = $event }}
                      value={f.value.context.k}
                      min={5}
                      max={100}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="相关记忆条数">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.context.roster_mem_per = $event }}
                      value={f.value.context.roster_mem_per}
                      min={0}
                      max={10}
                      style="width: 160px"
                     />
                  </NFormItem>
                </NForm>
              </NCard>
              <NCard title="频控与节流" size="small">
                <NForm labelPlacement="left" labelWidth="150" showFeedback={false} class="clean-form">
                  <NFormItem label="统计窗口 (秒)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.prefilter.window_secs = $event }}
                      value={f.value.prefilter.window_secs}
                      min={5}
                      max={600}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="窗口回复上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.prefilter.self_msg_cap = $event }}
                      value={f.value.prefilter.self_msg_cap}
                      min={1}
                      max={100}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="决策调用上限 (次/分)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.prefilter.decision_cost_per_min = $event }}
                      value={f.value.prefilter.decision_cost_per_min}
                      min={1}
                      max={120}
                      style="width: 160px"
                     />
                  </NFormItem>
                </NForm>
              </NCard>
            </div>
          </NGi>
          <NGi>
            <div class="param-col">
              <NCard title="回复形态与延时" size="small">
                <NForm labelPlacement="left" labelWidth="150" showFeedback={false} class="clean-form">
                  <NFormItem label="单次回复气泡上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.bubble_cap = $event }}
                      value={f.value.reply.bubble_cap}
                      min={1}
                      max={5}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="单泡目标字数">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.bubble_char_cap = $event }}
                      value={f.value.reply.bubble_char_cap}
                      min={20}
                      max={2000}
                      step={10}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="单字延时系数 (ms)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.per_char_ms = $event }}
                      value={f.value.reply.per_char_ms}
                      min={0}
                      max={500}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="首泡最小延时 (ms)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.first_delay_min_ms = $event }}
                      value={f.value.reply.first_delay_min_ms}
                      min={0}
                      max={10000}
                      step={50}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="首泡最大延时 (ms)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.first_delay_max_ms = $event }}
                      value={f.value.reply.first_delay_max_ms}
                      min={0}
                      max={30000}
                      step={50}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="单泡延时上限 (ms)">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.reply.max_delay_ms = $event }}
                      value={f.value.reply.max_delay_ms}
                      min={100}
                      max={30000}
                      step={100}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="总延时预算 (秒)">
                    <NInputNumber
                      onUpdateValue={$event => { totalBudgetSecs.value = $event }}
                      value={totalBudgetSecs.value}
                      min={1}
                      max={60}
                      style="width: 160px"
                     />
                  </NFormItem>
                </NForm>
              </NCard>
              <NCard title="消息管线与表情采集" size="small">
                <NForm labelPlacement="left" labelWidth="150" showFeedback={false} class="clean-form">
                  <NFormItem label="普通群聊判断">
                    <span>{policy.value ? `每 ${policy.value.group_interval_secs} 秒` : '—'}</span>
                  </NFormItem>
                  <NFormItem label="@ / 私聊判断"><span>{policy.value ? '即时处理' : '—'}</span></NFormItem>
                  <NFormItem label="普通批次并发"><span>{policy.value?.periodic_concurrency ?? '—'}</span></NFormItem>
                  <NFormItem label="每批消息上限">
                    <span>
                      {policy.value ? `${policy.value.max_batch_messages} 条 / ${policy.value.max_batch_chars} 字符` : '—'}
                    </span>
                  </NFormItem>
                  <NFormItem label="自动判断失败上限">
                    <span>{policy.value?.max_failures ? `${policy.value.max_failures} 次` : '—'}</span>
                  </NFormItem>
                  <NFormItem label="自动回应时限">
                    <span>
                      {policy.value?.max_pending_age_secs ? `${policy.value.max_pending_age_secs / 60} 分钟` : '—'}
                    </span>
                  </NFormItem>
                  <NFormItem label="即时队列容量">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.pipeline.per_chat_queue_cap = $event }}
                      value={f.value.pipeline.per_chat_queue_cap}
                      min={4}
                      max={512}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="自发消息缓存数">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.pipeline.self_msg_ids_cap = $event }}
                      value={f.value.pipeline.self_msg_ids_cap}
                      min={32}
                      max={4096}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="初始决策速率上限">
                    <NInputNumber
                      onUpdateValue={$event => { f.value.pipeline.decision_cost_per_min_init = $event }}
                      value={f.value.pipeline.decision_cost_per_min_init}
                      min={1}
                      max={120}
                      style="width: 160px"
                     />
                  </NFormItem>
                  <NFormItem label="自动采集群表情">
                    <NSwitch onUpdateValue={$event => { f.value.meme.steal_enabled = $event }} value={f.value.meme.steal_enabled} />
                  </NFormItem>
                </NForm>
              </NCard>
            </div>
          </NGi>
        </NGrid>
      </Fragment>}
    </div>
  )
})
