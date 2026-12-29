import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { Action, Field } from './ProfileFields'
import { Badge, Label, read, surface } from './DataControls'
import { GrowthJournal, type Journal } from './GrowthJournal'
import { CenteredDialog } from './Modal'
import { Panel, type PageProps } from './Panel'
import { palette } from './palette'

const statuses = { all: '全部', active: '使用中', pending: '待确认', paused: '已暂停' }
const kinds = { milestone: '经历', preference: '偏好', lesson: '心得', note: '笔记' }
const origins = { manual: '手动记录', reflection: '云团复盘', event: '自动记录' }
type Filter = keyof typeof statuses
type Kind = keyof typeof kinds
type Item = { id: number, revision: number, kind: Kind, origin: keyof typeof origins,
  status: Exclude<Filter, 'all'>, content: string, time: string, important: boolean, cues: string[] }
type Match = Pick<Item, 'kind' | 'content'> & { recorded: string }
type Mode = '记忆库' | '成长日记' | '试试召回'
const modes: Mode[] = ['记忆库', '成长日记', '试试召回']
type Review = { status: string, time: string, inspected?: number, learned?: number, drafts?: number, error_kind?: string }
type Page = { items: Item[], last_review?: Review, counts: Record<Filter, number>, page: number, more: boolean, total: number }
type Form = '新增记忆' | '编辑记忆' | '确认启用' | '删除记忆'
const row = { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 9 }
const filters: Filter[] = ['all', 'active', 'pending', 'paused']
const editable: Kind[] = ['preference', 'lesson', 'note']

function reviewSummary(review?: Review) {
  if (!review) return '还没有复盘记录。复盘会使用已整理的对话，每天最多 3 批。'
  const prefix = '上次复盘 · ' + review.time + ' · '
  const errors: Record<string, string> = {
    invalid_json: '模型返回格式不完整', truncated: '模型输出被截断', timeout: '模型响应超时',
    request_failed: '模型请求失败', storage_failed: '记录读写失败', source_changed: '对话依据已变化',
  }
  if (review.status === 'failed') return prefix + (errors[review.error_kind || ''] || '未完成') + '，已保留进度'
  if (review.status === 'running') return prefix + '正在整理'
  if (review.inspected == null) return prefix + '已完成'
  return prefix + '检查 ' + review.inspected + ' 次互动，采纳 ' + review.learned + ' 条经验，新增 ' + review.drafts + ' 条待确认记忆'
}

