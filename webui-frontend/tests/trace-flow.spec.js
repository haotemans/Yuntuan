import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

const policy = { max_failures: 3, max_pending_age_secs: 600, group_interval_secs: 30, periodic_concurrency: 2, max_batch_messages: 40, max_batch_chars: 10000, direct_mode: 'immediate' }
const counts = { pending: 3, deciding: 1, executing: 0, uncertain: 1, failed: 1, retry_waiting: 1 }
const pending = { msg_id: 21, chat_id: '42', chat_type: 'group', sender_pid: 'p_2001', sender_name: '小冰猪', text: '刚才的问题还有一条补充', ts: 1800000000, state: 'pending', retry_at: 4102444800, attempts: 2 }
const uncertain = { ...pending, msg_id: 22, sender_name: '猫猫', text: '上一次操作结果未知', state: 'uncertain', retry_at: 0 }
const stopped = { ...pending, state: 'failed', text: '已停止的旧消息', retry_at: 0, attempts: 11, error: '已达到自动判断失败上限' }
const events = [{ id: 3, kind: 'DecisionMade', ts: 1800000000, payload: { trigger: 'periodic', anchor_msg_id: 18, chat_id: '42', chat_type: 'group', sender_pid: 'p_2001', sender_name: '小冰猪', batch_message_ids: [16, 17, 18], action: 'reply', reason: '接上公开话题', reply_mode: 'social', elapsed_ms: 820, timing: { to_decision_secs: 6, first_reply_secs: 7, chat_ms: 570, longest_chat_ms: 330, router_ms: 701, queue_ms: 0 }, policy: { suggested_action: 'reply', memory_count: 2, memory_lookup_count: 1, recent_tension: 24, activity: { level: 'lively', human_messages_2min: 12, active_speakers_2min: 3 }, cooldown_secs: 45, meme_plan: { category: '比心', scope: 'self', requested: false }, notes: [] }, fallback: false } }, { id: 2, kind: 'DecisionMade', ts: 1800000000, payload: { trigger: 'immediate', anchor_msg_id: 15, chat_id: '42', chat_type: 'private', sender_name: '猫猫', action: 'ignore', reason: '模型暂时不可用', fallback: true } }]

const timeline = page => page.getByRole('group', { name: '追踪事件' })
const entries = page => timeline(page).getByRole('button')
const detail = page => page.getByRole('group', { name: '事件详情' })
const queue = page => page.getByRole('group', { name: '队列消息' })

async function setup(page, fail = false, trace = null) {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', socket => { if (trace) trace.socket = socket })
  const writes = []
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url())
    if (req.method() === 'POST') writes.push(req.postDataJSON())
    if (url.pathname === '/api/decisions/status') {
      if (fail) return route.fulfill({ status: 500, json: { error: '暂时无法读取队列' } })
      const state = url.searchParams.get('state')
      return route.fulfill({ json: { policy, counts, messages: state === 'failed' ? [stopped] : state === 'uncertain' ? [uncertain] : state === 'pending' ? [pending] : [pending, uncertain] } })
    }
    if (url.pathname === '/api/events') {
      if (trace) trace.requests.push(url.searchParams)
      if (trace && url.searchParams.has('from_ts')) {
        const more = !url.searchParams.has('before_id')
        const historical = { ...events[0], id: more ? 12 : 11, ts: 1772982000,
          payload: { ...events[0].payload, reason: more ? '当天较晚的判断' : '当天较早的判断' } }
        return route.fulfill({ json: { events: [historical], has_more: more } })
      }
      return route.fulfill({ json: { events: trace?.events || events, has_more: false } })
    }
    if (url.pathname === '/api/config') return route.fulfill({ json: req.method() === 'POST' ? { applied: ['reply'] } : { config: {} } })
    return route.fulfill({ json: {} })
  })
  return writes
}

