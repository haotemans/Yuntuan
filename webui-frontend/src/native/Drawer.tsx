import { Scroll, Text, View, windowSize, type JSX } from 'nsh'
import { Dialog, Button } from 'nsh/base'
import type { PaletteTokens } from './palette'

export function Drawer(props: {
  open?: boolean, colors: PaletteTokens, title: string, close: () => void, children: JSX.Element, done?: string,
}) {
  return (
    <Dialog open={props.open !== false} accessibilityLabel={props.title} onOpenChange={e => { if (!e.open) props.close() }}
      backdropStyle={{ backgroundColor: 'rgba(15,23,42,.32)' }}
      style={{ position: 'absolute', top: 0, right: 0, width: Math.min(490, windowSize().width),
        height: windowSize().height, backgroundColor: props.colors.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18,
        borderBottomWidth: 1, borderColor: props.colors.border }}>
        <Text role="header" accessibilityLevel={2} style={{ flex: 1, color: props.colors.text,
          fontSize: 17, fontWeight: '600', numberOfLines: 1 }}>{props.title}</Text>
        <Button accessibilityLabel="关闭" onPress={props.close} style={{ padding: 9, borderRadius: 12,
          backgroundColor: props.colors.surfaceSoft }}>
          <Text style={{ color: props.colors.secondary, fontSize: 14 }}>{props.done || '完成'}</Text>
        </Button>
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ padding: 20, gap: 16 }}>{props.children}</View>
      </Scroll>
    </Dialog>
  )
}
