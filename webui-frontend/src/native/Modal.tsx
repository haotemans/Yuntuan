import { windowSize, type JSX } from 'nsh'
import { Dialog } from 'nsh/base'
import type { PaletteTokens } from './palette'

export function CenteredDialog(props: {
  open: boolean, label: '操作确认' | '回滚人设' | '确认删除守护' | '编辑会话范围' | '新增记忆' | '编辑记忆' | '删除记忆' | '确认启用',
  colors: PaletteTokens, close: () => void, width?: number, children: JSX.Element,
}) {
  return (
    <Dialog open={props.open} accessibilityLabel={props.label} animation="fade"
      onOpenChange={event => { if (!event.open) props.close() }}
      backdropStyle={{ backgroundColor: 'rgba(15,23,42,.32)' }}
      style={{ width: Math.min(props.width ?? 380, windowSize().width - 24), padding: 18, gap: 16,
        borderRadius: 14, backgroundColor: props.colors.surface }}>
      {props.children}
    </Dialog>
  )
}
