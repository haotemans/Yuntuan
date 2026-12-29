import { test, expect } from '@playwright/test'
import { expectAutofillSurface } from './autofill.js'

const zeros = { succeeded: 0, failed: 0, pending: 0, unknown: 0 }

function fixture(days) {
  const file = { name: 'file.export', category: 'core', kind: 'tool', requires: [], enabled: true, scoped: false }
  return {
    days, to: 1798500000, configured: { decision: true, chat: true, agent: true, sandbox: false },
    self: {
      models: 1719, timed: 52, usage: { decision: 1594, chat: 125, other: 0, agent: 0, tokens: 18199354 },
      truncation: { recovered: 8, failed: 2 },
      chat_truncation: { recovered: 3, failed: 0 },
      memories: 12, pending_memories: 1, files: days * 2, images: 9, reviews: 3, failed_images: 0, failed_reviews: 1,
      calls: { ...zeros, succeeded: 19, failed: 1 },
    },
    channels: [
      { id: 'onebot', state: 'offline', declared: ['image', 'group_moderation'], incoming: 42, replies: 8,
        turns: 4, response: { addressed: null, other: { count: 4, median_secs: 7.5, p90_secs: 12 } },
        calls: { ...zeros, succeeded: 3 }, deliveries: { ...zeros, failed: 1 } },
      { id: 'qq_official', state: 'online', declared: ['image'], incoming: 68, replies: 16,
        turns: 10, response: { addressed: { count: 7, median_secs: 3, p90_secs: 9 }, other: { count: 3, median_secs: 12, p90_secs: 29 } },
        calls: { ...zeros, failed: 1 }, deliveries: { ...zeros, succeeded: 6, unknown: 2 } },
      { id: 'unassigned', state: 'unknown', declared: null, incoming: 1, replies: 0, turns: 0,
        response: { addressed: null, other: null }, calls: zeros, deliveries: zeros },
    ],
    inventory: [
      file, { ...file, name: 'image.generate', kind: 'skill', requires: ['image'], scoped: true },
      { ...file, name: 'qq.membership', category: 'channel', requires: ['group_moderation'], enabled: false },
      ...Array.from({ length: 9 }, (_, i) => ({ ...file, name: 'test.' + 'long'.repeat(16) + i })),
    ],
    unclassified: { ...zeros, succeeded: 2 },
    handoffs: [
      { task_id: 'task42', revision: 3, files: 0, channel: 'qq_official', delivery: 'unknown', ts: 1798500000 },
      { task_id: 'task42', revision: 2, files: 1, channel: 'onebot', delivery: 'none', ts: 1798499990 },
    ],
  }
}

async function setup(page, get) {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/capabilities/ledger') {
      expect(route.request().method()).toBe('GET')
      expect(route.request().headers().authorization).toBe('Bearer test-only')
      const days = Number(url.searchParams.get('days'))
      return get ? get(route, days) : route.fulfill({ json: fixture(days) })
    }
    if (url.pathname === '/api/dashboard') return route.fulfill({ json: {
      mood: 'calm', messages_in_today: 7, messages_out_today: 1, decision_calls_today: 1, active_tasks: 0,
    } })
    return route.fulfill({ json: { events: [], tasks: [] } })
  })
}

const region = (page, name) => page.getByRole('region', { name, exact: true })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const files = page => region(page, '云团自己的账').getByRole('group', { name: '文件成果' })

test('ownership survives channel switching and each task revision keeps its own outcome', async ({ page }) => {
  await setup(page)
  await page.goto('/dashboard')
  await page.getByRole('main').getByRole('link', { name: '能力账本' }).click()
  await expect(page).toHaveURL(/\/capabilities$/)
  await expect(page.getByRole('heading', { name: '能力账本', level: 1 })).toBeVisible()
  const channel = region(page, '渠道账')
  const inventory = region(page, '能力清单')
  await expect(files(page)).toContainText('14')
  await expect(page.getByText(/另有 2 次调用缺少归属证据/)).toBeVisible()
  await expect(channel.getByText('已连接', { exact: true })).toBeVisible()
  await expect(channel.getByRole('group', { name: '任务交付' })).toContainText('未知 2')
  const own = region(page, '云团自己的账')
  await expect(own).not.toHaveCSS('background-image', 'none')
  for (const book of [own, channel]) {
    const heading = book.getByRole('heading', { level: 2 })
    await expect(heading).toHaveCSS('background-image', 'none')
    await expect(heading).toHaveCSS('box-shadow', 'none')
    await expect(heading).toHaveCSS('animation-name', 'none')
  }
  await expect(inventory.getByText('协议支持 发送图片')).toBeVisible()
  await expect(inventory.getByText('限制会话')).toBeVisible()
  await button(page, '下一页').click()
  await expect(inventory.getByText('2 / 2')).toBeVisible()
  await page.getByLabel('查找能力').fill('file')
  await expect(inventory.getByText('file.export')).toBeVisible()
  await expectAutofillSurface(page, 'input[placeholder="按名称或协议查找"]')
  await page.getByLabel('查找能力').fill('')
  await button(page, '渠道专属').click()
  await expect(inventory.getByText('协议缺少 群管理')).toBeVisible()
  await expect(inventory.getByText('开关关闭')).toBeVisible()
  await button(page, 'OneBot 11').click()
  await expect(channel.getByText('未连接', { exact: true })).toBeVisible()
  await expect(inventory.getByText('协议支持 群管理')).toBeVisible()
  await expect(channel.getByRole('group', { name: '任务交付' })).toContainText('失败 1')
  await button(page, '未归属渠道').click()
  await expect(channel.getByText('协议声明未知')).toBeVisible()
  await expect(inventory.getByText(/协议未知/)).toBeVisible()
  await expect(files(page)).toContainText('14')
  const row = n => page.getByRole('link', { name: '查看任务 task42 版本 ' + n })
  await expect(row(3)).toContainText('送达未知')
  await expect(row(2)).toContainText('未请求发送')
  await expect(row(2)).toContainText('文件 1')
  await row(2).click()
  await expect(page).toHaveURL(/\/tasks\?task=task42$/)
})