for (const width of [1280, 960, 390]) {
  test(`navigation and trace stay readable with expanded labels and long identifiers at ${width}px`, async ({ page }) => {
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('yt_admin_navigation', 'expanded'))
    const chatId = 'qq-official_group_1906510453_' + 'ABCDEF0123456789'.repeat(6)
    const trace = { requests: [], events: events.map(e => ({ ...e, payload: { ...e.payload, chat_id: chatId, reason: '保留原话和来源，等待确认执行条件。'.repeat(4) } })) }
    const writes = await setup(page, false, trace)
    await page.goto('/trace')
    await expect(entries(page)).toHaveCount(2)
    await expect(page.locator('[data-screen="Trace"]')).toHaveCount(0)
    await expect(timeline(page)).not.toContainText(chatId)
    await expect(detail(page)).toContainText(chatId)
    if (width >= 900) {
      const nav = page.getByRole('navigation', { name: '主导航' })
      await expect(nav.getByRole('group',{name:'页面导航'})).toBeVisible()
      for (const name of ['决策追踪', '任务回放', '运行控制台']) {
        const link = nav.getByRole('link', { name, exact: true })
        expect(await link.evaluate(el => {
          const text=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode().parentElement,icon=el.querySelector('svg')
          const t=text.getBoundingClientRect(),i=icon.getBoundingClientRect()
          return text.scrollWidth<=text.clientWidth && i.right<t.left && Math.abs((i.top+i.height/2)-(t.top+t.height/2))<3
        })).toBe(true)
      }
      // Selection is keyboard accessible without dispatching any work.
      await entries(page).nth(1).focus()
      await page.keyboard.press('Enter')
      await expect(entries(page).nth(1)).toHaveAttribute('aria-pressed', 'true')
    }
    for (const region of [page.getByRole('group', { name: '决策追踪内容' }), timeline(page), detail(page)]) {
      expect(await region.evaluate(el => el.scrollWidth<=el.clientWidth+1)).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await mkdir('../data/artifacts', { recursive: true })
    await page.screenshot({ path: `../data/artifacts/admin-layout-${width}.png` })
    if (width===1280) {
      await page.getByRole('button', { name: '切换主题', exact: true }).click()
      await page.mouse.move(500, 100)
      await expect(entries(page).first()).toHaveCSS('background-color', 'rgb(22, 29, 25)')
      await expect(page.getByRole('link', { name: '任务回放', exact: true }).getByText('任务回放', { exact: true })).toHaveCSS('color', 'rgb(206, 218, 206)')
      await page.screenshot({ path: '../data/artifacts/admin-layout-dark.png' })
    }
    expect(writes).toEqual([])
  })
}

test('channel overview and tabs keep each platform’s data and search isolated', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('yt_admin_navigation', 'expanded'))
  await setup(page)
  await page.route('**/api/memories/platforms', route => route.fulfill({ json: { platforms: [
    { id: 'onebot', people: 5, memories: 17, summaries: 0, nodes: 6, edges: 12 },
  ] } }))
  await page.route('**/api/memories/people?**', route => {
    const platform = new URL(route.request().url()).searchParams.get('platform')
    return route.fulfill({ json: { people: [{ id: platform, name: platform, profile: [] }], total: 1 } })
  })
  await page.route('**/api/relations?**', route => {
    const platform = new URL(route.request().url()).searchParams.get('platform')
    return route.fulfill({ json: { nodes: [{ id: 'self', name: '云团' }, { id: platform, name: platform }], edges: [] } })
  })
  await page.goto('/memories')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('全部渠道')
  const card = page.getByRole('article', { name: 'OneBot 11' })
  for (const value of ['—', '5', '17 / 0', '6', '12']) {
    await expect(card.getByText(value, { exact: true })).toBeVisible()
  }
  await checkChannelSurface(card, 'OneBot 11')
  await card.screenshot({ path: '../data/artifacts/admin-layout-channel-light.png' })
  await expect(card.getByRole('button', { name: '进入 OneBot 11关系图谱' })).toBeVisible()
  await card.getByRole('button', { name: '进入 OneBot 11记忆库' }).click()
  await expect(page.getByRole('button', { name: /^查看画像 / })).toContainText('onebot')
  const search = page.getByPlaceholder('搜索昵称、账号或记忆内容')
  await search.fill('仅限 OneBot')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const official = navigation.getByRole('region', { name: 'QQ 官方机器人', exact: true })
  await official.getByRole('link', { name: '记忆库', exact: true }).click()
  await expect(page).toHaveURL('/memories/qq_official')
  await expect(search).toHaveValue('')
  await expect(page.getByRole('button', { name: /^查看画像 / })).toContainText('qq_official')
  const tabs = page.getByRole('tablist', { name: '渠道视图切换' })
  await expect(tabs.getByRole('tab', { name: '记忆库' })).toHaveAttribute('aria-selected', 'true')
  await tabs.getByRole('tab', { name: '关系图谱' }).click()
  await expect(page).toHaveURL('/relations/qq_official')
  await expect(page.locator('.graph-canvas canvas')).toBeVisible()
  await page.getByRole('combobox', { name: '定位人物节点' }).click()
  await page.getByRole('option', { name: 'qq_official', exact: true }).click()
  await expect(page.getByRole('region', { name: '人物详情' }).getByRole('heading', {level: 2})).toHaveText('qq_official')
  const onebot = navigation.getByRole('region', { name: 'OneBot 11', exact: true })
  await onebot.getByRole('link', { name: '关系图谱', exact: true }).click()
  await expect(page).toHaveURL('/relations/onebot')
  await expect(page.getByRole('region', { name: '人物详情' })).toHaveCount(0)
  await expect(page.locator('.graph-canvas canvas')).toBeVisible()
  await expect(tabs.getByRole('tab', { name: '关系图谱' })).toHaveAttribute('aria-selected', 'true')
  await tabs.getByRole('tab', { name: '记忆库' }).click()
  await expect(page).toHaveURL('/memories/onebot')
  await expect(page.getByRole('button', { name: /^查看画像 / })).toContainText('onebot')
})

