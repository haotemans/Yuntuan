import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { Button, Input, Link } from 'nsh/base'
import { platformTitle, STATUS_LABELS } from '../platforms'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'

type Theme = { colors: PaletteTokens }
type BookProps = Theme & { padding: number, stacked: boolean }
type Counts = { succeeded: number, failed: number, pending: number, unknown: number }
type Delay = { count: number, median_secs: number, p90_secs: number } | null
type Recovery = { recovered: number, failed: number }
type Channel = {
  id: string, state: string, declared: string[] | null, incoming: number, replies: number,
  turns: number, response: { addressed: Delay, other: Delay },
  calls: Counts, deliveries: Counts
}
type Capability = {
  category: 'core' | 'channel', name: string, kind: 'tool' | 'skill',
  requires: string[], enabled: boolean, scoped: boolean
}
type Ledger = {
  days: number, updated: string,
  self: {
    calls: Counts, memories: number, pending_memories: number, models: number, timed: number,
    images: number, reviews: number, files: number, failed_images: number, failed_reviews: number,
    truncation: Recovery, chat_truncation: Recovery,
    usage: { decision: number, chat: number, agent: number, other: number }, tokensLabel: string,
  },
  configured: { decision: boolean, chat: boolean, agent: boolean, sandbox: boolean },
  channels: Channel[], inventory: Capability[], unclassified: Counts,
  handoffs: { task_id: string, revision: number, channel: string, date: string, delivery: string, files: number, url: string }[]
}

const protocols: Record<string, string> = {
  image: '发送图片', video: '发送视频', video_caption: '视频说明', recall_source: '撤回来源消息',
  forward: '合并转发', indexed_quotes: '按序引用', direct_mention: '直接提及', mention_source: '提及原作者',
  group_moderation: '群管理', social_feed: '空间动态', local_transcript: '本地会话记录',
}
const receipts: Record<string, string> = {
  succeeded: '已有回执', failed: '发送失败', pending: '等待回执', unknown: '送达未知', none: '未请求发送',
}
const periods = [{ days: 1, text: '近 24 小时' }, { days: 7, text: '近 7 天' }, { days: 30, text: '近 30 天' }]

function title(id: string) {
  return platformTitle(id) || (id === 'web_chat' ? '网页聊天' : id === 'unassigned' ? '未归属渠道' : id)
}
function count(c: Counts) { return c.succeeded + c.failed + c.pending + c.unknown }
function box(p: PaletteTokens, padding: number) {
  return { padding, gap: 16, borderWidth: 1, borderRadius: 22, minWidth: 0, backgroundColor: p.surface, borderColor: p.border }
}
function Jump(props: Theme & { url: string, label: string }) {
  return (
    <Link href={props.url} openWith="app" accessibilityLabel={props.label} onOpen={() => host.post('app.navigate', { url: props.url })}
      style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 20, borderColor: props.colors.border,
        borderWidth: 1, backgroundColor: props.colors.surface }} hoverStyle={{ backgroundColor: props.colors.primarySoft }}>
      <Text style={{ fontSize: 13, color: props.colors.primary }}>{props.label + '  ↗'}</Text>
    </Link>
  )
}
function Heading(props: Theme & { label: string, url: string, action: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <Text role="header" accessibilityLevel={2} style={{ fontSize: 20, fontWeight: '600', color: props.colors.text }}>{props.label}</Text>
      <Jump url={props.url} label={props.action} colors={props.colors} />
    </View>
  )
}
function Figures(props: Theme & { rows: { label: string, value: number }[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
      <Each of={props.rows} key={item => item.label}>
        {item => (
          <View role="group" accessibilityLabel={item().label} style={{ flexGrow: 1, flexBasis: 92, gap: 6 }}>
            <Text style={{ fontSize: 13, color: props.colors.secondary }}>{item().label}</Text>
            <Text style={{ fontSize: 27, fontWeight: '600', color: props.colors.text }}>{String(item().value)}</Text>
          </View>
        )}
      </Each>
    </View>
  )
}
function Outcomes(props: Theme & { label: string, calls: Counts, delivery?: boolean }) {
  const rows = computed(() => [
    { label: props.delivery ? '有回执' : '成功', n: props.calls.succeeded, color: props.colors.ok },
    { label: '失败', n: props.calls.failed, color: props.colors.danger },
    { label: '进行中', n: props.calls.pending, color: props.colors.primary },
    { label: '未知', n: props.calls.unknown, color: props.colors.secondary },
  ])
  return (
    <View role="group" accessibilityLabel={props.label} style={{ gap: 8, paddingTop: 13, borderTopWidth: 1, borderTopColor: props.colors.border }}>
      <Text style={{ fontSize: 14, fontWeight: '600', color: props.colors.text }}>{props.label + '  ·  ' + count(props.calls)}</Text>
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <Each of={rows()} key={item => item.label}>
          {item => <Text style={{ color: item().n ? item().color : props.colors.muted, fontSize: 13 }}>{item().label + ' ' + item().n}</Text>}
        </Each>
      </View>
    </View>
  )
}
function Choice(props: Theme & { label: string, active: boolean, pick: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.label} accessibilityState={{ pressed: props.active }} onPress={props.pick}
      style={{ paddingHorizontal: 13, paddingVertical: 9, borderRadius: 22,
        backgroundColor: props.active ? props.colors.primarySoft : props.colors.surfaceSoft }}>
      <Text style={{ fontSize: 13, color: props.active ? props.colors.primary : props.colors.secondary,
        fontWeight: props.active ? '600' : '400' }}>{props.label}</Text>
    </View>
  )
}

