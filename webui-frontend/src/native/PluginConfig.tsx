import { Drawer } from './Drawer'
import { computed, host, signal, Text, View } from 'nsh'
import { Button, NumberInput } from 'nsh/base'
import type { ConfigField, Plugin, Value } from '../plugin-ui'
import { Action, Picker, Toggle } from './OpsControls'
import { Field } from './ProfileFields'
import { Label, surface, type Theme } from './DataControls'

const legacyConnection = ['base_url', 'api_key', 'default_model', 'model_45_id', 'model_5_id', 'openai_compat']
export const scopes = [{ title: '全部会话', value: 'all' }, { title: '仅指定会话', value: 'selected' }]

function entry(field: ConfigField, plugin: Plugin) {
  const initial: Value = field.secret ? '' : (plugin.settings?.config?.[field.key] ?? field.default ?? null)
  return { ...field, initial, value: signal<Value>(initial), clear: signal(false) }
}

// Local signals keep unrelated fields out of a keystroke update. Nothing is
// copied to the browser host until save, including while changing tabs.
export function draft(plugin: Plugin) {
  const settings = plugin.settings
  const fields = (plugin.config_fields || []).map(field => entry(field, plugin))
  const primary = plugin.name === 'nai-image' ? fields.find(f => f.key === 'model_ref') : undefined
  const backup = primary && fields.find(f => f.key === 'fallback_ref')
  const legacy = !!primary && fields.some(f => f.key === 'api_key' && f.has_value)
  const hideLegacy = () => !!primary && (!!primary.value() || !legacy)
  const visible = (f: ConfigField) => !primary || (f.key !== 'model_ref' && f.key !== 'fallback_ref' &&
    !(hideLegacy() && legacyConnection.includes(f.key)))
  const limits = [
    { key: 'timeout_ms', label: '超时（秒）', scale: 1000, initial: settings?.timeout_ms ?? 30000, min: .1, max: 360 },
    { key: 'max_concurrency', label: '最大并发数', scale: 1, initial: settings?.max_concurrency ?? 1, min: 1, max: 16 },
    { key: 'max_output_bytes', label: '最大文字结果（KiB）', scale: 1024, initial: settings?.max_output_bytes ?? 65536, min: 1, max: 1024 },
  ].map(limit => ({ ...limit, value: signal<number | null>(limit.initial / limit.scale) }))
  const mode = settings?.allowed_chats == null ? 'all' : 'selected'
  const text = (settings?.allowed_chats || []).join('\n')
  const scope = signal(mode), chats = signal(text)
  const dirty = () => scope() !== mode || chats() !== text ||
    fields.some(f => f.value() !== f.initial || f.clear()) ||
    limits.some(l => l.value() !== l.initial / l.scale)
  function serialize(latest: Plugin) {
    const config = { ...latest.settings?.config }
    for (const f of fields) {
      const value = f.value()
      if (f.secret) {
        delete config[f.key]
        if (f.clear()) config[f.key] = ''
        else if (value) config[f.key] = value
      } else {
        if (f.kind === 'integer' && !Number.isInteger(value)) throw Error(f.label + '需要填写整数')
        config[f.key] = value
      }
    }
    if (primary) {
      if (primary.value() && backup?.value() === primary.value()) throw Error('请选择不同的主模型和备用模型')
      if (!primary.value() && (backup?.value() || primary.initial)) throw Error('请选择主生图模型')
      for (const slot of [primary, backup]) {
        if (slot && slot.value() && slot.value() !== slot.initial &&
          !latest.image_models?.some(model => model.reference === slot.value() && model.ready)) {
          throw Error('请先在模型服务中配置该生图模型和密钥')
        }
      }
      if (hideLegacy()) for (const key of legacyConnection) delete config[key]
    }
    const constraints: Record<string, number> = {}
    for (const l of limits) {
      const value = l.value()
      if (value == null || value < l.min || value > l.max || (l.scale === 1 && !Number.isInteger(value))) {
        throw Error(l.label + '格式错误或超出允许范围')
      }
      constraints[l.key] = Math.round(value * l.scale)
    }
    const allowed_chats = scope() === 'all' ? null : [...new Set(chats().split(/[\s,，]+/).filter(Boolean))]
    return { ...latest.settings, ...constraints, config, allowed_chats }
  }
  return { pluginName: plugin.name, images: plugin.image_models || [], primary, backup, legacy, visible, fields, limits, dirty, serialize, scope, chats }
}

