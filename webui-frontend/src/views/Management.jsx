import { api } from '../api'
import { RouterLink } from '../router'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NCheckbox, NDivider, NForm, NFormItem, NInput, NPopconfirm, NSelect, NTag, NText } from '../controls'
import { computed, onMounted, onUnmounted, reactive, ref, screen, watch } from '../screen'
import './Management.css'

export default screen(function Management(props) {
  const policy=ref({owner_qq:null,configured_owner_qq:null,official_owners:[],configured_official_owners:[],grants:[],restart_supported:false}),plugins=ref([]),history=ref([]),grants=ref([]),owner=ref('')
  const error=ref(''),notice=ref(''),loading=ref(false),savingOwner=ref(false),savingGrants=ref(false),restarting=ref(false),dirty=ref(false)
  const official=ref('')
  const officialKeys=computed(()=>official.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))
  const officialChanged=computed(()=>JSON.stringify(officialKeys.value)!==JSON.stringify(policy.value.configured_official_owners || []))
  const officialPending=computed(()=>JSON.stringify(policy.value.official_owners || [])!==JSON.stringify(policy.value.configured_official_owners || []))
  async function saveOfficial(){
    savingOwner.value=true;error.value='';notice.value=''
    try{
      await api.post('/management/owner',{official_owners:officialKeys.value})
      notice.value='官方主人配置已保存'
      await load()
    }catch(e){error.value=e.response?.data?.error || '保存官方身份失败'}
    finally{savingOwner.value=false}
  }
  const busy=reactive(new Set())
  const pluginOptions=computed(()=>plugins.value.map(p=>({label:p.display_name || p.name,value:p.name})))
  const time=ts=>new Date(ts*1000).toLocaleString('zh-CN',{hour12:false})
  const actionLabel=v=>({permissions:'修改授权',configure:'修改配置',enable:'启用',disable:'停用',reload:'重载',restart:'重启云团'})[v] || v
  const statusLabel=v=>({accepted:'已受理',applying:'正在应用',applied:'已生效',denied:'权限拒绝',failed:'未生效',attention:'需检查',superseded:'已有后续修改'})[v] || v
  let stopped=false,timer,controller,initialized=false
  watch(grants,()=>{if(initialized)dirty.value=true},{deep:true,flush:'sync'})
  async function load(initial=false){
    if(loading.value || stopped || restarting.value)return
    loading.value=true;controller=new AbortController()
    try{
      const {data}=await api.get('/management',{signal:controller.signal});if(stopped)return
      policy.value=data.policy || {};plugins.value=data.plugins || [];history.value=data.history || []
      if(!initialized || initial===true){official.value=(policy.value.configured_official_owners || []).join('\n');grants.value=JSON.parse(JSON.stringify(policy.value.grants || []));owner.value=policy.value.configured_owner_qq || policy.value.owner_qq || '';dirty.value=false;initialized=true}
    }catch(e){if(!stopped)error.value=e.response?.data?.error || '无法读取机器人管理状态'}finally{loading.value=false}
  }
  function addGrant(){grants.value.push({qq:'',plugins:[],configure:false,toggle:false,reload:false});dirty.value=true}
  async function saveGrants(){savingGrants.value=true;error.value='';try{await api.post('/management/permissions',{grants:grants.value});notice.value='授权已保存，新的聊天管理操作立即使用当前权限';dirty.value=false;await load()}catch(e){error.value=e.response?.data?.error || '保存授权失败'}finally{savingGrants.value=false}}
  async function saveOwner(){savingOwner.value=true;error.value='';try{const {data}=await api.post('/management/owner',{qq:owner.value});notice.value=(data.requires_restart || []).length ? '主人 ID 已保存，重启云团后生效' : '主人 ID 已保存';await load()}catch(e){error.value=e.response?.data?.error || '保存主人失败'}finally{savingOwner.value=false}}
  async function apply(plugin,operation){if(busy.has(plugin.name))return;busy.add(plugin.name);error.value='';try{const {data}=await api.post('/management/plugins',{plugin:plugin.name,operation,revision:plugin.revision});notice.value=data.message;await load()}catch(e){error.value=e.response?.data?.error || '插件操作失败';await load()}finally{busy.delete(plugin.name)}}
  async function restart(){restarting.value=true;error.value='';try{const {data}=await api.post('/config/restart');notice.value=data.msg || '重启请求已受理，完成后请重新登录';localStorage.removeItem('yt_token')}catch(e){error.value=e.response?.data?.error || '重启请求失败';restarting.value=false}}
  onMounted(()=>{void load(true);timer=setInterval(()=>{if(!document.hidden)void load()},5000)})
  onUnmounted(()=>{stopped=true;clearInterval(timer);controller?.abort()})

  return () => (
    <main class="yt-page management-page">
      <header class="yt-page-head">
        <div>
          <h1 class="yt-page-title" tabIndex={-1}>{"机器人管理"}</h1>
          <p class="yt-page-sub">{"身份授权、插件维护与应用重启"}</p>
        </div>
        <NButton size="small" secondary loading={loading.value} onClick={load}>{"刷新"}</NButton>
      </header>
      {(error.value) ? <NAlert type="error" bordered={false}>{error.value}</NAlert> : null}
      {(notice.value) ? <NAlert type="info" bordered={false}>{notice.value}</NAlert> : null}
      <div class="management-grid">
        <NCard title="主人身份" size="small">
          <p class="management-note">{"主人拥有聊天管理和应用重启权限。群主、群管理员和记忆库身份关联不授予机器人管理权限；聊天管理仅在 QQ 私聊开放。"}</p>
          <NTag type={policy.value.owner_qq ? 'success' : 'warning'} size="small" bordered={false}>
            {policy.value.owner_qq ? `当前主人 ${policy.value.owner_qq}` : '尚未设置 OneBot 主人'}
          </NTag>
          {(policy.value.configured_owner_qq && policy.value.configured_owner_qq !== policy.value.owner_qq) ? <NAlert type="warning" bordered={false} class="block-gap">
            {"新主人 "}
            {policy.value.configured_owner_qq}
            {" 已保存，重启云团后生效。"}
          </NAlert> : null}
          <NForm
            labelPlacement="top"
            showFeedback={false}
            class="block-gap"
            onSubmit={$event => { $event.preventDefault(); (saveOwner)($event) }}
          >
            <NFormItem label="主人 QQ ID">
              <NInput
                onUpdateValue={$event => { owner.value = $event }}
                value={owner.value}
                inputProps={{'aria-label':'主人 QQ ID',inputmode:'numeric'}}
                placeholder="填写完整 QQ 号"
               />
            </NFormItem>
            <NButton attrType="submit" size="small" secondary loading={savingOwner.value} disabled={!/^\d+$/.test(owner.value)}>{"保存主人 ID"}</NButton>
          </NForm>
          <NDivider />
          <strong>{"QQ 官方机器人"}</strong>
          <p class="management-note">
            {"在对应私聊或群聊中发送 /我的身份，复制自己的完整绑定标识。每行一个，私聊与各群分开授权。私聊主人可管理插件和重启应用，群身份仅在对应群内使用。请勿粘贴他人的标识。"}
          </p>
          <NInput
            onUpdateValue={$event => { official.value = $event }}
            value={official.value}
            type="textarea"
            autosize={{minRows:2,maxRows:5}}
            inputProps={{'aria-label':'官方主人绑定标识'}}
            placeholder="粘贴完整标识，清空后保存可解除绑定"
           />
          <div class="management-actions">
            <NPopconfirm
              positiveText="确认保存"
              negativeText="取消"
              onPositiveClick={saveOfficial}
              slots={{ trigger: () => (<>
                <NButton size="small" secondary loading={savingOwner.value} disabled={!officialChanged.value || savingOwner.value}>{"保存官方身份"}</NButton>
              </>) }}
            >
              {" 确认用这 "}
              {officialKeys.value.length}
              {" 个身份替换官方主人列表？重启后生效。 "}
            </NPopconfirm>
            <NText depth="3">
              {"当前生效 "}
              {(policy.value.official_owners || []).length}
              {" 个"}
            </NText>
          </div>
          {(officialPending.value) ? <NAlert type="warning" bordered={false} class="block-gap">{"官方身份已保存，重启云团后生效。"}</NAlert> : null}
          <p class="management-note">{"网页管理员会话拥有主人级管理权限，请仅由可信人员使用。"}</p>
        </NCard>
        <NCard title="运行维护" size="small">
          <div class="operation-line">
            <div>
              <strong>{"配置与插件重载"}</strong>
              <p>{"大部分插件配置保存后即可热重载；失败时可查看插件状态和运行日志。"}</p>
            </div>
            <NTag size="small" type="success" bordered={false}>{"无需重启应用"}</NTag>
          </div>
          <div class="operation-line">
            <div>
              <strong>{"重启云团"}</strong>
              <p>{"停止接收消息、收尾发送队列并关闭数据库后，由进程守护拉起。QQ 登录容器保持运行。"}</p>
            </div>
            <NTag size="small" type={policy.value.restart_supported ? 'success' : 'warning'} bordered={false}>{policy.value.restart_supported ? '已配置守护' : '守护未配置'}</NTag>
          </div>
          <div class="management-actions">
            <RouterLink to="/logs">{"查看运行日志"}</RouterLink>
            <NPopconfirm
              positiveText="重启云团"
              negativeText="取消"
              onPositiveClick={restart}
              slots={{ trigger: () => (<>
                <NButton
                  size="small"
                  type="warning"
                  secondary
                  loading={restarting.value}
                  disabled={!policy.value.restart_supported || restarting.value}
                >{"重启云团"}</NButton>
              </>) }}
            >{"重启会短暂中断机器人服务，未完成的外部操作需核实；完成后请重新登录管理页。"}</NPopconfirm>
          </div>
          <p class="management-note">
            {"此页管理现有插件的配置、启停与重载。Skill / CLI 可通过 "}
            <RouterLink to="/plugins/self-manager">{"自知"}</RouterLink>
            {" 安装；原生插件与渠道代码更新仍需发布应用版本。"}
          </p>
        </NCard>
      </div>
      <NCard
        title="运维管理员"
        size="small"
        slots={{ headerExtra: () => (<>
          <NButton size="small" secondary onClick={addGrant}>{"添加管理员"}</NButton>
        </>) }}
      >
        <p class="management-note">{"只授予选定插件的权限；运维管理员不能修改主人或授权、查看密钥、安装代码或重启应用。授权保存立即生效。"}</p>
        {(!grants.value.length) ? <div class="empty-note">{"尚未授权其他管理员，只有主人能够通过私聊管理。"}</div> : null}
        {((grants.value) ?? []).map((grant, index) => (<article key={index} class="grant-row">
          <NFormItem label="QQ ID" showFeedback={false}>
            <NInput
              onUpdateValue={$event => { grant.qq = $event }}
              value={grant.qq}
              inputProps={{'aria-label':`管理员 QQ ${index+1}`,inputmode:'numeric'}}
             />
          </NFormItem>
          <NFormItem label="允许管理的插件" showFeedback={false}>
            <NSelect
              onUpdateValue={$event => { grant.plugins = $event }}
              value={grant.plugins}
              multiple
              options={pluginOptions.value}
              aria-label={`管理员插件 ${index+1}`}
             />
          </NFormItem>
          <div class="grant-switches">
            <NCheckbox onUpdateChecked={$event => { grant.configure = $event }} checked={grant.configure}>{"修改常规配置"}</NCheckbox>
            <NCheckbox onUpdateChecked={$event => { grant.toggle = $event }} checked={grant.toggle}>{"启停插件"}</NCheckbox>
            <NCheckbox onUpdateChecked={$event => { grant.reload = $event }} checked={grant.reload}>{"重载插件"}</NCheckbox>
          </div>
          <NButton
            size="small"
            text
            type="error"
            aria-label={`移除管理员 ${index+1}`}
            onClick={$event => { grants.value.splice(index,1); dirty.value=true }}
          >{"移除"}</NButton>
        </article>))}
        <div class="management-actions">
          <NButton type="primary" size="small" loading={savingGrants.value} onClick={saveGrants}>{"保存授权"}</NButton>
          {(dirty.value) ? <span class="management-note">{"授权草稿尚未保存"}</span> : null}
        </div>
      </NCard>
      <NCard title="插件维护" size="small">
        <p class="management-note">
          {"私聊示例：“检查采苓状态，把默认结果数改成 5 并保存”。云团先读取当前版本，再修改授权范围内的参数，并报告实际应用状态。凭据、地址和路径通过插件配置页管理。"}
        </p>
        {((plugins.value) ?? []).map((plugin) => (<article key={plugin.name} class="plugin-operation">
          <div>
            <strong>{plugin.display_name || plugin.name}</strong>
            <p>
              {plugin.name}
              {" · "}
              {plugin.version}
            </p>
            <NTag
              size="small"
              type={plugin.pending_restart || plugin.has_error ? 'warning' : plugin.loaded ? 'success' : 'default'}
              bordered={false}
            >
              {plugin.pending_restart ? '需要重启' : plugin.updating ? '正在应用' : plugin.pending_reload ? '待重新应用' : plugin.loaded ? '已加载' : '未加载'}
            </NTag>
          </div>
          <div class="management-actions">
            <RouterLink to={`/plugins/${plugin.name}`}>{"配置与详情"}</RouterLink>
            <NButton
              size="small"
              secondary
              disabled={busy.has(plugin.name) || plugin.updating || plugin.pending_restart}
              onClick={$event => { apply(plugin, plugin.enabled ? 'disable' : 'enable') }}
            >{plugin.enabled ? '停用' : '启用'}</NButton>
            <NButton
              size="small"
              secondary
              loading={busy.has(plugin.name)}
              disabled={busy.has(plugin.name) || plugin.updating || plugin.pending_restart}
              onClick={$event => { apply(plugin,'reload') }}
            >{"重载"}</NButton>
          </div>
        </article>))}
      </NCard>
      <NCard title="管理记录" size="small">
        <div class="history-list">
          {((history.value) ?? []).map((item) => (<article key={item.id}>
            <time>{time(item.ts)}</time>
            <div>
              <strong>
                {actionLabel(item.record.action)}
                {(item.record.plugin) ? <Fragment>
                  {" · "}
                  {item.record.plugin}
                </Fragment> : null}
              </strong>
              <p>
                {item.record.actor}
                {(item.record.fields?.length) ? <Fragment>
                  {" · 字段："}
                  {item.record.fields.join('、')}
                </Fragment> : null}
              </p>
            </div>
            <NTag
              size="small"
              bordered={false}
              type={item.record.status === 'applied' ? 'success' : item.record.status === 'denied' || item.record.status === 'failed' ? 'warning' : 'default'}
            >{statusLabel(item.record.status)}</NTag>
          </article>))}
          {(!history.value.length) ? <p class="management-note">{"暂无管理操作记录"}</p> : null}
        </div>
      </NCard>
    </main>
  )
})
