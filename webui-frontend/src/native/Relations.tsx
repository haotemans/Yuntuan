import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize, type NativeComponentRef } from 'nsh'
import { Popover } from 'nsh/base'
import { platformTitle } from '../platforms'
import { palette } from './palette'
import { channelTabs } from './channelTabs'
import { Panel, type PageProps } from './Panel'
import { Action, Field } from './ProfileFields'
import { Label, surface, type Theme } from './DataControls'

type Node = { id: string, name: string }
type Person = Node & {
  identity: string, first: string, last: string, avatar: { name: string, url: string, fallback: string },
  related: (Node & { out: boolean, trust: number, familiar: number })[]
}
type Details = {
  profile: { content: string, quote: string, source: string }[]
  images: { summary: string, text?: string, uncertainty?: string, source: string }[]
  evidence: { peers: string, quote: string }[]
}
type Status = { nodes: number, edges: number, error: string }
type Matches = { items: Node[], page: number, more: boolean }
const Canvas = nativeComponent<{ route: string, theme: { dark: boolean, preset?: string } },
  { pick: { person: Person | null }, matches: Matches, status: Status }>('yuntuan.RelationsGraph',
    { props: ['route', 'theme'], events: ['pick', 'matches', 'status'] })
const Avatar = nativeComponent<{ person: Person['avatar'] }>('yuntuan.PersonAvatar', { props: ['person'] })
const inline = { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' } as const
const metric = (n: number) => Number.isFinite(n) ? n.toFixed(2) : '—'

function Evidence(props: Theme & { detail: Details }) {
  return (
    <View style={{ gap: 8 }}>
      <Label strong colors={props.colors} text="人物画像 · 本人原话" />
      <Each of={props.detail.profile} key="index">
        {f => (
          <View style={{ padding: 10, gap: 4, backgroundColor: props.colors.surfaceSoft, borderRadius: 8 }}>
            <Label colors={props.colors} text={f().content} />
            <Label colors={props.colors} muted text={f().quote} />
            <Label colors={props.colors} muted text={f().source} />
          </View>
        )}
      </Each>
      <If when={!props.detail.profile.length}><Label muted colors={props.colors} text="暂无本人确认的稳定资料" /></If>
      <Label strong colors={props.colors} text="图片语境 · 分享线索" />
      <Each of={props.detail.images} key="index">
        {i => (
          <View style={{ padding: 10, gap: 4, backgroundColor: props.colors.surfaceSoft, borderRadius: 8 }}>
            <Label colors={props.colors} text={i().summary} />
            <If when={i().text}><Label colors={props.colors} muted text={'图中文字：' + i().text} /></If>
            <If when={i().uncertainty}><Label colors={props.colors} muted text={'不确定性：' + i().uncertainty} /></If>
            <Label colors={props.colors} muted text={i().source} />
          </View>
        )}
      </Each>
      <If when={!props.detail.images.length}><Label muted colors={props.colors} text="暂无图片线索" /></If>
      <Label strong colors={props.colors} text="关系依据" />
      <Each of={props.detail.evidence} key="index">
        {e => (
          <View style={{ gap: 4 }}>
            <Label colors={props.colors} text={e().peers} />
            <Label colors={props.colors} muted text={e().quote} />
          </View>
        )}
      </Each>
      <If when={!props.detail.evidence.length}><Label muted colors={props.colors} text="暂无互动依据" /></If>
    </View>
  )
}

export function Relations(props: PageProps) {
  const platform = props.url.split('?')[0].split('/')[2]
  const colors = computed(() => palette(props.dark, props.preset))
  const theme = computed(() => ({ dark: props.dark, preset: props.preset }))
  const height = computed(() => Math.max(500, windowSize().height - 165))
  const loading = signal(true), status = signal<Status>({ nodes: 0, edges: 0, error: '' })
  const open = signal(false), query = signal(''), results = signal<Matches>({ items: [], page: 0, more: false })
  const selected = signal<Person | null>(null), details = signal<Details | null>(null), error = signal('')
  let canvas: NativeComponentRef | undefined, generation = 0
  cleanup(() => { generation++ })
  function search(text: string, page = 0) {
    query.set(text)
    canvas?.command('search', JSON.stringify({ text, page }))
  }
  function choose(id: string) {
    open.set(false)
    canvas?.command('choose', id)
  }
  async function pick(person: Person | null) {
    const seq = ++generation
    selected.set(person)
    details.set(null)
    error.set('')
    if (!person) return
    try {
      const data = await host.call('relations.person', { platform, id: person.id }) as Details & { error?: boolean }
      if (data.error) throw Error()
      if (seq === generation) details.set(data)
    } catch { if (seq === generation) error.set('人物资料读取失败，请重新选择节点重试') }
  }
  return (
    <Panel page={props} title={'关系图谱 · ' + platformTitle(platform)} subtitle={status().nodes + ' 节点 · ' + status().edges + ' 关系'}
      back={{ label: '返回平台列表', onPress: () => host.post('app.navigate', { url: '/relations' }) }}
      tabs={channelTabs(platform, 'relations')} tabsPosition="top" tabLabel="渠道视图切换"
      actions={[{ label: '重置视图', disabled: loading() || !status().nodes, onPress: () => canvas?.command('fit', null) }]}>
      <View style={inline}>
        <Popover open={open()} placement="bottom" align="start" popupStyle={{ ...surface(colors()), width: Math.min(310, windowSize().width - 40) }}
          onOpenChange={e => { if (e.open && (loading() || status().error)) return; open.set(e.open); search('') }}
          trigger={<View role="combobox" accessibilityLabel="定位人物节点" accessibilityState={{ expanded: open(), disabled: loading() || !!status().error }}
            style={{ width: 200, borderWidth: 1, borderColor: colors().border, padding: 8, borderRadius: 8 }}>
            <Label colors={colors()} text={(selected()?.name || '定位人物节点') + '  ⌄'} />
          </View>}>
          <Field colors={colors()} name="搜索人物" placeholder="输入昵称" value={query()} onChange={v => search(v)} disabled={false} />
          <Scroll style={{ maxHeight: windowSize().height * .4 }}>
            <Each of={results().items} key={item => item.id}>
              {item => (
                <View role="option" accessibilityLabel={item().name} accessibilityState={{ selected: selected()?.id === item().id }}
                  style={{ padding: 8 }} hoverStyle={{ backgroundColor: colors().primarySoft }} onPress={() => choose(item().id)}>
                  <Label colors={colors()} text={item().name} />
                </View>
              )}
            </Each>
            <If when={!results().items.length}><Label colors={colors()} text="没有匹配的人物" /></If>
          </Scroll>
          <View style={inline}>
            <If when={results().page > 0}><Action colors={colors()} label="上一页" onPress={() => search(query(), results().page - 1)} /></If>
            <If when={results().more}><Action colors={colors()} label="下一页" onPress={() => search(query(), results().page + 1)} /></If>
            <If when={selected()}><Action colors={colors()} label="清除选择" onPress={() => choose('')} /></If>
          </View>
        </Popover>
      </View>
      <View style={{ height: height(), backgroundColor: colors().surface, borderRadius: 12, overflow: 'hidden' }}>
        <Canvas ref={node => { canvas = node }} route={props.url} theme={theme()} onPick={e => pick(e.person)} onMatches={e => results.set(e)}
          onStatus={e => { status.set(e); loading.set(false) }} style={{ width: '100%', height: height() }} />
        <If when={loading() || !status().nodes}>
          <View style={{ position: 'absolute', left: 16, right: 16, top: height() / 2 - 24, alignItems: 'center', gap: 10 }}>
            <If when={status().error} else={<Text role="status" style={{ color: colors().muted }}>{loading() ? '正在加载关系图谱…' : '暂无关系图谱数据'}</Text>}>
              <Text role="alert" style={{ color: colors().danger }}>{status().error}</Text>
              <Action colors={colors()} label="重新加载" onPress={() => { loading.set(true); status.set({nodes: 0, edges: 0, error: ''}); canvas?.command('reload', null) }} />
            </If>
          </View>
        </If>
        <If when={selected()}>
          {person => (
            <View role="region" accessibilityLabel="人物详情" style={{ ...surface(colors()), position: 'absolute', right: 16, top: 16,
              maxHeight: height() - 32, width: 320, maxWidth: '90%' }}>
              <View style={inline}>
                <Avatar person={person().avatar} style={{ width: 44, height: 44, borderRadius: 22 }} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text role="header" accessibilityLevel={2} style={{ fontSize: 16, color: colors().text }}>{person().name}</Text>
                  <Label colors={colors()} muted text={person().identity} />
                </View>
                <Action colors={colors()} label="×" name="关闭详情" onPress={() => choose('')} />
              </View>
              <Scroll style={{ maxHeight: height() - 148 }}>
                <View style={{ gap: 10 }}>
                  <Label colors={colors()} muted text={'首次记录  ' + person().first} />
                  <Label colors={colors()} muted text={'最近活跃  ' + person().last} />
                  <Label colors={colors()} muted text={'关联边数  ' + person().related.length + ' 条'} />
                  <If when={details()} else={<Text role={error() ? 'alert' : 'status'} style={{ color: colors().secondary, fontSize: 13 }}>{error() || '正在读取人物资料…'}</Text>}>
                    {detail => <Evidence colors={colors()} detail={detail()} />}
                  </If>
                  <Label strong colors={colors()} text="关系明细 · 互动指标" />
                  <If when={!person().related.length}><Label muted colors={colors()} text="暂无与其他节点的关系记录" /></If>
                  <Each of={person().related} key="index">
                    {edge => (
                      <View role="button" onPress={() => choose(edge().id)} style={{ gap: 4, padding: 8, borderRadius: 8, backgroundColor: colors().surfaceSoft }}>
                        <Label colors={colors()} text={(edge().out ? '→ ' : '← ') + edge().name} />
                        <Label colors={colors()} muted text={'信任 ' + metric(edge().trust) + '  熟悉 ' + metric(edge().familiar)} />
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
            </View>
          )}
        </If>
      </View>
    </Panel>
  )
}