test('legacy person links retain node and edge focus across palette changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await setup(page)
  await page.addInitScript(() => {
    const stroke = CanvasRenderingContext2D.prototype.stroke
    CanvasRenderingContext2D.prototype.stroke = function (...args) {
      if (this.canvas.closest('.graph-canvas')) {
        // Selected node and edge use distinct stroke widths on the same canvas.
        const colors = this.canvas.strokes ??= new Map()
        if (!colors.has(this.strokeStyle)) colors.set(this.strokeStyle, new Set())
        colors.get(this.strokeStyle).add(this.lineWidth)
      }
      return stroke.apply(this, args)
    }
  })
  let loads = 0
  const id = 'qq-official_user_1906510453_B'
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/relations?**', route => {
    loads++
    return route.fulfill({ json: { nodes: [{ id: 'self', name: '云团' }, { id, name: '吾鱼' }], edges: [{ from: 'self', to: id, familiar: 0.4 }] } })
  })
  await page.goto('/relations?person=' + id)
  await expect(page).toHaveURL('/relations/qq_official?person=' + id)
  await expect(page.getByRole('region', { name: '人物详情' }).getByRole('heading', {level: 2})).toHaveText('吾鱼')
  const canvas = page.locator('.graph-canvas canvas')
  const expectFocus = async color => {
    await expect.poll(() => canvas.evaluate((el, color) => el.strokes?.get(color)?.size || 0, color)).toBeGreaterThanOrEqual(2)
  }
  await expectFocus('#194720')
  await page.getByRole('button', { name: '切换主题', exact: true }).click()
  await expectFocus('#ccf9aa')
  await expect(page.getByRole('region', { name: '人物详情' }).getByRole('heading', {level: 2})).toHaveText('吾鱼')
  expect(loads).toBe(1)
  expect(errors).toEqual([])
})

test('JSON details preserve valid data and report clipboard failure honestly', async ({ page }) => {
  await setup(page)
  await page.goto('/trace')
  const code = detail(page).locator('code')
  await expect(code).toBeVisible()
  expect(JSON.parse(await code.textContent())).toEqual(events[0].payload)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied') } } }))
  const copy = detail(page).getByRole('button', { name: /^(复制|已复制)$/ })
  await copy.click()
  await expect(page.getByRole('alert').filter({ hasText: '复制失败，请重试' })).toBeVisible()
  await expect(copy).toHaveText('复制')
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { localStorage.setItem('copied-test-json', text) } } }))
  await copy.click()
  await expect(copy).toHaveText('已复制')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('copied-test-json')))).toEqual(events[0].payload)
  await expect(page.getByText('复制失败，请重试')).toHaveCount(0)
})

