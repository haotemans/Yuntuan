import { computed, signal, Text, View } from 'nsh'
import { Button, Input } from 'nsh/base'
import type { PaletteTokens } from './palette'

export function Action(props: {
  colors: PaletteTokens, label: string, name?: string, disabled?: boolean, primary?: boolean, onPress: () => void
}) {
  return (
    <Button accessibilityLabel={props.name || props.label} disabled={!!props.disabled} onPress={props.onPress}
      hoverStyle={{ opacity: .83 }} style={{ paddingHorizontal: 12, height: 32, borderRadius: 8,
        justifyContent: 'center', opacity: props.disabled ? .5 : 1,
        backgroundColor: props.primary ? props.colors.primary : props.colors.surfaceSoft }}>
      <Text style={{ fontSize: 13, color: props.primary ? props.colors.onPrimary : props.colors.text }}>{props.label}</Text>
    </Button>
  )
}

export function Field(props: {
  colors: PaletteTokens, name: string, placeholder: string, value: string, onChange: (value: string) => void,
  onSubmit?: () => void, secret?: boolean, disabled: boolean, rows?: number, maximumRows?: number, limit?: number
}) {
  const reveal = signal(false)
  const height = computed(() => {
    if (!props.rows) return 36
    const rows = props.maximumRows ? Math.min(props.maximumRows, Math.max(props.rows,
      props.value.split('\n').reduce((count, line) => count + Math.max(1, Math.ceil(line.length / 32)), 0))) : props.rows
    return rows * 21 + 16
  })
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: props.colors.border,
      borderRadius: 8, backgroundColor: props.colors.surface }}>
      <Input accessibilityLabel={props.name} value={props.value} onChange={({ value }) => props.onChange(value)}
        onSubmit={props.onSubmit} disabled={props.disabled} masked={!!props.secret && !reveal()} autoComplete={props.secret ? 'new-password' : 'off'}
        multiline={!!props.rows} maxLength={props.limit} placeholder={props.placeholder}
        style={{ flex: 1, minWidth: 0, height: height(), paddingHorizontal: 10, paddingVertical: 7,
          fontSize: 14, color: props.colors.text, placeholderColor: props.colors.muted, caretColor: props.colors.primary }} />
      <If when={props.secret}>
        <Button accessibilityLabel={(reveal() ? '隐藏' : '显示') + props.name}
          disabled={props.disabled} onPress={() => reveal.set(!reveal())} style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
          <Text style={{ fontSize: 12, color: props.colors.primary }}>{reveal() ? '隐藏' : '显示'}</Text>
        </Button>
      </If>
    </View>
  )
}
