import { bindPanel } from '../panel-host'
import { h } from 'preact'
import { api } from '../api'
import { fmtTs } from '../fmt'
import EmptyState from '../components/EmptyState'
import { NButton, NCard, NDataTable, NForm, NFormItem, NGi, NGrid, NInput, NInputNumber, NPopconfirm, NSwitch } from '../controls'
import { classes, computed, onMounted, ref, screen } from '../screen'
import './Backup.css'

export default screen(function Backup(props) {
  const cfg = ref({ enabled: false, repo_url: '', pat_env: 'YUANTUAN_BACKUP_PAT', daily_time: '03:00', keep_days: 7 })
  const backups = ref([])
  const running = ref(false)
  const loading = ref(false)
  const configError = ref('')
  const listError = ref('')
  const saving = ref(false)
  const lastRun = ref('')
  const lastRunOk = ref(false)
  const saveMsg = ref('')
  const saveOk = ref(false)

  const totalSize = computed(() => {
    const sum = backups.value.reduce((a, b) => a + (b.size_bytes || 0), 0)
    return fmtSize(sum)
  })
  const lastBackupAgo = computed(() => {
    const t = backups.value[0]?.created_at
    if (!t) return '—'
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - t)
    if (diff < 60) return `${diff}s 前`
    if (diff < 3600) return `${Math.floor(diff / 60)}m 前`
    if (diff < 86400) return `${Math.floor(diff / 3600)}h 前`
    return `${Math.floor(diff / 86400)}d 前`
  })

  const cols = [
    { title: '归档文件', key: 'name', render: (r) => h('code', { style: 'font-size: 12px' }, r.name) },
    { title: '大小', key: 'size_bytes', width: 95, render: (r) => fmtSize(r.size_bytes) },
    { title: '创建时间', key: 'created_at', width: 160, render: (r) => fmtTs(r.created_at) },
    {
      title: '操作',
      key: 'op',
      width: 130,
      render: (r) =>
        h('div', { style: 'display: flex; gap: 6px' }, [
          h(NButton, { size: 'tiny', secondary: true, onClick: () => downloadFile(r.name) }, () => '下载'),
          h(
            NPopconfirm,
            { onPositiveClick: () => restore(r.name) },
            {
              trigger: () => h(NButton, { size: 'tiny', type: 'warning', secondary: true }, () => '恢复'),
              default: () => `确认将 ${r.name} 标记为待恢复归档？（需重启服务完成恢复）`,
            }
          ),
        ]),
    },
  ]

  function fmtSize(n) {
    if (!n) return '0 B'
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
  }

  async function loadConfig() {
    const { data } = await api.get('/config')
    const b = data.config.backup || {}
    cfg.value = {
      enabled: !!b.enabled,
      repo_url: b.repo_url || '',
      pat_env: b.pat_env || 'YUANTUAN_BACKUP_PAT',
      daily_time: b.daily_time || '03:00',
      keep_days: b.keep_days ?? 7,
    }
  }

  async function loadBackups() {
    const { data } = await api.get('/backup/list')
    backups.value = data.backups || []
  }

  async function reload() {
    if (loading.value || running.value) return
    loading.value = true
    try {
      const [config, list] = await Promise.allSettled([loadConfig(), loadBackups()])
      configError.value = config.status === 'rejected' ? '备份策略读取失败，请刷新重试' : ''
      listError.value = list.status === 'rejected' ? '归档列表读取失败，请刷新重试' : ''
    } finally {
      loading.value = false
    }
  }

  async function runNow() {
    if (running.value || loading.value) return
    running.value = true
    lastRun.value = ''
    try {
      const { data } = await api.post('/backup/run')
      lastRunOk.value = true
      const pushed = data.pushed ? ' · 已推送远端' : (data.push_error ? ` · 远端未同步` : '')
      lastRun.value = `${data.file} (${fmtSize(data.size_bytes)})${pushed}`
      try { await loadBackups(); listError.value = '' }
      catch { listError.value = '备份已完成，归档列表更新失败，请刷新重试' }
    } catch (e) {
      lastRunOk.value = false
      lastRun.value = e.response?.data?.error || '备份失败'
    } finally {
      running.value = false
    }
  }

  async function save() {
    saving.value = true
    saveMsg.value = ''
    try {
      const whole = (await api.get('/config')).data.config
      whole.backup = { ...whole.backup, ...cfg.value }
      const { data } = await api.post('/config', { config: whole })
      saveOk.value = true
      saveMsg.value = `已保存（${(data.applied || []).join('、') || '已同步'}）`
    } catch (e) {
      saveOk.value = false
      saveMsg.value = e.response?.data?.error || '保存失败'
    } finally {
      saving.value = false
    }
  }

  function downloadFile(name) {
    api.get(`/backup/file/${name}`, { responseType: 'blob' }).then((r) => {
      const url = URL.createObjectURL(r.data)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
    })
  }

  async function restore(name) {
    try {
      const { data } = await api.post('/backup/restore', { file: name })
      lastRunOk.value = true
      lastRun.value = data.message
    } catch (e) {
      lastRunOk.value = false
      lastRun.value = e.response?.data?.error || '恢复标记写入失败'
    }
  }

  bindPanel(props, () => ({
    count: backups.value.length, size: totalSize.value, last: lastBackupAgo.value,
    enabled: !!(cfg.value.enabled && cfg.value.repo_url), loading: loading.value, running: running.value,
    notice: lastRun.value, ok: lastRunOk.value, error: configError.value || listError.value,
  }), { refresh: reload, run: runNow })
  onMounted(reload)

  return () => (
    <div class="yt-page">
      <NGrid cols="1 l:2" xGap={16} yGap={16} responsive="screen">
        <NGi>
          <NCard title="备份策略与远端同步" size="small">
            <NForm labelPlacement="left" labelWidth="110" showFeedback={false} class="clean-form">
              <NFormItem label="每日自动备份">
                <NSwitch onUpdateValue={$event => { cfg.value.enabled = $event }} value={cfg.value.enabled} />
              </NFormItem>
              <NFormItem label="Git 仓库地址">
                <NInput
                  onUpdateValue={$event => { cfg.value.repo_url = $event }}
                  value={cfg.value.repo_url}
                  placeholder="https://github.com/user/yuantuan-backup.git"
                 />
              </NFormItem>
              <NFormItem label="PAT 环境变量">
                <NInput
                  onUpdateValue={$event => { cfg.value.pat_env = $event }}
                  value={cfg.value.pat_env}
                  placeholder="YUANTUAN_BACKUP_PAT"
                 />
              </NFormItem>
              <NFormItem label="执行时刻">
                <NInput
                  onUpdateValue={$event => { cfg.value.daily_time = $event }}
                  value={cfg.value.daily_time}
                  placeholder="03:00"
                  style="width: 150px"
                 />
              </NFormItem>
              <NFormItem label="保留天数">
                <NInputNumber
                  onUpdateValue={$event => { cfg.value.keep_days = $event }}
                  value={cfg.value.keep_days}
                  min={1}
                  max={90}
                  style="width: 150px"
                 />
              </NFormItem>
            </NForm>
            <div class="form-actions">
              <NButton type="primary" size="small" secondary loading={saving.value} disabled={loading.value || !!configError.value} onClick={save}>{"保存备份策略"}</NButton>
              {(saveMsg.value) ? <span class={classes(['run-msg', saveOk.value ? 'ok' : 'fail'])}>{saveMsg.value}</span> : null}
            </div>
          </NCard>
        </NGi>
        <NGi>
          <NCard title="历史归档列表" size="small">
            {(backups.value.length) ? <NDataTable columns={cols} data={backups.value} size="small" pagination={{ pageSize: 8 }} /> : <EmptyState title="暂无历史备份文件" />}
          </NCard>
        </NGi>
      </NGrid>
    </div>
  )
})
