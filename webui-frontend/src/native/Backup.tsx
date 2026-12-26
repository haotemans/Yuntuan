import { cleanup, computed, signal, Text, View, windowSize } from 'nsh'
import { Dialog, Input } from 'nsh/base'
import { Panel, nativeBridge, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { Action, Metrics, Toggle, request } from './OpsControls'

type Policy = { enabled: boolean, repo_url: string, pat_env: string, daily_time: string, keep_days: string }
type Archive = { name: string, size: number, time: number, date: string }
type Result = { file: string, size: number, pushed: boolean, pushFailed: boolean }
const fields: { key: Exclude<keyof Policy, 'enabled'>, label: string, placeholder: string }[] = [
  { key: 'repo_url', label: 'Git 仓库地址', placeholder: 'https://github.com/user/yuantuan-backup.git' },
  { key: 'pat_env', label: 'PAT 环境变量', placeholder: 'YUANTUAN_BACKUP_PAT' },
  { key: 'daily_time', label: '执行时刻', placeholder: '03:00' },
  { key: 'keep_days', label: '保留天数', placeholder: '7' },
]

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB'
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MB'
  return (bytes / 1024 ** 3).toFixed(2) + ' GB'
}
function age(time?: number) {
  if (!time) return '—'
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - time)
  if (diff < 60) return diff + 's 前'
  if (diff < 3600) return Math.floor(diff / 60) + 'm 前'
  if (diff < 86400) return Math.floor(diff / 3600) + 'h 前'
  return Math.floor(diff / 86400) + 'd 前'
}
function card(colors: PaletteTokens) {
  return { minWidth: 0, borderRadius: 12, borderColor: colors.border, borderWidth: 1,
    backgroundColor: colors.surface, gap: 16, padding: 16 }
}

