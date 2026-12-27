import { cleanup, computed, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Button, Input, NumberInput, Select } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { sections, validField, type Field, type Setting } from './runtime-fields'

const Range = nativeComponent<{
  setting: { label: string, value: number, min: number, max: number, step: number, disabled: boolean }
}, { slide: { value: number } }>('yuntuan.SettingRange', { props: ['setting'], events: ['slide'] })

type Policy = {
  group_interval_secs: number, periodic_concurrency: number, max_batch_messages: number,
  max_batch_chars: number, max_failures: number, max_pending_age_secs: number,
}
type Status = { bash?: string, policy?: Policy }
type Probe = { ok?: boolean, message?: string, error?: string }
type Values = Record<string, Setting>
const networks = [{ title: '禁用网络', value: 'none' }, { title: '允许网络（含服务器可达内网）', value: 'bridge' }]
const stepButton = { width: 30, height: 32, alignItems: 'center', justifyContent: 'center' } as const
const box = (colors: PaletteTokens) => ({
  borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface, height: 34,
})

function entry(field: Field) {
  return { ...field, value: signal<Setting | null>(field.fallback) }
}

function PipelinePolicy(props: { policy?: Policy, colors: PaletteTokens }) {
  const rows = computed(() => {
    const p = props.policy
    return [
      ['普通群聊判断', p ? '每 ' + p.group_interval_secs + ' 秒' : '—'],
      ['@ / 私聊判断', p ? '即时处理' : '—'],
      ['普通批次并发', String(p?.periodic_concurrency ?? '—')],
      ['每批消息上限', p ? p.max_batch_messages + ' 条 / ' + p.max_batch_chars + ' 字符' : '—'],
      ['自动判断失败上限', p?.max_failures ? p.max_failures + ' 次' : '—'],
      ['自动回应时限', p?.max_pending_age_secs ? p.max_pending_age_secs / 60 + ' 分钟' : '—'],
    ]
  })
  return (
    <View style={{ gap: 12 }}>
      <Each of={rows()} key={row => row[0]}>
        {row => (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Text style={{ width: 150, fontSize: 13, color: props.colors.secondary }}>{row()[0]}</Text>
            <Text style={{ fontSize: 14, color: props.colors.text }}>{row()[1]}</Text>
          </View>
        )}
      </Each>
    </View>
  )
}

function SettingRow(props: { field: ReturnType<typeof entry>, colors: PaletteTokens, saving: boolean, narrow: boolean }) {
  const field = props.field
  const full = field.key.startsWith('sandbox.')
  const compact = () => full || props.narrow
  const label = field.label
  function control() {
    if (typeof field.fallback === 'boolean') return (
      <View role="switch" accessibilityLabel={label} accessibilityState={{ checked: !!field.value(), disabled: props.saving }}
        onPress={() => { if (!props.saving) field.value.set(!field.value()) }}
        style={{ width: 38, borderRadius: 12, padding: 3, alignItems: field.value() ? 'flex-end' : 'flex-start',
          backgroundColor: field.value() ? props.colors.primary : props.colors.muted }}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
      </View>
    )
    if (field.key === 'sandbox.network') return (
      <Select items={networks} value={String(field.value())} accessibilityLabel="沙箱网络" disabled={props.saving}
        onChange={({ value }) => { if (value) field.value.set(value) }}
        popupStyle={{ width: Math.min(310, windowSize().width - 36), padding: 6, borderRadius: 10,
          backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border }}
        itemStyle={{ height: 38, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 6 }}
        itemClass="focus:bg-[#64748b26]"
        renderItem={item => <Text style={{ color: props.colors.text, fontSize: 13 }}>{item.title}</Text>}
        trigger={
          <View style={{ ...box(props.colors), flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 }}>
            <Text style={{ fontSize: 13, flex: 1, numberOfLines: 1, color: props.colors.text }}>
              {networks.find(n => n.value === field.value())?.title || String(field.value())}
            </Text>
            <Text style={{ color: props.colors.muted }}>⌄</Text>
          </View>
        } />
    )
    if (typeof field.fallback === 'string') return (
      <Input accessibilityLabel={label} value={String(field.value())} disabled={props.saving}
        placeholder={full ? '' : 'HH:mm'} onChange={({ value }) => field.value.set(value)}
        onBlur={() => { if (!full && !field.value()) field.value.set('03:00') }}
        style={{ ...box(props.colors), width: full ? '100%' : 160, maxWidth: '100%',
          color: props.colors.text, placeholderColor: props.colors.muted,
          paddingHorizontal: 10, fontSize: 14 }} />
    )
    return (
      <NumberInput value={field.value() as number | null} accessibilityLabel={label}
        min={field.min} max={field.max} step={field.step} disabled={props.saving}
        onChange={({ value }) => field.value.set(value)}
        onBlur={() => { if (field.value() == null) field.value.set(field.fallback) }}
        style={{ ...box(props.colors), width: 160, maxWidth: '100%', flexDirection: 'row', alignItems: 'center' }}
        inputStyle={{ flex: 1, minWidth: 0, fontSize: 14, height: 32, textAlign: 'center', color: props.colors.text }}
        decrementButtonStyle={stepButton} incrementButtonStyle={stepButton}
        decrementButton={<Text style={{ color: props.colors.secondary, fontSize: 17 }}>−</Text>}
        incrementButton={<Text style={{ color: props.colors.secondary, fontSize: 17 }}>+</Text>} />
    )
  }
  return (
    <View style={{ flexDirection: compact() ? 'column' : 'row', gap: compact() ? 6 : 10,
      flexWrap: 'wrap', alignItems: compact() ? 'stretch' : 'center' }}>
      <Text style={{ fontSize: 13, color: props.colors.secondary, width: compact() ? '100%' : 150 }}>{label}</Text>
      <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, alignItems: compact() ? 'stretch' : 'flex-end', gap: 5 }}>
        {control()}
        <If when={typeof field.fallback === 'number'}>
          <Range setting={{ label: label + '滑块', min: field.min!, max: field.max!, step: field.step || 1,
            disabled: props.saving, value: Number(field.value() ?? field.fallback) }}
            onSlide={event => field.value.set(event.value)}
            style={{ width: compact() ? '100%' : 160, maxWidth: '100%', height: 22 }} />
        </If>
      </View>
    </View>
  )
}