test('separate review readers and recovery outcomes remain legible on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  const trace = { requests: [], events: [
    ...[0, 2, undefined].map((attempts, i) => ({
      ...events[0], id: 18 - i,
      payload: { ...events[0].payload, anchor_msg_id: 88 - i,
        policy: { review_requested: true, length_recovery: ['recovered', 'failed'][i] },
        timing: { review_saved: true, review_attempts: attempts, review_ms: [410, 2019][i],
          chat_recovery: ['failed', 'recovered'][i] } }
    })),
    { id: 15, ts: 1800000000, kind: 'ChatLengthRecovery', payload: { source_msg_id: 87, recovered: true } },
    { id: 14, ts: 1800000000, kind: 'ImageReviewCompleted', payload: { source_msg_id: 88, attempts: 0, elapsed_ms: 410 } },
  ] }
  const writes = await setup(page, false, trace)
  await page.goto('/trace')
  const timing = detail(page).getByRole('group', { name: '响应耗时' })
  await expect(timing).toContainText('本机识字 · 复看 410 ms')
  await expect(timing).toContainText('决策截断已恢复')
  await expect(timing).toContainText('正文截断未恢复')
  await entries(page).nth(1).click()
  await expect(timing).toContainText('视觉模型 2 次 · 复看 2019 ms')
  await expect(timing).toContainText('正文截断已恢复')
  await expect(timing).toContainText('决策截断未恢复')
  expect(await timing.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await entries(page).nth(2).click()
  await expect(timing).toContainText('已重新读图')
  await expect(timing).not.toContainText(/本机识字|视觉模型|截断/)
  await expect(entries(page).nth(3)).toContainText('消息 #87 · 已恢复短答')
  await expect(entries(page).nth(4)).toContainText('消息 #88 · 本机识字 · 410 ms')
  expect(writes).toEqual([])
})

test('a review request displays success only with a matching new pixel record', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 })
  const trace = { requests: [], events: [true, false, false].map((saved, i) => ({
    ...events[0], id: 8 - i,
    payload: { ...events[0].payload, trigger: 'immediate', anchor_msg_id: 18 - i,
      policy: { compact: 'review_text', review_requested: true },
      timing: { ...events[0].payload.timing, review_saved: saved, ...(i === 2 ? { review_failure: 'image_download', first_reply_secs: null } : {}) } }
  })) }
  const writes = await setup(page, false, trace)
  await page.goto('/trace')
  const timing = detail(page).getByRole('group', { name: '响应耗时' })
  await expect(timing).toContainText('复看文字')
  await expect(timing).toContainText('已重新读图')
  await expect(timing).not.toContainText('未取得复看记录')
  await entries(page).nth(1).click()
  await expect(timing).toContainText('未取得复看记录')
  await expect(timing).not.toContainText('已重新读图')
  await entries(page).nth(2).click()
  await expect(timing).toContainText('无法读取原图')
  await expect(timing).not.toContainText('未取得复看记录')
  expect(await timing.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(writes).toEqual([])
})

test('source and queue show real author, batch and uncertainty without replay', async ({ page }) => {
  const writes = await setup(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/trace')
  await expect(page.getByText('群聊 30 秒', { exact: true })).toBeVisible()
  await expect(page.getByText('消息 #18 · 群聊 42')).toBeVisible()
  await expect(detail(page).getByRole('group', { name: '决策来源' })).toContainText('小冰猪')
  await expect(detail(page).getByRole('group', { name: '决策来源' })).toContainText('群聊批次 · 3 条')
  await expect(detail(page)).toContainText('自然接话')
  await expect(detail(page)).toContainText('群聊活跃')
  await expect(detail(page)).toContainText('计划表情: 云团专属 · 比心')
  const timing = detail(page).getByRole('group', { name: '响应耗时' })
  for (const label of ['首条回复 约 7 秒', '消息到决策完成 约 6 秒', '决策 820 ms', '判断模型累计 701 ms', '对话和识图累计 570 ms', '对话和识图单次最长 330 ms', '模型最长排队 0 ms', '多次调用可能并行']) {
    await expect(timing).toContainText(label)
  }
  await expect(detail(page)).toContainText('初选记忆 2 条')
  await expect(detail(page)).toContainText('补查命中 1 条')
  await expect(detail(page)).toContainText('近期火气 24/100')
  await expect(detail(page)).toContainText('近2分钟 12 条 · 3 人')
  await expect(detail(page)).toContainText('参与间隔 45 秒')
  await page.screenshot({ path: 'test-results/trace-desktop.png', fullPage: true })
  await entries(page).nth(1).click()
  await expect(detail(page)).toContainText('判断未完成')
  await expect(detail(page)).not.toContainText('补查命中')
  await expect(detail(page)).toContainText('即时请求')
  await expect(detail(page).getByText('保持安静', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '待判断 3' }).click()
  await expect(queue(page)).toContainText('小冰猪')
  await expect(queue(page)).toContainText('等待重试')
  await page.getByRole('button', { name: '待核实 1' }).click()
  await expect(page.getByRole('button', { name: '待核实 1' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '待判断 3' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '待核实 1' }).getByText('1', { exact: true })).toHaveCSS('color', 'rgb(190, 51, 59)')
  await expect(queue(page)).toContainText('上一次操作结果未知')
  await expect(queue(page)).not.toContainText('刚才的问题还有一条补充')
  await expect(page.getByRole('button', { name: /重新执行|重试操作/ })).toHaveCount(0)
  await page.getByRole('button', { name: '已停止重试 1' }).click()
  await expect(queue(page)).toContainText('累计失败 11 次')
  await expect(queue(page)).toContainText('已达到自动判断失败上限')
  await expect(queue(page)).not.toContainText('后重试')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('tab', { name: '消息处理' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: '决策记录' }).click()
  await entries(page).first().click()
  await expect(detail(page)).toContainText('自然接话')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/trace-mobile.png', fullPage: true })
  expect(writes).toEqual([])
})

test('status error does not invent an empty healthy queue', async ({ page }) => {
  await setup(page, true)
  await page.goto('/trace')
  await expect(page.getByText('暂时无法读取队列', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '待判断 —' })).toBeVisible()
})