function RecoveryLine(props: Theme & { label: string, data: Recovery }) {
  return (
    <If when={props.data.recovered + props.data.failed > 0}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: props.data.failed ? props.colors.danger : props.colors.ok }}>
        {props.label + '  ·  已恢复 ' + props.data.recovered + ' 次  ·  未恢复 ' + props.data.failed + ' 次'}
      </Text>
    </If>
  )
}

function ModelUsage(props: Theme & { data: Ledger['self'] }) {
  const expanded = signal(false)
  const usage = computed(() => props.data.usage)
  return (
    <View style={{ gap: 12 }}>
      <View role="button" accessibilityLabel="模型用量明细" accessibilityState={{ expanded: expanded() }}
        onPress={() => expanded.set(!expanded())}
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingVertical: 9,
          justifyContent: 'space-between', borderTopColor: props.colors.border, borderTopWidth: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: props.colors.text }}>
          {'Token 用量  ·  ' + props.data.tokensLabel}
        </Text>
        <Text style={{ fontSize: 13, color: props.colors.primary }}>{expanded() ? '收起明细  ▴' : '用量明细  ▾'}</Text>
      </View>
      <If when={expanded()}>
        <View role="group" accessibilityLabel="模型调用分布" style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <Each of={[
              { label: '决策', n: usage().decision }, { label: '聊天与识图', n: usage().chat },
              { label: '任务', n: usage().agent }, { label: '其他', n: usage().other },
            ]} key={item => item.label}>
              {item => <Text style={{ fontSize: 13, color: props.colors.secondary }}>{item().label + ' ' + item().n + ' 次'}</Text>}
            </Each>
          </View>
          <Text style={{ fontSize: 12, lineHeight: 19, color: props.colors.muted }}>
            {'按模型返回的用量记录统计，含群聊定时判断。' + props.data.timed + ' 条会话耗时记录单独统计。'}
          </Text>
          <RecoveryLine label="决策截断" data={props.data.truncation} colors={props.colors} />
          <RecoveryLine label="正文截断" data={props.data.chat_truncation} colors={props.colors} />
          <If when={props.data.chat_truncation.recovered + props.data.chat_truncation.failed > 0}>
            <Text style={{ fontSize: 12, lineHeight: 19, color: props.colors.muted }}>正文恢复表示重新生成了有效短答，送达情况另查渠道回执。</Text>
          </If>
        </View>
      </If>
    </View>
  )
}

function ReplyTime(props: Theme & { channel: Channel }) {
  const rows = computed(() => [
    { label: '私聊与 @', stats: props.channel.response.addressed },
    { label: '其他群聊', stats: props.channel.response.other },
  ])
  return (
    <View role="group" accessibilityLabel="首条回复耗时" style={{ gap: 9, paddingTop: 13, borderTopWidth: 1, borderTopColor: props.colors.border }}>
      <Text style={{ fontSize: 14, fontWeight: '600', color: props.colors.text }}>首条回复耗时</Text>
      <Each of={rows()} key={item => item.label}>
        {item => (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 }}>
            <Text style={{ fontSize: 13, minWidth: 76, color: props.colors.secondary }}>{item().label}</Text>
            <If when={item().stats} else={<Text style={{ fontSize: 13, color: props.colors.muted }}>暂无样本</Text>}>
              {stats => (
                <Text style={{ fontSize: 13, lineHeight: 20, color: props.colors.primary }}>
                  {'中位 ' + duration(stats().median_secs) + '  ·  P90 ' + duration(stats().p90_secs) + '  ·  ' + stats().count + ' 轮'}
                </Text>
              )}
            </If>
          </View>
        )}
      </Each>
    </View>
  )
}