export function SelfMemory(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const data = signal<Page | null>(null), filter = signal<Filter>('all')
  const loading = signal(false), saving = signal(false), reviewing = signal(false)
  const busy = computed(() => loading() || saving() || reviewing())
  const search = signal(''), notice = signal(''), error = signal('')
  const dialog = signal<Form | null>(null), current = signal<Item | null>(null)
  const content = signal(''), kind = signal<Kind>('note')
  const associations = signal(''), important = signal(false)
  const cues = computed(() => [...new Set(associations().split(/[,，、]/).map(s => s.trim()).filter(Boolean))])
  const invalidCues = computed(() => cues().length > 5 || cues().some(c => [...c].length < 2 || [...c].length > 20))
  const mode = signal<Mode>('记忆库'), journal = signal<Journal | null>(null)
  const prompt = signal(''), matches = signal<Match[] | null>(null)
  const writing = computed(() => dialog() === '新增记忆' || dialog() === '编辑记忆')
  let stopped = false, last = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => { stopped = true; clearTimeout(timer) })

  async function load(page = 1) {
    clearTimeout(timer)
    const id = ++last
    error.set('')
    loading.set(true)
    try {
      if (mode() === '成长日记') {
        const result = await read<Journal>('memories.self', { view: 'growth', page }, '成长日记读取失败')
        if (!stopped && id === last) journal.set(result)
        return
      }
      if (mode() === '试试召回') {
        if (!prompt().trim()) return
        const result = await read<{ items: Match[] }>('memories.self', { view: 'recall', search: prompt().trim() }, '查询失败')
        if (!stopped && id === last) matches.set(result.items)
        return
      }
      const result = await read<Page>('memories.self', {
        page, status: filter() === 'all' ? '' : filter(), search: search().trim(),
      }, '云团记忆读取失败')
      if (!stopped && id === last) data.set(result)
    } catch (e) {
      if (!stopped && id === last) {
        error.set((e as Error).message)
        if (mode() === '记忆库') data.set(null)
        else if (mode() === '成长日记') journal.set(null)
        else matches.set(null)
      }
    } finally {
      if (!stopped && id === last) loading.set(false)
    }
  }
  function switchTo(next: Mode) {
    if (next === mode()) return
    mode.set(next)
    notice.set('')
    matches.set(null)
    journal.set(null)
    load()
  }
  function open(form: Form, item?: Item) {
    current.set(item || null)
    kind.set(item?.kind || 'note')
    content.set(item?.content || '')
    important.set(!!item?.important)
    associations.set(item?.cues.join('，') || '')
    error.set('')
    notice.set('')
    dialog.set(form)
  }
  function close() {
    if (saving()) return
    dialog.set(null)
    error.set('')
    current.set(null)
  }
  async function save(target?: Item, pin = false) {
    if (busy()) return
    const item = target || current()
    const key = item ? { id: item.id, revision: item.revision } : {}
    const change = pin ? { ...key, action: 'set_important', important: !item?.important }
      : target || dialog() === '确认启用' ? { ...key, action: 'set_active', active: !target }
      : dialog() === '删除记忆' ? { ...key, action: 'delete' }
        : { ...key, action: item ? 'edit' : 'add', kind: kind(), content: content().trim(), important: important(), cues: cues() }
    saving.set(true)
    error.set('')
    notice.set('')
    try {
      await read('memories.changeSelf', change, '保存失败，请重试')
      if (stopped) return
      dialog.set(null)
      if (!item) { mode.set('记忆库'); filter.set('all'); search.set('') }
      notice.set(pin ? item?.important ? '已取消重要标记' : '已标为重要，相关话题会优先想起' : target ? '已暂停，后续对话不再使用' : change.action === 'delete' ? '记忆已删除'
        : change.action === 'edit' ? '内容已更新，使用状态保持不变' : '已记住，后续对话可使用')
      await load(item ? data()?.page : 1)
    } catch (e) {
      if (!stopped) error.set((e as Error).message)
    } finally {
      if (!stopped) saving.set(false)
    }
  }
  async function review() {
    if (busy()) return
    reviewing.set(true)
    error.set('')
    notice.set('')
    try {
      const r = await read<{ status: string, inspected: number }>('personality.review', {}, '复盘失败')
      if (stopped) return
      notice.set(r.status === 'completed' ? '已复盘 ' + r.inspected + ' 次互动，新心得会放进待确认'
        : r.status === 'caught_up' ? '暂无新互动可复盘' : '复盘暂不可用，请稍后再试')
      await load()
    } catch (e) {
      if (!stopped) await load()
      if (!stopped) error.set((e as Error).message)
    } finally {
      if (!stopped) reviewing.set(false)
    }
  }

  load()
  return (
    <Panel page={props} title="云团自己的记忆" subtitle={(data()?.counts.active || 0) + ' 条使用中'}
      back={{ label: '返回全部渠道', onPress: () => host.post('app.navigate', { url: '/memories' }) }}
      notice={notice()} alert={dialog() ? '' : error()}
      actions={[
        { label: '刷新', disabled: busy(), onPress: () => load(mode() === '成长日记' ? journal()?.page : data()?.page) },
        { label: reviewing() ? '复盘中…' : '复盘一次', disabled: busy(), onPress: review },
        { label: '新增记忆', primary: true, disabled: busy(), onPress: () => open('新增记忆') },
      ]}>
      <View role="group" accessibilityLabel="记忆视图" style={{ ...row, gap: 6 }}>
        <Each of={modes} key="index">
          {tab => <Action colors={colors()} label={tab()} primary={mode() === tab()} disabled={saving() || reviewing()} onPress={() => switchTo(tab())} />}
        </Each>
      </View>
      <If when={loading()}><Label colors={colors()} text="正在读取记忆…" muted /></If>
      <If when={mode() === '成长日记' ? journal() : null}>
        {data => <GrowthJournal colors={colors()} data={data()} busy={busy()} load={load} />}
      </If>
      <If when={mode() === '试试召回'}>
        <View style={{ ...surface(colors()), gap: 12 }}>
          <Label colors={colors()} strong text="听到这句话，我会想起什么？" />
          <Label colors={colors()} muted text="只在本地匹配已启用的记忆和联想词，最多展示 4 条。不会发出消息或写入记忆。实际聊天还会结合上下文和近义词。" />
          <Field colors={colors()} name="试说一句话" value={prompt()} placeholder="例如，雨停了，出门看彩虹吗？"
            limit={160} disabled={reviewing()} onSubmit={() => load()} onChange={value => {
              last++; loading.set(false); matches.set(null); prompt.set(value); error.set('')
            }} />
          <View style={row}>
            <Action colors={colors()} label="查看匹配" primary disabled={busy() || !prompt().trim()} onPress={() => load()} />
            <If when={matches()?.length === 0}><Label colors={colors()} muted text="这句话没有匹配的记忆" /></If>
          </View>
          <Each of={matches() || []} key="index">
            {match => (
              <View style={{ padding: 12, borderRadius: 10, backgroundColor: colors().surfaceSoft, gap: 6 }}>
                <Label colors={colors()} muted text={kinds[match().kind] + ' · ' + match().recorded} />
                <Label colors={colors()} text={match().content} />
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={mode() === '记忆库'}>
      <View style={{ ...surface(colors()), gap: 14 }}>
        <Label colors={colors()} text="复盘写出的心得由你确认后启用，手动新增的记忆立即启用。相关话题才会唤起记忆，重要记忆优先。" />
        <If when={!!data()}>
          <Label colors={colors()} muted danger={data()?.last_review?.status === 'failed'} text={reviewSummary(data()?.last_review)} />
        </If>
        <View style={{ ...row, justifyContent: 'space-between' }}>
          <View role="group" accessibilityLabel="记忆状态" style={row}>
            <Each of={filters} key="index">
              {f => <Action colors={colors()} label={statuses[f()] + ' ' + (data()?.counts[f()] || 0)} name={statuses[f()]}
                disabled={saving() || reviewing()} primary={filter() === f()} onPress={() => {
                  filter.set(f()); notice.set(''); load()
                }} />}
            </Each>
          </View>
          <View style={{ width: windowSize().width < 900 ? '100%' : 300, maxWidth: '100%' }}>
            <Field colors={colors()} value={search()} name="搜索云团记忆" placeholder="搜索经历、偏好或心得"
              disabled={saving() || reviewing()} limit={160} onSubmit={() => load()} onChange={value => {
                search.set(value); notice.set(''); clearTimeout(timer); last++; timer = setTimeout(() => load(), 220)
              }} />
          </View>
        </View>
      </View>
      <If when={!loading() && data()?.total === 0}>
        <View style={{ ...surface(colors()), paddingVertical: 32, alignItems: 'center' }}>
          <Label colors={colors()} strong text={search().trim() ? '没有匹配的记忆' : filter() === 'pending' ? '暂无待确认的心得' : '这里还没有记忆'} />
          <Label colors={colors()} muted text={search().trim() ? '试试更短的词，或切换到全部。' : '你可以添加一条笔记，或让云团复盘最近的互动。'} />
        </View>
      </If>
      <View style={{ gap: 12 }}>
        <Each of={data()?.items || []} key={item => item.id}>
          {item => (
            <View web={{ element: 'article' }} style={{ ...surface(colors()), gap: 10 }}>
              <View style={{ ...row, justifyContent: 'space-between' }}>
                <View style={row}>
                  <Badge colors={colors()} text={kinds[item().kind]} color={colors().primary} />
                  <If when={item().important}><Badge colors={colors()} text="重要" color={colors().primary} /></If>
                  <Label colors={colors()} muted text={origins[item().origin] + ' · ' + item().time} />
                </View>
                <Badge colors={colors()} text={statuses[item().status]} color={item().status === 'active' ? colors().ok
                  : item().status === 'pending' ? colors().primary : colors().muted} />
              </View>
              <Text style={{ fontSize: 16, lineHeight: 25, color: colors().text }}>{item().content}</Text>
              <If when={item().cues.length > 0}><Label colors={colors()} muted text={'联想词 · ' + item().cues.join('、')} /></If>
              <View style={{ ...row, justifyContent: 'flex-end' }}>
                <Action colors={colors()} label={item().important ? '取消重要' : '标为重要'} disabled={busy()} onPress={() => save(item(), true)} />
                <If when={item().origin !== 'event'}>
                  <Action colors={colors()} label="编辑" disabled={busy()} onPress={() => open('编辑记忆', item())} />
                  <Action colors={colors()} label="删除" disabled={busy()} onPress={() => open('删除记忆', item())} />
                </If>
                <Action colors={colors()} label={item().status === 'active' ? '暂停' : item().status === 'pending' ? '确认启用' : '恢复'}
                  disabled={busy()} primary={item().status === 'pending'}
                  onPress={() => item().status === 'active' ? save(item()) : open('确认启用', item())} />
              </View>
            </View>
          )}
        </Each>
      </View>
      <If when={(data()?.page || 1) > 1 || data()?.more}>
        <View style={{ ...row, justifyContent: 'center' }}>
          <Action colors={colors()} label="上一页" disabled={busy() || data()?.page === 1} onPress={() => load((data()?.page || 1) - 1)} />
          <Label colors={colors()} text={'第 ' + data()?.page + ' 页 · 共 ' + data()?.total + ' 条'} />
          <Action colors={colors()} label="下一页" disabled={busy() || !data()?.more} onPress={() => load((data()?.page || 1) + 1)} />
        </View>
      </If>
      </If>
      <CenteredDialog open={!!dialog()} label={dialog() || '操作确认'} width={480} colors={colors()} close={close}>
        <Label colors={colors()} strong text={dialog() || ''} />
        <If when={writing()}>
          <View style={row}>
            <Each of={editable} key="index">
              {k => <Action colors={colors()} primary={kind() === k()} label={kinds[k()]} disabled={saving()} onPress={() => kind.set(k())} />}
            </Each>
          </View>
          <Field colors={colors()} name="记忆内容" value={content()} onChange={value => content.set(value.replace(/[\r\n]+/g, ' '))}
            placeholder="用云团的口吻写下这件事…" rows={4} limit={160} disabled={saving()} />
          <Field colors={colors()} name="联想词" value={associations()} onChange={value => associations.set(value)}
            placeholder="联想词，用逗号分开（可选）" limit={120} disabled={saving()} />
          <Label colors={colors()} muted danger={invalidCues()} text="最多 5 个联想词，每个 2 至 20 字。只用来匹配相关话题。" />
          <View style={row}>
            <Action colors={colors()} label={important() ? '取消重要' : '标为重要'} primary={important()}
              disabled={saving()} onPress={() => important.set(!important())} />
            <Label colors={colors()} muted text="旧记忆仍可凭相关线索唤起" />
          </View>
        </If>
        <If when={!writing()}>
          <Label colors={colors()} text={content()} />
          <If when={!!associations()}><Label colors={colors()} muted text={'联想词 · ' + associations()} /></If>
        </If>
        <Label colors={colors()} muted text={dialog() === '删除记忆' ? '删除后无法恢复。'
          : dialog() === '编辑记忆' ? '保存后保持当前使用状态。请去掉他人身份和私聊细节。'
          : '启用后各个渠道都能使用。请确认没有他人身份、私聊细节或敏感信息。'} />
        <If when={error()}><Label colors={colors()} danger text={error()} /></If>
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Action colors={colors()} label="取消" disabled={saving()} onPress={close} />
          <Action colors={colors()} primary label={saving() ? '处理中…' : dialog() === '删除记忆' ? '确认删除'
            : dialog() === '新增记忆' ? '保存并启用' : dialog() === '确认启用' ? '启用' : '保存'}
            disabled={busy() || (writing() && (content().trim().length < 2 || invalidCues()))} onPress={() => save()} />
        </View>
      </CenteredDialog>
    </Panel>
  )
}
