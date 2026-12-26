import { cleanup, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Dialog } from 'nsh/base'
import { pluginDuration, type Plugin } from '../plugin-ui'
import { Label, surface, type Theme } from './DataControls'
import { Action, Field } from './ProfileFields'
import { request, Toggle } from './OpsControls'
import { ExternalLink } from './PluginExtras'

type Watch = { id: number, enabled: boolean, title: string, resource_key: string, last_status: string, next: string, last?: string, last_summary?: string }
type Item = { name: string, kind: string, status: string, date: string, chat_type?: string, chat_id?: string, anchor_id?: number, task_id?: string, elapsed_ms?: number }
const Calendar = nativeComponent<{ value: string, label: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value', 'label'], events: ['change'] })
const watchLabels: Record<string, string> = { pending: '待首次检查', checking: '检查中', accessible: '链接可访问', check_failed: '检查失败（需核实）' }
const statuses: Record<string, string> = { started: '已登记', succeeded: '成功', failed: '执行失败', rejected: '调用被拒绝', cancelled: '已取消', unknown: '结果待核实' }
const line = { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' } as const

export function PluginHistory(props: Theme & { session: string, plugin: Plugin }) {
  const session = props.session + '-history'
  const date = signal(''), error = signal(''), items = signal<Item[]>([]), busy = signal(false)
  const stats = () => props.plugin.invocations
  let revision = 0
  async function load(value: string) {
    const seq = ++revision
    date.set(value)
    error.set('')
    items.set([])
    busy.set(true)
    try {
      const result = await request<{ items: Item[] }>('plugin.history', { session, name: props.plugin.name, date: value })
      if (seq === revision) items.set(result.items)
    } catch (e) { if (seq === revision) error.set((e as Error).message) }
    finally { if (seq === revision) busy.set(false) }
  }
  load('')
  cleanup(() => { revision++; host.post('plugin.cancel', { session }) })
  return (
    <View style={{ gap: 16 }}>
      <View style={surface(props.colors)}>
        <Label colors={props.colors} strong text="调用状态" />
        <Label colors={props.colors} muted text="本次服务启动后的调用统计。" />
        <View style={line}>
          <Label colors={props.colors} text={'执行中 ' + (stats()?.active || 0)} />
          <Label colors={props.colors} text={'成功 ' + (stats()?.succeeded || 0)} />
          <Label colors={props.colors} text={'失败 ' + (stats()?.failed || 0)} />
          <Label colors={props.colors} text={'最近耗时 ' + pluginDuration(stats()?.last_duration_ms)} />
        </View>
        <If when={stats()?.last_error}><Label colors={props.colors} danger text={stats()?.last_error || ''} /></If>
      </View>
      <View style={surface(props.colors)}>
        <Label colors={props.colors} strong text="调用记录" />
        <View style={line}>
          <Calendar label="插件调用日期" value={date()} style={{ width: 158, height: 34 }} onChange={event => load(event.value)} />
          <Action colors={props.colors} label="全部日期" onPress={() => load('')} />
          <Action colors={props.colors} label="刷新" disabled={busy()} onPress={() => load(date())} />
        </View>
        <If when={error()}><Text role="alert" style={{ color: props.colors.danger }}>{error()}</Text></If>
        <If when={!error() && !busy() && !items().length}><Label colors={props.colors} text="暂无匹配的调用记录" /></If>
        <Each of={items()} key="index">
          {r => (
            <View style={{ ...surface(props.colors), gap: 8 }}>
              <View style={line}>
                <Label colors={props.colors} strong text={r().name} />
                <Label colors={props.colors} text={statuses[r().status] || '状态待核实'} />
                <Label colors={props.colors} muted text={r().date} />
              </View>
              <View style={line}>
                <Label colors={props.colors} muted text={r().kind === 'skill' ? 'Skill' : '任务工具'} />
                <If when={r().chat_id}><Label colors={props.colors} muted text={(r().chat_type === 'group' ? '群聊 ' : r().chat_type === 'private' ? '私聊 ' : '会话 ') + r().chat_id} /></If>
                <If when={r().anchor_id}><Label colors={props.colors} muted text={'来源消息 #' + r().anchor_id} /></If>
                <If when={r().task_id}><Label colors={props.colors} muted text={'任务 ' + r().task_id} /></If>
                <If when={r().elapsed_ms != null}><Label colors={props.colors} muted text={pluginDuration(r().elapsed_ms)} /></If>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  )
}

export function Watches(props: Theme & { session: string }) {
  const session = props.session + '-watches'
  const watches = signal<Watch[]>([]), title = signal(''), url = signal(''), error = signal(''), notice = signal('')
  const busy = signal(false), deleting = signal<Watch | null>(null)
  let stopped = false, revision = 0, pending = false
  async function load(poll = false) {
    if (poll && (pending || busy())) return
    const seq = ++revision
    pending = true
    try {
      const result = await request<{ watches?: Watch[] }>('plugin.watches', { session, poll })
      if (!stopped && revision === seq && result.watches) watches.set(result.watches)
    } catch (e) { if (!stopped && revision === seq) error.set((e as Error).message) }
    finally { if (revision === seq) pending = false }
  }
  async function change(action: string, item?: Watch) {
    if (busy()) return
    busy.set(true)
    deleting.set(null)
    error.set('')
    notice.set('')
    try {
      await request('plugin.watch', { action, id: item?.id, enabled: !item?.enabled, title: title(), url: url() })
      if (stopped) return
      if (action === 'add') { title.set(''); url.set(''); notice.set('已登记每日检查任务') }
      if (action === 'check') notice.set('检查结果已更新')
      await load()
    } catch (e) { if (!stopped) error.set((e as Error).message) }
    finally { if (!stopped) busy.set(false) }
  }
  load()
  const timer = setInterval(() => load(true), 2500)
  cleanup(() => { stopped = true; clearInterval(timer); host.post('plugin.cancel', { session }) })
  return (
    <View style={surface(props.colors)}>
      <Label strong colors={props.colors} text="分享链接每日检查" />
      <Label colors={props.colors} text="默认每天北京时间 09:00，通过夸克官方 CLI 只读检查分享 URL 并保存结果。网络失败不等于违规封禁，不会自动换链。" />
      <Field colors={props.colors} name="守护名称" value={title()} placeholder="任务名称（可选）" disabled={busy()} onChange={v => title.set(v)} />
      <Field colors={props.colors} name="分享链接" value={url()} placeholder="https://pan.quark.cn/s/..." disabled={busy()} onChange={v => url.set(v)} />
      <View style={line}>
        <Action colors={props.colors} primary label="添加每日检查" disabled={busy() || !url().trim()} onPress={() => change('add')} />
        <Action colors={props.colors} label="刷新" disabled={busy()} onPress={() => load()} />
      </View>
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger }}>{error()}</Text></If>
      <If when={notice()}><Label colors={props.colors} text={notice()} /></If>
      <If when={!watches().length}><Label colors={props.colors} text="尚未登记分享链接" /></If>
      <Each of={watches()} key={w => w.id}>
        {w => <View style={surface(props.colors)}>
          <Label colors={props.colors} strong text={w().title} />
          <ExternalLink colors={props.colors} url={w().resource_key} label={w().resource_key} />
          <Label colors={props.colors} text={(watchLabels[w().last_status] || '状态未知') + ' · 下次检查 ' + w().next} />
          <If when={w().last}><Label colors={props.colors} muted text={'最近检查 ' + w().last} /></If>
          <If when={w().last_summary}><Label colors={props.colors} muted text={w().last_summary || ''} /></If>
          <View style={line}>
            <Toggle colors={props.colors} label={'启用守护 ' + w().id} checked={w().enabled} disabled={busy()} onPress={() => change('toggleWatch', w())} />
            <Action colors={props.colors} label="立即检查" disabled={busy()} onPress={() => change('check', w())} />
            <Action colors={props.colors} label="删除" disabled={busy()} onPress={() => deleting.set(w())} />
          </View>
        </View>}
      </Each>
      <Label colors={props.colors} muted text="需要官方 CLI 已登录。定时检查复用云团已有 Tool 权限和插件调用统计，检查失败只记录异常，不会自动重新分享。" />
      <Dialog open={!!deleting()} onOpenChange={e => { if (!e.open) deleting.set(null) }} accessibilityLabel="确认删除守护"
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.35)' }} style={{ ...surface(props.colors), width: Math.min(windowSize().width - 32, 400) }}>
        <Label colors={props.colors} text="删除这条分享守护任务？不会删除网盘中的文件。" />
        <View style={line}>
          <Action colors={props.colors} label="取消" onPress={() => deleting.set(null)} />
          <Action colors={props.colors} label="确认删除" onPress={() => change('delete', deleting() || undefined)} />
        </View>
      </Dialog>
    </View>
  )
}
