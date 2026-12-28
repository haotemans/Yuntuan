import { cleanup, computed, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Badge, Label, read, ReplayFilter, surface, type Theme } from './DataControls'
import { Action, Entry } from './OpsControls'

const Calendar = nativeComponent<{ value: string, label: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value', 'label'], events: ['change'] })
const states = [
  { value: 'finished', title: '已完成' }, { value: 'cancelled', title: '已取消' },
  { value: 'failed', title: '失败' }, { value: 'unknown', title: '结果待核实' },
]
const label = (state: string) => states.find(s => s.value === state)?.title || state
const receiptState: Record<string, string> = {
  ready: '待投递', sent: '已发送', failed: '发送失败', unknown: '结果待核实',
  sending: '发送中', cancelled: '已取消', stale: '版本已失效',
}
const fileState: Record<string, string> = { ready: '已写入', pending: '等待写入', blocked: '文件待核查' }
const sources: Record<string, string> = { administrator: '管理员说明', task_result: '任务结果' }

export type Receipt = { revision: number, status: string, channel: string, message: string, date: string, attempted: boolean }
export type Snapshot = {
  version: number, revision: number, state: string, date: string, file_state: string, sha256: string,
}
type Doc = {
  initial: string, goal: string, scope: { actor: string, chat_id: string, chat_type: string | null, channel: string, channel_label: string },
  requirements: { text: string, message_id?: number }[], files: { name: string, sha256: string, revision: number }[],
  summary: string, source: string, stop: string, tools: number, budget: { used_calls: number | null, max_calls: number },
  receipts: Receipt[],
}
type Hit = Snapshot & {
  task_id: string, goal: string, actor: string, chat_id: string, summary: string, files: number, finishedDate: string,
}
type Results = { archives: Hit[], page: number, total: number, has_more: boolean }

export function Deliveries(props: Theme & { items: Receipt[] }) {
  return (
    <View role="group" accessibilityLabel="交付回执" style={{ gap: 6 }}>
      <Label colors={props.colors} strong text="交付回执" />
      <If when={!props.items.length}><Label colors={props.colors} muted text="没有渠道投递记录" /></If>
      <Each of={props.items}>
        {r => (
          <View style={{ gap: 3 }}>
            <Label colors={props.colors} text={'v' + r().revision + ' · ' + (r().channel ? r().channel + ' · ' : '') + (receiptState[r().status] || r().status)
              + (r().message ? ' · 消息 #' + r().message : '')} />
            <Label colors={props.colors} muted text={(r().attempted ? '尝试时间 ' : '状态更新 ') + r().date} />
          </View>
        )}
      </Each>
    </View>
  )
}

function Document(props: Theme & { doc: Doc }) {
  return (
    <View role="group" accessibilityLabel="归档内容" style={{ padding: 12, borderRadius: 9, gap: 8, backgroundColor: props.colors.surfaceSoft }}>
      <Label colors={props.colors} strong text={props.doc.initial || props.doc.goal} />
      <If when={props.doc.initial && props.doc.goal !== props.doc.initial}>
        <Label colors={props.colors} text={'最终目标 · ' + props.doc.goal} />
      </If>
      <Label colors={props.colors} muted text={props.doc.scope.channel === 'admin' ? '管理员手动工作区'
        : !props.doc.scope.chat_type ? '早期任务 · 未记录会话类型，仅管理员可查看'
        : props.doc.scope.channel_label + ' · ' + props.doc.scope.actor + ' · '
          + (props.doc.scope.chat_type === 'private' ? '私聊' : props.doc.scope.chat_type === 'group' ? '群聊' : props.doc.scope.chat_type)
          + ' / ' + props.doc.scope.chat_id} />
      <Each of={props.doc.requirements}>
        {r => <Label colors={props.colors} text={(r().message_id ? '消息 #' + r().message_id : '任务要求') + ' · ' + r().text} />}
      </Each>
      <If when={props.doc.stop}><Label colors={props.colors} danger text={props.doc.stop} /></If>
      <If when={props.doc.summary}>
        <Label colors={props.colors} text={(sources[props.doc.source] || '摘要') + ' · ' + props.doc.summary} />
      </If>
      <Label colors={props.colors} muted text={(props.doc.scope.channel === 'admin' ? '未调用模型' :
        (props.doc.budget.used_calls == null ? '未记录模型调用次数' : props.doc.budget.used_calls + '/' + props.doc.budget.max_calls + ' 次模型调用')
          + ' · ' + props.doc.tools + ' 条工具回执')
        + ' · ' + props.doc.files.length + ' 项成果'} />
      <Each of={props.doc.files}>
        {file => <Label colors={props.colors} text={file().name + ' · v' + file().revision + ' · ' + file().sha256.slice(0, 12)} />}
      </Each>
      <Deliveries colors={props.colors} items={props.doc.receipts} />
    </View>
  )
}

export function ArchiveVersion(props: Theme & { id: string, item: Snapshot }) {
  const document = signal<Doc | null>(null), busy = signal(false), error = signal('')
  const verified = signal(false)
  let disposed = false
  cleanup(() => { disposed = true })
  async function fetchDoc(download: boolean) {
    if (busy()) return
    error.set('')
    if (!download && document()) { document.set(null); return }
    busy.set(true)
    try {
      const doc = await read<Doc>('data.archive', { id: props.id, version: props.item.version, download }, '归档不可用，请检查文件完整性')
      if (!disposed) { verified.set(true); if (!download) document.set(doc) }
    } catch (e) {
      if (!disposed) { verified.set(false); document.set(null); error.set((e as Error).message) }
    }
    finally { if (!disposed) busy.set(false) }
  }
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderColor: props.colors.border, paddingTop: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Label colors={props.colors} strong text={'归档 #' + props.item.version + (props.item.revision ? ' · 任务 v' + props.item.revision : ' · 早期任务')} />
        <Badge colors={props.colors} text={error() ? '待核查' : verified() ? '已校验' : fileState[props.item.file_state] || props.item.file_state}
          color={verified() ? props.colors.ok : error() || props.item.file_state === 'blocked' ? props.colors.danger : props.colors.secondary} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <If when={props.item.date}>
          <Label colors={props.colors} muted text={'归档时间 ' + props.item.date} />
        </If>
        <Label colors={props.colors} muted text={'SHA-256 ' + props.item.sha256.slice(0, 12) + '…'} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Action colors={props.colors} label={document() ? '收起快照' : '查看快照'} disabled={busy()} onPress={() => fetchDoc(false)} />
        <Action colors={props.colors} label="下载 JSON" disabled={busy()} onPress={() => fetchDoc(true)} />
      </View>
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{error()}</Text></If>
      <If when={document()}>{doc => <Document colors={props.colors} doc={doc()} />}</If>
    </View>
  )
}

