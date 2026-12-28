import { cleanup, computed, Scroll, signal, Text, View, windowSize, type JSX } from 'nsh'
import { Button } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette } from './palette'
import { Action, Badge, Label, read, ReplayFilter, surface, type Theme } from './DataControls'
import { taskKinds, taskStates } from './data-options'

type Row = { id: string, goal: string, state: string, date: string, skill: boolean, calls: string }
type Page = { rows: Row[], total: number, page: number, requested?: string }
type Requirement = { text: string, source: string }
type TaskFile = {
  id: string, name: string, index: number, revision: number, parent?: number | null,
  hash: string, type: string, size: string,
}
type Brief = {
  revision: number, goal: string, request?: Requirement, changes: Requirement[],
  conditions: { label: string, quote: string, source: string }[],
  versions: { revision: number, kind: string, source?: number }[],
}
type Detail = {
  files: TaskFile[],
  phase: string, delivery: string, child: boolean, stop: string, result: string, brief?: Brief,
  calls: { title: string, source: string, error: string }[], events: { title: string, body: string, date: string }[],
}

const phases: Record<string, string> = {
  queued: '排队中', executing: '执行中', waiting_input: '等待补充', waiting_children: '等待子任务',
  paused: '已暂停', cancelled: '已取消', finished: '已完成', failed: '已停止', unknown: '结果待核实',
}
const delivery: Record<string, string> = {
  none: '尚无待发送结果', pending: '等待整理回复', preparing: '整理回复中',
  sent: '已发送', failed: '回复失败', unknown: '送达待核实',
}
const changes: Record<string, string> = {
  create: '创建', amend: '补充要求', pause: '暂停', resume: '继续', cancel: '取消', delegate: '子任务', ancestor_control: '父任务变更',
}
const source = (row: Row) => row.skill ? '技能直派' : 'Agent 任务'
const label = (value: string) => taskStates.find(item => item.value === value)?.title || value

function Section(props: Theme & { title: string, children: JSX.Element }) {
  const expanded = signal(false)
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderColor: props.colors.border }}>
      <Button expanded={expanded()} accessibilityLabel={props.title} onPress={() => expanded.set(!expanded())}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }}>
        <Label colors={props.colors} strong text={props.title} />
        <Label colors={props.colors} text={expanded() ? '−' : '+'} />
      </Button>
      <If when={expanded()}>{props.children}</If>
    </View>
  )
}

