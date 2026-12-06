import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

const policy = { max_failures: 3, max_pending_age_secs: 600, group_interval_secs: 30, periodic_concurrency: 2, max_batch_messages: 40, max_batch_chars: 10000, direct_mode: 'immediate' }
const counts = { pending: 3, deciding: 1, executing: 0, uncertain: 1, failed: 1, retry_waiting: 1 }
const pending = { msg_id: 21, chat_id: '42', chat_type: 'group', sender_pid: 'p_2001', sender_name: '小冰猪', text: '刚才的问题还有一条补充', ts: 1800000000, state: 'pending', retry_at: 4102444800, attempts: 2 }
const uncertain = { ...pending, msg_id: 22, sender_name: '猫猫', text: '上一次操作结果未知', state: 'uncertain', retry_at: 0 }
const stopped = { ...pending, state: 'failed', text: '已停止的旧消息', retry_at: 0, attempts: 11, error: '已达到自动判断失败上限' }
const events = [{ id: 3, kind: 'DecisionMade', ts: 1800000000, payload: { trigger: 'periodic', anchor_msg_id: 18, chat_id: '42', chat_type: 'group', sender_pid: 'p_2001', sender_name: '小冰猪', batch_message_ids: [16, 17, 18], action: 'reply', reason: '接上公开话题', reply_mode: 'social', policy: { suggested_action: 'reply', activity: { level: 'lively', human_messages_2min: 12, active_speakers_2min: 3 }, cooldown_secs: 45, meme_plan: { category: '比心', scope: 'self', requested: false }, notes: [] }, fallback: false } }, { id: 2, kind: 'DecisionMade', ts: 1800000000, payload: { trigger: 'immediate', anchor_msg_id: 15, chat_id: '42', chat_type: 'private', sender_name: '猫猫', action: 'ignore', reason: '模型暂时不可用', fallback: true } }]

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
    await expect(page.locator('.tl-item')).toHaveCount(2)
    await expect(page.locator('.trace-events')).not.toContainText(chatId)
    await expect(page.locator('.trace-detail')).toContainText(chatId)
    if (width >= 900) {
      const nav = page.getByRole('navigation', { name: '主导航' })
      await expect(nav).not.toHaveClass(/is-collapsed/)
      for (const name of ['机器人管理', '运行控制台', '决策追踪']) {
        const link = nav.getByRole('link', { name, exact: true })
        expect(await link.evaluate(el => {
          const text=el.querySelector('.yt-rail-label'),icon=el.querySelector('svg')
          const t=text.getBoundingClientRect(),i=icon.getBoundingClientRect()
          return text.scrollWidth<=text.clientWidth && i.right<t.left && Math.abs((i.top+i.height/2)-(t.top+t.height/2))<3
        })).toBe(true)
      }
      // Selection is keyboard accessible without dispatching any work.
      await page.locator('.tl-item').nth(1).focus()
      await page.keyboard.press('Enter')
      await expect(page.locator('.tl-item').nth(1)).toHaveAttribute('aria-pressed', 'true')
    }
    for (const selector of ['.yt-content', '.trace-events', '.trace-detail']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth<=el.clientWidth+1)).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await mkdir('../data/artifacts', { recursive: true })
    await page.screenshot({ path: `../data/artifacts/admin-layout-${width}.png` })
    if (width===1280) {
      await page.getByRole('button', { name: '切换主题', exact: true }).click()
      await page.mouse.move(500, 100)
      await expect(page.locator('.tl-card').first()).toHaveCSS('background-color', 'rgb(32, 33, 36)')
      await expect(page.locator('.yt-rail-label').first()).toHaveCSS('color', 'rgb(209, 213, 219)')
      await page.screenshot({ path: '../data/artifacts/admin-layout-dark.png' })
    }
    expect(writes).toEqual([])
  })
}

test('JSON details preserve valid data and report clipboard failure honestly', async ({ page }) => {
  await setup(page)
  await page.goto('/trace')
  const code = page.locator('.trace-detail .json-view code')
  await expect(code).toBeVisible()
  expect(JSON.parse(await code.textContent())).toEqual(events[0].payload)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied') } } }))
  const copy = page.locator('.trace-detail .json-copy')
  await copy.click()
  await expect(page.getByRole('alert').filter({ hasText: '复制失败，请重试' })).toBeVisible()
  await expect(copy).toHaveText('复制')
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { localStorage.setItem('copied-test-json', text) } } }))
  await copy.click()
  await expect(copy).toHaveText('已复制')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('copied-test-json')))).toEqual(events[0].payload)
  await expect(page.getByText('复制失败，请重试')).toHaveCount(0)
})

