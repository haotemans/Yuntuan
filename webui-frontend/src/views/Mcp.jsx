import { api } from '../api'
import EmptyState from '../components/EmptyState'
import McpServerCard from '../components/McpServerCard'
import { NAlert, NButton, NCard, NInput, NModal, NSpace, NSwitch } from '../controls'
import { classes, computed, onMounted, ref, screen } from '../screen'
import './Mcp.css'

export default screen(function Mcp(props) {
  const servers = ref([])
  const dirtyFlag = ref(false)
  const saveNotice = ref('')
  const saveOk = ref(true)

  const showEdit = ref(false)
  const editForm = ref(emptyForm())
  const editingIndex = ref(-1)

  function emptyForm() {
    return { isNew: true, name: '', command: '', argsText: '', envText: '', enabled: true }
  }

  const formValid = computed(() => editForm.value.name.trim() && editForm.value.command.trim())

  function markDirty() {
    dirtyFlag.value = true
    saveNotice.value = ''
  }

  async function load() {
    const { data } = await api.get('/mcp/list')
    servers.value = (data.servers || []).map(s => ({ ...s, env: {} }))
    dirtyFlag.value = false
  }

  function openAdd() {
    editForm.value = emptyForm()
    editingIndex.value = -1
    showEdit.value = true
  }

  function openEdit(s) {
    const idx = servers.value.findIndex(x => x.name === s.name)
    if (idx < 0) return
    editingIndex.value = idx
    const envText = (s.env_keys || []).map(k => `${k}=`).join('\n')
    editForm.value = {
      isNew: false,
      name: s.name,
      command: s.command,
      argsText: (s.args || []).join(' '),
      envText,
      enabled: s.enabled,
    }
    showEdit.value = true
  }

  function onSubmit() {
    const f = editForm.value
    const args = f.argsText.split(/\s+/).filter(x => x)
    const env = {}
    for (const line of f.envText.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const eq = t.indexOf('=')
      if (eq < 0) continue
      env[t.slice(0, eq)] = t.slice(eq + 1)
    }
    const next = {
      name: f.name.trim(),
      command: f.command.trim(),
      args,
      env,
      env_keys: Object.keys(env),
      enabled: f.enabled,
      running: false,
      tools: [],
    }
    if (f.isNew) servers.value.push(next)
    else servers.value.splice(editingIndex.value, 1, next)
    dirtyFlag.value = true
    saveNotice.value = ''
    showEdit.value = false
  }

  function onDelete() {
    if (editingIndex.value >= 0) {
      servers.value.splice(editingIndex.value, 1)
      dirtyFlag.value = true
      saveNotice.value = ''
    }
    showEdit.value = false
  }

  async function saveAll() {
    saveNotice.value = ''
    try {
      const body = servers.value.map(s => ({
        name: s.name,
        command: s.command,
        args: s.args,
        env: s.env || {},
        enabled: s.enabled,
      }))
      const { data } = await api.post('/mcp/save', { servers: body })
      if (data.ok) {
        dirtyFlag.value = false
        saveOk.value = true
        saveNotice.value = '已保存（重启服务后生效）'
      }
    } catch (e) {
      saveOk.value = false
      saveNotice.value = e?.response?.data?.error || e.message || '保存失败'
    }
  }

  onMounted(load)

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>{"MCP 服务"}</h1>
          <span class="yt-page-sub mono">
            {servers.value.length}
            {" 个服务"}
          </span>
        </div>
        <NSpace align="center" size={10}>
          {(saveNotice.value) ? <span class={classes(['save-msg', saveOk.value ? 'ok' : 'fail'])}>{saveNotice.value}</span> : null}
          <NButton size="small" secondary onClick={load}>{"刷新"}</NButton>
          <NButton size="small" secondary onClick={openAdd}>{"新增服务"}</NButton>
          <NButton size="small" type="primary" disabled={!dirtyFlag.value} onClick={saveAll}>{"保存配置"}</NButton>
        </NSpace>
      </div>
      {(dirtyFlag.value) ? <NAlert type="warning" bordered={false}>{" MCP 配置存在未保存修改，点击右上角「保存配置」写入配置文件，重启服务后生效。 "}</NAlert> : null}
      {(servers.value.length) ? <div class="cap-grid">
        {((servers.value) ?? []).map((s) => (<McpServerCard
          key={s.name}
          server={s}
          dirty={dirtyFlag.value}
          onToggle={(sv, v) => { sv.enabled = v; markDirty() }}
          onOpen={openEdit}
         />))}
      </div> : <NCard size="small"><EmptyState title="暂未配置 MCP 服务" /></NCard>}
      <NModal
        onUpdateShow={$event => { showEdit.value = $event }}
        show={showEdit.value}
        preset="card"
        title={editForm.value.isNew ? '新增 MCP 服务' : `配置 ${editForm.value.name}`}
        style="max-width: 560px"
        slots={{ footer: () => (<>
          <div style="display: flex; gap: 8px; justify-content: space-between; width: 100%">
            {(!editForm.value.isNew) ? <NButton size="small" type="error" quaternary onClick={onDelete}>{"删除服务"}</NButton> : <span />}
            <div style="display: flex; gap: 8px">
              <NButton size="small" onClick={$event => { showEdit.value = false }}>{"取消"}</NButton>
              <NButton size="small" type="primary" disabled={!formValid.value} onClick={onSubmit}>{editForm.value.isNew ? '添加' : '确认修改'}</NButton>
            </div>
          </div>
        </>) }}
      >
        <div class="form">
          <div class="form-row">
            <span class="k">{"服务标识"}</span>
            <NInput
              size="small"
              onUpdateValue={$event => { editForm.value.name = $event }}
              value={editForm.value.name}
              disabled={!editForm.value.isNew}
              placeholder="如 filesystem 或 fetch"
             />
          </div>
          <div class="form-row">
            <span class="k">{"启动命令"}</span>
            <NInput
              size="small"
              onUpdateValue={$event => { editForm.value.command = $event }}
              value={editForm.value.command}
              placeholder="如 npx 或 uvx"
             />
          </div>
          <div class="form-row">
            <span class="k">{"命令参数"}</span>
            <NInput
              size="small"
              onUpdateValue={$event => { editForm.value.argsText = $event }}
              value={editForm.value.argsText}
              placeholder="空格分隔参数"
             />
          </div>
          <div class="form-row">
            <span class="k">{"环境变量"}</span>
            <NInput
              size="small"
              type="textarea"
              autosize={{ minRows: 2, maxRows: 5 }}
              onUpdateValue={$event => { editForm.value.envText = $event }}
              value={editForm.value.envText}
              placeholder="每行一条 KEY=VALUE"
             />
          </div>
          <div class="form-row">
            <span class="k">{"启用状态"}</span>
            <NSwitch onUpdateValue={$event => { editForm.value.enabled = $event }} value={editForm.value.enabled} size="small" />
          </div>
        </div>
      </NModal>
    </div>
  )
})