export function Params(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const narrow = computed(() => windowSize().width < 600)
  const loading = signal(true), saving = signal(false), loadError = signal('')
  const notice = signal(''), ok = signal(false), restart = signal('')
  const probing = signal(false), probe = signal<Probe>({}), status = signal<Status>({})
  // Independent signals keep a keystroke local to one field. Only submit
  // values edited in this session so the host can merge into a fresh config.
  const columns = [sections.slice(0, 4), sections.slice(4)].map(group =>
    group.map(s => ({ title: s.title, fields: s.fields.map(entry) })))
  const fields = columns.flat().flatMap(section => section.fields)
  const rhythm = computed(() => [
    { name: '批次收集', value: status().policy ? status().policy!.group_interval_secs + ' 秒' : '—' },
    { name: '并发', value: status().policy ? status().policy!.periodic_concurrency + ' 路' : '—' },
    { name: '上下文', value: String(fields.find(f => f.key === 'context.k')?.value() ?? '—') + ' 条' },
    { name: '频控窗口', value: String(fields.find(f => f.key === 'prefilter.window_secs')?.value() ?? '—') + ' 秒' },
  ])
  const initial: Values = {}
  let disposed = false
  cleanup(() => { disposed = true })

  async function load() {
    loading.set(true)
    loadError.set('')
    try {
      const result = await host.call('config.paramsRead', {}) as { values?: Values, error?: string }
      if (disposed) return
      if (!result.values) { loadError.set(result.error || '读取运行参数失败'); return }
      for (const field of fields) {
        initial[field.key] = result.values[field.key] ?? field.fallback
        field.value.set(initial[field.key])
      }
    } catch {
      if (!disposed) loadError.set('读取运行参数失败')
      return
    } finally {
      if (!disposed) loading.set(false)
    }
    try {
      const info = await host.call('config.paramsStatus', {}) as Status
      if (!disposed) status.set(info)
    } catch { /* The read-only diagnostics are optional. */ }
  }
  async function inspect() {
    if (probing()) return
    probing.set(true)
    try {
      const response = await host.call('config.paramsProbe', {}) as Probe
      if (!disposed) probe.set(response)
    } catch {
      if (!disposed) probe.set({ error: '环境检查失败' })
    } finally { if (!disposed) probing.set(false) }
  }
  async function save() {
    if (loading() || saving() || loadError()) return
    ok.set(false)
    notice.set('')
    restart.set('')
    const changes: Values = {}
    for (const field of fields) {
      const value = field.value()
      if (value === initial[field.key]) continue
      if (value == null || !validField(field, value)) {
        notice.set(field.label + (field.key === 'consolidation.daily_time' ? '请使用 HH:mm 格式' : '格式错误或超出允许范围'))
        return
      }
      changes[field.key] = value
    }
    saving.set(true)
    try {
      const data = await host.call('config.paramsSave', { changes }) as { error?: string, applied?: string[], restart?: string[] }
      if (disposed) return
      if (data.error) { notice.set(data.error); return }
      Object.assign(initial, changes)
      ok.set(true)
      notice.set('已保存（' + (data.applied?.join('、') || '已同步') + '）')
      if (data.restart?.length) restart.set('以下配置项需重启服务后生效：' + data.restart.join('、'))
    } catch {
      if (!disposed) notice.set('保存失败')
    } finally { if (!disposed) saving.set(false) }
  }
  load()

  return (
    <Panel page={props} title="运行参数" alert={loadError()} warning={restart()}
      notice={notice()} tone={ok() ? 'ok' : 'danger'}
      actions={loadError() ? [{ label: '重新加载', onPress: load }] :
        [{ label: '保存运行参数', primary: true, disabled: loading() || saving(), onPress: save }]}>
      <If when={!loading() && !loadError()}>
        <View role="region" accessibilityLabel="调度节奏" style={{ padding: 16, borderWidth: 1, borderColor: colors().border,
          backgroundColor: colors().surface, borderRadius: 18, flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
          <Each of={rhythm()} key={r => r.name}>
            {r => <View style={{ flexGrow: 1, flexBasis: 118, minWidth: 0, gap: 6, paddingHorizontal: 12,
              borderLeftWidth: 3, borderColor: colors().primary }}>
              <Text style={{ fontSize: 12, color: colors().secondary }}>{r().name}</Text>
              <Text style={{ fontSize: 20, fontWeight: '700', color: colors().text }}>{r().value}</Text>
            </View>}
          </Each>
        </View>
      </If>
      <View style={{ gap: 16, flexDirection: windowSize().width < 1024 ? 'column' : 'row' }}>
        <If when={loading()}>
          <Text role="status" style={{ padding: 16, color: colors().muted, fontSize: 14 }}>正在读取运行参数…</Text>
        </If>
        <If when={!loading() && !loadError()}>
          <Each of={columns}>
            {column => (
              <View style={{ gap: 16, minWidth: 0, flexBasis: windowSize().width < 1024 ? undefined : 0, flexGrow: 1 }}>
                <Each of={column()} key={section => section.title}>
                  {section => (
                    <View role="group" web={{ element: 'section' }} accessibilityLabel={section().title} style={{ padding: 16, gap: 12,
                      borderWidth: 1, borderColor: colors().border, backgroundColor: colors().surface, borderRadius: 18 }}>
                      <Text role="header" accessibilityLevel={2} style={{ fontSize: 15, color: colors().text,
                        fontWeight: '600', marginBottom: 4 }}>{section().title}</Text>
                      <If when={section().fields[0].key === 'sandbox.enabled'}>
                        <Text style={{ fontSize: 12, lineHeight: 20, color: colors().muted }}>
                          {status().bash || '沙箱配置保存后重启云团生效。请先部署专用 Docker 环境与沙箱镜像。'}
                        </Text>
                      </If>
                      <If when={section().fields[0].key === 'pipeline.per_chat_queue_cap'}>
                        <PipelinePolicy policy={status().policy} colors={colors()} />
                      </If>
                      <Each of={section().fields} key={item => item.key}>
                        {item => <SettingRow field={item()} colors={colors()} saving={saving()} narrow={narrow()} />}
                      </Each>
                      <If when={section().fields[0].key === 'sandbox.enabled'}>
                        <Text style={{ fontSize: 12, lineHeight: 20, color: colors().muted }}>
                          命令在独立容器的任务工作区执行。检查仅验证当前进程加载的 Docker 连接和镜像，不执行 Bash，也不安装依赖。修改配置后需重启，再检查。
                        </Text>
                        <Button onPress={inspect} disabled={probing()} style={{ alignSelf: 'flex-start', paddingHorizontal: 12,
                          paddingVertical: 8, borderRadius: 8, backgroundColor: colors().surfaceSoft }}>
                          <Text style={{ fontSize: 13, color: colors().text }}>{probing() ? '检查中…' : '检查当前环境'}</Text>
                        </Button>
                        <If when={probe().message || probe().error}>
                          <Text role="status" style={{ color: probe().ok ? colors().ok : colors().danger, fontSize: 13 }}>
                            {probe().message || probe().error}
                          </Text>
                        </If>
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </If>
      </View>
    </Panel>
  )
}
