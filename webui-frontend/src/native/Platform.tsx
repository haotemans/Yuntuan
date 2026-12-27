import { Drawer } from './Drawer'
import { cleanup, computed, effect, host, signal, Text, View, windowSize } from 'nsh'
import { Button } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { Action, Field } from './ProfileFields'

type Channel = 'onebot' | 'qq_official'
type Status = { id: Channel, account: string, state: string, detail?: string }
type Form = { enabled: boolean, address: string, hasSecret: boolean }
type Result = { failed?: boolean, error?: string }
type Feedback = { ok: boolean, text: string }
const labels: Record<string, string> = {
  online: '已连接', offline: '未连接', disabled: '未启用', connecting: '连接中', reconnecting: '重连中', error: '连接异常',
}
const channels = [
  { id: 'onebot' as Channel, title: 'OneBot 11', description: '通过 NapCat 连接 QQ。',
    address: '监听地址', placeholder: '127.0.0.1:6199', secret: '连接 Token' },
  { id: 'qq_official' as Channel, title: 'QQ 官方机器人',
    description: '接收单聊和群消息，支持文字、单张图片、表情与生图结果回复。图片最多 8MiB；群全量消息由 QQ 群授权。',
    address: 'AppID', placeholder: '开放平台的机器人 AppID', secret: 'AppSecret' },
]

function ChannelForm(props: {
  channel: typeof channels[number], colors: PaletteTokens, form?: Form, status?: Status, locked: boolean,
  save: (id: Channel, form: Form, secret: string, restart: boolean) => Promise<Feedback>
}) {
  const id = props.channel.id
  const enabled = signal(id === 'onebot')
  const address = signal(id === 'onebot' ? '127.0.0.1:6199' : '')
  const secret = signal(''), editing = signal(false)
  const result = signal<Feedback | null>(null)
  const muted = computed(() => ({ color: props.colors.secondary, fontSize: 13, lineHeight: 21 }))
  let applied: Form | undefined
  const state = computed(() => props.status?.state || '')
  effect(() => {
    const form = props.form
    if (form && applied !== form) {
      applied = form
      address.set(form.address)
      enabled.set(form.enabled)
      secret.set('')
    }
  })
  async function submit(restart: boolean) {
    if (props.locked || !props.form) return
    result.set(null)
    result.set(await props.save(id, { ...props.form, address: address(), enabled: enabled() }, secret(), restart))
  }
  return (
    <View role="region" accessibilityLabel={props.channel.title}
      style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, padding: 18, gap: 12, borderRadius: 18,
        borderColor: props.colors.border, borderWidth: 1, backgroundColor: props.colors.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text role="header" accessibilityLevel={2} style={{ fontSize: 16, fontWeight: '600', color: props.colors.text }}>{props.channel.title}</Text>
        <Text style={{ fontSize: 12, borderRadius: 6, padding: 5, backgroundColor: props.colors.surfaceSoft,
          color: state() === 'online' ? props.colors.ok : state() === 'error' ? props.colors.danger : props.colors.muted }}>
          {labels[state()] || '状态未知'}
        </Text>
      </View>
      <Text style={muted()}>{props.channel.description}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <View style={{ minWidth: 100, gap: 4 }}>
          <Text style={muted()}>运行账号</Text>
          <Text style={{ color: props.colors.text, fontSize: 14 }}>{props.status?.account || '—'}</Text>
        </View>
        <If when={id === 'onebot'}>
          <View style={{ maxWidth: '100%', gap: 4 }}>
            <Text style={muted()}>反向 WebSocket</Text>
            <Text style={{ color: props.colors.text, fontSize: 14 }}>{'ws://' + (props.form?.address || '127.0.0.1:6199') + '/ws'}</Text>
          </View>
        </If>
      </View>
      <If when={props.status?.detail}>
        <Text role="alert" style={{ ...muted(), padding: 9, backgroundColor: props.colors.surfaceSoft }}>{props.status?.detail}</Text>
      </If>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Text style={{ ...muted(), fontSize: 12, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 3,
          color: id === 'onebot' ? props.colors.primary : props.colors.danger,
          backgroundColor: id === 'onebot' ? props.colors.primarySoft : props.colors.dangerSoft }}>
          {id === 'onebot' ? 'OneBot · 反向 WS' : 'QQ · 官方网关'}
        </Text>
        <Text style={muted()}>{props.form?.hasSecret ? '凭据已配置' : '凭据未配置'}</Text>
      </View>
      <View style={{ flexGrow: 1 }} />
      <View style={{ alignSelf: 'flex-start' }}>
        <Action colors={props.colors} disabled={props.locked} label="接入设置" onPress={() => editing.set(true)} />
      </View>
      <If when={editing()}>
        <Drawer title={props.channel.title + ' · 接入设置'} colors={props.colors} close={() => { secret.set(''); editing.set(false) }}>
          <Text style={muted()}>请在这里保存。关闭时会清空未保存的密钥，其他修改保留为草稿。</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={muted()}>启用接入</Text>
            <View role="switch" accessibilityLabel={'启用 ' + props.channel.title}
              accessibilityState={{ checked: enabled(), disabled: props.locked }}
              onPress={() => { if (!props.locked) enabled.set(!enabled()) }}
              style={{ width: 38, height: 22, borderRadius: 11, padding: 3,
                backgroundColor: enabled() ? props.colors.primary : props.colors.muted, alignItems: enabled() ? 'flex-end' : 'flex-start' }}>
              <View style={{ width: 16, height: 16, backgroundColor: '#fff', borderRadius: 8 }} />
            </View>
          </View>
          <Text style={muted()}>{props.channel.address}</Text>
          <Field colors={props.colors} name={props.channel.address} placeholder={props.channel.placeholder}
            value={address()} onChange={value => address.set(value)} disabled={props.locked} />
          <Text style={muted()}>{props.channel.secret}</Text>
          <Field colors={props.colors} name={props.channel.secret} placeholder={props.form?.hasSecret ? '已设置，留空保留原值' : '尚未设置'}
            value={secret()} onChange={value => secret.set(value)} disabled={props.locked} secret />
          <If when={id === 'qq_official'}>
            <Button onPress={() => host.post('platform.help', {})} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 13, color: props.colors.primary }}>QQ 开放平台 ↗</Text>
            </Button>
          </If>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
            <Action colors={props.colors} label="保存配置" primary disabled={props.locked} onPress={() => submit(false)} />
            <Action colors={props.colors} label="保存并重启云团" disabled={props.locked} onPress={() => submit(true)} />
          </View>
          <If when={result()}>
            {status => <Text role="status" style={{ ...muted(), color: status().ok ? props.colors.ok : props.colors.danger }}>{status().text}</Text>}
          </If>
        </Drawer>
      </If>
    </View>
  )
}

