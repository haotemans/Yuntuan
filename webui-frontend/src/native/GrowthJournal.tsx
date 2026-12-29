import { computed, Text, View, windowSize } from 'nsh'
import { Badge, Label, surface, type Theme } from './DataControls'
import { Action } from './ProfileFields'

const metrics = [
  { key: 'replies', label: '回应' }, { key: 'retorts', label: '回怼' },
  { key: 'pictures', label: '看图' }, { key: 'learned', label: '新经验' },
] as const
type Day = { date: string, summary: string, metrics: Record<typeof metrics[number]['key'], number> & {
  notes: string[], practices: string[], corrections: number
} }
const phases = { adjusting: '调整中', trying: '尝试中', reinforcing: '逐渐稳定', established: '已养成' }
type Habit = { key: string, phase: keyof typeof phases, confirmed_days: number, text: string, observations: number, corrections: number, channels: number, shared: boolean }
export type Journal = { days: Day[], habits: Habit[], range: string, page: number, more: boolean }
const row = { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 8 }

export function GrowthJournal(props: Theme & { data: Journal, busy: boolean, load: (page: number) => void }) {
  const totals = computed(() => metrics.map(({ key, label }) => ({
    key, label, total: props.data.days.reduce((sum, day) => sum + day.metrics[key], 0),
  })))
  const compact = computed(() => windowSize().width < 570)
  return (
    <View style={{ gap: 14 }}>
      <View style={{ ...surface(props.colors), gap: 14 }}>
        <View style={{ ...row, justifyContent: 'space-between' }}>
          <Label colors={props.colors} strong text={props.data.range} />
          <View style={row}>
            <Action colors={props.colors} label="早 30 天" disabled={props.busy || !props.data.more} onPress={() => props.load(props.data.page + 1)} />
            <Action colors={props.colors} label="晚 30 天" disabled={props.busy || props.data.page === 1} onPress={() => props.load(props.data.page - 1)} />
          </View>
        </View>
        <View style={row}>
          <Each of={totals()} key={m => m.key}>
            {m => (
              <View style={{ flexGrow: 1, width: compact() ? '44%' : '21%', padding: 12, gap: 3, borderRadius: 10,
                backgroundColor: m().key === 'learned' ? props.colors.primarySoft : props.colors.surfaceSoft }}>
                <Text style={{ fontSize: 24, fontWeight: '600', color: m().key === 'learned' ? props.colors.primary : props.colors.text }}>{m().total}</Text>
                <Label colors={props.colors} muted text={m().label} />
              </View>
            )}
          </Each>
        </View>
        <Label colors={props.colors} muted text="按北京时间统计。发给同一条消息的多段回复算一次，同一天重复看到的图片只算一张。" />
      </View>
      <If when={props.data.page === 1 && props.data.habits.length > 0}>
        <View style={{ ...surface(props.colors), gap: 14 }}>
          <Label colors={props.colors} strong text="我正在养成的习惯" />
          <Label colors={props.colors} muted text="最近一次被纠正后，分 3 天得到肯定才算养成。同一天的肯定只计一次。" />
          <Each of={props.data.habits} key={habit => habit.key}>
            {habit => (
              <View style={{ gap: 5 }}>
                <View style={row}>
                  <Badge colors={props.colors} text={phases[habit().phase] + ' · ' + habit().confirmed_days + ' 天获肯定'} />
                  <Badge colors={props.colors} color={habit().shared ? props.colors.ok : props.colors.primary}
                    text={habit().shared ? '跨渠道使用' : '仅原渠道'} />
                  <Label colors={props.colors} muted text={habit().channels + ' 个记忆空间 · ' + habit().observations + ' 次反馈'
                    + (habit().corrections ? ' · ' + habit().corrections + ' 次纠正' : '')} />
                </View>
                <Label colors={props.colors} text={habit().text} />
              </View>
            )}
          </Each>
        </View>
      </If>
      <View style={{ ...surface(props.colors), gap: 16 }}>
        <Label colors={props.colors} strong text="这些天的我" />
        <If when={!props.data.days.length}><Label colors={props.colors} muted text="这段时间还没有可展示的经历。" /></If>
        <Each of={props.data.days} key={day => day.date}>
          {day => (
            <View web={{ element: 'article' }} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center', paddingTop: 5, gap: 6 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5,
                  backgroundColor: day().metrics.learned || day().metrics.notes.length ? props.colors.primary : props.colors.muted }} />
                <View style={{ width: 2, flex: 1, backgroundColor: props.colors.border }} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 7, paddingBottom: 8 }}>
                <Label colors={props.colors} strong text={day().date} />
                <Label colors={props.colors} muted text={day().summary} />
                <Each of={day().metrics.practices} key="index">
                  {practice => <Label colors={props.colors} text={'下次 · ' + practice()} />}
                </Each>
                <Each of={day().metrics.notes} key="index">
                  {note => <View style={{ borderRadius: 9, padding: 12, backgroundColor: props.colors.surfaceSoft }}>
                    <Text style={{ fontSize: 15, color: props.colors.text, lineHeight: 23 }}>{note()}</Text>
                  </View>}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  )
}
