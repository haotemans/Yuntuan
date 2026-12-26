import { cleanup, computed, effect, Text, View, windowSize } from 'nsh'
import { Button } from 'nsh/base'
import { Panel, usePanel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'

// NSH owns the request cadence. Only the active editor can service a command,
// and the initial read waits for its lazy import and handlers to be attached.
function startEditor(ready: () => boolean, send: (action: string) => void, poll = false) {
  let started = false
  effect(() => {
    if (!ready() || started) return
    started = true
    send('refresh')
  })
  if (poll) {
    const timer = setInterval(() => { if (ready()) send('poll') }, 5000)
    cleanup(() => clearInterval(timer))
  }
}

export function Models(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({
    count: 0, loaded: false, loading: true, saving: false, dirty: false, message: '', ok: false,
  })
  startEditor(ready, send)
  const colors = computed(() => palette(props.dark, props.preset))
  const waiting = computed(() => !state().loaded && (state().loading || !state().message))
  const failed = computed(() => !state().loaded && !waiting())
  const locked = computed(() => !ready() || state().loading || state().saving)
  const feedback = computed(() => [
    state().dirty ? '有未保存更改' : '', state().loaded ? state().message : '',
  ].filter(Boolean).join(' · '))
  return (
    <Panel page={props} bridge={bridge} title="模型服务"
      subtitle={state().loaded ? state().count + ' 个服务商' : waiting() ? '加载中…' : '配置未加载'}
      alert={failed() ? state().message : ''} notice={feedback()}
      tone={!state().message ? 'muted' : state().ok ? 'ok' : 'danger'}
      actions={[
        { label: failed() ? '重新加载' : '刷新', disabled: locked(), onPress: () => send('refresh') },
        { label: '保存配置', primary: true, disabled: locked() || !state().loaded, onPress: () => send('save') },
      ]}>
      <If when={waiting()}>
        <View style={{ gap: 16 }}>
          <Text role="status" style={{ padding: 18, borderRadius: 10, fontSize: 14,
            backgroundColor: colors().surfaceSoft, color: colors().secondary }}>正在加载模型配置…</Text>
          <View style={{ height: 320, borderRadius: 12, backgroundColor: colors().surface }} />
        </View>
      </If>
    </Panel>
  )
}

export function Params(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({
    loaded: false, error: '', saving: false, message: '', ok: false, restart: '',
  })
  startEditor(ready, send)
  return (
    <Panel page={props} bridge={bridge} title="运行参数"
      alert={state().error} notice={state().message} tone={state().ok ? 'ok' : 'danger'}
      warning={state().restart ? '以下配置项需重启服务后生效：' + state().restart : ''}
      actions={state().error ? [
        { label: '重新加载', onPress: () => send('refresh') },
      ] : [
        { label: '保存运行参数', primary: true, disabled: !state().loaded || state().saving, onPress: () => send('save') },
      ]} />
  )
}

export function Personality(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ count: 0, busy: true })
  startEditor(ready, send)
  return (
    <Panel page={props} bridge={bridge} title="人设设置" subtitle={state().count + ' 个版本'}
      actions={[{ label: '刷新', disabled: state().busy, onPress: () => send('refresh') }]} />
  )
}

export function Platform(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ busy: true, error: '', warning: '' })
  startEditor(ready, send, true)
  return (
    <Panel page={props} bridge={bridge} title="平台接入"
      alert={state().error} warning={state().warning}
      actions={[{ label: '刷新', disabled: state().busy, onPress: () => send('refresh') }]} />
  )
}

export function Management(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ busy: true, error: '', notice: '' })
  startEditor(ready, send, true)
  return (
    <Panel page={props} bridge={bridge} title="机器人管理" subtitle="身份授权、插件维护与应用重启"
      alert={state().error} notice={state().notice}
      actions={[{ label: '刷新', disabled: state().busy, onPress: () => send('refresh') }]} />
  )
}

type ServiceSummary = {
  name: string, executable: string, args: number, env: number, tools: number,
  enabled: boolean, running: boolean,
}

