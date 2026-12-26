import { bindPanel } from '../panel-host'
import { api } from '../api'
import { NAlert, NButton, NInput, NModal, NSwitch } from '../controls'
import { computed, onUnmounted, ref, screen } from '../screen'
import './Mcp.css'

function emptyForm() {
  return { isNew: true, name: '', command: '', argsText: '', envText: '', enabled: true }
}

export default screen(function McpEditor(props) {
  const servers = ref([])
  const dirty = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const loadError = ref('')
  const saveNotice = ref('')
  const saveOk = ref(true)
  const editError = ref('')
  const showEdit = ref(false)
  const editForm = ref(emptyForm())
  const editingIndex = ref(-1)
  const formValid = computed(() => !!(editForm.value.name.trim() && editForm.value.command.trim()))
  const busy = computed(() => loading.value || saving.value || showEdit.value)
  const lifetime = new AbortController()
  onUnmounted(() => lifetime.abort())

  function markDirty() {
    dirty.value = true
    saveNotice.value = ''
  }

  async function load() {
    if (busy.value) return
    loading.value = true
    loadError.value = ''
    saveNotice.value = ''
    try {
      const { data } = await api.get('/mcp/list', { signal: lifetime.signal })
      if (!Array.isArray(data.servers)) throw Error()
      servers.value = data.servers.map(s => ({ ...s, env: {}, preserveKeys: s.env_keys || [] }))
      dirty.value = false
    } catch {
      loadError.value = '无法读取 MCP 服务列表，请重试'
    } finally {
      loading.value = false
    }
  }

  function openAdd() {
    if (busy.value) return
    editError.value = ''
    editForm.value = emptyForm()
    editingIndex.value = -1
    showEdit.value = true
  }

  function openEdit(name) {
    if (busy.value) return
    const idx = servers.value.findIndex(x => x.name === name)
    if (idx < 0) return
    const s = servers.value[idx]
    editError.value = ''
    editingIndex.value = idx
    editForm.value = {
      isNew: false,
      name: s.name,
      command: s.command,
      argsText: (s.args || []).join(' '),
      envText: (s.env_keys || []).map(key => key + '=').join('\n'),
      enabled: s.enabled,
    }
    showEdit.value = true
  }

  function onSubmit() {
    if (!formValid.value) return
    const f = editForm.value
    const name = f.name.trim()
    if (f.isNew && servers.value.some(s => s.name === name)) {
      editError.value = '服务标识已存在'
      return
    }
    const previous = servers.value[editingIndex.value]
    const env = Object.create(null)
    const keep = new Set()
    // A blank, previously known key keeps its value. Removing the line
    // explicitly removes it. New values never travel through the NSH bridge.
    for (const line of f.envText.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const eq = t.indexOf('=')
      if (eq <= 0) {
        editError.value = '请按每行 KEY=VALUE 填写环境变量'
        return
      }
      const key = t.slice(0, eq)
      const value = t.slice(eq + 1)
      if (value === '' && previous?.preserveKeys.includes(key)) {
        keep.add(key)
        delete env[key]
      } else {
        keep.delete(key)
        env[key] = value || (previous && Object.hasOwn(previous.env, key) ? previous.env[key] : '')
      }
    }
    const next = {
      name, command: f.command.trim(),
      args: previous?.args?.join(' ') === f.argsText ? previous.args : f.argsText.split(/\s+/).filter(Boolean),
      env, preserveKeys: [...keep], env_keys: [...keep, ...Object.keys(env)],
      enabled: f.enabled, running: false, tools: [],
    }
    if (f.isNew) servers.value.push(next)
    else servers.value.splice(editingIndex.value, 1, next)
    markDirty()
    closeEditor()
  }

  function closeEditor() {
    showEdit.value = false
    editForm.value = emptyForm()
  }

  function onDelete() {
    if (editingIndex.value >= 0) {
      servers.value.splice(editingIndex.value, 1)
      markDirty()
    }
    closeEditor()
  }

  async function saveAll() {
    if (busy.value || !dirty.value || loadError.value) return
    saving.value = true
    saveNotice.value = ''
    try {
      const body = servers.value.map(({ name, command, args, env, enabled }) => ({ name, command, args, env, enabled }))
      const preserve_env_keys = Object.fromEntries(servers.value.filter(s => s.preserveKeys.length)
        .map(s => [s.name, s.preserveKeys]))
      const { data } = await api.post('/mcp/save', { servers: body, preserve_env_keys })
      if (!data.ok) throw Error()
      for (const s of servers.value) {
        s.preserveKeys = [...(s.env_keys || [])]
        s.env = {}
      }
      dirty.value = false
      saveOk.value = true
      saveNotice.value = '已保存（重启服务后生效）'
    } catch (error) {
      saveOk.value = false
      saveNotice.value = error.response?.status === 409 ? 'MCP 环境变量已变更，请刷新后重试' : '保存失败，请检查服务配置'
    } finally {
      saving.value = false
    }
  }

  bindPanel(props, () => ({
    items: servers.value.map(s => ({
      name: s.name, executable: s.command.split(/\s+/)[0].split(/[\\/]/).pop(),
      args: s.args?.length || 0, env: s.env_keys?.length || 0, tools: s.tools?.length || 0,
      enabled: !!s.enabled, running: !!s.running,
    })),
    busy: busy.value, loading: loading.value, dirty: dirty.value, error: loadError.value,
    message: saveNotice.value, ok: saveOk.value,
  }), {
    refresh: load, add: openAdd, edit: openEdit, save: saveAll,
    toggle(name) {
      if (busy.value) return
      const server = servers.value.find(s => s.name === name)
      if (server) {
        server.enabled = !server.enabled
        markDirty()
      }
    },
  })

  return () => (
    <div class="yt-page">
      <NModal
        onUpdateShow={open => { if (!open) closeEditor() }}
        show={showEdit.value}
        preset="card"
        title={editForm.value.isNew ? '新增 MCP 服务' : `配置 ${editForm.value.name}`}
        style="max-width: 560px"
        slots={{ footer: () => (<>
          <div style="display: flex; gap: 8px; justify-content: space-between; width: 100%">
            {(!editForm.value.isNew) ? <NButton size="small" type="error" quaternary onClick={onDelete}>{"删除服务"}</NButton> : <span />}
            <div style="display: flex; gap: 8px">
              <NButton size="small" onClick={closeEditor}>{"取消"}</NButton>
              <NButton size="small" type="primary" disabled={!formValid.value} onClick={onSubmit}>{editForm.value.isNew ? '添加' : '确认修改'}</NButton>
            </div>
          </div>
        </>) }}
      >
        <div class="form">
          {editError.value && <NAlert type="error">{editError.value}</NAlert>}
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
          <small>已设变量留空保留原值，删除整行将移除变量。更换服务标识请新增服务并重新录入环境变量。</small>
          <div class="form-row">
            <span class="k">{"启用状态"}</span>
            <NSwitch onUpdateValue={$event => { editForm.value.enabled = $event }} value={editForm.value.enabled} size="small" />
          </div>
        </div>
      </NModal>
    </div>
  )
})
