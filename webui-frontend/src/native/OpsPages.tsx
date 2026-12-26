import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import { Panel, usePanel, type PageProps } from './Panel'
import { palette } from './palette'

function pollEvery(ms: number, tick: () => void) {
  const timer = setInterval(tick, ms)
  cleanup(() => clearInterval(timer))
}

type Metric = { label: string, value: string, tint?: string }
function Metrics(props: { page: PageProps, label: string, cards: Metric[] }) {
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

export function Logs(props: PageProps) {
  const { state, send, bridge } = usePanel({
    tab: 'logs', paused: false, history: false, loading: true, warning: '',
    pid: '—', uptime: '—', cpu: '—', memory: '—',
  })
  const process = computed(() => state().tab === 'process')
  const live = computed(() => !process() && !state().paused && !state().history)
  pollEvery(2000, () => { if (live() && !state().loading) send('live') })
  pollEvery(10000, () => send('status'))
  return (
    <Panel page={props} bridge={bridge} title="运行控制台" subtitle="日志与运行状态"
      notice={process() ? '每 10 秒更新' : state().history ? '历史记录' : state().paused ? '已暂停更新' : '每 2 秒更新'}
      tone={live() || process() ? 'ok' : 'muted'} warning={state().warning}
      actions={[{ label: '刷新', disabled: state().loading, onPress: () => send('refresh') }]}
      tabLabel="控制台视图" tabs={[
        { label: '运行日志', selected: !process(), onPress: () => send('tab', 'logs') },
        { label: '进程与组件', selected: process(), onPress: () => send('tab', 'process') },
      ]}>
      <Metrics page={props} label="主进程状态" cards={[
        { label: '主进程', value: state().pid + ' PID' },
        { label: '运行时长', value: state().uptime },
        { label: 'CPU 占用', value: state().cpu },
        { label: '内存占用', value: state().memory },
      ]} />
    </Panel>
  )
}

export function Schedules(props: PageProps) {
  const { state, send, bridge } = usePanel({ mode: 'agent', loading: true, error: '' })
  pollEvery(10000, () => { if (!state().loading) send('poll') })
  return (
    <Panel page={props} bridge={bridge} title="定时任务" subtitle="北京时间" alert={state().error}
      actions={[{ label: '刷新', disabled: state().loading, onPress: () => send('refresh') }]}
      tabLabel="任务类别" tabs={[
        { label: '云团任务', selected: state().mode === 'agent', onPress: () => send('mode', 'agent') },
        { label: '固定工具', selected: state().mode === 'tool', onPress: () => send('mode', 'tool') },
      ]} />
  )
}

export function Backup(props: PageProps) {
  const { state, send, bridge } = usePanel({
    count: 0, size: '0 B', last: '—', enabled: false, loading: true, running: false, notice: '', ok: false, error: '',
  })
  const colors = computed(() => palette(props.dark, props.preset))
  const busy = computed(() => state().loading || state().running)
  return (
    <Panel page={props} bridge={bridge} title="数据备份" subtitle={state().count + ' 个归档'}
      alert={state().error} notice={state().notice} tone={state().ok ? 'ok' : 'danger'}
      actions={[
        { label: '刷新', disabled: busy(), onPress: () => send('refresh') },
        { label: state().running ? '正在备份…' : '立即备份', disabled: busy(), primary: true, onPress: () => send('run') },
      ]}>
      <Metrics page={props} label="备份概况" cards={[
        { label: '自动备份状态', value: state().enabled ? '已启用' : '未启用', tint: state().enabled ? colors().ok : colors().muted },
        { label: '本地归档数量', value: String(state().count) },
        { label: '归档总体积', value: state().size, tint: colors().secondary },
        { label: '最近备份时间', value: state().last, tint: colors().ok },
      ]} />
    </Panel>
  )
}

const categories = [
  { id: 'all', label: '全部类型' }, { id: 'core', label: '核心插件' }, { id: 'channel', label: '渠道插件' },
]
const filters = [
  { id: 'all', label: '全部' }, { id: 'enabled', label: '已启用' }, { id: 'attention', label: '待处理' },
]

export function Plugins(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({
    loaded: false, readyCount: 0, channels: 0, category: 'all', filter: 'all', counts: [0, 0, 0],
  })
  const query = signal('')
  const colors = computed(() => palette(props.dark, props.preset))
  const compact = computed(() => windowSize().width < 900)
  const options = computed(() => filters.map((filter, index) => ({
    id: filter.id, label: filter.label + ' ' + state().counts[index], selected: state().filter === filter.id,
  })))
  function search(value: string) {
    query.set(value)
    send('query', value)
  }
  pollEvery(2500, () => send('poll'))
  return (
    <Panel page={props} bridge={bridge} title="插件"
      subtitle={state().loaded ? state().readyCount + ' 个工具插件已加载 · ' + state().channels + ' 个接入通道' : ''}>
      <View style={{ gap: 16 }}>
        <View role="group" accessibilityLabel="插件分类" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6,
          borderBottomWidth: 1, borderBottomColor: colors().border }}>
          <Each of={categories} key={item => item.id}>
            {item => (
              <View role="button" accessibilityLabel={item().label} onPress={() => send('category', item().id)}
                accessibilityState={{ pressed: state().category === item().id, disabled: !ready() }}
                hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                style={{ paddingHorizontal: compact() ? 10 : 16, paddingVertical: 12, borderBottomWidth: 2,
                  borderBottomColor: state().category === item().id ? colors().text : 'transparent' }}>
                <Text style={{ fontSize: 14, color: state().category === item().id ? colors().text : colors().muted }}>{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <View role="group" accessibilityLabel="筛选插件" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Each of={options()} key={item => item.id}>
              {item => (
                <View role="button" accessibilityLabel={item().label} onPress={() => send('filter', item().id)}
                  accessibilityState={{ pressed: item().selected, disabled: !ready() }}
                  hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                  style={{ paddingHorizontal: 13, paddingVertical: 8, borderRadius: 9, borderWidth: 1,
                    backgroundColor: colors().surface, borderColor: item().selected ? colors().primary : colors().border }}>
                  <Text style={{ fontSize: 12, color: item().selected ? colors().primary : colors().secondary }}>{item().label}</Text>
                </View>
              )}
            </Each>
          </View>
          <View style={{ flexDirection: 'row', width: compact() ? '100%' : 260, alignItems: 'center', height: 36,
            backgroundColor: colors().surface, borderRadius: 8, borderWidth: 1, borderColor: colors().border }}>
            <Input accessibilityLabel="搜索插件" placeholder="搜索插件名称或用途" value={query()}
              disabled={!ready()} onChange={({ value }) => search(value)}
              style={{ flex: 1, minWidth: 0, height: 34, paddingHorizontal: 10, fontSize: 13,
                color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
            <If when={query()}>
              <Button accessibilityLabel="清空插件搜索" onPress={() => search('')}
                style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors().muted, fontSize: 18 }}>×</Text>
              </Button>
            </If>
          </View>
        </View>
      </View>
    </Panel>
  )
}

const pluginTabs = [
  { id: 'overview', label: '概览' }, { id: 'config', label: '连接配置' }, { id: 'skills', label: 'Skills / Tools' },
  { id: 'links', label: '分享守护' }, { id: 'runtime', label: '运行记录' },
]

export function PluginSettings(props: PageProps) {
  const { state, send, bridge } = usePanel({
    name: '', title: '', purpose: '', enabled: false, tab: 'overview', disabled: true, notice: '', tone: '',
  })
  const tabs = computed(() => !state().name ? [] : pluginTabs
    .filter(item => item.id !== 'links' || state().name === 'quark-drive')
    .map(item => ({ label: item.label, selected: state().tab === item.id, onPress: () => send('tab', item.id) })))
  pollEvery(2500, () => send('poll'))
  return (
    <Panel page={props} bridge={bridge} title={state().title || '插件设置'} subtitle={state().purpose}
      back={{ label: '返回插件列表', onPress: () => host.post('app.navigate', { url: '/plugins' }) }}
      notice={state().notice} tone={state().tone === 'success' ? 'ok' : state().tone === 'error' ? 'danger' : 'muted'}
      toggle={state().name ? {
        label: '启用插件', checked: state().enabled, disabled: state().disabled, onPress: () => send('toggle', state().name),
      } : undefined}
      tabLabel="插件详情" tabs={tabs()} />
  )
}