export function ArchiveSearch(props: Theme & { open: (id: string) => void }) {
  const narrow = computed(() => windowSize().width < 600)
  const keyword = signal(''), state = signal(''), expanded = signal(false)
  const task = signal(''), actor = signal(''), chat = signal(''), kind = signal(''), start = signal(''), end = signal('')
  const busy = signal(false), error = signal('')
  const data = signal<Results>({ archives: [], page: 1, total: 0, has_more: false })
  let request = 0
  cleanup(() => { ++request })
  async function search(page = 1) {
    const token = ++request
    busy.set(true)
    error.set('')
    try {
      const result = await read<Results>('data.archives', {
        q: keyword(), state: state(), task_id: task(), actor: actor(), chat_id: chat(),
        chat_type: kind(), start: start(), end: end(), page,
      }, '归档查询失败')
      if (token === request) data.set(result)
    } catch (e) { if (token === request) error.set((e as Error).message) }
    finally { if (token === request) busy.set(false) }
  }
  function clear() {
    keyword.set(''); state.set(''); task.set(''); actor.set(''); chat.set(''); kind.set(''); start.set(''); end.set('')
    search()
  }
  search()
  return (
    <View style={{ gap: 14 }}>
      <View role="group" accessibilityLabel="归档筛选" style={surface(props.colors)}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <View style={{ flexGrow: 1, flexBasis: 240, minWidth: 0 }}>
            <Entry colors={props.colors} label="查询关键词" value={keyword()} placeholder="搜索目标、摘要或文件名"
              onChange={s => keyword.set(s)} onSubmit={() => search()} clear />
          </View>
          <ReplayFilter colors={props.colors} label="归档状态" value={state()} options={states} clearable disabled={busy()}
            onChange={s => { state.set(s); search() }} />
          <Action colors={props.colors} label={expanded() ? '收起筛选' : '更多条件'} onPress={() => expanded.set(!expanded())} />
          <Action colors={props.colors} label="重置" onPress={clear} />
          <If when={!narrow()}><Action colors={props.colors} label="查询归档" primary disabled={busy()} onPress={() => search()} /></If>
        </View>
        <If when={expanded()}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <View style={{ flexGrow: narrow() ? 1 : 0, flexBasis: narrow() ? 145 : 190, minWidth: 0 }}>
              <Entry colors={props.colors} label="归档任务 ID" value={task()} placeholder="完整任务 ID" onChange={s => task.set(s)} />
            </View>
            <ReplayFilter colors={props.colors} label="会话类型" value={kind()} clearable disabled={busy()}
              options={[{ value: 'private', title: '私聊' }, { value: 'group', title: '群聊' }]} onChange={s => kind.set(s)} />
            <View style={{ flexGrow: 1, flexBasis: 145, minWidth: 0 }}>
              <Entry colors={props.colors} label="归档请求者" value={actor()} placeholder="请求者 ID" onChange={s => actor.set(s)} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 145, minWidth: 0 }}>
              <Entry colors={props.colors} label="归档会话" value={chat()} placeholder="会话 ID" onChange={s => chat.set(s)} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Label colors={props.colors} muted text="从" />
              <Calendar label="开始日期" value={start()} onChange={e => start.set(e.value)}
                style={{ width: narrow() ? 136 : 145, height: 34, borderWidth: 1, paddingHorizontal: 5, borderRadius: 8, borderColor: props.colors.border }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Label colors={props.colors} muted text="至" />
              <Calendar label="结束日期" value={end()} onChange={e => end.set(e.value)}
                style={{ width: narrow() ? 136 : 145, height: 34, borderWidth: 1, paddingHorizontal: 5, borderRadius: 8, borderColor: props.colors.border }} />
            </View>
          </View>
        </If>
        <If when={narrow()}><Action colors={props.colors} label="查询归档" primary disabled={busy()} onPress={() => search()} /></If>
      </View>
      <If when={error()}><Text role="alert" style={{ fontSize: 13, color: props.colors.danger }}>{error()}</Text></If>
      <Label colors={props.colors} muted text={busy() ? '查询中…' : data().total ? data().total + ' 个任务 · 每项显示最新归档，可在任务中查看历史版本' : '没有匹配的归档'} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
        <Each of={data().archives} key={a => a.task_id + '-' + a.version}>
          {a => (
            <View style={{ ...surface(props.colors), minWidth: 0, flexBasis: 390, flexGrow: 1, maxWidth: '100%' }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Badge colors={props.colors} text={label(a().state)} color={a().state === 'finished' ? props.colors.ok : props.colors.secondary} />
                <Label colors={props.colors} muted text={a().files + ' 项成果'} />
                <View style={{ flex: 1 }} />
                <Action colors={props.colors} label="查看任务" onPress={() => props.open(a().task_id)} />
              </View>
              <Text style={{ fontSize: 16, fontWeight: '600', color: props.colors.text, numberOfLines: 2 }}>{a().goal}</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Label colors={props.colors} muted text={a().actor === 'admin:workspace' ? '手动工作区' : a().actor + ' · ' + a().chat_id} />
                <Label colors={props.colors} muted text={(a().revision ? '结束时间 ' : '任务时间 ') + a().finishedDate} />
              </View>
              <If when={a().summary}><Text style={{ color: props.colors.secondary, fontSize: 13, lineHeight: 20, numberOfLines: 3 }}>{a().summary}</Text></If>
              <ArchiveVersion colors={props.colors} id={a().task_id} item={a()} />
            </View>
          )}
        </Each>
      </View>
      <If when={data().page > 1 || data().has_more}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <Action colors={props.colors} label="上一页" disabled={busy() || data().page === 1} onPress={() => search(data().page - 1)} />
          <Label colors={props.colors} text={String(data().page)} />
          <Action colors={props.colors} label="下一页" disabled={busy() || !data().has_more} onPress={() => search(data().page + 1)} />
        </View>
      </If>
    </View>
  )
}
