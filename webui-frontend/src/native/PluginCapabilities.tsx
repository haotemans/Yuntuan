import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { Dialog } from 'nsh/base'
import { scopePreview, type Capability, type Plugin } from '../plugin-ui'
import { Action, Field } from './ProfileFields'
import { Picker, request, Toggle } from './OpsControls'
import { Label, surface, type Theme } from './DataControls'
import { scopes } from './PluginConfig'

const types = [{ title: '群聊', value: 'group' }, { title: '私聊', value: 'private' }]
const line = { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' } as const
const title = (kind: string, name: string) => (kind === 'skill' ? '技能 ' : '工具 ') + name
type Props = Theme & {
  plugin: Plugin, capabilities: Capability[], session: string, disabled: boolean,
  updated: (c: Capability) => void, busy: (b: boolean) => void,
}
export function PluginCapabilities(props: Props) {
  const kind = signal('group'), id = signal(''), checked = signal(false), checking = signal(false), onebot = signal('')
  const valid = computed(() => /^\S{1,192}$/.test(id().trim()))
  const rows = computed(() => ['skill', 'tool'].flatMap(type =>
    ((type === 'skill' ? props.plugin.skills : props.plugin.tools) || []).map(item => {
      const cap = props.capabilities.find(c => c.name === item.name && c.kind === type)
      return { ...item, type, cap, title: title(type, item.name), count: cap?.scopes?.length || 0,
        policy: cap?.tool_contract?.policy, schema: cap?.tool_contract?.input_schema }
    })))
  const expanded = signal<string[]>([])
  const selected = signal<Capability | null>(null), mode = signal('all'), text = signal('')
  const error = signal(''), notice = signal(''), saving = signal(false)
  const session = props.session + '-preview'
  let seq = 0, stopped = false
  function reset() {
    seq++
    if (checking()) host.post('plugin.cancel', { session })
    checked.set(false)
    checking.set(false)
    onebot.set('')
  }
  cleanup(() => { stopped = true; reset() })
  async function check() {
    if (!valid() || checking()) return
    reset()
    const revision = seq
    if (props.plugin.requires_onebot && !id().trim().startsWith('qq-official_')) {
      checking.set(true)
      try {
        const result = await request<{ onebot: string }>('plugin.platform', { session })
        if (seq === revision) onebot.set(result.onebot)
      } catch { /* Scope preview explicitly distinguishes an unknown connection. */ }
    }
    if (revision === seq) { checking.set(false); checked.set(true) }
  }
  function edit(cap?: Capability) {
    if (!cap || saving()) return
    error.set('')
    selected.set(cap)
    mode.set(cap.scopes?.length ? 'selected' : 'all')
    text.set((cap.scopes || []).join('\n'))
  }
  async function change(cap?: Capability, scope = false) {
    if (!cap || saving() || props.disabled) return
    const list = mode() === 'all' ? [] : [...new Set(text().split(/\r?\n/).map(s => s.trim()).filter(Boolean))]
    if (scope && mode() === 'selected' && !list.length) { error.set('请填写至少一个会话，或选择全部会话。'); return }
    error.set('')
    notice.set('')
    saving.set(true)
    props.busy(true)
    try {
      const result = await request<{ enabled: boolean, scopes: string[] }>('plugin.capability',
        { name: cap.name, kind: cap.kind, ...(scope ? { scopes: list } : { enabled: !cap.enabled }) })
      if (stopped) return
      props.updated({ ...cap, enabled: result.enabled, scopes: result.scopes })
      notice.set(scope ? '已保存会话范围' : '已更新能力开关')
      selected.set(null)
    } catch (e) { if (!stopped) error.set((e as Error).message) }
    finally { if (!stopped) { saving.set(false); props.busy(false) } }
  }
  return (
    <View style={{ gap: 16 }}>
      <View style={surface(props.colors)}>
        <Label colors={props.colors} text="会话授权预检" strong />
        <View style={line}>
          <Picker colors={props.colors} items={types} label="预检会话类型" placeholder="群聊" value={kind()}
            onChange={v => { kind.set(v); reset() }} />
          <View style={{ minWidth: 150, flexGrow: 1 }}>
            <Field colors={props.colors} name="预检会话 ID" placeholder="填写会话 ID" disabled={false}
              value={id()} onChange={v => { id.set(v); reset() }} onSubmit={check} />
          </View>
          <Action colors={props.colors} label="检查会话" disabled={!valid() || checking()} onPress={check} />
        </View>
        <Label colors={props.colors} muted text="只检查当前配置，不执行技能或工具。实际调用还受平台权限和运行环境限制。" />
        <If when={checked()}>
          <Each of={rows()} key={r => r.title}>
            {r => <View style={line}>
              <Label colors={props.colors} text={r().title} />
              <Label colors={props.colors} text={scopePreview(props.plugin, r().cap, kind(), id().trim(), onebot()) || '会话配置允许'} />
            </View>}
          </Each>
        </If>
      </View>
      <View style={surface(props.colors)}>
        <Label colors={props.colors} text="已注册能力" strong />
        <Label colors={props.colors} text="管理技能与工具的启用状态和适用范围。" />
        <If when={notice()}><Label colors={props.colors} text={notice()} /></If>
        <If when={error() && !selected()}><Text role="alert" style={{ color: props.colors.danger }}>{error()}</Text></If>
        <If when={!rows().length}><Label colors={props.colors} text="启用插件并完成配置后，将在这里看到工具和 Skill。" /></If>
        <Each of={rows()} key={r => r.title}>
          {r => (
            <View role="group" accessibilityLabel={'能力 ' + r().title} style={{ ...surface(props.colors), gap: 8 }}>
              <Label colors={props.colors} strong text={r().name} />
              <Label colors={props.colors} text={r().description || ''} />
              <Label colors={props.colors} muted text={r().type === 'skill' ? r().commands?.join(' · ') || '自然语言调用' :
                'Tool · 累计调用 ' + (r().cap?.calls || 0) + ' 次'} />
              <View style={line}>
                <If when={r().schema}>
                  <Action colors={props.colors} label="调用参数" onPress={() => expanded.set(expanded().includes(r().title) ?
                    expanded().filter(k => k !== r().title) : [...expanded(), r().title])} />
                </If>
                <If when={r().cap}>
                  <Action colors={props.colors} label={r().count ? r().count + ' 个会话' : '全部会话'} name={'编辑' + r().title + ' 的会话范围'}
                    disabled={props.disabled || saving()} onPress={() => edit(r().cap)} />
                </If>
                <Toggle colors={props.colors} label={r().title} checked={r().cap?.enabled ?? true} disabled={!r().cap || saving() || props.disabled}
                  onPress={() => change(r().cap)} />
              </View>
              <If when={expanded().includes(r().title)}>
                <Text role="group" accessibilityLabel="参数定义" style={{ color: props.colors.secondary, fontSize: 13 }}>{JSON.stringify(r().schema, null, 2)}</Text>
                <If when={r().policy}><Label colors={props.colors} muted text={r().policy?.effect + ' · ' + r().policy?.timeout_ms + ' ms'} /></If>
              </If>
            </View>
          )}
        </Each>
      </View>
      <Dialog open={!!selected()} onOpenChange={e => { if (!e.open && !saving()) { selected.set(null); error.set('') } }}
        accessibilityLabel="编辑会话范围" backdropStyle={{ backgroundColor: 'rgba(15,23,42,.35)' }}
        style={{ ...surface(props.colors), width: Math.min(470, windowSize().width - 32) }}>
        <Label colors={props.colors} strong text={'会话范围 · ' + (selected()?.name || '')} />
        <Label colors={props.colors} muted text="此范围与插件设置、账号权限共同生效。" />
        <Picker colors={props.colors} label="会话范围" placeholder="全部会话" value={mode()} items={scopes} onChange={v => mode.set(v)} disabled={saving()} />
        <If when={mode() === 'selected'}>
          <Field colors={props.colors} name="会话 ID" value={text()} rows={5} placeholder="每行一个 group:123 或 private:456"
            onChange={v => text.set(v)} disabled={saving()} />
        </If>
        <If when={error()}><Text role="alert" style={{ color: props.colors.danger }}>{error()}</Text></If>
        <View style={line}>
          <Action colors={props.colors} label="取消" disabled={saving()} onPress={() => { selected.set(null); error.set('') }} />
          <Action colors={props.colors} primary label="保存范围" disabled={saving()} onPress={() => change(selected() || undefined, true)} />
        </View>
      </Dialog>
    </View>
  )
}