function duration(seconds: number) { return seconds < 1 ? '不到 1 秒' : seconds + ' 秒' }

function OwnBook(props: BookProps & { data: Ledger }) {
  const core = computed(() => props.data.self)
  const settings = computed(() => [
    { text: '决策', configured: props.data.configured.decision }, { text: '聊天', configured: props.data.configured.chat },
    { text: '任务', configured: props.data.configured.agent }, { text: '沙箱', configured: props.data.configured.sandbox },
  ])
  return (
    <View role="region" accessibilityLabel="云团自己的账" style={{ ...box(props.colors, props.padding), flex: props.stacked ? undefined : 1 }}>
      <Heading label="云团自己的账" action="云团记忆" url="/memories/self" colors={props.colors} />
      <Text style={{ fontSize: 13, lineHeight: 20, color: props.colors.secondary }}>汇总所有渠道，记忆显示当前数量。</Text>
      <Figures colors={props.colors} rows={[
        { label: '模型调用', value: core().models }, { label: '启用记忆', value: core().memories },
        { label: '待确认记忆', value: core().pending_memories },
      ]} />
      <Figures colors={props.colors} rows={[
        { label: '已识别原图', value: core().images }, { label: '复看记录', value: core().reviews },
        { label: '文件成果', value: core().files },
      ]} />
      <If when={core().failed_images + core().failed_reviews > 0}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Text style={{ fontSize: 13, color: props.colors.danger }}>
            {'识图失败 ' + core().failed_images + ' 张  ·  复看失败记录 ' + core().failed_reviews + ' 条'}
          </Text>
          <Jump url="/trace" label="查看追踪" colors={props.colors} />
        </View>
      </If>
      <ModelUsage colors={props.colors} data={core()} />
      <Outcomes colors={props.colors} label="自身工具和技能" calls={core().calls} />
      <View style={{ flexDirection: 'row', gap: 9, flexWrap: 'wrap' }}>
        <Each of={settings()} key={item => item.text}>
          {item => <Text style={{ fontSize: 12, color: item().configured ? props.colors.ok : props.colors.muted,
            backgroundColor: props.colors.surfaceSoft, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 14 }}>
            {item().text + (item().configured ? ' 已配置' : ' 未配置')}
          </Text>}
        </Each>
      </View>
      <Text style={{ fontSize: 12, color: props.colors.muted }}>已配置不代表调用成功。文件送达以渠道回执为准。</Text>
    </View>
  )
}

function ChannelBook(props: BookProps & { channels: Channel[], channel?: Channel, pick: (id: string) => void }) {
  return (
    <View role="region" accessibilityLabel="渠道账" style={{ ...box(props.colors, props.padding), flex: props.stacked ? undefined : 1 }}>
      <Heading label="渠道账" action="平台接入" url="/platform" colors={props.colors} />
      <View role="group" accessibilityLabel="选择渠道" style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Each of={props.channels} key={item => item.id}>
          {item => <Choice label={title(item().id)} colors={props.colors} active={item().id === props.channel?.id} pick={() => props.pick(item().id)} />}
        </Each>
      </View>
      <If when={props.channel} else={<Text style={{ fontSize: 14, color: props.colors.muted }}>暂无渠道记录</Text>}>
        {channel => (
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: channel().state === 'online' ? props.colors.ok : props.colors.secondary }}>
                {STATUS_LABELS[channel().state] || '状态未知'}
              </Text>
              <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 19, color: props.colors.secondary }}>
                {channel().declared === null ? '协议声明未知' : channel().declared?.length
                  ? channel().declared?.map(id => protocols[id] || id).join(' · ') : '无附加协议能力'}
              </Text>
            </View>
            <Figures colors={props.colors} rows={[
              { label: '收到消息', value: channel().incoming }, { label: '回应轮次', value: channel().turns },
              { label: '回复消息', value: channel().replies },
            ]} />
            <ReplyTime channel={channel()} colors={props.colors} />
            <Outcomes colors={props.colors} label="渠道工具和技能" calls={channel().calls} />
            <Outcomes colors={props.colors} label="任务交付" calls={channel().deliveries} delivery />
            <Text style={{ fontSize: 12, color: props.colors.muted }}>
              {'同一条来信分段回复只算一轮。' + (channel().id === 'web_chat' ? '网页纯文本以写入会话为回执。' : '任务交付另查发送回执。')}
            </Text>
          </View>
        )}
      </If>
    </View>
  )
}