export function Platform(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const forms = signal<Partial<Record<Channel, Form>>>({})
  const statuses = signal<Status[]>([])
  const loading = signal(false), saving = signal(false)
  const busy = computed(() => loading() || saving())
  const error = signal(''), warning = signal('')
  const wide = computed(() => windowSize().width - (windowSize().width < 900 ? 0 : props.collapsed ? 64 : 276) > 760)
  let stopped = false, polling = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function poll(force: boolean) {
    if (polling || stopped) return
    polling = true
    try {
      const result = await host.call('platform.status', { force }) as Result & { rows: Status[], skipped?: boolean }
      if (result.skipped || stopped) return
      if (result.failed) throw Error()
      statuses.set(result.rows)
      warning.set('')
    } catch {
      statuses.set([])
      warning.set('无法获取运行状态')
    } finally { polling = false }
  }
  async function refresh() {
    if (busy()) return
    loading.set(true)
    const pending = poll(true)
    try {
      const data = await host.call('platform.read', {}) as Record<Channel, Form> & Result
      if (stopped) return
      if (data.failed) throw Error(data.error)
      forms.set({ onebot: data.onebot, qq_official: data.qq_official })
      error.set('')
    } catch (e) {
      error.set((e as Error).message || '无法读取平台配置')
    } finally { await pending; loading.set(false) }
  }
  async function save(id: Channel, form: Form, secret: string, restart: boolean): Promise<Feedback> {
    saving.set(true)
    let saved = false, restarting = false
    try {
      const data = await host.call('platform.save', { id, enabled: form.enabled, address: form.address, secret }) as Result & { form: Form, restart: boolean }
      if (data.failed) throw Error(data.error)
      saved = true
      forms.set({ ...forms(), [id]: data.form })
      if (!restart || stopped) return { ok: true, text: data.restart ? '已保存，重启云团后生效。' : '配置已保存。' }
      const response = await host.call('platform.restart', {}) as Result
      if (response.failed) throw Error(response.error)
      restarting = true
      if (!stopped) timer = setTimeout(() => host.post('platform.reload', {}), 3200)
      return { ok: true, text: '正在重启云团…' }
    } catch (e) {
      return { ok: false, text: (e as Error).message || (saved ? '配置已保存，重启请求未确认。' : '保存失败') }
    } finally { if (!restarting) saving.set(false) }
  }
  refresh()
  const interval = setInterval(() => { if (!busy()) poll(false) }, 5000)
  cleanup(() => { stopped = true; clearInterval(interval); if (timer != null) clearTimeout(timer) })
  return (
    <Panel page={props} title="平台接入" alert={error()} warning={warning()}
      actions={[{ label: '刷新', disabled: busy(), onPress: refresh }]}>
      <View role="group" accessibilityLabel="接入平台配置" style={{ flexDirection: wide() ? 'row' : 'column', gap: 16 }}>
        <Each of={channels} key={item => item.id}>
          {item => <ChannelForm channel={item()} colors={colors()} form={forms()[item().id]} locked={busy() || !forms()[item().id]}
            status={statuses().find(status => status.id === item().id)} save={save} />}
        </Each>
      </View>
    </Panel>
  )
}