export function Backup(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const cfg = signal<Policy>({ enabled: false, repo_url: '', pat_env: '', daily_time: '', keep_days: '' })
  const archives = signal<Archive[]>([])
  const current = signal(1)
  const pages = computed(() => Math.max(1, Math.ceil(archives().length / 8)))
  const visible = computed(() => archives().slice((current() - 1) * 8, current() * 8))
  const total = computed(() => size(archives().reduce((sum, row) => sum + row.size, 0)))
  const enabled = computed(() => !!(cfg().enabled && cfg().repo_url))
  const loading = signal(false), running = signal(false), saving = signal(false), working = signal(false)
  const busy = computed(() => loading() || running() || saving() || working())
  const configError = signal(''), listError = signal(''), notice = signal(''), failure = signal('')
  const restoring = signal('')
  const stacked = computed(() => windowSize().width < (props.collapsed ? 1160 : 1370))
  const narrow = computed(() => windowSize().width < 600)
  const invalid = computed(() => {
    if (configError() || loading()) return ''
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(cfg().daily_time)) return '执行时刻需使用 HH:mm 格式'
    if (!/^\d+$/.test(cfg().keep_days) || +cfg().keep_days < 1 || +cfg().keep_days > 90) return '保留天数须为 1 到 90 的整数'
    return ''
  })
  let disposed = false
  cleanup(() => { disposed = true })

  async function loadPolicy() {
    try {
      const value = await request<Policy>('ops.backup.config')
      if (disposed) return
      cfg.set(value)
      configError.set('')
    } catch { if (!disposed) configError.set('备份策略读取失败，请刷新重试') }
  }
  async function loadArchives() {
    try {
      const { archives: rows } = await request<{ archives: Archive[] }>('ops.backup.list')
      if (disposed) return
      archives.set(rows)
      current.set(Math.min(current(), pages()))
      listError.set('')
    } catch { if (!disposed) listError.set('归档列表读取失败，请刷新重试') }
  }
  async function refresh() {
    if (busy()) return
    loading.set(true)
    failure.set('')
    notice.set('')
    await Promise.all([loadPolicy(), loadArchives()])
    if (!disposed) loading.set(false)
  }
  async function run() {
    if (busy()) return
    running.set(true)
    failure.set('')
    notice.set('')
    try {
      const data = await request<Result>('ops.backup.run')
      if (disposed) return
      const suffix = data.pushed ? ' · 已推送远端' : data.pushFailed ? ' · 远端未同步' : ''
      notice.set(data.file + ' (' + size(data.size) + ')' + suffix)
      current.set(1)
      await loadArchives()
    } catch { if (!disposed) failure.set('备份失败，请检查备份目录和服务状态') }
    finally { if (!disposed) running.set(false) }
  }
  async function save() {
    if (busy() || configError() || invalid()) return
    saving.set(true)
    failure.set('')
    notice.set('')
    try {
      const data = await request<{ message: string }>('ops.backup.save', { ...cfg() })
      if (!disposed) notice.set(data.message)
    } catch (e) { if (!disposed) failure.set(e instanceof Error ? e.message : '保存备份策略失败') }
    finally { if (!disposed) saving.set(false) }
  }
  async function archiveAction(file: string, restore: boolean) {
    if (busy() || !archives().some(row => row.name === file)) return
    restoring.set('')
    working.set(true)
    failure.set('')
    notice.set('')
    try {
      const result = await request<{ message: string }>(restore ? 'ops.backup.restore' : 'ops.backup.download', { file })
      if (!disposed) notice.set(result.message)
    } catch { if (!disposed) failure.set(restore ? '恢复标记写入失败' : '归档下载失败') }
    finally { if (!disposed) working.set(false) }
  }
  void refresh()

  return (
    <Panel page={props} bridge={nativeBridge} title="数据备份" subtitle={archives().length + ' 个归档'}
      alert={failure() || configError() || listError()} notice={notice()} tone="ok"
      actions={[
        { label: '刷新', disabled: busy(), onPress: refresh },
        { label: running() ? '正在备份…' : '立即备份', disabled: busy(), primary: true, onPress: run },
      ]}>
      <View style={{ gap: 16 }}>
        <Metrics page={props} label="备份概况" cards={[
          { label: '自动备份状态', value: enabled() ? '已启用' : '未启用', tint: enabled() ? colors().ok : colors().muted },
          { label: '本地归档数量', value: String(archives().length) },
          { label: '归档总体积', value: total(), tint: colors().secondary },
          { label: '最近备份时间', value: age(archives()[0]?.time), tint: colors().ok },
        ]} />
        <View style={{ flexDirection: stacked() ? 'column' : 'row', gap: 16, alignItems: stacked() ? 'stretch' : 'flex-start' }}>
          <View style={{ ...card(colors()), ...(stacked() ? {} : { flex: 1 }) }}>
            <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontSize: 16, fontWeight: '600' }}>备份策略与远端同步</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', height: 32 }}>
              <Text style={{ width: 108, color: colors().secondary, fontSize: 13 }}>每日自动备份</Text>
              <Toggle label="每日自动备份" checked={cfg().enabled} disabled={busy() || !!configError()} colors={colors()}
                onPress={() => cfg.set({ ...cfg(), enabled: !cfg().enabled })} />
            </View>
            <Each of={fields} key={field => field.key}>
              {field => (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ width: 108, color: colors().secondary, fontSize: 13 }}>{field().label}</Text>
                  <Input accessibilityLabel={field().label} value={cfg()[field().key]} placeholder={field().placeholder}
                    disabled={busy() || !!configError()} onChange={({ value }) => cfg.set({ ...cfg(), [field().key]: value })}
                    style={{ flex: 1, minWidth: 0, fontSize: 13, height: 34, paddingHorizontal: 10,
                      borderColor: colors().border, borderWidth: 1, borderRadius: 8, backgroundColor: colors().surface,
                      color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
                </View>
              )}
            </Each>
            <If when={invalid()}>
              <Text role="alert" style={{ fontSize: 13, color: colors().danger }}>{invalid()}</Text>
            </If>
            <View style={{ alignItems: 'flex-start' }}>
              <Action colors={colors()} label={saving() ? '正在保存…' : '保存备份策略'} primary
                disabled={busy() || !!configError() || !!invalid()} onPress={save} />
            </View>
          </View>
          <View role="region" accessibilityLabel="历史归档列表" style={{ ...card(colors()), ...(stacked() ? {} : { flex: 1 }) }}>
            <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontSize: 16, fontWeight: '600' }}>历史归档列表</Text>
            <If when={!archives().length}>
              <Text style={{ fontSize: 13, color: colors().muted, paddingVertical: 24, textAlign: 'center' }}>
                {loading() ? '正在读取归档…' : '暂无历史备份文件'}
              </Text>
            </If>
            <Each of={visible()} key={row => row.name}>
              {row => (
                <View role="group" accessibilityLabel={row().name} style={{ gap: 8, paddingTop: 12,
                  borderTopWidth: 1, borderTopColor: colors().border, flexDirection: narrow() ? 'column' : 'row',
                  alignItems: narrow() ? 'stretch' : 'center' }}>
                  <View style={{ ...(narrow() ? {} : { flex: 1 }), minWidth: 0, gap: 6 }}>
                    <Text style={{ fontSize: 13, color: colors().text }}>{row().name}</Text>
                    <Text style={{ fontSize: 12, color: colors().muted }}>{size(row().size) + '  ·  ' + row().date}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <Action label="下载" colors={colors()} disabled={busy()} onPress={() => archiveAction(row().name, false)} />
                    <Action label="恢复" danger colors={colors()} disabled={busy()} onPress={() => restoring.set(row().name)} />
                  </View>
                </View>
              )}
            </Each>
            <If when={pages() > 1}>
              <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center' }}>
                <Action label="上一页" colors={colors()} disabled={current() <= 1} onPress={() => current.set(current() - 1)} />
                <Text style={{ color: colors().text, fontSize: 13 }}>{current() + ' / ' + pages()}</Text>
                <Action label="下一页" colors={colors()} disabled={current() >= pages()} onPress={() => current.set(current() + 1)} />
              </View>
            </If>
          </View>
        </View>
        <Dialog open={!!restoring()} accessibilityLabel="操作确认" onOpenChange={({ open }) => { if (!open) restoring.set('') }}
          backdropStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.34)' }}
          style={{ width: Math.min(380, windowSize().width - 24), padding: 18, gap: 16, borderRadius: 14, backgroundColor: colors().surface }}>
          <Text style={{ color: colors().text, fontSize: 14 }}>{'确认将 ' + restoring() + ' 标记为待恢复归档？（需重启服务完成恢复）'}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
            <Action colors={colors()} label="取消" onPress={() => restoring.set('')} />
            <Action colors={colors()} label="确认" primary onPress={() => archiveAction(restoring(), true)} />
          </View>
        </Dialog>
      </View>
    </Panel>
  )
}