function requirements(item: Capability, channel?: Channel) {
  if (!item.requires.length) return '无额外协议要求'
  const names = item.requires.map(id => protocols[id] || id).join('、')
  if (!channel?.declared) return '要求' + names + ' · 协议未知'
  const missing = item.requires.filter(id => !channel.declared?.includes(id))
  return missing.length ? '协议缺少 ' + missing.map(id => protocols[id] || id).join('、') : '协议支持 ' + names
}

function Inventory(props: Theme & { items: Capability[], channel?: Channel, padding: number }) {
  const section = signal('core'), page = signal(0), search = signal('')
  const filtered = computed(() => props.items.filter(item => item.category === section()
    && (item.name + ' ' + item.requires.map(id => protocols[id] || id).join(' ')).toLowerCase().includes(search().trim().toLowerCase())))
  const last = computed(() => Math.max(0, Math.ceil(filtered().length / 8) - 1))
  const current = computed(() => Math.min(page(), last()))
  const rows = computed(() => filtered().slice(current() * 8, current() * 8 + 8))
  function pick(value: string) { section.set(value); page.set(0) }
  return (
    <View role="region" accessibilityLabel="能力清单" style={box(props.colors, props.padding)}>
      <Heading colors={props.colors} label="能力清单" url="/plugins" action="插件管理" />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Choice label="云团自身" active={section() === 'core'} colors={props.colors} pick={() => pick('core')} />
        <Choice label="渠道专属" active={section() === 'channel'} colors={props.colors} pick={() => pick('channel')} />
        <Input accessibilityLabel="查找能力" placeholder="按名称或协议查找" value={search()}
          onChange={({ value }) => { search.set(value); page.set(0) }} style={{ flexBasis: 200, flexGrow: 1, maxWidth: 350,
            height: 36, minWidth: 0, borderWidth: 1, borderColor: props.colors.border, borderRadius: 18, paddingHorizontal: 13,
            fontSize: 14, color: props.colors.text, backgroundColor: props.colors.surface, placeholderColor: props.colors.muted }} />
      </View>
      <Text style={{ color: props.colors.secondary, fontSize: 13, lineHeight: 20 }}>
        {(props.channel ? '对照' + title(props.channel.id) + '的协议声明。' : '') + '只列当前注册项，开关与协议匹配不代表已授权。'}
      </Text>
      <If when={!filtered().length}>
        <Text style={{ fontSize: 14, color: props.colors.muted }}>{search().trim() ? '没有匹配的能力' : '暂无这类注册项'}</Text>
      </If>
      <Each of={rows()} key={item => item.kind + ':' + item.name}>
        {item => (
          <View role="group" accessibilityLabel={item().name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8,
            borderTopColor: props.colors.border, borderTopWidth: 1, paddingTop: 12, flexWrap: 'wrap' }}>
            <Text style={{ color: props.colors.muted, fontSize: 12 }}>{item().kind === 'tool' ? '工具' : '技能'}</Text>
            <Text style={{ flexBasis: 166, flexGrow: 1, minWidth: 0, fontSize: 14, fontWeight: '600', color: props.colors.text }}>{item().name}</Text>
            <Text style={{ flexBasis: 160, flexGrow: 1, minWidth: 0, fontSize: 13, color: props.colors.secondary }}>{requirements(item(), props.channel)}</Text>
            <Text style={{ fontSize: 12, color: item().enabled ? props.colors.primary : props.colors.muted }}>
              {!item().enabled ? '开关关闭' : item().scoped ? '限制会话' : '开关开启'}
            </Text>
          </View>
        )}
      </Each>
      <If when={last() > 0}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
          <Button onPress={() => page.set(current() - 1)} disabled={current() === 0} style={{ padding: 9 }}>
            <Text style={{ fontSize: 13, color: current() === 0 ? props.colors.muted : props.colors.primary }}>上一页</Text>
          </Button>
          <Text style={{ fontSize: 13, color: props.colors.text }}>{(current() + 1) + ' / ' + (last() + 1)}</Text>
          <Button onPress={() => page.set(current() + 1)} disabled={current() === last()} style={{ padding: 9 }}>
            <Text style={{ fontSize: 13, color: current() === last() ? props.colors.muted : props.colors.primary }}>下一页</Text>
          </Button>
        </View>
      </If>
    </View>
  )
}

