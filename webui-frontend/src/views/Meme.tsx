import { api } from '../api'
import EmptyState from '../components/EmptyState'
import MemeImage from '../components/MemeImage'
import { Fragment } from 'preact'
import { NAlert, NButton, NCard, NCheckbox, NInput, NPagination, NPopconfirm, NSelect, NSpin, NTab, NTabs, NTag } from '../controls'
import { classes, computed, onBeforeUnmount, onMounted, ref, screen, watch } from '../screen'
import './Meme.css'

export default screen(function Meme(props) {
  type Review = { state: string; kind?: string; safe?: boolean; category?: string; reason?: string; confidence?: number }
  type Meme = { pack?: 'self' | 'other'; id: number; file: string; category: string; use_count: number; added_by: string; review?: Review | null }

  function reviewLabel(review: Review) {
    if (review.state === 'processing') return '正在识别'
    if (review.state === 'failed') return '识别未完成'
    if (review.safe === false) return '不建议使用'
    if (review.kind === 'other') return '非表情图片'
    return review.kind === 'meme' ? '表情用途已识别' : '需要人工判断'
  }
  type Action = 'approve' | 'category' | 'reject'
  const items = ref<Meme[]>([])
  const counts = ref({ pending: 0, active: 0 })
  const categories = ref<string[]>([])
  const status = ref('pending')
  const search = ref('')
  const category = ref<string | null>(null)
  const pack = ref<string | null>(null)
  const packOptions = [{ label: '云团专属', value: 'self' }, { label: '其他图库', value: 'other' }]
  const sort = ref('newest')
  const page = ref(1)
  const pageSize = 24
  const total = ref(0)
  const selected = ref<number[]>([])
  const drafts = ref<Record<number, string>>({})
  const batchCategory = ref('')
  const loading = ref(true)
  const busy = ref(false)
  const busyId = ref<number | null>(null)
  const loadError = ref('')
  const feedback = ref('')
  const feedbackError = ref(false)
  let controller: AbortController | undefined
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  const categoryOptions = computed(() => categories.value.map(c => ({ label: c === '_inbox' ? '待分类' : c, value: c })))
  const sortOptions = [{ label: '最新添加', value: 'newest' }, { label: '最早添加', value: 'oldest' }, { label: '使用最多', value: 'popular' }]
  const allSelected = computed(() => items.value.length > 0 && items.value.every(m => selected.value.includes(m.id)))

  function errorText(e: any, fallback: string) { return e.response?.data?.error || fallback }
  async function load() {
    clearTimeout(searchTimer)
    controller?.abort()
    const request = new AbortController()
    controller = request
    loading.value = true
    loadError.value = ''
    try {
      const { data } = await api.get('/memes', { params: { status: status.value, search: search.value.trim(), category: category.value || undefined, pack: pack.value || undefined, sort: sort.value, page: page.value, page_size: pageSize }, signal: request.signal })
      if (request.signal.aborted) return
      items.value = data.memes
      total.value = data.total
      page.value = data.page
      counts.value = data.counts
      categories.value = data.categories
      selected.value = selected.value.filter(id => items.value.some(m => m.id === id))
      for (const m of items.value) if (!(m.id in drafts.value)) {
        drafts.value[m.id] = status.value === 'pending'
          ? (m.review?.state === 'reviewed' && m.review.safe && m.review.kind === 'meme' ? m.review.category || '' : '')
          : m.category
      }
    } catch (e) {
      if (!request.signal.aborted) {
        items.value = []
        selected.value = []
        loadError.value = errorText(e, '图库加载失败，请重试')
      }
    } finally {
      if (controller === request) loading.value = false
    }
  }
  function resetFilter() {
    page.value = 1
    selected.value = []
    load()
  }
  function changeStatus(value: string) {
    if (busy.value || status.value === value) return
    status.value = value
    items.value = []
    category.value = null
    batchCategory.value = ''
    feedback.value = ''
    resetFilter()
  }
  function changePage(value: number) { page.value = value; selected.value = []; load() }
  function selectPage(checked: boolean) { selected.value = checked ? items.value.map(m => m.id) : [] }
  function toggleSelected(id: number, checked: boolean) {
    selected.value = checked ? [...selected.value, id] : selected.value.filter(value => value !== id)
  }
  watch(search, () => {
    controller?.abort()
    loading.value = true
    clearTimeout(searchTimer)
    searchTimer = setTimeout(resetFilter, 250)
  })
  watch([category, sort, pack], resetFilter)
  async function runSingle(m: Meme, action: Action) {
    if (busy.value) return
    busy.value = true
    busyId.value = m.id
    feedback.value = ''
    try {
      await api.post(`/memes/${m.id}/${action}`, action === 'reject' ? undefined : { category: drafts.value[m.id]?.trim() || undefined })
      delete drafts.value[m.id]
      selected.value = selected.value.filter(id => id !== m.id)
      feedbackError.value = false
      feedback.value = action === 'approve' ? '表情包已入库' : action === 'category' ? '分类已保存' : '表情包已删除'
      await load()
    } catch (e) { feedbackError.value = true; feedback.value = errorText(e, '操作失败，请重试') }
    finally { busy.value = false; busyId.value = null }
  }
  async function runBatch(action: Action) {
    if (busy.value || !selected.value.length) return
    busy.value = true
    feedback.value = ''
    try {
      const { data } = await api.post('/memes/batch', { ids: selected.value, action, category: batchCategory.value.trim() || undefined })
      for (const id of data.updated) delete drafts.value[id]
      selected.value = data.failed.map((failure: { id: number }) => failure.id)
      feedbackError.value = data.failed.length > 0
      feedback.value = `已处理 ${data.updated.length} 张` + (data.failed.length ? `，${data.failed.length} 张失败：${data.failed.map((f: { id: number; error: string }) => `#${f.id} ${f.error}`).join('；')}` : '')
      await load()
    } catch (e) { feedbackError.value = true; feedback.value = errorText(e, '批量操作失败，请重试') }
    finally { busy.value = false }
  }
  onMounted(load)
  onBeforeUnmount(() => { controller?.abort(); clearTimeout(searchTimer) })

  return () => (
    <div class="yt-page meme-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabindex="-1">{"表情图库"}</h1>
          <span class="yt-page-sub mono">
            {"待审 "}
            {counts.value.pending}
            {" · 已入库 "}
            {counts.value.active}
          </span>
        </div>
        <NButton size="small" secondary loading={loading.value} disabled={busy.value} onClick={load}>{"刷新"}</NButton>
      </div>
      <NCard size="small">
        <NTabs value={status.value} type="line" disabled={busy.value} onUpdateValue={changeStatus}>
          <NTab name="pending">
            {"待审队列 ("}
            {counts.value.pending}
            {")"}
          </NTab>
          <NTab name="active">
            {"已入库 ("}
            {counts.value.active}
            {")"}
          </NTab>
        </NTabs>
        <p class="gallery-help">
          {status.value === 'pending' ? '采集后会逐张识别：明确合适的表情自动分类入库，截图、普通图片或判断不准的留待人工审核。可修改建议分类；留空时归入 misc。' : '已入库表情会按情绪和聊天语境选用，避免连续重复；点击图片查看原图。'}
        </p>
        <div class="meme-filter">
          <NInput
            onUpdateValue={$event => { search.value = $event }}
            value={search.value}
            clearable
            maxlength={100}
            disabled={busy.value}
            placeholder="搜索文件名、分类或编号"
           />
          <NSelect
            onUpdateValue={$event => { pack.value = $event }}
            value={pack.value}
            options={packOptions}
            clearable
            disabled={busy.value}
            placeholder="全部图包"
            aria-label="表情图包"
           />
          <NSelect
            onUpdateValue={$event => { category.value = $event }}
            value={category.value}
            options={categoryOptions.value}
            clearable
            filterable
            disabled={busy.value}
            placeholder="全部分类"
            aria-label="表情分类"
           />
          <NSelect
            onUpdateValue={$event => { sort.value = $event }}
            value={sort.value}
            options={sortOptions}
            disabled={busy.value}
            aria-label="表情包排序"
           />
        </div>
        {(loadError.value) ? <NAlert type="error" class="gallery-message" role="alert">
          {loadError.value}
          {" "}
          <NButton size="tiny" disabled={busy.value} onClick={load}>{"重试加载"}</NButton>
        </NAlert> : null}
        {(feedback.value) ? <div role="status" class="gallery-message">
          <NAlert type={feedbackError.value ? 'error' : 'success'}>{feedback.value}</NAlert>
        </div> : null}
        <div class="batch-bar">
          <NCheckbox
            checked={allSelected.value}
            indeterminate={selected.value.length > 0 && !allSelected.value}
            disabled={busy.value || loading.value || !items.value.length}
            onUpdateChecked={selectPage}
          >{"选择本页"}</NCheckbox>
          <span class="selection-count">
            {"已选 "}
            {selected.value.length}
            {" 张"}
          </span>
          {(selected.value.length) ? <Fragment>
            <NInput
              onUpdateValue={$event => { batchCategory.value = $event }}
              value={batchCategory.value}
              size="small"
              maxlength={40}
              disabled={busy.value}
              placeholder={status.value === 'pending' ? '统一分类（可选）' : '统一分类'}
              class="batch-category"
             />
            <NButton
              size="small"
              type="primary"
              secondary
              loading={busy.value}
              disabled={loading.value || (status.value === 'active' && !batchCategory.value.trim())}
              onClick={$event => { runBatch(status.value === 'pending' ? 'approve' : 'category') }}
            >{status.value === 'pending' ? '批量入库' : '批量改分类'}</NButton>
            <NPopconfirm
              positiveText="确认删除"
              negativeText="取消"
              disabled={busy.value || loading.value}
              onPositiveClick={$event => { runBatch('reject') }}
              slots={{ trigger: () => (<>
                <NButton size="small" type="error" secondary disabled={busy.value || loading.value}>{"批量删除"}</NButton>
              </>) }}
            >
              {" 确认永久删除选中的 "}
              {selected.value.length}
              {" 张表情包及图片文件？ "}
            </NPopconfirm>
            <NButton size="small" quaternary disabled={busy.value} onClick={$event => { selected.value = [] }}>{"取消选择"}</NButton>
          </Fragment> : null}
        </div>
        <NSpin show={loading.value}>
          {(items.value.length) ? <div class="meme-grid">
            {((items.value) ?? []).map((m) => (<article key={m.id} class={classes("meme-card", { selected: selected.value.includes(m.id) })}>
              <div class="meme-card-head">
                <NCheckbox
                  checked={selected.value.includes(m.id)}
                  disabled={busy.value || loading.value}
                  aria-label={`选择表情包 ${m.id}`}
                  onUpdateChecked={checked => toggleSelected(m.id, checked)}
                 />
                <span class="mono">
                  {"#"}
                  {m.id}
                </span>
                <NTag size="tiny" bordered={false}>
                  {m.pack === 'self' ? '云团专属' : m.added_by === 'steal' ? '群聊采集' : '手动添加'}
                </NTag>
              </div>
              <div class="meme-preview"><MemeImage id={m.id} alt={`表情包 ${m.id}：${m.file}`} /></div>
              <div class="meme-filename" title={m.file}>{m.file.split('/').pop()}</div>
              <div class="meme-meta">
                <NTag size="tiny" bordered={false} type="info">{m.category === '_inbox' ? '待分类' : m.category || 'misc'}</NTag>
                <span class="mono">
                  {m.use_count}
                  {" 次使用"}
                </span>
              </div>
              {(m.review) ? <div class="meme-review" data-review-state={m.review.state}>
                <span>{reviewLabel(m.review)}</span>
                {(m.review.reason) ? <span>
                  {"："}
                  {m.review.reason}
                </span> : null}
              </div> : null}
              <NInput
                onUpdateValue={$event => { drafts.value[m.id] = $event }}
                value={drafts.value[m.id]}
                size="small"
                maxlength={40}
                disabled={busy.value || loading.value}
                placeholder={status.value === 'pending' ? '入库分类（默认 misc）' : '修改分类'}
                inputProps={{ 'aria-label': `表情包 ${m.id} 分类` }}
               />
              <div class="meme-actions">
                <NButton
                  size="small"
                  type="primary"
                  secondary
                  loading={busyId.value === m.id}
                  disabled={busy.value || loading.value || (status.value === 'active' && (!drafts.value[m.id]?.trim() || drafts.value[m.id].trim() === m.category))}
                  onClick={$event => { runSingle(m, status.value === 'pending' ? 'approve' : 'category') }}
                >{status.value === 'pending' ? '入库' : '保存分类'}</NButton>
                <NPopconfirm
                  positiveText="确认删除"
                  negativeText="取消"
                  disabled={busy.value || loading.value}
                  onPositiveClick={$event => { runSingle(m, 'reject') }}
                  slots={{ trigger: () => (<>
                    <NButton size="small" type="error" quaternary disabled={busy.value || loading.value}>{"删除"}</NButton>
                  </>) }}
                >
                  {" 确认永久删除表情包 #"}
                  {m.id}
                  {" 及图片文件？ "}
                </NPopconfirm>
              </div>
            </article>))}
          </div> : (!loading.value && !loadError.value) ? <EmptyState
            title={search.value || category.value || pack.value ? '没有匹配的表情包' : status.value === 'pending' ? '暂无待审表情包' : '暂无入库表情包'}
           /> : <div class="gallery-loading">{loading.value ? '正在加载图库…' : '图库加载失败，请重试'}</div>}
        </NSpin>
        <div class="gallery-footer">
          <span class="mono">
            {"共 "}
            {total.value}
            {" 张 · 每页 "}
            {pageSize}
            {" 张"}
          </span>
          <NPagination
            page={page.value}
            pageSize={pageSize}
            itemCount={total.value}
            disabled={busy.value || loading.value}
            pageSlot={3}
            onUpdatePage={changePage}
           />
        </div>
      </NCard>
    </div>
  )
})
