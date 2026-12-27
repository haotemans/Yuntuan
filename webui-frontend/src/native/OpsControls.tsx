import { computed, host, Text, View, windowSize } from 'nsh'
import { Button, Input, Select } from 'nsh/base'
import type { PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'

export async function request<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await host.call(action, args) as T & { error?: string }
  if (result.error) throw Error(result.error)
  return result
}

type Theme = { colors: PaletteTokens }
export function Action(props: Theme & {
  label: string, onPress: () => void, disabled?: boolean, primary?: boolean, danger?: boolean,
}) {
  return (
    <Button accessibilityLabel={props.label} onPress={props.onPress} disabled={!!props.disabled}
      style={{ paddingHorizontal: 12, height: 32, justifyContent: 'center', borderRadius: 8,
        opacity: props.disabled ? .5 : 1, backgroundColor: props.primary ? props.colors.primary : props.colors.surfaceSoft }}>
      <Text style={{ fontSize: 13, color: props.primary ? props.colors.onPrimary : props.danger ? props.colors.danger : props.colors.text }}>
        {props.label}
      </Text>
    </Button>
  )
}

export function Toggle(props: Theme & { label: string, checked: boolean, disabled: boolean, onPress: () => void }) {
  return (
    <View role="switch" accessibilityLabel={props.label}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      onPress={() => { if (!props.disabled) props.onPress() }}
      style={{ padding: 3, width: 38, borderRadius: 12, opacity: props.disabled ? .5 : 1,
        alignItems: props.checked ? 'flex-end' : 'flex-start',
        backgroundColor: props.checked ? props.colors.primary : props.colors.muted }}>
      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
    </View>
  )
}

type Metric = { label: string, value: string, tint?: string }
export function Metrics(props: { page: PageProps, label: string, cards: Metric[] }) {
  const colors = computed(() => palette(props.page.dark, props.page.preset))
  const compact = computed(() => windowSize().width < 900)
  const narrow = computed(() => windowSize().width < 360)
  return (
    <View role="region" accessibilityLabel={props.label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <Each of={props.cards} key={item => item.label}>
        {item => (
          <View role="group" accessibilityLabel={item().label} style={{
            flexBasis: narrow() ? '100%' : compact() ? '44%' : '21%', flexGrow: 1, minWidth: 0, gap: 8,
            borderWidth: 1, borderRadius: 12, borderColor: colors().border, backgroundColor: colors().surface,
            padding: compact() ? 14 : 18,
          }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ backgroundColor: item().tint || colors().primary, width: 7, height: 7, borderRadius: 4 }} />
              <Text style={{ fontSize: 13, color: colors().secondary }}>{item().label}</Text>
            </View>
            <Text style={{ fontSize: compact() ? 18 : 22, color: colors().text, fontWeight: '600' }}>{item().value}</Text>
          </View>
        )}
      </Each>
    </View>
  )
}

export function field(colors: PaletteTokens) {
  return { height: 34, paddingHorizontal: 10, borderWidth: 1, borderRadius: 8,
    borderColor: colors.border, backgroundColor: colors.surface }
}

export function Entry(props: Theme & {
  label: string, value: string, placeholder: string, disabled?: boolean, clear?: boolean,
  onChange: (value: string) => void, onSubmit?: (text: string) => void,
}) {
  return (
    <View style={{ ...field(props.colors), flexDirection: 'row', alignItems: 'center' }}>
      <Input accessibilityLabel={props.label} value={props.value} placeholder={props.placeholder}
        disabled={!!props.disabled} onChange={({ value }) => props.onChange(value)}
        onSubmit={({ text }) => props.onSubmit?.(text)}
        style={{ flex: 1, minWidth: 0, height: 32, fontSize: 13, color: props.colors.text,
          placeholderColor: props.colors.muted, caretColor: props.colors.primary }} />
      <If when={props.clear && !!props.value}>
        <Button accessibilityLabel={'清空' + props.label} onPress={() => props.onChange('')}>
          <Text style={{ color: props.colors.muted, fontSize: 16 }}>×</Text>
        </Button>
      </If>
    </View>
  )
}

export function Picker(props: Theme & {
  label: string, placeholder: string, value: string, items: { value: string, title: string }[],
  searchable?: boolean, clearable?: boolean, disabled?: boolean, onChange: (value: string) => void,
}) {
  const title = computed(() => props.items.find(item => item.value === props.value)?.title)
  return (
    <Select items={props.items} value={props.value || null} searchable={!!props.searchable} cleanable={!!props.clearable}
      disabled={!!props.disabled} accessibilityLabel={props.label}
      searchAccessibilityLabel={'搜索' + props.label} searchPlaceholder={'搜索' + props.label}
      onChange={({ value }) => props.onChange(value || '')}
      clearButtonAccessibilityLabel={'清除' + props.label}
      clearButton={<Text style={{ fontSize: 16, color: props.colors.secondary }}>×</Text>}
      clearButtonStyle={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
      popupStyle={{ width: Math.min(310, windowSize().width - 36), padding: 6, borderRadius: 10,
        backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border }}
      itemStyle={{ height: 38, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 6 }}
      searchStyle={{ ...field(props.colors), fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted }}
      itemClass="focus:bg-[#64748b26]"
      renderItem={item => <Text style={{ color: props.colors.text, fontSize: 13, numberOfLines: 1 }}>{item.title}</Text>}
      trigger={
        <View style={{ ...field(props.colors), flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: title() ? props.colors.text : props.colors.muted }}>
            {title() || props.placeholder}
          </Text>
          <If when={!props.clearable || !props.value}><Text style={{ color: props.colors.muted }}>⌄</Text></If>
        </View>
      } />
  )
}
