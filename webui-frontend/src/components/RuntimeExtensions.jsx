import {api} from '../api'
import { NAlert, NButton, NCollapse, NCollapseItem, NForm, NFormItem, NInput, NRadioButton, NRadioGroup, NSelect, NTag } from '../controls'
import { computed, onMounted, ref, screen } from '../screen'
import './RuntimeExtensions.css'

export default screen(function RuntimeExtensions(props) {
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

  return () => (
    <section class="extensions-panel">
      <header class="extension-heading">
        <div>
          <h2>{"让云团学会新能力"}</h2>
          <p>{"导入 Skill 或 CLI，在独立环境验证后即可使用。"}</p>
        </div>
        <NButton size="small" loading={loading.value} onClick={load}>{"刷新状态"}</NButton>
      </header>
      {(error.value) ? <NAlert type="error" bordered={false}>{error.value}</NAlert> : null}
      {(props.disabled) ? <NAlert type="info" bordered={false}>{"启用自知插件后即可安装扩展。"}</NAlert> : null}
      <div class="extension-stats">
        <span>
          {items.value.length}
          {" 个运行时扩展"}
        </span>
        <span>
          {inventory.value.tools?.length || 0}
          {" 个已注册工具"}
        </span>
        <span>
          {"沙箱 "}
          {inventory.value.sandbox?.configured ? '已配置，执行时检查' : '尚未配置'}
        </span>
      </div>
      <NForm labelPlacement="top" showFeedback={false} disabled={props.disabled || busy.value} class="extension-form">
        <div class="extension-columns">
          <NFormItem label="能力名称">
            <NInput
              onUpdateValue={$event => { id.value = $event }}
              value={id.value}
              placeholder="例如 notes-helper"
              inputProps={{'aria-label':'扩展标识'}}
             />
          </NFormItem>
          <NFormItem label="类型">
            <NSelect
              onUpdateValue={$event => { kind.value = $event }}
              value={kind.value}
              options={[{value:'skill',label:'Skill 技能包'},{value:'cli',label:'CLI 工具'}]}
              aria-label="扩展类型"
             />
          </NFormItem>
        </div>
        <NFormItem label="导入方式">
          <NRadioGroup onUpdateValue={$event => { sourceType.value = $event }} value={sourceType.value} aria-label="导入方式">
            <NRadioButton value="upload">{"上传文件"}</NRadioButton>
            <NRadioButton value="url">{"GitHub / 官方链接"}</NRadioButton>
            <NRadioButton value="local">{"服务器文件"}</NRadioButton>
          </NRadioGroup>
        </NFormItem>
        {(sourceType.value === 'upload') ? <NFormItem label="文件">
          <input type="file" aria-label="上传扩展文件" disabled={props.disabled || busy.value} onChange={selectFile} />
          {(file.value) ? <span class="file-note">
            {file.value.name}
            {" · "}
            {(file.value.size/1024).toFixed(0)}
            {" KiB"}
          </span> : null}
        </NFormItem> : <NFormItem label={sourceType.value === 'url' ? '下载链接' : 'inbox 内的文件名'}>
          <NInput
            onUpdateValue={$event => { source.value = $event }}
            value={source.value}
            placeholder={sourceType.value === 'url' ? 'https://github.com/…/blob/main/SKILL.md' : '例如 skill.zip'}
            inputProps={{'aria-label':'扩展来源'}}
           />
        </NFormItem>}
        <p class="extension-help">
          {"支持 SKILL.md、单文件 CLI、ZIP 和 tar.gz，最大 32 MiB。服务器文件放到 data/extensions-inbox；归档内的相对资源一起保留。"}
        </p>
        <NFormItem label="用途">
          <NInput
            onUpdateValue={$event => { description.value = $event }}
            value={description.value}
            placeholder="让云团知道何时使用这个能力"
            inputProps={{'aria-label':'扩展用途'}}
           />
        </NFormItem>
        <NFormItem label="包内入口">
          <NInput
            onUpdateValue={$event => { entrypoint.value = $event }}
            value={entrypoint.value}
            placeholder={kind.value === 'skill' ? 'SKILL.md' : '例如 bin/example'}
            inputProps={{'aria-label':'扩展入口'}}
           />
        </NFormItem>
        <NCollapse>
          <NCollapseItem title="安装与验证选项" name="advanced">
            <NFormItem label="预期 SHA256（可选）">
              <NInput onUpdateValue={$event => { sha256.value = $event }} value={sha256.value} inputProps={{'aria-label':'预期SHA256'}} />
            </NFormItem>
            <NFormItem label="依赖安装命令（可选）">
              <NInput
                onUpdateValue={$event => { setup.value = $event }}
                value={setup.value}
                type="textarea"
                placeholder="由云团根据官方说明编写；只在扩展沙箱运行"
                inputProps={{'aria-label':'依赖安装命令'}}
               />
            </NFormItem>
            {(kind.value === 'cli') ? <NFormItem label="CLI 验证参数（JSON数组）">
              <NInput onUpdateValue={$event => { probe.value = $event }} value={probe.value} inputProps={{'aria-label':'CLI验证参数'}} />
            </NFormItem> : null}
          </NCollapseItem>
        </NCollapse>
        <div class="extension-submit">
          <span>{"验证失败保留已有版本；新包不会覆盖宿主程序。"}</span>
          <NButton
            type="primary"
            loading={busy.value}
            disabled={props.disabled || busy.value || !id.value || (sourceType.value==='upload' ? !file.value : !source.value)}
            onClick={install}
          >{"安装并验证"}</NButton>
        </div>
      </NForm>
      {(notice.value) ? <NAlert type={failed.value ? 'error' : 'success'} bordered={false} aria-live="polite">{notice.value}</NAlert> : null}
      {(receipt.value) ? <pre class="extension-receipt">{receipt.value}</pre> : null}
      <section class="installed-extensions">
        <h3>{"已安装能力"}</h3>
        {(!items.value.length) ? <p class="extension-help">{"还没有运行时扩展。也可以在主人私聊中让云团按链接安装。"}</p> : null}
        {((items.value) ?? []).map((item) => (<article key={item.id}>
          <div class="extension-summary">
            <strong>{item.id}</strong>
            <NTag size="small" bordered={false} type={item.enabled ? 'success' : 'default'}>
              {item.current.kind === 'skill' ? 'Skill' : 'CLI'}
              {" · "}
              {item.enabled ? '已启用' : '已停用'}
            </NTag>
            <p>{item.current.description || '未填写用途'}</p>
            <small title={item.current.sha256}>
              {"SHA256 "}
              {item.current.sha256?.slice(0,12)}
              {"…"}
            </small>
          </div>
          <div class="extension-actions">
            <NButton
              size="small"
              secondary
              disabled={props.disabled || busy.value}
              onClick={$event => { operate(item,item.enabled ? 'disable' : 'enable') }}
            >{item.enabled ? '停用' : '启用'}</NButton>
            {(item.previous) ? <NButton size="small" text disabled={props.disabled || busy.value} onClick={$event => { operate(item,'rollback') }}>{"回退版本"}</NButton> : null}
          </div>
        </article>))}
      </section>
      <p class="extension-help">{"Skill 是外部操作参考，通过自知桥接工具读取和执行。账号扫码、OAuth 在对应连接器完成；新的原生插件或接入渠道仍需发布版本。"}</p>
    </section>
  )
})