type NumericProps = Theme & {
  label: string, value: number | null, change: (v: number | null) => void, disabled: boolean, min?: number, max?: number,
}
function Numeric(props: NumericProps) {
  return (
    <NumberInput accessibilityLabel={props.label} value={props.value} min={props.min} max={props.max} step={props.min === .1 ? .1 : 1}
      onChange={({ value }) => props.change(value)} disabled={props.disabled}
      style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: props.colors.border, borderRadius: 8 }}
      inputStyle={{ flex: 1, minWidth: 0, fontSize: 14, height: 34, color: props.colors.text, textAlign: 'center' }}
      incrementButtonStyle={{ width: 32, alignItems: 'center' }} decrementButtonStyle={{ width: 32, alignItems: 'center' }}
      decrementButton={<Text style={{ fontSize: 16, color: props.colors.primary }}>−</Text>}
      incrementButton={<Text style={{ fontSize: 16, color: props.colors.primary }}>+</Text>} />
  )
}

function dimension(ratio: string, index: number) {
  const values = ratio.split(':').map(Number)
  if (values.length !== 2 || !values.every(n => n > 0)) return 22
  return Math.round(28 * values[index] / Math.max(...values))
}

function Setting(props: Theme & { field: ReturnType<typeof entry>, disabled: boolean }) {
  const f = () => props.field
  function control() {
    if (f().key === 'default_ratio' && f().kind === 'choice' && f().options?.length) return (
      <View role="group" accessibilityLabel={f().label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Each of={f().options || []} key={item => item.value}>
          {item => (
            <Button accessibilityLabel={item().label} disabled={props.disabled} selected={item().value === f().value()}
              onPress={() => f().value.set(item().value)} style={{ paddingVertical: 10, paddingHorizontal: 12, minWidth: 70,
                alignItems: 'center', gap: 6, borderRadius: 14, borderWidth: 1,
                borderColor: item().value === f().value() ? props.colors.primary : props.colors.border,
                backgroundColor: item().value === f().value() ? props.colors.primarySoft : props.colors.surface }}>
              <View style={{ height: 28, justifyContent: 'center' }}>
                <View style={{ width: dimension(item().value, 0), height: dimension(item().value, 1), borderRadius: 4,
                  borderWidth: 1, borderColor: props.colors.primary, backgroundColor: props.colors.primarySoft }} />
              </View>
              <Text style={{ fontSize: 12, color: props.colors.text }}>{item().label}</Text>
            </Button>
          )}
        </Each>
      </View>
    )
    if (f().kind === 'choice') return (
      <Picker label={f().label} colors={props.colors} placeholder="请选择" disabled={props.disabled}
        items={(f().options || []).map(option => ({ title: option.label, value: option.value }))}
        value={String(f().value() ?? '')} onChange={value => f().value.set(value)} />
    )
    if (f().kind === 'boolean') return (
      <Toggle colors={props.colors} label={f().label} checked={!!f().value()} disabled={props.disabled}
        onPress={() => f().value.set(!f().value())} />
    )
    if (f().kind === 'integer') return (
      <Numeric colors={props.colors} label={f().label} disabled={props.disabled} value={f().value() as number | null}
        change={v => f().value.set(v)} />
    )
    return (
      <Field name={f().label} colors={props.colors} disabled={props.disabled || f().clear()} secret={!!f().secret}
        placeholder={f().secret ? (f().has_value ? '已保存，留空保持不变' : '尚未配置') : ''}
        value={String(f().value() ?? '')} onChange={value => f().value.set(value)} />
    )
  }
  return (
    <View style={{ gap: 7 }}>
      <Label colors={props.colors} text={f().label} />
      {control()}
      <If when={f().secret}>
        <View style={{ flexWrap: 'wrap', flexDirection: 'row', gap: 15, alignItems: 'center' }}>
          <Label colors={props.colors} muted text={f().has_value ? '密钥已保存（不显示明文）' : '尚未设置密钥'} />
          <If when={f().has_value}>
            <View role="checkbox" accessibilityLabel={'清除密钥 ' + f().label}
              accessibilityState={{ checked: f().clear(), disabled: props.disabled }}
              onPress={() => { if (!props.disabled) f().clear.set(!f().clear()) }}>
              <Text style={{ color: f().clear() ? props.colors.danger : props.colors.secondary, fontSize: 13 }}>
                {f().clear() ? '☑ 清除密钥' : '☐ 清除密钥'}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  )
}

function ImageBinding(props: Theme & { draft: ReturnType<typeof draft>, disabled: boolean }) {
  const slots = computed(() => props.draft.fields.filter(f => f.key === 'model_ref' || f.key === 'fallback_ref'))
  const options = computed(() => props.draft.images.map(m => ({
    title: m.provider + ' · ' + m.model + (m.ready ? '' : '（缺密钥）'), value: m.reference,
  })))
  function status(value: Value) {
    const m = props.draft.images.find(item => item.reference === value)
    if (!m) return '引用已失效 · ' + value
    return m.provider + ' · ' + (m.protocol === 'openai' ? 'OpenAI Images' : 'NAI') +
      (m.ready ? ' · 已继承密钥' : ' · 密钥不可用')
  }
  return (
    <View role="group" accessibilityLabel="生图模型继承" style={{ borderRadius: 14, padding: 14, gap: 12, backgroundColor: props.colors.surfaceSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        <Label strong colors={props.colors} text="生图模型 · 继承模型服务" />
        <Action label="模型服务 ↗" colors={props.colors} onPress={() => host.post('app.navigate', { url: '/models' })} disabled={props.draft.dirty()} />
      </View>
      <If when={!options().length}>
        <Label colors={props.colors} text="尚无可选模型，请在模型服务的「配置与模型」中添加生图模型并保存。" />
      </If>
      <Each of={slots()} key={f => f.key}>
        {slot => (
          <View style={{ gap: 6 }}>
            <Label colors={props.colors} text={slot().label} />
            <Picker colors={props.colors} label={slot().label} placeholder={slot().key === 'model_ref' ? '选择主模型' : '不使用备用模型'}
              items={options()} value={String(slot().value() || '')}
              disabled={props.disabled || (slot().key === 'fallback_ref' && !props.draft.primary?.value())}
              clearable={slot().key === 'fallback_ref'} onChange={v => slot().value.set(v)} />
            <If when={slot().value()}><Label colors={props.colors} muted text={status(slot().value())} /></If>
          </View>
        )}
      </Each>
      <Label colors={props.colors} muted text="地址与密钥跟随模型服务。主模型在发起请求前不可用时才切换备用模型，发送后不自动重试。" />
      <If when={props.draft.legacy}>
        <Label colors={props.colors} text={props.draft.primary?.value() ? '保存后将清除插件内的旧地址和密钥。' : '当前仍使用插件旧配置，选择主模型并保存即可切换。'} />
      </If>
    </View>
  )
}

export function PluginConfig(props: Theme & {
  draft: ReturnType<typeof draft>, disabled: boolean, updating: boolean, feedback: string,
  undo: () => void, save: () => void,
}) {
  const expanded = signal(false), editing = signal(false)
  const credential = (f: ConfigField) => !!f.secret || f.key === 'base_url' || f.key === 'api_base'
  const credentials = computed(() => props.draft.fields.filter(f => props.draft.visible(f) && credential(f)))
  const dirty = computed(() => props.draft.dirty())
  return (
    <View style={surface(props.colors)}>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <Text role="header" accessibilityLevel={2} style={{ fontSize: 16, fontWeight: '600', color: props.colors.text }}>插件设置</Text>
        <If when={dirty()}><Text style={{ color: props.colors.primary, fontSize: 13 }}>未保存</Text></If>
      </View>
      <View style={{ width: '100%', maxWidth: 750, gap: 14 }}>
        <If when={!!props.draft.primary}>
          <ImageBinding colors={props.colors} draft={props.draft} disabled={props.disabled} />
        </If>
        <If when={credentials().length}>
          <View role="group" accessibilityLabel="插件连接" style={{ borderRadius: 14, padding: 14, gap: 10, backgroundColor: props.colors.surfaceSoft }}>
            <Label strong colors={props.colors} text={props.draft.pluginName === 'nai-image' ? 'NovelAI · 生图服务' : '独立连接'} />
            <Label colors={props.colors} muted text={credentials().some(f => f.secret && f.has_value) ? '已保存凭据' : '尚无已保存的密钥'} />
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <Action label="连接与凭据" colors={props.colors} onPress={() => editing.set(true)} />
              <If when={props.draft.pluginName === 'nai-image' && !props.draft.primary}>
                <Action label="模型服务 ↗" colors={props.colors} onPress={() => host.post('app.navigate', { url: '/models' })} disabled={dirty()} />
              </If>
            </View>
          </View>
        </If>
        <If when={credentials().length}>
          <Drawer open={editing()} title="连接与凭据" colors={props.colors} close={() => editing.set(false)}>
            <Label colors={props.colors} muted text="完成后回到插件设置，点击「保存并应用」。" />
            <Each of={credentials()} key={f => f.key}>
              {item => <Setting field={item()} colors={props.colors} disabled={props.disabled} />}
            </Each>
          </Drawer>
        </If>
        <Each of={props.draft.fields.filter(f => props.draft.visible(f) && !credential(f))} key={f => f.key}>
          {item => <Setting field={item()} colors={props.colors} disabled={props.disabled} />}
        </Each>
        <Button expanded={expanded()} onPress={() => expanded.set(!expanded())} accessibilityLabel="调用限制及适用会话"
          style={{ paddingVertical: 10, borderTopWidth: 1, borderColor: props.colors.border }}>
          <Text style={{ fontSize: 14, color: props.colors.text }}>{(expanded() ? '⌄ ' : '› ') + '调用限制及适用会话'}</Text>
        </Button>
        <If when={expanded()}>
          <Each of={props.draft.limits} key={l => l.key}>
            {l => (
              <View style={{ gap: 6 }}>
                <Label colors={props.colors} text={l().label} />
                <Numeric colors={props.colors} label={l().label} disabled={props.disabled} value={l().value()}
                  min={l().min} max={l().max} change={v => l().value.set(v)} />
              </View>
            )}
          </Each>
          <Label colors={props.colors} text="会话范围" />
          <Picker colors={props.colors} label="会话范围" placeholder="全部会话" items={scopes}
            value={props.draft.scope()} onChange={v => props.draft.scope.set(v)} disabled={props.disabled} />
          <If when={props.draft.scope() === 'selected'}>
            <Field colors={props.colors} name="会话 ID" placeholder="每行填写一个会话 ID" rows={4}
              value={props.draft.chats()} onChange={v => props.draft.chats.set(v)} disabled={props.disabled} />
          </If>
        </If>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'flex-end' }}>
        <If when={props.feedback}>
          <Text role="status" accessibilityLiveRegion="polite" style={{ fontSize: 13, color: props.colors.secondary }}>{props.feedback}</Text>
        </If>
        <Action colors={props.colors} label="撤销修改" onPress={props.undo} disabled={props.disabled || props.updating || !dirty()} />
        <Action colors={props.colors} label="保存并应用" primary onPress={props.save} disabled={props.disabled || props.updating || !dirty()} />
      </View>
    </View>
  )
}