test('source and queue show real author, batch and uncertainty without replay', async ({ page }) => {
  const writes = await setup(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/trace')
  await expect(page.getByText('群聊 30 秒', { exact: true })).toBeVisible()
  await expect(page.getByText('消息 #18 · 群聊 42')).toBeVisible()
  await expect(page.locator('.decision-source')).toContainText('小冰猪')
  await expect(page.locator('.decision-source')).toContainText('群聊批次 · 3 条')
  await expect(page.locator('.trace-detail')).toContainText('自然接话')
  await expect(page.locator('.trace-detail')).toContainText('群聊活跃')
  await expect(page.locator('.trace-detail')).toContainText('计划表情: 云团专属 · 比心')
  await expect(page.locator('.trace-detail')).toContainText('近2分钟 12 条 · 3 人')
  await expect(page.locator('.trace-detail')).toContainText('参与间隔 45 秒')
  await page.screenshot({ path: 'test-results/trace-desktop.png', fullPage: true })
  await page.locator('.tl-item').nth(1).click()
  await expect(page.locator('.trace-detail')).toContainText('判断未完成')
  await expect(page.locator('.trace-detail')).toContainText('即时请求')
  await expect(page.locator('.trace-detail').getByText('保持安静', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '待判断 3' }).click()
  await expect(page.locator('.queue-list')).toContainText('小冰猪')
  await expect(page.locator('.queue-list')).toContainText('等待重试')
  await page.getByRole('button', { name: '待核实 1' }).click()
  await expect(page.locator('.queue-list')).toContainText('上一次操作结果未知')
  await expect(page.locator('.queue-list')).not.toContainText('刚才的问题还有一条补充')
  await expect(page.getByRole('button', { name: /重新执行|重试操作/ })).toHaveCount(0)
  await page.getByRole('button', { name: '已停止重试 1' }).click()
  await expect(page.locator('.queue-list')).toContainText('累计失败 11 次')
  await expect(page.locator('.queue-list')).toContainText('已达到自动判断失败上限')
  await expect(page.locator('.queue-list')).not.toContainText('后重试')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByText('决策记录', { exact: true }).click()
  await page.locator('.tl-item').first().click()
  await expect(page.locator('.trace-detail')).toContainText('自然接话')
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
    await expect(page.locator('.tl-item').first()).toContainText('接上公开话题')
    const date = page.getByLabel('决策日期')
    await date.fill('2026-03-08')
    await expect(page.locator('.tl-item').first()).toContainText('当天较晚的判断')
    const from = Date.parse('2026-03-08T00:00:00-05:00') / 1000
    const until = Date.parse('2026-03-09T00:00:00-04:00') / 1000
    expect(Object.fromEntries(trace.requests.at(-1))).toEqual({ limit: '50', from_ts: String(from), until_ts: String(until) })
    trace.socket.send(JSON.stringify({ kind: 'DecisionMade', action: 'reply', reason: '当天以外的实时记录' }))
    await page.getByRole('button', { name: '加载更早记录' }).click()
    await expect(page.locator('.tl-item')).toHaveCount(2)
    await expect(page.locator('.tl-item').last()).toContainText('当天较早的判断')
    expect(trace.requests.at(-1).get('before_id')).toBe('12')
    expect(trace.requests.at(-1).get('from_ts')).toBe(String(from))
    expect(trace.requests.at(-1).get('until_ts')).toBe(String(until))
    await expect(page.getByRole('button', { name: '加载更早记录' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '清除日期' }).click()
    await expect(page.locator('.tl-item').first()).toContainText('接上公开话题')
    expect(trace.requests.at(-1).has('from_ts')).toBe(false)
    trace.socket.send(JSON.stringify({ kind: 'DecisionMade', action: 'reply', reason: '恢复后的实时记录' }))
    await expect(page.locator('.tl-item').first()).toContainText('恢复后的实时记录')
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
  await expect(page.locator('.tl-text').filter({ hasText: '加载期间的新消息' })).toBeVisible()
  release()
  await expect(page.getByRole('button', { name: '刷新', exact: true })).not.toHaveAttribute('disabled', '')
  await expect(page.locator('.yt-page-sub')).toContainText('2 条记录')
  await expect(page.locator('.tl-item')).toHaveCount(2)
  await page.getByRole('button', { name: '加载更早记录' }).click()
  await expect(page.locator('.tl-item')).toHaveCount(3)
  expect(requests.at(-1).get('before_id')).toBe('201')
  trace.socket.send(JSON.stringify(first))
  trace.socket.send(JSON.stringify({ ...first, msg_id: 103 }))
  await expect(page.locator('.tl-item')).toHaveCount(4)
  await expect(page.locator('.tl-text').filter({ hasText: /^1$/ })).toHaveCount(2)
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
