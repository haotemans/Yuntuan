import { computed, host, Text, View } from 'nsh'
import { Button, Select } from 'nsh/base'
import type { PaletteTokens } from './palette'
import type { taskKinds } from './data-options'

export async function read<T>(name: string, args: Record<string, unknown>, fallback: string): Promise<T> {
  let value
  try { value = await host.call(name, args) as T & { error?: string | boolean } }
  catch { throw Error(fallback) }
  if (!value || value.error) throw Error(typeof value?.error === 'string' ? value.error : fallback)
  return value
}

export type Theme = { colors: PaletteTokens }

export function surface(colors: PaletteTokens) {
  return { borderWidth: 1, borderColor: colors.border, borderRadius: 12, gap: 12, padding: 16, backgroundColor: colors.surface }
}

export function Label(props: Theme & { text: string, muted?: boolean, danger?: boolean, strong?: boolean }) {
  return (
    <Text style={{ fontSize: props.muted ? 12 : 13, lineHeight: 20, fontWeight: props.strong ? '600' : '400',
      color: props.danger ? props.colors.danger : props.muted ? props.colors.muted : props.colors.text }}>
      {props.text}
    </Text>
  )
}

export function Action(props: Theme & { label: string, onPress: () => void, disabled?: boolean, danger?: boolean }) {
  return (
    <Button disabled={!!props.disabled} onPress={() => props.onPress()} hoverStyle={{ opacity: .8 }}
      style={{ justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, height: 32, borderRadius: 8,
        opacity: props.disabled ? .5 : 1, backgroundColor: props.danger ? props.colors.dangerSoft : props.colors.primarySoft }}>
      <Text style={{ fontSize: 13, color: props.danger ? props.colors.danger : props.colors.primary }}>{props.label}</Text>
    </Button>
  )
}

export function Badge(props: Theme & { text: string, color?: string }) {
  return (
    <Text style={{ backgroundColor: props.colors.surfaceSoft, color: props.color || props.colors.secondary, paddingVertical: 4,
      paddingHorizontal: 7, fontSize: 12, borderRadius: 6 }}>{props.text}</Text>
  )
}

export function ReplayFilter(props: {
  label: string, value: string, options: typeof taskKinds, disabled: boolean,
  colors: PaletteTokens, clearable?: boolean, onChange: (value: string) => void
}) {
  const selected = computed(() => props.options.find(item => item.value === props.value))
  return (
    <Select items={props.options} value={props.value || null} accessibilityLabel={props.label}
      disabled={props.disabled} onChange={({ value }) => props.onChange(value || '')}
      cleanable={props.clearable} clearButtonAccessibilityLabel={'清除' + props.label}
      clearButton={<Text style={{ fontSize: 16, color: props.colors.secondary }}>×</Text>}
      clearButtonStyle={{ width: 28, height: 30, alignItems: 'center', justifyContent: 'center' }}
      popupStyle={{ borderRadius: 10, padding: 4, backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border }}
      itemStyle={{ height: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 6 }}
      itemClass="focus:bg-[#64748b26]"
      renderItem={item => (
        <Text style={{ color: item.value === props.value ? props.colors.primary : props.colors.text, fontSize: 13 }}>{item.title}</Text>
      )}
      trigger={
        <View style={{ width: props.clearable ? 160 : 180, height: 32, borderWidth: 1, borderRadius: 7,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10,
          backgroundColor: props.colors.surface, borderColor: props.colors.border }}>
          <Text style={{ fontSize: 13, color: selected() ? props.colors.text : props.colors.muted }}>
            {selected()?.title || props.label}
          </Text>
          <If when={!props.clearable || !props.value}><Text style={{ color: props.colors.muted }}>⌄</Text></If>
        </View>
      } />
  )
}