test.describe('history date', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('jumps to a local calendar day, keeps its cursor in range, and restores live view', async ({ page }) => {
    const trace = { requests: [], socket: null }
    await setup(page, false, trace)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/trace')
    await expect(entries(page).first()).toContainText('接上公开话题')
    const date = page.getByLabel('决策日期')
    await date.fill('2026-03-08')
    await expect(entries(page).first()).toContainText('当天较晚的判断')
    const from = Date.parse('2026-03-08T00:00:00-05:00') / 1000
    const until = Date.parse('2026-03-09T00:00:00-04:00') / 1000
    expect(Object.fromEntries(trace.requests.at(-1))).toEqual({ limit: '50', from_ts: String(from), until_ts: String(until) })
    trace.socket.send(JSON.stringify({ kind: 'DecisionMade', action: 'reply', reason: '当天以外的实时记录' }))
    await page.getByRole('button', { name: '加载更早记录' }).click()
    await expect(entries(page)).toHaveCount(2)
    await expect(entries(page).last()).toContainText('当天较早的判断')
    expect(trace.requests.at(-1).get('before_id')).toBe('12')
    expect(trace.requests.at(-1).get('from_ts')).toBe(String(from))
    expect(trace.requests.at(-1).get('until_ts')).toBe(String(until))
    await expect(page.getByRole('button', { name: '加载更早记录' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '清除日期' }).click()
    await expect(entries(page).first()).toContainText('接上公开话题')
    expect(trace.requests.at(-1).has('from_ts')).toBe(false)
    trace.socket.send(JSON.stringify({ kind: 'DecisionMade', action: 'reply', reason: '恢复后的实时记录' }))
    await expect(entries(page).first()).toContainText('恢复后的实时记录')
  })
})

test('live and HTTP copies merge by message ID and retain the history cursor', async ({ page }) => {
  const trace = { requests: [], socket: null }
  await setup(page, false, trace)
  const first = { kind: 'MessageReceived', msg_id: 101, chat_id: '42', chat_type: 'group', text: '1', ts: Math.floor(Date.now() / 1000) }
  const row = { id: 201, kind: first.kind, payload: first, ts: first.ts }
  let release
  const gate = new Promise(resolve => { release = resolve })
  const requests = []
  await page.route('**/api/events?**', async route => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    if (!params.has('before_id')) await gate
    return route.fulfill({ json: { events: params.has('before_id')
      ? [row, { ...row, id: 200, payload: { ...first, msg_id: 100, text: '更早消息' } }]
      : [row], has_more: !params.has('before_id') } })
  })
  await page.goto('/trace')
  await expect.poll(() => requests.length > 0 && Boolean(trace.socket)).toBe(true)
  trace.socket.send(JSON.stringify(first))
  trace.socket.send(JSON.stringify({ ...first, msg_id: 102, text: '加载期间的新消息' }))
  await expect(timeline(page).getByText('加载期间的新消息', { exact: true })).toBeVisible()
  release()
  await expect(page.getByRole('button', { name: '刷新', exact: true })).not.toHaveAttribute('disabled', '')
  await expect(page.getByText('2 条记录', { exact: true })).toBeVisible()
  await expect(entries(page)).toHaveCount(2)
  await page.getByRole('button', { name: '加载更早记录' }).click()
  await expect(entries(page)).toHaveCount(3)
  expect(requests.at(-1).get('before_id')).toBe('201')
  trace.socket.send(JSON.stringify(first))
  trace.socket.send(JSON.stringify({ ...first, msg_id: 103 }))
  await expect(entries(page)).toHaveCount(4)
  await expect(timeline(page).getByText('1', { exact: true })).toHaveCount(2)
})

