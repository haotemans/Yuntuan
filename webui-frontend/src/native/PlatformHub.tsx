import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button } from 'nsh/base'
import { PLATFORMS, STATUS_LABELS } from '../platforms'
import { palette, type PaletteTokens } from './palette'

type Channel = {
  id: string
  state?: string
  account?: string
  people?: number
  memories?: number
  summaries?: number
  nodes?: number
  edges?: number
}
export type Overview = { channels: Channel[], error: string }
type Theme = { colors: PaletteTokens }

function Fact(props: Theme & { label: string, value: string }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 0, minWidth: 0, gap: 3 }}>
      <Text style={{ color: props.colors.secondary, fontSize: 12 }}>{props.label}</Text>
      <Text style={{ color: props.colors.text, fontSize: 15, fontWeight: '600' }}>{props.value}</Text>
    </View>
  )
}

function ChannelCard(props: Theme & {
  platform: typeof PLATFORMS[number], channel?: Channel, dark: boolean, placeholder: string
}) {
  const state = computed(() => props.channel?.state || '')
  const tone = computed(() => state() === 'online' ? props.colors.ok
    : state() === 'error' ? props.colors.danger : props.colors.secondary)
  const count = (n?: number) => n == null ? props.placeholder : String(n)
  function open(page: string) {
    host.post('app.navigate', { url: '/' + page + '/' + props.platform.id })
  }

  return (
    <View web={{ element: 'article' }} accessibilityLabel={props.platform.title}
      style={{ flexGrow: 1, flexBasis: 310, minWidth: 0, gap: 14, padding: 18,
        borderRadius: 18, borderWidth: 1, borderColor: props.colors.border, backgroundColor: props.colors.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text role="header" accessibilityLevel={2} style={{ fontSize: 17, fontWeight: '700', color: props.colors.text }}>
          {props.platform.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 5,
          borderRadius: 14, backgroundColor: props.colors.surfaceSoft }}>
          <Text style={{ fontSize: 12, color: tone() }}>{STATUS_LABELS[state()] || '状态未知'}</Text>
        </View>
      </View>
      <Text style={{ fontSize: 13, lineHeight: 20, color: props.colors.secondary, flexGrow: 1 }}>
        {props.platform.memoriesDescription}
      </Text>
      <View style={{ padding: 14, gap: 12, borderRadius: 8, backgroundColor: props.colors.surfaceSoft }}>
        <View style={{ flexDirection: 'row' }}>
          <Fact colors={props.colors} label="运行账号" value={props.channel?.account || props.placeholder} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Fact colors={props.colors} label="人物画像" value={count(props.channel?.people)} />
          <Fact colors={props.colors} label="历史记忆 / 摘要" value={count(props.channel?.memories) + ' / ' + count(props.channel?.summaries)} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Fact colors={props.colors} label="图谱节点" value={count(props.channel?.nodes)} />
          <Fact colors={props.colors} label="关系连线" value={count(props.channel?.edges)} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button accessibilityLabel={'进入 ' + props.platform.title + '记忆库'} onPress={() => open('memories')}
          style={{ paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8, backgroundColor: props.colors.primary }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: props.dark ? '#07111f' : '#ffffff' }}>进入记忆库 ›</Text>
        </Button>
        <Button accessibilityLabel={'进入 ' + props.platform.title + '关系图谱'} onPress={() => open('relations')}
          style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: props.colors.border }}>
          <Text style={{ fontSize: 13, color: props.colors.text }}>进入关系图谱 ›</Text>
        </Button>
      </View>
    </View>
  )
}

export default function PlatformHub(props: { dark: boolean, preset?: string, initial?: Overview }) {
  const colors = computed(() => palette(props.dark, props.preset))
  const data = signal<Overview | null>(props.initial || null)
  const busy = signal(false)
  const error = signal('')
  let disposed = false
  cleanup(() => { disposed = true })

  async function refresh() {
    if (busy()) return
    busy.set(true)
    error.set('')
    try {
      const result = await host.call('channels.read') as Overview
      if (disposed) return
      data.set(result)
      error.set(result.error)
    } catch {
      if (!disposed) error.set('渠道信息读取失败，请重试')
    } finally {
      if (!disposed) busy.set(false)
    }
  }
  refresh()

  return (
    <Scroll style={{ flex: 1 }}>
      <View web={{ element: 'main' }} style={{ padding: windowSize().width < 900 ? 16 : Math.min(40, windowSize().width * 0.025), gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text role="header" accessibilityLevel={1} style={{ fontSize: 22, fontWeight: '600', color: colors().text }}>全部渠道</Text>
            <Text style={{ fontSize: 13, color: colors().secondary }}>按接入平台独立管理记忆与关系网络</Text>
          </View>
          <Button disabled={busy()} onPress={refresh} style={{ paddingHorizontal: 14, paddingVertical: 9,
            borderWidth: 1, borderRadius: 8, borderColor: colors().border, backgroundColor: colors().surface }}>
            <Text style={{ color: colors().text, fontSize: 14 }}>{busy() ? '刷新中…' : '刷新'}</Text>
          </Button>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14,
          backgroundColor: colors().primarySoft, borderRadius: 14, paddingVertical: 16, paddingHorizontal: 20 }}>
          <View style={{ flex: 1, minWidth: 200, gap: 5 }}>
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors().text }}>云团自己的记忆</Text>
            <Text style={{ fontSize: 13, lineHeight: 20, color: colors().secondary }}>查看云团经历过的事、喜欢的东西和复盘心得。启用的记忆可以在各个渠道使用。</Text>
          </View>
          <Button accessibilityLabel="打开云团记忆" onPress={() => host.post('app.navigate', { url: '/memories/self' })}
            hoverStyle={{ opacity: .85 }} style={{ backgroundColor: colors().primary, paddingHorizontal: 15, paddingVertical: 10, borderRadius: 9 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors().onPrimary }}>打开云团记忆</Text>
          </Button>
        </View>
        <If when={error()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 8, padding: 12, backgroundColor: colors().dangerSoft }}>
            <Text role="alert" style={{ flex: 1, fontSize: 14, color: colors().danger }}>{error()}</Text>
            <Button onPress={refresh} style={{ padding: 8 }}><Text style={{ color: colors().text }}>重试</Text></Button>
          </View>
        </If>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
          <Each of={PLATFORMS} key={platform => platform.id}>
            {platform => <ChannelCard platform={platform()} dark={props.dark} colors={colors()}
              placeholder={!data() && busy() ? '…' : '—'}
              channel={data()?.channels.find(item => item.id === platform().id)} />}
          </Each>
        </View>
      </View>
    </Scroll>
  )
}