function Description(props: Theme & { brief: Brief }) {
  return (
    <View role="group" accessibilityLabel="任务说明" style={{ padding: 14, borderRadius: 10, gap: 8, backgroundColor: props.colors.surfaceSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Label strong colors={props.colors} text="任务说明" />
        <Badge colors={props.colors} text={'v' + props.brief.revision} color={props.colors.primary} />
      </View>
      <Label colors={props.colors} text={props.brief.goal} />
      <Each of={props.brief.conditions}>
        {item => (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Label strong colors={props.colors} text={item().label} />
            <Label colors={props.colors} text={item().quote} />
            <Label muted colors={props.colors} text={item().source} />
          </View>
        )}
      </Each>
      <If when={props.brief.request}>
        {request => (
          <Section colors={props.colors} title="原始要求">
            <View style={{ gap: 4 }}>
              <Label colors={props.colors} text={request().text} />
              <Label muted colors={props.colors} text={request().source} />
            </View>
          </Section>
        )}
      </If>
      <If when={props.brief.changes.length}>
        <Section colors={props.colors} title={'补充要求（' + props.brief.changes.length + '）'}>
          <Each of={props.brief.changes}>
            {item => (
              <View style={{ gap: 4 }}>
                <Label colors={props.colors} text={item().text} />
                <Label muted colors={props.colors} text={item().source} />
              </View>
            )}
          </Each>
        </Section>
      </If>
      <If when={props.brief.versions.length}>
        <Section colors={props.colors} title="版本记录">
          <Each of={props.brief.versions}>
            {v => <Label colors={props.colors} text={'v' + v().revision + ' · ' + (changes[v().kind] || v().kind)
              + (v().source ? ' #' + v().source : '')} />}
          </Each>
        </Section>
      </If>
    </View>
  )
}

function canControl(row: Row, detail: Detail) {
  return !row.skill && row.state === 'running' && !detail.child && !!detail.phase
    && !['cancelled', 'finished', 'failed'].includes(detail.phase)
}

function TaskFiles(props: Theme & { files: TaskFile[], busy: boolean, useFile: (file: TaskFile) => void }) {
  return (
    <View role="group" accessibilityLabel="任务成果" style={{ gap: 10, padding: 12, borderRadius: 10, backgroundColor: props.colors.surfaceSoft }}>
      <Label strong colors={props.colors} text="任务成果" />
      <Each of={props.files}>
        {file => (
          <View style={{ borderTopWidth: 1, borderColor: props.colors.border, paddingTop: 10, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text numberOfLines={1} style={{ color: props.colors.text, fontSize: 13, fontWeight: '600' }}>{file().name}</Text>
                <Label colors={props.colors} muted text={'v' + file().revision + ' · ' + (file().id
                  ? file().type + ' · ' + file().size : '原附件尚未保存为副本')} />
              </View>
              <Action colors={props.colors} disabled={props.busy} label={file().id ? '下载' : '保存副本'}
                onPress={() => props.useFile(file())} />
            </View>
            <If when={file().id}>
              <Label colors={props.colors} muted text={'SHA-256 ' + file().hash.slice(0, 12) + '…'
                + (file().parent ? ' · 上一版 v' + file().parent : '')} />
            </If>
          </View>
        )}
      </Each>
      <Label colors={props.colors} muted text="副本保存在服务器上。每个版本合计最多 30 MiB，保存和下载均不会重新发送消息。" />
    </View>
  )
}

function Timeline(props: Theme & {
  row: Row, detail: Detail, busy: boolean, act: (action: string) => void, useFile: (file: TaskFile) => void,
}) {
  const resume = computed(() => ['paused', 'waiting_input'].includes(props.detail.phase))
  return (
    <View style={{ gap: 12 }}>
      <If when={props.detail.phase}>
        <View role="group" accessibilityLabel="执行状态与操作" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Badge colors={props.colors} text={source(props.row)} />
          <Badge colors={props.colors} text={phases[props.detail.phase] || props.detail.phase} />
          <If when={!props.row.skill && props.detail.delivery}>
            <Badge colors={props.colors} text={delivery[props.detail.delivery] || props.detail.delivery} />
          </If>
          <If when={canControl(props.row, props.detail)}>
            <Action colors={props.colors} disabled={props.busy} label={resume() ? '继续' : '暂停'}
              onPress={() => props.act(resume() ? 'resume' : 'pause')} />
            <Action colors={props.colors} disabled={props.busy} label="取消任务" onPress={() => props.act('cancel')} />
          </If>
        </View>
      </If>
      <If when={props.detail.stop}><Label colors={props.colors} text={props.detail.stop} /></If>
      <If when={props.detail.result}><Label colors={props.colors} text={props.detail.result} /></If>
      <If when={props.detail.files.length}>
        <TaskFiles colors={props.colors} files={props.detail.files} busy={props.busy} useFile={props.useFile} />
      </If>
      <If when={props.detail.brief}>{brief => <Description colors={props.colors} brief={brief()} />}</If>
      <If when={props.detail.calls.length}>
        <Section colors={props.colors} title={props.row.skill ? '技能执行回执' : '工具执行记录'}>
          <Each of={props.detail.calls}>
            {call => (
              <View style={{ gap: 3 }}>
                <Label colors={props.colors} text={call().title} />
                <If when={call().source}><Label muted colors={props.colors} text={call().source} /></If>
                <If when={call().error}><Label danger colors={props.colors} text={call().error} /></If>
              </View>
            )}
          </Each>
        </Section>
      </If>
      <If when={!props.detail.events.length}><Label muted colors={props.colors} text="暂无执行事件" /></If>
      <Each of={props.detail.events}>
        {event => (
          <View style={{ gap: 4, minWidth: 0 }}>
            <Label strong colors={props.colors} text={event().title} />
            <If when={event().body}><Label colors={props.colors} text={event().body} /></If>
            <Label muted colors={props.colors} text={event().date} />
          </View>
        )}
      </Each>
    </View>
  )
}

export function Tasks(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const stacked = computed(() => windowSize().width < 1080)
  const kind = signal('all'), filter = signal('')
  const list = signal<Page>({ total: 0, page: 1, rows: [] })
  const selected = signal<Row | null>(null), detail = signal<Detail | null>(null)
  const listError = signal(''), detailError = signal(''), controlling = signal(false)
  const ready = signal(false)
  const pages = computed(() => Math.ceil(list().total / 24))
  const numbers = computed(() => {
    const start = Math.max(1, Math.min(list().page - 2, pages() - 4))
    return Array.from({ length: Math.min(5, pages()) }, (_, i) => start + i)
  })
  let lists = 0, requests = 0, disposed = false
  cleanup(() => { ++lists; ++requests; disposed = true })

  async function open(row?: Row) {
    const token = ++requests
    detail.set(null)
    selected.set(row || null)
    detailError.set('')
    if (!row) return
    try {
      const result = await read<Detail>('data.task', { id: row.id }, '加载失败')
      if (token === requests) detail.set(result)
    } catch (e) {
      if (token === requests) detailError.set((e as Error).message)
    }
  }

  async function load(page = list().page, reset = false) {
    if (disposed) return
    const token = ++lists
    if (reset) open()
    listError.set('')
    try {
      const result = await read<Page>('data.tasks', { kind: kind(), state: filter(), page, initial: !ready() }, '执行记录加载失败')
      if (token !== lists) return
      list.set(result)
      ready.set(true)
      const wanted = selected()?.id || result.requested
      await open(result.rows.find(row => row.id === wanted) || result.rows[0])
    } catch (e) {
      if (token === lists) listError.set((e as Error).message)
    } finally {
      if (token === lists) ready.set(true)
    }
  }

  async function useFile(file: TaskFile) {
    const row = selected(), token = requests
    if (!row || row.skill || controlling()) return
    controlling.set(true)
    detailError.set('')
    try {
      if (file.id) {
        await read('data.downloadArtifact', { id: row.id, artifact: file.id }, '下载失败，请确认副本仍存在且校验通过')
      } else {
        await read('data.saveArtifact', { id: row.id, revision: file.revision, index: file.index }, '保存附件失败')
        if (requests === token) await open(row)
      }
    } catch (e) {
      if (requests === token) detailError.set((e as Error).message)
    } finally {
      if (!disposed) controlling.set(false)
    }
  }

  async function control(action: string) {
    const row = selected(), current = detail()
    if (!row || !current || !canControl(row, current) || controlling()) return
    controlling.set(true)
    detailError.set('')
    try {
      await read('data.control', { id: row.id, action }, '操作失败')
      await load()
    } catch (e) {
      if (!disposed && selected()?.id === row.id) detailError.set((e as Error).message)
    } finally {
      if (!disposed) controlling.set(false)
    }
  }

  load()
  return (
    <Panel page={props} title="任务回放" subtitle={list().total + ' 条执行记录'}
      actions={[{ label: '刷新', onPress: () => load() }]}>
      <View style={{ gap: 16 }}>
        <View role="group" accessibilityLabel="执行记录筛选" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <ReplayFilter label="执行类型" value={kind()} options={taskKinds} colors={colors()} disabled={false}
            onChange={value => { kind.set(value); load(1, true) }} />
          <ReplayFilter label="执行状态" value={filter()} options={taskStates} colors={colors()} disabled={false}
            clearable onChange={value => { filter.set(value); load(1, true) }} />
        </View>
        <If when={listError()}>
          <View role="alert" style={{ backgroundColor: colors().dangerSoft, padding: 10, borderRadius: 8,
            flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <Label danger colors={colors()} text={listError()} />
            <Action colors={colors()} label="重试" onPress={() => load()} />
          </View>
        </If>
        <View style={{ flexDirection: stacked() ? 'column' : 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ ...surface(colors()), minWidth: 0, width: stacked() ? '100%' : '49%' }}>
            <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontWeight: '600', fontSize: 15 }}>执行记录</Text>
            <If when={!ready()}><Label colors={colors()} muted text="加载中…" /></If>
            <If when={ready() && !list().rows.length}><Label colors={colors()} muted text="暂无执行记录" /></If>
            <Scroll style={{ maxHeight: Math.max(220, windowSize().height - 260) }}>
              <View role="group" accessibilityLabel="任务列表" style={{ gap: 6 }}>
                <Each of={list().rows} key={row => row.id}>
                  {row => (
                    <Button accessibilityLabel={row().goal} accessibilityState={{ pressed: row().id === selected()?.id }}
                      onPress={() => open(row())} hoverStyle={{ backgroundColor: colors().surfaceSoft }}
                      style={{ flexDirection: 'row', alignItems: 'center', padding: 10, gap: 10, borderRadius: 8, borderWidth: 1,
                        borderColor: row().id === selected()?.id ? colors().primary : colors().border,
                        backgroundColor: row().id === selected()?.id ? colors().primarySoft : colors().surface }}>
                      <Badge colors={colors()} text={label(row().state)}
                        color={row().state === 'failed' ? colors().danger : row().state === 'running' ? colors().ok : colors().secondary} />
                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <Text style={{ color: colors().text, fontSize: 14, fontWeight: '500', numberOfLines: 1 }}>{row().goal}</Text>
                        <Label muted colors={colors()} text={source(row()) + ' · ' + row().date} />
                      </View>
                      <If when={!row().skill}><Label muted colors={colors()} text={row().calls} /></If>
                    </Button>
                  )}
                </Each>
              </View>
            </Scroll>
            <If when={pages() > 1}>
              <View role="group" accessibilityLabel="执行记录分页" style={{ flexDirection: 'row', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                <Button accessibilityLabel="上一页" disabled={list().page <= 1} onPress={() => load(list().page - 1, true)}
                  style={{ padding: 8 }}><Label colors={colors()} text="‹" /></Button>
                <Each of={numbers()}>
                  {n => (
                    <Button accessibilityLabel={'第 ' + n() + ' 页'} accessibilityState={{ pressed: list().page === n() }}
                      onPress={() => load(n(), true)} style={{ borderRadius: 7, padding: 8,
                        backgroundColor: list().page === n() ? colors().primarySoft : colors().surface }}>
                      <Label colors={colors()} text={String(n())} />
                    </Button>
                  )}
                </Each>
                <Button accessibilityLabel="下一页" disabled={list().page >= pages()} onPress={() => load(list().page + 1, true)}
                  style={{ padding: 8 }}><Label colors={colors()} text="›" /></Button>
              </View>
            </If>
          </View>
          <View style={{ ...surface(colors()), minWidth: 0, width: stacked() ? '100%' : '49%' }}>
            <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontWeight: '600', fontSize: 15 }}>
              {detail()?.brief?.goal || selected()?.goal || '执行时间轴'}
            </Text>
            <If when={!selected()}><Label muted colors={colors()} text="选择左侧任务查看执行流水" /></If>
            <If when={selected()}>
              {row => (
                <View style={{ gap: 12 }}>
                  <Label muted colors={colors()} text={row().id} />
                  <If when={detailError()}>
                    <Text role="alert" style={{ fontSize: 13, color: colors().danger }}>{detailError()}</Text>
                  </If>
                  <If when={detail()}>
                    {data => <Timeline colors={colors()} row={row()} detail={data()} busy={controlling()} act={control} useFile={useFile} />}
                  </If>
                </View>
              )}
            </If>
          </View>
        </View>
      </View>
    </Panel>
  )
}
