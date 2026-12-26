import { cleanup, computed, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Dialog, Input } from 'nsh/base'
import { nativeBridge, Panel, type PageProps } from './Panel'
import { palette } from './palette'
import { read, ReplayFilter, surface, type Theme } from './DataControls'
import { Action } from './ProfileFields'

const Image = nativeComponent<{ id: number, alt: string }, { error: { failed: boolean } }>(
  'yuntuan.GalleryImage', { props: ['id', 'alt'], events: ['error'] })
type Review = { state: string, kind?: string, safe?: boolean, category?: string, reason?: string }
type Item = { pack?: string, id: number, file: string, category: string, use_count: number, added_by: string, review?: Review }
type Result = { memes: Item[], categories: string[], page: number, total: number, counts: { pending: number, active: number } }
type Changes = { updated: number[], failed: { id: number, error: string }[] }
type Operation = 'approve' | 'category' | 'reject'
const packs = [{ title: '云团专属', value: 'self' }, { title: '其他图库', value: 'other' }]
const sorts = [{ title: '最新添加', value: 'newest' }, { title: '最早添加', value: 'oldest' }, { title: '使用最多', value: 'popular' }]
const inline = { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 10 }
let nextSession = 0

function reviewLabel(r: Review) {
  if (r.state === 'processing') return '正在识别'
  if (r.state === 'failed') return '识别未完成'
  if (r.safe === false) return '不建议使用'
  if (r.kind === 'other') return '非表情图片'
  return r.kind === 'meme' ? '表情用途已识别' : '需要人工判断'
}

function Preview(props: Theme & { item: Item }) {
  const failed = signal(false)
  return (
    <View style={{ height: 148, justifyContent: 'center', gap: 10 }}>
      <If when={!failed()} else={
        <View style={{ alignItems: 'center', gap: 10 }}>
          <Text style={{ fontSize: 13, color: props.colors.muted }}>图片加载失败</Text>
          <Action colors={props.colors} label="重试图片" onPress={() => failed.set(false)} />
        </View>
      }>
        <Image id={props.item.id} alt={'表情包 ' + props.item.id + '：' + props.item.file}
          onError={() => failed.set(true)} style={{ width: '100%', height: 148 }} />
      </If>
    </View>
  )
}