function ServiceCard(props: {
  item: ServiceSummary, busy: boolean, dirty: boolean, width: number, colors: PaletteTokens,
  send: (action: string, name: string) => void,
}) {
  const edit = () => props.send('edit', props.item.name)
  return (
    <View role="group" accessibilityLabel={props.item.name} style={{ width: props.width, minHeight: 184, gap: 10,
      borderWidth: 1, borderRadius: 12, borderColor: props.dirty ? props.colors.primary : props.colors.border,
      backgroundColor: props.colors.surface, paddingVertical: 16, paddingHorizontal: 18, opacity: props.item.enabled ? 1 : .65 }}>
      <Button accessibilityLabel={'编辑 ' + props.item.name} onPress={edit} disabled={props.busy}
        style={{ gap: 10, flex: 1, alignItems: 'stretch' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ borderRadius: 9, width: 36, height: 36, backgroundColor: props.colors.primarySoft,
            alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 15, color: props.colors.primary, fontWeight: '600' }}>{props.item.name.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 14, color: props.colors.text, fontWeight: '600', numberOfLines: 1 }}>{props.item.name}</Text>
            <Text style={{ fontSize: 12, color: props.item.running ? props.colors.ok : props.colors.muted }}>
              {props.item.running ? '运行中' : props.item.enabled ? '待重启' : '已禁用'}
            </Text>
          </View>
        </View>
        <Text style={{ color: props.colors.secondary, backgroundColor: props.colors.surfaceSoft, borderRadius: 6,
          paddingHorizontal: 8, paddingVertical: 6, numberOfLines: 1, fontSize: 12 }}>
          {props.item.executable + (props.item.args ? ' · ' + props.item.args + ' 个参数' : '')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <If when={props.item.running && props.item.tools > 0}>
            <Text style={{ fontSize: 12, color: props.colors.primary }}>{'Tools ' + props.item.tools}</Text>
          </If>
          <If when={props.item.env > 0}>
            <Text style={{ fontSize: 12, color: props.colors.secondary }}>{'Env ' + props.item.env}</Text>
          </If>
        </View>
      </Button>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderTopWidth: 1, borderColor: props.colors.border, paddingTop: 8 }}>
        <View role="switch" accessibilityLabel={'启用 ' + props.item.name}
          accessibilityState={{ checked: props.item.enabled, disabled: props.busy }}
          onPress={() => { if (!props.busy) props.send('toggle', props.item.name) }}
          style={{ padding: 3, width: 38, borderRadius: 12, alignItems: props.item.enabled ? 'flex-end' : 'flex-start',
            backgroundColor: props.item.enabled ? props.colors.primary : props.colors.muted }}>
          <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
        </View>
        <Button accessibilityLabel={'配置 ' + props.item.name} onPress={edit} disabled={props.busy} style={{ padding: 4 }}>
          <Text style={{ fontSize: 13, color: props.colors.primary }}>配置</Text>
        </Button>
      </View>
    </View>
  )
}

export function Mcp(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const { state, send, bridge, ready } = usePanel({
    items: [] as ServiceSummary[], busy: true, loading: true, dirty: false, error: '', message: '', ok: true,
  })
  startEditor(ready, send)
  const width = computed(() => {
    const viewport = windowSize().width
    const padding = viewport < 900 ? 16 : Math.min(40, viewport * .025)
    const available = Math.min(1360, viewport - 2 * padding - (viewport < 900 ? 0 : props.collapsed ? 64 : 276))
    const columns = Math.max(1, Math.floor((available + 16) / (260 + 16)))
    return Math.floor((available + 16) / columns) - 16
  })
  const locked = computed(() => state().busy || !!state().error)
  return (
    <Panel page={props} bridge={bridge} title="MCP 服务" subtitle={state().items.length + ' 个服务'}
      notice={state().message} tone={state().ok ? 'ok' : 'danger'} alert={state().error}
      warning={state().dirty ? 'MCP 配置存在未保存修改，点击右上角「保存配置」写入配置文件，重启服务后生效。' : ''}
      actions={[
        { label: '刷新', disabled: state().busy, onPress: () => send('refresh') },
        { label: '新增服务', disabled: locked(), onPress: () => send('add') },
        { label: '保存配置', primary: true, disabled: locked() || !state().dirty, onPress: () => send('save') },
      ]}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
        <If when={!state().items.length && !state().error}>
          <Text style={{ color: colors().muted, padding: 28, fontSize: 14, borderRadius: 12, flex: 1,
            backgroundColor: colors().surface }}>{state().loading ? '正在读取服务…' : '暂未配置 MCP 服务'}</Text>
        </If>
        <Each of={state().items} key={item => item.name}>
          {item => <ServiceCard item={item()} colors={colors()} width={width()} send={send}
            busy={locked()} dirty={state().dirty} />}
        </Each>
      </View>
    </Panel>
  )
}