function Handoffs(props: Theme & { data: Ledger, padding: number }) {
  return (
    <View role="region" accessibilityLabel="成果与交付" style={box(props.colors, props.padding)}>
      <Heading label="成果与交付" url="/tasks" action="任务回放" colors={props.colors} />
      <Text style={{ fontSize: 13, lineHeight: 20, color: props.colors.secondary }}>全部渠道最近 12 条。按任务版本核对已保存的文件和发送回执。</Text>
      <If when={!props.data.handoffs.length}>
        <Text style={{ fontSize: 14, color: props.colors.muted }}>这段时间没有新增成果或交付记录</Text>
      </If>
      <Each of={props.data.handoffs} key={row => row.task_id + ':' + row.revision}>
        {row => (
          <Link href={row().url} openWith="app" onOpen={() => host.post('app.navigate', { url: row().url })}
            accessibilityLabel={'查看任务 ' + row().task_id + ' 版本 ' + row().revision}
            style={{ gap: 7, paddingTop: 12, borderTopWidth: 1, borderTopColor: props.colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: props.colors.primary }}>{row().task_id + '  ↗'}</Text>
              <Text style={{ fontSize: 12, color: props.colors.muted }}>{'版本 ' + row().revision + '  ·  ' + row().date}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Text style={{ fontSize: 13, color: props.colors.secondary }}>{title(row().channel) + '  ·  文件 ' + row().files}</Text>
              <Text style={{ fontSize: 13, color: row().delivery === 'succeeded' ? props.colors.ok
                : row().delivery === 'failed' ? props.colors.danger : props.colors.secondary }}>{receipts[row().delivery] || '送达未知'}</Text>
            </View>
          </Link>
        )}
      </Each>
    </View>
  )
}

export function CapabilityLedger(props: PageProps) {
  const colors = computed(() => palette(props.dark))
  const data = signal<Ledger | null>(null), selected = signal(''), days = signal(7), busy = signal(false), error = signal('')
  const width = computed(() => windowSize().width - (windowSize().width < 900 ? 0 : props.collapsed ? 64 : 276))
  const padding = computed(() => width() < 600 ? 16 : 22)
  // Equal widths on desktop. In a column each book must fit its own wrapped text.
  const stacked = computed(() => width() < 928)
  const channel = computed(() => {
    const channels = data()?.channels || []
    return channels.find(row => row.id === selected()) || channels.find(row => row.state === 'online') || channels[0]
  })
  let generation = 0
  cleanup(() => { generation++ })

  async function refresh(period: number) {
    const request = ++generation
    if (data()?.days !== period) data.set(null)
    days.set(period)
    busy.set(true)
    error.set('')
    try {
      const result = await host.call('data.ledger', { days: period }) as Ledger & { error?: boolean }
      if (request !== generation) return
      if (!result || result.error || result.days !== period) throw Error()
      data.set(result)
    } catch {
      if (request === generation) error.set(data() ? '刷新失败，保留上次数据。' : '能力账本暂时无法加载，请重新刷新。')
    } finally {
      if (request === generation) busy.set(false)
    }
  }
  refresh(7)

  return (
    <Panel page={props} title="能力账本" alert={error()} notice={busy() ? '正在读取…' : data() ? '更新于 ' + data()?.updated : ''}
      actions={[{ label: '刷新', onPress: () => refresh(days()), disabled: busy() }]}
      tabsRole="group" tabLabel="统计周期" tabs={periods.map(item => ({
        label: item.text, selected: item.days === days(), onPress: () => refresh(item.days),
      }))}>
      <If when={data()}>
        {value => (
          <View style={{ gap: 16 }}>
            <View style={{ flexDirection: stacked() ? 'column' : 'row', gap: 16 }}>
              <OwnBook colors={colors()} data={value()} padding={padding()} stacked={stacked()} />
              <ChannelBook colors={colors()} channels={value().channels} channel={channel()} padding={padding()} stacked={stacked()} pick={id => selected.set(id)} />
            </View>
            <If when={count(value().unclassified) > 0}>
              <Text style={{ fontSize: 13, color: colors().secondary }}>{'另有 ' + count(value().unclassified) + ' 次调用缺少归属证据，未计入任何一本账。'}</Text>
            </If>
            <View style={{ flexDirection: width() < 1060 ? 'column' : 'row', gap: 16 }}>
              <View style={{ flex: width() < 1060 ? undefined : 1.45, minWidth: 0 }}>
                <Inventory items={value().inventory} channel={channel()} colors={colors()} padding={padding()} />
              </View>
              <View style={{ flex: width() < 1060 ? undefined : 1, minWidth: 0 }}>
                <Handoffs data={value()} colors={colors()} padding={padding()} />
              </View>
            </View>
          </View>
        )}
      </If>
    </Panel>
  )
}
