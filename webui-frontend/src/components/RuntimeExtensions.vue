<template>
  <section class="extensions-panel">
    <header class="extension-heading"><div><h2>让云团学会新能力</h2><p>导入 Skill 或 CLI，在独立环境验证后即可使用。</p></div><n-button size="small" :loading="loading" @click="load">刷新状态</n-button></header>
    <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>
    <n-alert v-if="disabled" type="info" :bordered="false">启用自知插件后即可安装扩展。</n-alert>
    <div class="extension-stats"><span>{{ items.length }} 个运行时扩展</span><span>{{ inventory.tools?.length || 0 }} 个已注册工具</span><span>沙箱 {{ inventory.sandbox?.configured ? '已配置，执行时检查' : '尚未配置' }}</span></div>
    <n-form label-placement="top" :show-feedback="false" :disabled="disabled || busy" class="extension-form">
      <div class="extension-columns"><n-form-item label="能力名称"><n-input v-model:value="id" placeholder="例如 notes-helper" :input-props="{'aria-label':'扩展标识'}" /></n-form-item><n-form-item label="类型"><n-select v-model:value="kind" :options="[{value:'skill',label:'Skill 技能包'},{value:'cli',label:'CLI 工具'}]" aria-label="扩展类型" /></n-form-item></div>
      <n-form-item label="导入方式"><n-radio-group v-model:value="sourceType" aria-label="导入方式"><n-radio-button value="upload">上传文件</n-radio-button><n-radio-button value="url">GitHub / 官方链接</n-radio-button><n-radio-button value="local">服务器文件</n-radio-button></n-radio-group></n-form-item>
      <n-form-item v-if="sourceType === 'upload'" label="文件"><input type="file" aria-label="上传扩展文件" :disabled="disabled || busy" @change="selectFile" /><span v-if="file" class="file-note">{{ file.name }} · {{ (file.size/1024).toFixed(0) }} KiB</span></n-form-item>
      <n-form-item v-else :label="sourceType === 'url' ? '下载链接' : 'inbox 内的文件名'"><n-input v-model:value="source" :placeholder="sourceType === 'url' ? 'https://github.com/…/blob/main/SKILL.md' : '例如 skill.zip'" :input-props="{'aria-label':'扩展来源'}" /></n-form-item>
      <p class="extension-help">支持 SKILL.md、单文件 CLI、ZIP 和 tar.gz，最大 32 MiB。服务器文件放到 data/extensions-inbox；归档内的相对资源一起保留。</p>
      <n-form-item label="用途"><n-input v-model:value="description" placeholder="让云团知道何时使用这个能力" :input-props="{'aria-label':'扩展用途'}" /></n-form-item>
      <n-form-item label="包内入口"><n-input v-model:value="entrypoint" :placeholder="kind === 'skill' ? 'SKILL.md' : '例如 bin/example'" :input-props="{'aria-label':'扩展入口'}" /></n-form-item>
      <n-collapse><n-collapse-item title="安装与验证选项" name="advanced"><n-form-item label="预期 SHA256（可选）"><n-input v-model:value="sha256" :input-props="{'aria-label':'预期SHA256'}" /></n-form-item><n-form-item label="依赖安装命令（可选）"><n-input v-model:value="setup" type="textarea" placeholder="由云团根据官方说明编写；只在扩展沙箱运行" :input-props="{'aria-label':'依赖安装命令'}" /></n-form-item><n-form-item v-if="kind === 'cli'" label="CLI 验证参数（JSON数组）"><n-input v-model:value="probe" :input-props="{'aria-label':'CLI验证参数'}" /></n-form-item></n-collapse-item></n-collapse>
      <div class="extension-submit"><span>验证失败保留已有版本；新包不会覆盖宿主程序。</span><n-button type="primary" :loading="busy" :disabled="disabled || busy || !id || (sourceType==='upload' ? !file : !source)" @click="install">安装并验证</n-button></div>
    </n-form>
    <n-alert v-if="notice" :type="failed ? 'error' : 'success'" :bordered="false" aria-live="polite">{{ notice }}</n-alert>
    <pre v-if="receipt" class="extension-receipt">{{ receipt }}</pre>
    <section class="installed-extensions"><h3>已安装能力</h3><p v-if="!items.length" class="extension-help">还没有运行时扩展。也可以在主人私聊中让云团按链接安装。</p>
      <article v-for="item in items" :key="item.id"><div class="extension-summary"><strong>{{ item.id }}</strong><n-tag size="small" :bordered="false" :type="item.enabled ? 'success' : 'default'">{{ item.current.kind === 'skill' ? 'Skill' : 'CLI' }} · {{ item.enabled ? '已启用' : '已停用' }}</n-tag><p>{{ item.current.description || '未填写用途' }}</p><small :title="item.current.sha256">SHA256 {{ item.current.sha256?.slice(0,12) }}…</small></div><div class="extension-actions"><n-button size="small" secondary :disabled="disabled || busy" @click="operate(item,item.enabled ? 'disable' : 'enable')">{{ item.enabled ? '停用' : '启用' }}</n-button><n-button v-if="item.previous" size="small" text :disabled="disabled || busy" @click="operate(item,'rollback')">回退版本</n-button></div></article>
    </section>
    <p class="extension-help">Skill 是外部操作参考，通过自知桥接工具读取和执行。账号扫码、OAuth 在对应连接器完成；新的原生插件或接入渠道仍需发布版本。</p>
  </section>