export function Meme(props: PageProps) {
  const session = ++nextSession
  const colors = computed(() => palette(props.dark, props.preset))
  const body = computed(() => ({ color: colors().secondary, fontSize: 13, lineHeight: 20 }))
  const input = computed(() => ({ color: colors().text, fontSize: 14, placeholderColor: colors().muted, height: 34,
    borderWidth: 1, borderColor: colors().border, borderRadius: 8, backgroundColor: colors().surface, paddingHorizontal: 8 }))
  const width = computed(() => {
    const viewport = windowSize().width
    const padding = viewport < 900 ? 16 : Math.max(20, Math.min(40, viewport * .025))
    const inner = Math.min(1360, viewport - (viewport < 900 ? 0 : props.collapsed ? 64 : 276) - 2 * padding) - 34
    return Math.floor((inner + 14) / Math.max(1, Math.floor((inner + 14) / 214))) - 14
  })
  const items = signal<Item[]>([]), categories = signal<string[]>([])
  const counts = signal({ pending: 0, active: 0 })
  const pending = signal(true), loading = signal(true), busy = signal(false)
  const search = signal(''), category = signal(''), pack = signal(''), sort = signal('newest')
  const page = signal(1), total = signal(0)
  const selected = signal<number[]>([]), drafts = signal<Record<number, string>>({})
  const batch = signal(''), error = signal(''), feedback = signal(''), failed = signal(false)
  const deletion = signal<number | null>(null)
  const locked = computed(() => busy() || loading())
  const all = computed(() => items().length > 0 && selected().length === items().length)
  const options = computed(() => categories().map(value => ({ value, title: value === '_inbox' ? '待分类' : value })))
  const pages = computed(() => Math.max(1, Math.ceil(total() / 24)))
  const numbers = computed(() => {
    const start = Math.max(1, Math.min(pages() - 2, page() - 1))
    return [start, start + 1, start + 2].filter(n => n <= pages())
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0, stopped = false
  function draft(item: Item) {
    if (drafts()[item.id] != null) return drafts()[item.id]
    if (!pending()) return item.category
    const r = item.review
    return r?.state === 'reviewed' && r.safe && r.kind === 'meme' ? r.category || '' : ''
  }
  async function load() {
    if (stopped) return
    if (timer != null) clearTimeout(timer)
    const request = ++generation
    loading.set(true)
    error.set('')
    try {
      const data = await read<Result>('data.memes', { session, status: pending() ? 'pending' : 'active',
        sort: sort(), category: category(), pack: pack(), search: search().trim(), page: page() }, '图库加载失败，请重试')
      if (request !== generation) return
      items.set(data.memes)
      total.set(data.total)
      page.set(data.page)
      counts.set(data.counts)
      categories.set(data.categories)
      selected.set(selected().filter(id => data.memes.some(m => m.id === id)))
    } catch (e) {
      if (generation !== request) return
      items.set([])
      selected.set([])
      error.set((e as Error).message)
    } finally { if (generation === request) loading.set(false) }
  }
  function changePage(value = 1) { page.set(value); selected.set([]); load() }
  function changeStatus(value: boolean) {
    if (busy() || pending() === value) return
    pending.set(value)
    items.set([])
    category.set('')
    batch.set('')
    feedback.set('')
    changePage()
  }
  function filter(value: string) {
    search.set(value)
    generation++
    loading.set(true)
    if (timer != null) clearTimeout(timer)
    timer = setTimeout(() => changePage(), 250)
  }
  function select(id: number) {
    if (!locked()) selected.set(selected().includes(id) ? selected().filter(v => v !== id) : [...selected(), id])
  }
  async function update(action: Operation, item?: Item) {
    const ids = item ? [item.id] : selected()
    if (locked() || !ids.length) return
    busy.set(true)
    deletion.set(null)
    feedback.set('')
    try {
      const result = await read<Changes>('data.changeMeme', { action, ids, batch: !item, category: item ? draft(item) : batch() },
        item ? '操作失败，请重试' : '批量操作失败，请重试')
      if (stopped) return
      const next = { ...drafts() }
      for (const id of result.updated) delete next[id]
      drafts.set(next)
      selected.set(selected().filter(id => !result.updated.includes(id)))
      failed.set(!!result.failed.length)
      if (item) feedback.set(action === 'approve' ? '表情包已入库' : action === 'category' ? '分类已保存' : '表情包已删除')
      else feedback.set('已处理 ' + result.updated.length + ' 张' + (result.failed.length
        ? '，' + result.failed.length + ' 张失败：' + result.failed.map(f => '#' + f.id + ' ' + f.error).join('；') : ''))
      await load()
    } catch (e) {
      if (!stopped) { failed.set(true); feedback.set((e as Error).message) }
    } finally { if (!stopped) busy.set(false) }
  }
  function remove() {
    const id = deletion()
    if (id === 0) update('reject')
    else {
      const item = items().find(m => m.id === id)
      if (item) update('reject', item)
    }
  }
  load()
  cleanup(() => {
    stopped = true
    generation++
    if (timer != null) clearTimeout(timer)
    host.post('data.cancelMemes', { session })
  })
  return (
    <Panel page={props} bridge={nativeBridge} title="表情图库" alert={error()}
      subtitle={'待审 ' + counts().pending + ' · 已入库 ' + counts().active}
      actions={[{ label: '刷新', onPress: load, disabled: locked() }]}
      tabLabel="审核状态" tabs={[
        { label: '待审队列 (' + counts().pending + ')', selected: pending(), disabled: busy(), onPress: () => changeStatus(true) },
        { label: '已入库 (' + counts().active + ')', selected: !pending(), disabled: busy(), onPress: () => changeStatus(false) },
      ]}>
      <View role="region" accessibilityLabel="图库内容" style={surface(colors())}>
        <Text style={body()}>{pending() ? '采集后会逐张识别：明确合适的表情自动分类入库，截图、普通图片或判断不准的留待人工审核。可修改建议分类，留空时归入 misc。'
          : '已入库表情会按情绪和聊天语境选用，避免连续重复。点击图片查看原图。'}</Text>
        <View style={inline}>
          <Input placeholder="搜索文件名、分类或编号" accessibilityLabel="搜索表情包" value={search()} disabled={busy()}
            onChange={({ value }) => filter(value)} style={{ ...input(), minWidth: 186, flex: 1 }} />
          <ReplayFilter colors={colors()} label="表情图包" options={packs} value={pack()} disabled={busy()} clearable
            onChange={value => { pack.set(value); changePage() }} />
          <ReplayFilter colors={colors()} label="表情分类" options={options()} value={category()} disabled={busy()} clearable
            onChange={value => { category.set(value); changePage() }} />
          <ReplayFilter colors={colors()} label="表情包排序" options={sorts} value={sort()} disabled={busy()}
            onChange={value => { sort.set(value); changePage() }} />
        </View>
        <If when={error()}><Action label="重试加载" colors={colors()} onPress={load} /></If>
        <If when={feedback()}><Text role="status" style={{ ...body(), color: failed() ? colors().danger : colors().ok }}>{feedback()}</Text></If>
        <View style={inline}>
          <View role="checkbox" accessibilityLabel="选择本页" accessibilityState={{ checked: all(), disabled: locked() || !items().length }}
            style={{ ...inline, paddingVertical: 8 }} onPress={() => { if (!locked()) selected.set(all() ? [] : items().map(m => m.id)) }}>
            <Text style={body()}>{all() ? '☑' : selected().length ? '⊟' : '☐'}</Text>
            <Text style={body()}>选择本页</Text>
          </View>
          <Text style={body()}>{'已选 ' + selected().length + ' 张'}</Text>
          <If when={selected().length}>
            <Input accessibilityLabel="统一分类" placeholder={pending() ? '统一分类（可选）' : '统一分类'}
              value={batch()} onChange={({ value }) => batch.set(value)} disabled={busy()} style={{ ...input(), width: 180 }} />
            <Action label={pending() ? '批量入库' : '批量改分类'} colors={colors()} primary disabled={locked() || (!pending() && !batch().trim())}
              onPress={() => update(pending() ? 'approve' : 'category')} />
            <Action label="批量删除" colors={colors()} disabled={locked()} onPress={() => deletion.set(0)} />
            <Action label="取消选择" colors={colors()} disabled={busy()} onPress={() => selected.set([])} />
          </If>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
          <Each of={items()} key={m => m.id}>
            {m => (
              <View role="group" accessibilityLabel={'表情卡片 ' + m().id}
                style={{ ...surface(colors()), width: width(), padding: 12, gap: 10, backgroundColor: colors().surfaceSoft,
                  borderColor: selected().includes(m().id) ? colors().primary : colors().border }}>
                <View style={{ ...inline, justifyContent: 'space-between' }}>
                  <View role="checkbox" accessibilityLabel={'选择表情包 ' + m().id} style={inline} onPress={() => select(m().id)}
                    accessibilityState={{ checked: selected().includes(m().id), disabled: locked() }}>
                    <Text style={{ ...body(), color: colors().primary }}>{selected().includes(m().id) ? '☑' : '☐'}</Text>
                    <Text style={body()}>{'#' + m().id}</Text>
                  </View>
                  <Text style={body()}>{m().pack === 'self' ? '云团专属' : m().added_by === 'steal' ? '群聊采集' : '手动添加'}</Text>
                </View>
                <Preview colors={colors()} item={m()} />
                <Text style={{ ...body(), numberOfLines: 1 }}>{m().file.split('/').pop() || m().file}</Text>
                <View style={{ ...inline, justifyContent: 'space-between' }}>
                  <Text style={{ ...body(), color: colors().primary }}>{m().category === '_inbox' ? '待分类' : m().category || 'misc'}</Text>
                  <Text style={body()}>{m().use_count + ' 次使用'}</Text>
                </View>
                <If when={m().review}>{r => <Text style={body()}>{reviewLabel(r()) + (r().reason ? '：' + r().reason : '')}</Text>}</If>
                <Input value={draft(m())} accessibilityLabel={'表情包 ' + m().id + ' 分类'} disabled={locked()}
                  onChange={({ value }) => drafts.set({ ...drafts(), [m().id]: value })}
                  placeholder={pending() ? '入库分类（默认 misc）' : '修改分类'} style={input()} />
                <View style={{ ...inline, justifyContent: 'space-between' }}>
                  <Action label={pending() ? '入库' : '保存分类'} colors={colors()} primary
                    disabled={locked() || (!pending() && (!draft(m()).trim() || draft(m()).trim() === m().category))}
                    onPress={() => update(pending() ? 'approve' : 'category', m())} />
                  <Action label="删除" colors={colors()} disabled={locked()} onPress={() => deletion.set(m().id)} />
                </View>
              </View>
            )}
          </Each>
        </View>
        <If when={!items().length && !error()}>
          <Text style={body()}>{loading() ? '正在加载图库…' : search() || category() || pack() ? '没有匹配的表情包' :
            pending() ? '暂无待审表情包' : '暂无入库表情包'}</Text>
        </If>
        <View style={{ ...inline, justifyContent: 'space-between' }}>
          <Text style={body()}>{'共 ' + total() + ' 张 · 每页 24 张'}</Text>
          <View style={{ ...inline, gap: 5 }}>
            <Action colors={colors()} name="上一页" label="‹" disabled={locked() || page() === 1} onPress={() => changePage(page() - 1)} />
            <If when={page() > 2}><Action colors={colors()} name="第一页" label="«" disabled={locked()} onPress={() => changePage(1)} /></If>
            <Each of={numbers()} key={n => n}>
              {n => <Action colors={colors()} name={'第 ' + n() + ' 页'} label={String(n())} primary={page() === n()}
                disabled={locked()} onPress={() => changePage(n())} />}
            </Each>
            <If when={page() < pages() - 1}>
              <Action colors={colors()} name="最后一页" label="»" disabled={locked()} onPress={() => changePage(pages())} />
            </If>
            <Action colors={colors()} name="下一页" label="›" disabled={locked() || page() >= pages()} onPress={() => changePage(page() + 1)} />
          </View>
        </View>
      </View>
      <Dialog open={deletion() != null} accessibilityLabel="操作确认" onOpenChange={event => { if (!event.open) deletion.set(null) }}
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.34)' }} style={{ ...surface(colors()), width: Math.min(380, windowSize().width - 24) }}>
        <Text style={body()}>{deletion() ? '确认永久删除表情包 #' + deletion() + ' 及图片文件？' :
          '确认永久删除选中的 ' + selected().length + ' 张表情包及图片文件？'}</Text>
        <View style={{ ...inline, justifyContent: 'flex-end' }}>
          <Action colors={colors()} label="取消" onPress={() => deletion.set(null)} />
          <Action colors={colors()} label="确认删除" primary onPress={remove} />
        </View>
      </Dialog>
    </Panel>
  )
}
