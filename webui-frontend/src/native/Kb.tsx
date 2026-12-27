import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button } from 'nsh/base'
import { palette } from './palette'

type Status = {
  enabled: boolean
  docs: number
}

function Metric(props: { label: string, value: string, dark: boolean, preset?: string }) {
  const colors = computed(() => palette(props.dark, props.preset))
  return (
    <View style={{ flexGrow: 1, padding: 18, gap: 16, backgroundColor: colors().surface,
      borderWidth: 1, borderColor: colors().border, borderRadius: 12 }}>
      <Text style={{ fontSize: 13, color: colors().secondary }}>{props.label}</Text>
      <Text style={{ fontSize: 26, fontWeight: '600', color: colors().text }}>{props.value}</Text>
    </View>
  )
}

export default function Kb(props: { dark: boolean, preset?: string }) {
  const colors = computed(() => palette(props.dark, props.preset))
  const status = signal<Status | null>(null)
  const loading = signal(false)
  const failed = signal(false)
  let disposed = false
  cleanup(() => { disposed = true })

  async function refresh() {
    if (loading()) return
    failed.set(false)
    loading.set(true)
    try {
      const value = await host.call('kb.status') as Status
      if (!disposed) status.set(value)
    } catch {
      if (!disposed) failed.set(true)
    } finally {
      if (!disposed) loading.set(false)
    }
  }
  refresh()

  return (
    <Scroll style={{ flex: 1 }}>
      <View web={{ element: 'main' }} style={{ gap: 20, padding: windowSize().width < 900 ? 16 : Math.min(40, windowSize().width * 0.025) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text role="header" accessibilityLevel={1} style={{ fontSize: 22, fontWeight: '600', color: colors().text }}>知识库</Text>
          <Button disabled={loading()} onPress={refresh}
            style={{ backgroundColor: colors().surface, borderColor: colors().border, borderWidth: 1,
              paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 }}>
            <Text style={{ color: colors().text, fontSize: 14 }}>{loading() ? '刷新中…' : '刷新'}</Text>
          </Button>
        </View>
        <If when={failed()}>
          <Text role="alert" style={{ fontSize: 14, color: colors().danger }}>读取知识库状态失败，请刷新重试。</Text>
        </If>
        <View style={{ flexDirection: windowSize().width < 640 ? 'column' : 'row', maxWidth: 640, gap: 16 }}>
          <Metric preset={props.preset} dark={props.dark} label="引擎状态"
            value={status() ? (status()?.enabled ? '已启用' : '未启用') : '—'} />
          <Metric preset={props.preset} dark={props.dark} label="文档索引数" value={String(status()?.docs ?? '—')} />
        </View>
      </View>
    </Scroll>
  )
}