</template>
<script setup>
import {computed,onMounted,ref} from 'vue'
import {NRadioButton,NRadioGroup} from 'naive-ui'
import {api} from '../api'
defineProps({disabled:Boolean})
const inventory=ref({tools:[],sandbox:{configured:false},extensions:{}}),loading=ref(false),busy=ref(false),error=ref(''),notice=ref(''),failed=ref(false),receipt=ref('')
const id=ref(''),kind=ref('skill'),sourceType=ref('upload'),source=ref(''),file=ref(null),description=ref(''),entrypoint=ref(''),setup=ref(''),sha256=ref(''),probe=ref('["--version"]')
const items=computed(()=>Object.entries(inventory.value.extensions || {}).map(([id,item])=>({id,...item})))
async function load(){loading.value=true;error.value='';try{inventory.value=(await api.get('/extensions')).data}catch(e){error.value=e.response?.data?.error || '无法读取扩展状态'}finally{loading.value=false}}
function selectFile(event){file.value=event.target.files?.[0] || null;if(file.value?.size>32*1024*1024){file.value=null;error.value='文件不能超过32MiB'}}
function encodeFile(value){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('读取文件失败'));reader.readAsDataURL(value)})}
async function send(body){busy.value=true;error.value='';notice.value='';receipt.value='';try{const {data}=await api.post('/extensions',body,{timeout:120000});failed.value=data.data?.success!==true;notice.value=failed.value?'验证未通过，已有版本保持可用':'操作已完成，目录已更新';receipt.value=[data.data?.error,data.data?.stdout,data.data?.stderr].filter(Boolean).map(s=>s.slice(0,2000)).join('\n');await load()}catch(e){error.value=e.response?.data?.error || e.message || '扩展操作失败'}finally{busy.value=false}}
async function install(){try{let input=sourceType.value==='upload'?{filename:file.value.name,content_base64:await encodeFile(file.value)}:{[sourceType.value]:source.value};if(sha256.value)input.sha256=sha256.value;await send({operation:'install',id:id.value,kind:kind.value,description:description.value,entrypoint:entrypoint.value || (kind.value==='skill'?'SKILL.md':undefined),source:input,setup:setup.value || undefined,probe_args:kind.value==='cli'?JSON.parse(probe.value):undefined})}catch(e){error.value=e.message || '请检查验证参数格式'}}
async function operate(item,operation){await send({operation,id:item.id})}
onMounted(load)
</script>
<style scoped>
.extensions-panel{display:grid;gap:18px;margin-bottom:24px;padding:24px;background:var(--yt-card);border:1px solid var(--yt-card-border);border-radius:16px}.extension-heading,.extension-submit,.installed-extensions article{display:flex;justify-content:space-between;gap:16px;align-items:center}.extension-heading h2{margin:0;font-size:18px}.extension-heading p,.extension-help,.extension-submit span,.file-note,.extension-summary small{font-size:12px;color:var(--yt-ink-3);line-height:1.8}.extension-heading p{margin:6px 0 0}.extension-stats{display:flex;gap:20px;flex-wrap:wrap;font-size:12px;color:var(--yt-ink-2);padding:12px 0;border-block:1px solid var(--yt-card-border)}.extension-form{display:grid;gap:16px}.extension-columns{display:grid;grid-template-columns:1fr 1fr;gap:16px}.extension-help{margin:0}.file-note{margin-left:12px}.extension-submit{padding-top:8px}.installed-extensions h3{margin:4px 0;font-size:14px}.installed-extensions article{padding:16px 0;border-bottom:1px solid var(--yt-card-border)}.extension-summary{min-width:0}.extension-summary strong{margin-right:12px;overflow-wrap:anywhere}.extension-summary p{margin:8px 0 2px;font-size:13px;overflow-wrap:anywhere}.extension-actions{display:flex;gap:12px;flex-shrink:0}.extension-receipt{padding:14px;background:var(--yt-bg);border-radius:10px;max-height:200px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}@media(max-width:650px){.extensions-panel{padding:16px}.extension-columns{grid-template-columns:1fr}.extension-submit,.installed-extensions article{align-items:flex-start;flex-direction:column}.extension-stats{gap:10px}}
</style>