test('usage details stay global while first-reply times and volume follow the selected channel', async ({ page }) => {
  await setup(page)
  await page.goto('/capabilities')
  const own = region(page, '云团自己的账'), channel = region(page, '渠道账')
  const group = (parent, name) => parent.getByRole('group', { name, exact: true })
  await expect(group(own, '模型调用')).toContainText('1719')
  await expect(group(own, '待确认记忆')).toContainText('1')
  await expect(own).toContainText('复看失败记录 1 条')
  await expect(own).not.toContainText('自身能力调用')
  const usage = button(page, '模型用量明细')
  await expect(usage).toContainText('18,199,354')
  await usage.press('Enter')
  await expect(group(own, '模型调用分布')).toContainText('决策 1594 次')
  await expect(group(own, '模型调用分布')).toContainText('52 条会话耗时记录')
  await expect(group(own, '模型调用分布')).toContainText('决策截断 · 已恢复 8 次 · 未恢复 2 次')
  await expect(group(own, '模型调用分布')).toContainText('正文截断 · 已恢复 3 次 · 未恢复 0 次')
  await expect(group(own, '模型调用分布')).toContainText('送达情况另查渠道回执')
  await expect(group(channel, '回应轮次')).toContainText('10')
  await expect(group(channel, '回复消息')).toContainText('16')
  const timing = group(channel, '首条回复耗时')
  await expect(timing).toContainText('中位 3 秒 · P90 9 秒 · 7 轮')
  await button(page, 'OneBot 11').click()
  await expect(timing).toContainText('中位 7.5 秒')
  await expect(timing).toContainText('暂无样本')
  await expect(group(own, '模型调用')).toContainText('1719')
  await button(page, '未归属渠道').click()
  await expect(timing.getByText('暂无样本', { exact: true })).toHaveCount(2)
  await usage.click()
  await expect(group(own, '模型调用分布')).toHaveCount(0)
})

test('a stale period cannot replace the current ledger or fabricate zeroes after an error', async ({ page }) => {
  let release
  let failed = false
  await setup(page, (route, days) => {
    if (failed) return route.fulfill({ json: { days } })
    if (days === 1) return new Promise(resolve => { release = async () => {
      await route.fulfill({ json: fixture(days) })
      resolve()
    } })
    return route.fulfill({ json: fixture(days) })
  })
  await page.goto('/capabilities')
  await expect(files(page)).toContainText('14')
  await button(page, '近 24 小时').click()
  await expect.poll(() => !!release).toBe(true)
  await button(page, '近 30 天').click()
  await expect(files(page)).toContainText('60')
  const late = page.waitForResponse(r => r.url().includes('/capabilities/ledger?days=1'))
  await release()
  await late
  failed = true
  await button(page, '刷新').click()
  await expect(page.getByRole('alert')).toContainText('保留上次数据')
  await expect(files(page)).toContainText('60')
  await button(page, '近 7 天').click()
  await expect(page.getByRole('alert')).toContainText('暂时无法加载')
  await expect(region(page, '云团自己的账')).toHaveCount(0)
  failed = false
  await button(page, '刷新').click()
  await expect(files(page)).toContainText('14')
})

test('both books and the inventory remain usable on small screens with reduced motion', async ({ page }) => {
  await setup(page)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto('/capabilities')
  const own = region(page, '云团自己的账'), channel = region(page, '渠道账')
  await expect(own).toBeVisible()
  await expect(channel).toBeVisible()
  await expect(page.locator('html')).toContainClass('dark')
  await button(page, '模型用量明细').click()
  await expect(own).toContainText('聊天与识图 125 次')
  // Returning from desktop used to give both stacked cards the same height.
  // The card bounds didn't intersect, but their final text crossed the border.
  for (const width of [360, 1376, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await expect.poll(async () => {
      const a = await own.boundingBox(), b = await channel.boundingBox()
      return !!a && !!b && (width > 1000 ? b.x >= a.x + a.width - 1 : b.y >= a.y + a.height - 1)
    }).toBe(true)
    for (const book of [own, channel]) {
      await expect.poll(() => book.evaluate(node => {
        const border = node.getBoundingClientRect().bottom
        const content = node.lastElementChild.getBoundingClientRect().bottom
        return { padded: border - content >= 12, overflow: node.scrollHeight > node.clientHeight + 1 }
      })).toEqual({ padded: true, overflow: false })
    }
  }
  for (const el of [page.getByRole('main'), own, channel, region(page, '能力清单'), region(page, '成果与交付')]) {
    await expect.poll(() => el.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await button(page, '切换主题').click()
  await expect(page.locator('html')).not.toContainClass('dark')
  await expect(files(page)).toContainText('14')
  await button(page, 'OneBot 11').focus()
  await page.keyboard.press('Enter')
  await expect(channel.getByText('未连接', { exact: true })).toBeVisible()
})
