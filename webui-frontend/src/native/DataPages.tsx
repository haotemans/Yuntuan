import { computed, host, Text, View, windowSize } from 'nsh'
import { Button, Select } from 'nsh/base'
import { platformTitle } from '../platforms'
import { Panel, usePanel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { queueStates, taskKinds, taskStates } from './data-options'

function navigate(url: string) {
  host.post('app.navigate', { url })
}

// A switch keeps the channel but deliberately leaves the previous person,
// search and date behind. The host keys the editor by channel for the same reason.
function channelTabs(platform: string, selected: string) {
  return [
    { label: '记忆库', path: 'memories' },
    { label: '关系图谱', path: 'relations' },
  ].map(({ label, path }) => ({
    label, selected: selected === path, disabled: !platform,
    onPress: () => { if (platform && path !== selected) navigate('/' + path + '/' + platform) },
  }))
}

export function Memories(props: PageProps) {
  const { state, send, bridge } = usePanel({ platform: '', count: 0, busy: true })
  return (
    <Panel page={props} bridge={bridge} title={'记忆库 · ' + (platformTitle(state().platform) || '加载中…')}
      subtitle={state().count + ' 位人物'}
      back={{ label: '返回平台列表', onPress: () => navigate('/memories') }}
      tabs={channelTabs(state().platform, 'memories')} tabLabel="渠道视图切换" tabsPosition="top"
      actions={[{ label: '刷新', onPress: () => send('refresh'), disabled: state().busy }]} />
  )
}

export function Relations(props: PageProps) {
  const { state, send, bridge } = usePanel({ platform: '', nodes: 0, edges: 0, canFit: false })
  return (
    <Panel page={props} bridge={bridge} title={'关系图谱 · ' + (platformTitle(state().platform) || '加载中…')}
      subtitle={state().nodes + ' 节点 · ' + state().edges + ' 关系'}
      back={{ label: '返回平台列表', onPress: () => navigate('/relations') }}
      tabs={channelTabs(state().platform, 'relations')} tabLabel="渠道视图切换" tabsPosition="top"
      actions={[{ label: '重置视图', onPress: () => send('fit'), disabled: !state().canFit }]} />
  )
}

export function Meme(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ pending: 0, active: 0, status: 'pending', busy: false, loading: true })
  const disabled = computed(() => !ready() || state().busy)
  return (
    <Panel page={props} bridge={bridge} title="表情图库"
      subtitle={'待审 ' + state().pending + ' · 已入库 ' + state().active}
      actions={[{ label: '刷新', onPress: () => send('refresh'), disabled: disabled() || state().loading }]}
      tabLabel="审核状态" tabs={[
        { label: '待审队列 (' + state().pending + ')', selected: state().status === 'pending',
          disabled: disabled(), onPress: () => send('status', 'pending') },
        { label: '已入库 (' + state().active + ')', selected: state().status === 'active',
          disabled: disabled(), onPress: () => send('status', 'active') },
      ]} />
  )
}

export function Trace(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({
    total: 0, busy: true, view: 'events', queue: '', counts: [] as (number | null)[], alert: '', warning: '',
  })
  const colors = computed(() => palette(props.dark, props.preset))
  const narrow = computed(() => windowSize().width <= 620)
  const metrics = computed(() => queueStates.map(({ key, label }, i) => ({
    key, label, count: String(state().counts[i] ?? '—'),
    selected: state().view === 'queue' && state().queue === key,
    alert: (key === 'failed' || key === 'uncertain') && (state().counts[i] ?? 0) > 0,
  })))
  return (
    <Panel page={props} bridge={bridge} title="决策追踪" subtitle={state().total + ' 条记录'}
      alert={state().alert} warning={state().warning}
      actions={[{ label: '刷新', onPress: () => send('refresh'), disabled: state().busy }]}
      tabLabel="追踪视图" tabs={[
        { label: '决策记录', selected: state().view === 'events', disabled: !ready(), onPress: () => send('view', 'events') },
        { label: '消息处理', selected: state().view === 'queue', disabled: !ready(), onPress: () => send('view', 'queue') },
      ]}>
      <View role="group" accessibilityLabel="消息处理状态" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Each of={metrics()} key={item => item.key}>
          {item => (
            <Button accessibilityLabel={item().label + ' ' + item().count}
              accessibilityState={{ pressed: item().selected }} disabled={!ready()}
              onPress={() => send('queue', item().key)}
              hoverStyle={{ borderColor: colors().primary, backgroundColor: colors().primarySoft }}
              style={{ flexBasis: narrow() ? '28%' : 0, flexGrow: 1, minWidth: 0, borderRadius: 10,
                paddingHorizontal: narrow() ? 8 : 14, paddingVertical: 10, gap: 4, alignItems: 'flex-start',
                borderWidth: 1, borderColor: item().selected ? colors().primary : colors().border,
                backgroundColor: item().selected ? colors().primarySoft : colors().surface }}>
              <Text style={{ color: colors().muted, fontSize: 12 }}>{item().label}</Text>
              <Text style={{ color: item().alert ? colors().danger : colors().text, fontSize: 20, fontWeight: '700' }}>
                {item().count}
              </Text>
            </Button>
          )}
        </Each>
      </View>
    </Panel>
  )
}

function ReplayFilter(props: {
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

export function Tasks(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ total: 0, kind: 'all', filter: '' })
  const colors = computed(() => palette(props.dark, props.preset))
  return (
    <Panel page={props} bridge={bridge} title="任务回放" subtitle={state().total + ' 条执行记录'}
      actions={[{ label: '刷新', onPress: () => send('refresh') }]}>
      <View role="group" accessibilityLabel="执行记录筛选" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <ReplayFilter label="执行类型" value={state().kind} options={taskKinds} colors={colors()} disabled={!ready()}
          onChange={value => send('kind', value)} />
        <ReplayFilter label="执行状态" value={state().filter} options={taskStates} colors={colors()} disabled={!ready()}
          clearable onChange={value => send('filter', value)} />
      </View>
    </Panel>
  )
}
