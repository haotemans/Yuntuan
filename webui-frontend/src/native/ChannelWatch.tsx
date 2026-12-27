import { cleanup, computed, host, signal, Text, View } from 'nsh'
import { Drawer } from './Drawer'
import { Action } from './ProfileFields'
import type { PaletteTokens } from './palette'

export type Channel = 'onebot' | 'qq_official'
export type Conversation = { id: string, chat_type: string, label: string, platform: Channel, key: string }
type Row = { kind: string, date: string, payload: {
  chat_id: string, chat_type: string, sender_pid: string, sender_name?: string, msg_id?: number,
  anchor_msg_id?: number, action?: string, elapsed_ms?: number, text?: string, has_image?: boolean,
} }
const actions: Record<string, string> = { ignore: '保持安静', reply: '回应', send_meme: '发送表情' }
let seq = 0

export function ChannelWatch(props: { room: Conversation, colors: PaletteTokens, close: () => void }) {
  const session = 'observe-' + ++seq, room = props.room
  const rows = signal<Row[]>([]), loading = signal(true), failed = signal(false), online = signal(false)
  let disposed = false
  const matches = (row: Row) => (row.kind === 'MessageReceived' || row.kind === 'DecisionMade') &&
    row.payload?.chat_id === room.id && row.payload.chat_type === room.chat_type
  const messages = computed(() => {
    const decisions = new Map<number, Row['payload']>()
    for (const row of rows()) {
      const id = row.payload.anchor_msg_id
      if (row.kind === 'DecisionMade' && id && !decisions.has(id)) decisions.set(id, row.payload)
    }
    const seen = new Set<number>()
    return rows().flatMap(row => {
      const p = row.payload
      if (row.kind !== 'MessageReceived' || !p.msg_id || seen.has(p.msg_id)) return []
      seen.add(p.msg_id)
      const d = decisions.get(p.msg_id)
      return [{ id: p.msg_id, date: row.date, name: d?.sender_name || p.sender_name || p.sender_pid || '未知发言人',
        text: p.text || (p.has_image ? '图片消息' : '非文本消息'),
        decision: d ? (actions[d.action || ''] || d.action || '已决策') + (d.elapsed_ms == null ? '' : ' · ' + d.elapsed_ms + ' ms') : '' }]
    })
  })
  host.on('data.live', value => {
    const ev = value as { session: string, row?: Row, connected?: boolean }
    if (ev.session !== session || disposed) return
    if (ev.connected != null) online.set(ev.connected)
    if (ev.row && matches(ev.row)) rows.set([ev.row, ...rows().slice(0, 99)])
  })
  async function read() {
    loading.set(true)
    failed.set(false)
    try {
      const r = await host.call('data.events', { chat: room.id, session }) as { rows?: Row[] }
      if (disposed) return
      if (!r.rows) failed.set(true)
      else rows.set([...rows(), ...r.rows.filter(matches)].slice(0, 100))
    } catch { if (!disposed) failed.set(true) }
    finally { if (!disposed) loading.set(false) }
  }
  host.post('data.watch', { session, room: { id: room.id, type: room.chat_type } })
  read()
  cleanup(() => { disposed = true; host.post('data.unwatch', { session }) })
  return (
    <Drawer title={room.label} colors={props.colors} close={props.close} done="返回">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Text style={{ fontSize: 12, padding: 7, borderRadius: 14, color: props.colors.primary, backgroundColor: props.colors.primarySoft }}>
          {room.platform === 'onebot' ? 'OneBot 11' : 'QQ 官方'}
        </Text>
        <Text style={{ fontSize: 13, color: props.colors.secondary }}>{online() ? '实时观测 · 只读' : '只读 · 等待重连'}</Text>
      </View>
      <Text style={{ color: props.colors.secondary, fontSize: 12 }}>仅显示近期接收与决策事件，最新在前。外部代发尚未接入。</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Action colors={props.colors} label="记忆库" onPress={() => host.post('app.navigate', { url: '/memories/' + room.platform })} />
        <Action colors={props.colors} label="关系图谱" onPress={() => host.post('app.navigate', { url: '/relations/' + room.platform })} />
      </View>
      <If when={failed()}><Action colors={props.colors} label="重新读取事件" onPress={read} /></If>
      <If when={!messages().length && !failed()}>
        <Text style={{ fontSize: 13, color: props.colors.muted }}>{loading() ? '加载中…' : '暂无近期发言'}</Text>
      </If>
      <Each of={messages()} key={m => m.id}>
        {m => <View style={{ gap: 7, padding: 13, borderRadius: 16, backgroundColor: props.colors.surfaceSoft }}>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 13, color: props.colors.primary, fontWeight: '600' }}>{m().name}</Text>
            <Text style={{ fontSize: 12, color: props.colors.secondary }}>{m().date}</Text>
          </View>
          <Text style={{ fontSize: 14, color: props.colors.text }}>{m().text}</Text>
          <If when={m().decision}>
            <Text style={{ fontSize: 12, alignSelf: 'flex-start', borderRadius: 12, padding: 6,
              color: props.colors.primary, backgroundColor: props.colors.primarySoft }}>{'云团 · ' + m().decision}</Text>
          </If>
        </View>}
      </Each>
    </Drawer>
  )
}