test('parameters display server policy without saving read-only fields', async ({ page }) => {
  const writes = await setup(page)
  await page.goto('/params')
  await expect(page.getByText('每 30 秒', { exact: true })).toBeVisible()
  await expect(page.getByText('即时处理', { exact: true })).toBeVisible()
  await expect(page.getByText('3 次', { exact: true })).toBeVisible()
  await expect(page.getByText('10 分钟', { exact: true })).toBeVisible()
  await expect(page.getByText('40 条 / 10000 字符', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存运行参数' }).click()
  await expect(page.getByText(/已保存/)).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0].config.pipeline).toEqual({ per_chat_queue_cap: 32, self_msg_ids_cap: 512, decision_cost_per_min_init: 30 })
})

async function checkChannelSurface(card, name) {
  const title = card.getByRole('heading', { name, exact: true })
  await expect(card).toHaveCSS('background-image', /radial-gradient/)
  await expect(title).toHaveCSS('background-image', 'none')
  await expect(title).toHaveCSS('box-shadow', 'none')
  await expect(title).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
}

test('native channel cards stay readable on mobile and retry a partial failure without duplicate reads', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await setup(page)
  let reads = 0
  await page.route('**/api/platforms', route => route.fulfill({json:{platforms:[
    {id:'onebot',state:'online',account:'12345678'}, {id:'qq_official',state:'disabled'},
  ]}}))
  await page.route('**/api/memories/platforms', route => {
    reads++
    return reads === 1 ? route.fulfill({status:503,json:{}}) : route.fulfill({json:{platforms:[
      {id:'onebot',people:301,memories:623,summaries:9,nodes:402,edges:0},
    ]}})
  })
  await page.goto('/relations')
  const onebot = page.getByRole('article',{name:'OneBot 11'})
  const qq = page.getByRole('article',{name:'QQ 官方机器人'})
  await expect(onebot).toContainText('12345678')
  await expect(page.getByRole('alert')).toHaveText('无法读取平台统计数据')
  await page.getByRole('button',{name:'重试'}).click()
  await expect(onebot).toContainText('623 / 9')
  await expect(qq).toContainText('未启用')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('[data-screen="PlatformHub"]')).toHaveCount(0)
  expect(await onebot.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  const first = await onebot.boundingBox()
  expect((await qq.boundingBox()).y).toBeGreaterThanOrEqual(first.y + first.height)
  await page.getByRole('button',{name:'切换主题',exact:true}).click()
  await expect(page.locator('html')).toContainClass('dark')
  await checkChannelSurface(onebot, 'OneBot 11')
  await checkChannelSurface(qq, 'QQ 官方机器人')
  await onebot.screenshot({ path: '../data/artifacts/admin-layout-channel-dark.png' })
  expect(reads).toBe(2)
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect.poll(() => reads).toBe(3)
})

test('returning to a channel shows the last snapshot only while fetching new counts', async ({page}) => {
  await setup(page)
  await page.addInitScript(() => localStorage.setItem('yt_admin_navigation','expanded'))
  let reads = 0, release
  const gate = new Promise(resolve => { release=resolve })
  await page.route('**/api/platforms', route => route.fulfill({json:{platforms:[{id:'onebot',state:'online'}]}}))
  await page.route('**/api/memories/platforms', async route => {
    const people = ++reads === 1 ? 201 : 202
    if (people === 202) await gate
    return route.fulfill({json:{platforms:[{id:'onebot',people}]}})
  })
  await page.goto('/memories')
  const card = page.getByRole('article',{name:'OneBot 11'})
  await expect(card).toContainText('201')
  const logo = page.locator('.yt-brand-logo').first()
  await expect(logo).toHaveAttribute('src', /\/icons\/180\.[0-9a-f]+\.png$/)
  await expect.poll(() => logo.evaluate(el => el.naturalWidth)).toBe(180)
  await page.getByRole('link',{name:'知识库',exact:true}).click()
  await expect(page.getByRole('heading',{level:1,name:'知识库'})).toBeVisible()
  await page.goBack()
  try {
    await expect.poll(() => reads).toBe(2)
    await expect(card).toContainText('201')
    await expect(page.getByRole('button',{name:'刷新中…'})).toBeVisible()
  } finally { release() }
  await expect(card).toContainText('202')
  await expect(card).not.toContainText('201')
  expect(reads).toBe(2)
})
