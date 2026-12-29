import { expectCenteredPanel } from './modal-geometry.js'
import { expect, test } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

async function openAdminNavigation(page,preference,heatmap){
  await page.addInitScript(value=>{localStorage.setItem('yt_token','test-only');if(value)localStorage.setItem('yt_sider',value)},preference)
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/events') return route.fulfill({ json: { events: [] } })
    if (pathname === '/api/dashboard/token-heatmap') {
      return heatmap ? heatmap(route) : route.fulfill({ json: usageSnapshot(28150, 356) })
    }
    return route.fulfill({ json: {
      messages_in_today: 1245, messages_out_today: 348, decision_calls_today: 415, active_tasks: 2,
      uptime_secs: 338641, mood: 'calm', cpu_percent: 12.8,
      platforms: [{ id: 'onebot', state: 'offline' }, { id: 'qq_official', state: 'online' }, { id: 'web_chat', state: 'online' }],
      hour_series: Array.from({ length: 24 }, (_, i) => ({ in: i * 17 % 84, out: i * 11 % 32 })),
    } })
  })
  await page.goto('/dashboard')
}

for (const width of [1440, 960, 390]) {
  test(`workspace landmarks, keyboard navigation and intrinsic layout at ${width}px`, async ({ page }) => {
    const errors=[];page.on('pageerror',error=>errors.push(error.message))
    await page.setViewportSize({width,height:1000})
    await page.emulateMedia({reducedMotion:'reduce'})
    await openAdminNavigation(page)
    await expect(page.getByRole('heading',{level:1,name:'总览',exact:true})).toHaveCount(1)
    await expect(page).toHaveTitle('总览 · 云团')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link',{name:'跳到主要内容'})).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading',{level:1,name:'总览',exact:true})).toBeFocused()
    const stats=page.getByRole('region',{name:'运行指标'}).getByRole('group')
    await expect(stats).toHaveCount(4)
    const summary = page.getByRole('group', { name: '总览摘要' })
    await expect(summary).toHaveCSS('animation-name', 'none')
    await expect(summary.locator('.stat-num').first()).toHaveText('1245')
    await expect(summary.locator('.stat-num').first()).toHaveCSS('font-family', /Figtree Variable/)
    const heatmap = page.getByRole('region', { name: 'Token 消耗热力图' })
    await expect(heatmap.getByRole('heading').locator('span').first()).toHaveCSS('font-family', /Figtree Variable/)
    await expect(page.getByRole('region', { name: '资源与模型消耗' }).locator('span').filter({ hasText: '12.8%' }))
      .toHaveCSS('font-family', /Figtree Variable/)
    await expect.poll(() => page.evaluate(() => [...document.fonts].some(face =>
      face.family.includes('Figtree') && face.status === 'loaded'
    ))).toBe(true)
    // NSH gives each action and its child text the same label. Only the action gets a ring.
    for (const label of ['能力账本', '刷新']) {
      const action = summary.getByRole(label === '刷新' ? 'button' : 'link', { name: label, exact: true })
      await expect(action).not.toHaveCSS('box-shadow', 'none')
      const text = action.getByText(label, { exact: true })
      await expect(text).toHaveCSS('box-shadow', 'none')
      await expect(text).toHaveCSS('border-top-width', '0px')
    }
    expect(await stats.evaluateAll(cards => cards.every(card =>
      getComputedStyle(card).boxShadow === 'none' &&
      getComputedStyle(card, '::after').content === 'none' &&
      !Array.from(card.querySelectorAll('*')).some(node => {
        const { width, height } = node.getBoundingClientRect()
        return width === 7 && height === 7
      })
    ))).toBe(true)
    expect(await page.getByRole('region',{name:'运行指标'}).evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    if(width===960) {
      // Viewport alone is not enough: expanding navigation narrows the content container.
      await page.getByRole('button',{name:'切换导航栏'}).click()
      const events=page.getByRole('group',{name:'消息与事件'})
      const resources=page.getByRole('region',{name:'资源与模型消耗'})
      await expect.poll(async()=>{
        const {y,height}=await events.boundingBox()
        return (await resources.boundingBox()).y >= y + height - 0.01
      }).toBe(true)
    }
    if(width<=960) {
      const rows=await stats.evaluateAll(elements=>elements.map(el=>Math.round(el.getBoundingClientRect().top)))
      expect(rows[0]).toBe(rows[1])
      expect(rows[2]).toBe(rows[3])
      expect(rows[2]).toBeGreaterThan(rows[0])
    }
    await expect(page.locator('.yt-hm-months span')).toHaveCount(12)
    await expect.poll(() => page.locator('.yt-hm-scroll').evaluate(grid => {
      const selected = grid.querySelector('.is-selected').getBoundingClientRect()
      const box = grid.getBoundingClientRect()
      const axis = grid.querySelector('.yt-hm-week-col').getBoundingClientRect()
      const latest = grid.querySelector('button:last-child').getBoundingClientRect()
      return Math.abs(axis.left - box.left) <= 1 && selected.left >= axis.right &&
        latest.right <= box.right + .5 && selected.bottom <= box.bottom && grid.scrollHeight <= grid.clientHeight + 1
    })).toBe(true)
    await expect(page.locator('.hourbars-svg title')).toHaveCount(24)
    await expect.poll(() => page.locator('.hb-tick:visible').evaluateAll(ticks =>
      ticks.length >= 10 && ticks.every(tick => tick.getBoundingClientRect().height >= 11)
    )).toBe(true)
    await page.getByRole('heading',{level:1,name:'总览',exact:true}).evaluate(el=>el.blur())
    fs.mkdirSync('../data/artifacts',{recursive:true})
    await page.screenshot({path:`../data/artifacts/modern-workspace-${width}.png`,animations:'disabled'})
    if (width === 390) {
      await heatmap.getByRole('button', { name: '7×24 时段' }).click()
      const visibleHours = () => heatmap.locator('.yt-hm-wh-header').evaluate(header => {
        const left = header.firstElementChild.getBoundingClientRect().right
        const right = header.closest('.yt-hm-scroll').getBoundingClientRect().right
        return Array.from(header.querySelectorAll('.yt-hm-wh-hr')).filter(el => {
          const box = el.getBoundingClientRect()
          return box.left >= left && box.right <= right
        }).map(el => el.textContent)
      })
      const half = start => Array.from({ length: 12 }, (_, i) => String(start + i).padStart(2, '0'))
      await expect.poll(visibleHours).toEqual(half(0))
      await heatmap.locator('.yt-hm-wh-cell').last().click()
      await heatmap.getByRole('button', { name: '52 周日度' }).click()
      await expect(heatmap.locator('.yt-hm-cell.is-selected')).toHaveCount(1)
      await heatmap.getByRole('button', { name: '7×24 时段' }).click()
      await expect.poll(visibleHours).toEqual(half(12))
      await expect(heatmap.getByRole('group', { name: '用量详情' })).toContainText('周日 23:00')
    }
    if(width>=900) {
      if(width!==960) await page.getByRole('button',{name:'切换导航栏'}).click()
      const nav=page.getByRole('navigation',{name:'主导航'})
      await expect(nav.getByRole('region',{name:'运行总览'})).toBeVisible()
      await nav.getByRole('link',{name:'记忆',exact:true}).click()
      await expect(nav.getByRole('region',{name:'OneBot 11'})).toBeVisible()
      await nav.getByRole('link',{name:'知识库',exact:true}).click()
      await expect(page).toHaveTitle('知识库 · 云团')
      await expect(nav.getByRole('group',{name:'页面导航'}).getByRole('link',{name:'知识库'})).toHaveAttribute('aria-current',/^(page|true)$/)
      await expect(page.getByRole('heading',{level:1})).toHaveCount(1)
    }
    expect(errors).toEqual([])
  })
}

test('system theme follows the OS until an explicit choice and survives reload',async({page})=>{
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await openAdminNavigation(page)
  await expect(page.locator('html')).toContainClass('dark')
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content','light dark')
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await expect(page.locator('html')).not.toContainClass('dark')
  await page.getByRole('button',{name:'切换主题',exact:true}).click()
  await expect(page.locator('html')).toContainClass('dark')
  await page.emulateMedia({colorScheme:'dark'})
  await page.emulateMedia({colorScheme:'light'})
  await expect(page.locator('html')).toContainClass('dark')
  await page.reload()
  await expect(page.locator('html')).toContainClass('dark')
  await expect(page.locator('html')).toHaveCSS('color-scheme','dark')
  await expect(page.locator('.yt-hm-cell.is-selected')).toBeVisible()
  await expect(page.locator('.stat-num').first()).toHaveText('1245')
  await page.evaluate(() => document.fonts.ready)
  fs.mkdirSync('../data/artifacts',{recursive:true})
  await page.screenshot({path:'../data/artifacts/modern-workspace-dark.png'})
  await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
  const domains = page.getByRole('group',{name:'功能域'})
  const overview = domains.getByRole('link',{name:'总览',exact:true})
  await expect(overview).toHaveAttribute('aria-current',/^(page|true)$/)
  await overview.focus()
  await expect(overview).toHaveCSS('outline-style','solid')
  expect(await domains.getByRole('link').first().evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration)<.001)).toBe(true)
  await page.getByRole('button',{name:'切换主题',exact:true}).click()
  expect(await page.evaluate(()=>localStorage.getItem('yt_theme'))).toBeNull()
  await page.emulateMedia({colorScheme:'dark',forcedColors:'none'})
  await expect(page.locator('html')).toContainClass('dark')
  // A different tab may pin the already-rendered scheme: metadata must update even without a color change.
  await page.evaluate(()=>{
    localStorage.setItem('yt_theme','dark')
    window.dispatchEvent(new StorageEvent('storage',{key:'yt_theme',newValue:'dark'}))
  })
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content','dark')
})

test('admin icons replace the legacy expanded preference and keep new explicit choices',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message))
  await openAdminNavigation(page,'expanded')
  const navigation=page.getByRole('navigation',{name:'主导航'})
  await expect(page.getByRole('button',{name:'切换导航栏'})).toHaveAttribute('aria-expanded','false')
  await expect(navigation.getByRole('group',{name:'页面导航'})).toHaveCount(0)
  const memoryDomain=navigation.getByRole('link',{name:'记忆',exact:true})
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await memoryDomain.hover()
  await expect(page.getByRole('tooltip',{name:'记忆',exact:true})).toBeVisible()
  const hintId=await memoryDomain.getAttribute('aria-describedby')
  await expect(page.locator(`[id="${hintId}"]`)).toHaveText('记忆')
  expect(await page.getByRole('tooltip',{name:'记忆',exact:true}).evaluate(el=>el.closest('[aria-label="主导航"]')===null)).toBe(true)
  await page.screenshot({path:'../data/artifacts/admin-icon-hints-desktop.png'})
  await page.mouse.move(450,200)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.keyboard.press('Tab');await memoryDomain.focus()
  await expect(page.getByRole('tooltip',{name:'记忆',exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(memoryDomain).toBeFocused()
  await page.setViewportSize({width:1280,height:540})
  await navigation.getByRole('link',{name:'配置',exact:true}).hover()
  await expect(page.getByRole('tooltip',{name:'配置',exact:true})).toBeVisible()
  await expect(navigation.getByRole('link',{name:'总览',exact:true})).toHaveAttribute('aria-current',/^(page|true)$/)
  await page.getByRole('button',{name:'切换导航栏',exact:true}).click()
  await expect(navigation.getByRole('group',{name:'页面导航'})).toBeVisible()
  await page.reload()
  await expect(navigation.getByRole('group',{name:'页面导航'})).toBeVisible()
  await page.getByRole('button',{name:'切换主题',exact:true}).hover()
  await expect(page.getByRole('tooltip',{name:'切换到深色主题',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'切换主题',exact:true}).click()
  await page.mouse.move(450,200)
  await page.getByRole('button',{name:'切换主题',exact:true}).hover()
  await expect(page.getByRole('tooltip',{name:'切换到浅色主题',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'管理员菜单',exact:true}).click()
  await expect(page.getByText('退出登录',{exact:true})).toBeVisible()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  expect(errors).toEqual([])
})

test.describe('touch administration',()=>{
test.use({hasTouch:true})
test('mobile admin navigation keeps touch labels and closes after choosing a page',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await openAdminNavigation(page,'collapsed')
  await page.getByRole('button',{name:'切换导航栏',exact:true}).tap()
  const navigation=page.getByRole('navigation',{name:'主导航'})
  const memories=navigation.getByRole('link',{name:'记忆库',exact:true}).first()
  await expect(memories.getByText('记忆库',{exact:true})).toBeVisible()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.screenshot({path:'../data/artifacts/admin-icon-hints-mobile.png'})
  await navigation.getByRole('link',{name:'总览',exact:true}).tap()
  await expect(navigation).toHaveCount(0)
})
})

test('authoritative hours survive a failed refresh and show the official connection independently',async ({page})=>{
  const state={fail:false,invalid:false,count:1400,reads:0,socket:null,offsetSeen:false}
  await page.addInitScript(()=>localStorage.setItem('yt_token','test-only'))
  await page.routeWebSocket('**/ws**',socket=>{state.socket=socket})
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url())
    if(url.pathname==='/api/dashboard'){
      state.reads++
      state.offsetSeen ||= url.searchParams.has('utc_offset_minutes')
      if(state.fail)return route.fulfill({status:500,json:{error:'temporary'}})
      if(state.invalid)return route.fulfill({json:{unexpected:true}})
      const hours=Array.from({length:24},()=>({in:0,out:0}));hours[12]={in:state.count,out:25}
      return route.fulfill({json:{messages_in_today:state.count,messages_out_today:25,decision_calls_today:154,active_tasks:0,
        mood:'calm',hour_series:hours,platforms:[{id:'onebot',state:'offline'},{id:'qq_official',state:'online'}]}})
    }
    return route.fulfill({json:url.pathname==='/api/events'?{events:[]}:{}})
  })
  await page.goto('/dashboard')
  const count=page.getByRole('group',{name:'今日接收消息'}).locator('.stat-num')
  await expect(count).toHaveText('1400')
  expect(state.offsetSeen).toBe(true)
  await expect(page.getByText('QQ 官方 Bot 已连接',{exact:true})).toBeVisible()
  await expect(page.getByText('OneBot 未连接',{exact:true})).toBeVisible()
  const bucket=page.locator('.hourbars-svg title')
  await expect(bucket.filter({hasText:'收到 1400 / 发送 25'})).toHaveCount(1)
  state.fail=true
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByText(/运行指标暂时无法加载.*保留上次成功的数据/)).toBeVisible()
  await expect(count).toHaveText('1400')
  await expect(bucket.filter({hasText:'收到 1400 / 发送 25'})).toHaveCount(1)
  await expect(page.getByText('今日暂无消息记录',{exact:true})).toHaveCount(0)
  state.fail=false;state.invalid=true
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByText(/运行指标返回格式异常/)).toBeVisible()
  await expect(count).toHaveText('1400')
  state.invalid=false;state.count=1401
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(count).toHaveText('1401')
  const gradients = page.getByRole('region',{name:'运行指标'}).locator('.sparkline linearGradient')
  await expect(gradients).toHaveCount(4)
  const stats = page.getByRole('region', { name: '运行指标' })
  await expect(stats.locator('.sparkline circle')).toHaveCount(0)
  const strokes = await stats.locator('.sparkline polyline').evaluateAll(lines => lines.map(line => getComputedStyle(line).stroke))
  expect(strokes).toHaveLength(4)
  expect(new Set(strokes).size).toBe(1)
  expect(strokes[0]).not.toBe('rgb(190, 51, 59)')
  expect(await gradients.evaluateAll(items => new Set(items.map(item => item.id)).size)).toBe(4)
  await expect(page.getByRole('alert').filter({hasText:'运行指标'})).toHaveCount(0)
  state.socket.send(JSON.stringify(received(2000,'已计入快照的消息')))
  await expect.poll(()=>state.reads).toBeGreaterThan(4)
  await expect(bucket.filter({hasText:'收到 1401 / 发送 25'})).toHaveCount(1)
  await expect(count).toHaveText('1401')
})

test('a slow metrics request does not block events and first-load failures are not empty data',async ({page})=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  await page.addInitScript(()=>localStorage.setItem('yt_token','test-only'))
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**',async route=>{
    const pathname=new URL(route.request().url()).pathname
    if(pathname==='/api/dashboard') {await gate;return route.fulfill({status:503,json:{error:'unavailable'}})}
    if(pathname==='/api/events')return route.fulfill({json:{events:[stored(received(77,'独立加载的事件'))]}})
    return route.fulfill({json:{}})
  })
  await page.goto('/dashboard')
  await expect(page.getByRole('group', { name: '事件摘要' }).filter({hasText:'独立加载的事件'})).toBeVisible()
  await expect(page.locator('.stat-num')).toHaveText(['—','—','—','—'])
  release()
  await expect(page.getByText(/运行指标暂时无法加载/)).toBeVisible()
  await expect(page.locator('.stat-num')).toHaveText(['—','—','—','—'])
  await expect(page.getByText('今日暂无消息记录',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'刷新',exact:true})).toBeEnabled()
})

test('failed metrics and events show unavailable placeholders rather than fabricated zero statistics',async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('yt_token','test-only'))
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**',route=>route.fulfill({status:500,json:{error:'unavailable'}}))
  await page.goto('/dashboard')
  await expect(page.getByText('消息统计暂不可用',{exact:true})).toBeVisible()
  await expect(page.getByText('事件流暂不可用',{exact:true})).toBeVisible()
  await expect(page.getByText('今日暂无消息记录',{exact:true})).toHaveCount(0)
  await expect(page.locator('.stat-num')).toHaveText(['—','—','—','—'])
  await expect(page.getByText('连接状态待更新',{exact:true})).toBeVisible()
})

function received(msgId, text = '1') {
  return { kind: 'MessageReceived', msg_id: msgId, chat_id: '42', chat_type: 'group',
    sender_pid: 'p_2001', text, ts: Math.floor(Date.now() / 1000) }
}
function stored(event, id = event.msg_id) {
  return { id, kind: event.kind, payload: event, ts: event.ts }
}
async function eventFixture(page, waitForSnapshot = null) {
  const first = received(11)
  const state = { socket: null, inbound: 1, reads: 0, eventsRequested: false }
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', socket => { state.socket = socket })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/dashboard') {
      state.reads++
      return route.fulfill({ json: { messages_in_today: state.inbound, messages_out_today: 0,
        decision_calls_today: 0, active_tasks: 0, mood: 'calm' } })
    }
    if (url.pathname === '/api/events') {
      state.eventsRequested = true
      if (waitForSnapshot) await waitForSnapshot
      return route.fulfill({ json: { events: [stored(first)] } })
    }
    return route.fulfill({ json: {} })
  })
  return { state, first }
}

test('dashboard deltas keep the newest eight messages across bursts', async ({ page }) => {
  const { state } = await eventFixture(page)
  await page.goto('/dashboard')
  const feed = page.getByRole('group', { name: '事件摘要' })
  await expect(feed).toHaveText(['1'])
  for (let id = 12; id <= 24; id++) state.socket.send(JSON.stringify(received(id, '记录' + id)))
  await expect(feed).toHaveText(Array.from({ length: 8 }, (_, i) => '记录' + (24 - i)))
  const retained = await feed.first().elementHandle()
  state.socket.send(JSON.stringify(received(24, '重复记录')))
  state.socket.send(JSON.stringify(received(25, '记录25')))
  await expect(feed).toHaveText(Array.from({ length: 8 }, (_, i) => '记录' + (25 - i)))
  expect(await feed.nth(1).evaluate((node, previous) => node === previous, retained)).toBe(true)
  await retained.dispose()
})

test('HTTP and live copies appear once while separate identical messages remain visible', async ({ page }) => {
  const { state, first } = await eventFixture(page)
  await page.goto('/dashboard')
  const messages = page.getByRole('group', { name: '事件 · 收到消息' })
  await expect(messages).toHaveCount(1)
  state.socket.send(JSON.stringify(first))
  state.inbound = 2
  state.socket.send(JSON.stringify({ ...first, msg_id: 12 }))
  state.socket.send(JSON.stringify({ kind: 'MoodChanged', text: '实时推送已处理' }))
  await expect(page.getByRole('group', { name: '事件摘要' }).filter({ hasText: '实时推送已处理' })).toBeVisible()
  await expect(messages).toHaveCount(2)
  await expect(messages.getByRole('group', { name: '事件摘要' })).toHaveText(['1', '1'])
  const count = page.getByRole('group',{name:'今日接收消息'}).locator('.stat-num')
  await expect(count).toHaveText('2')
  state.socket.send(JSON.stringify({ ...first, msg_id: 12 }))
  state.socket.send(JSON.stringify({ kind: 'MoodChanged', text: '重复推送已处理' }))
  await expect(page.getByRole('group', { name: '事件摘要' }).filter({ hasText: '重复推送已处理' })).toBeVisible()
  await expect(messages).toHaveCount(2)
  await expect(count).toHaveText('2')
  await expect(page.locator('.hourbars-svg title').filter({ hasText: '收到 2 / 发送 0' })).toHaveCount(1)
})

test('live messages survive an in-flight snapshot without duplicate rows or counters', async ({ page }) => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { state, first } = await eventFixture(page, gate)
  await page.goto('/dashboard')
  await expect.poll(() => state.eventsRequested && Boolean(state.socket)).toBe(true)
  const before = state.reads
  state.socket.send(JSON.stringify(first))
  state.inbound = 2
  state.socket.send(JSON.stringify(received(12, '加载期间的新消息')))
  // The coalesced counter request confirms both ordered socket frames were handled.
  await expect.poll(() => state.reads).toBeGreaterThan(before)
  release()
  const messages = page.getByRole('group', { name: '事件 · 收到消息' })
  await expect(messages).toHaveCount(2)
  await expect(messages.getByRole('group', { name: '事件摘要' })).toHaveText(['加载期间的新消息', '1'])
  await expect(page.getByRole('group',{name:'今日接收消息'}).locator('.stat-num')).toHaveText('2')
  await expect(page.locator('.hourbars-svg title').filter({ hasText: '收到 2 / 发送 0' })).toHaveCount(1)
})

test('today and cumulative model consumption remain distinct on desktop and mobile', async ({ page }) => {
  const artifacts = path.resolve('../data/artifacts/chat-fix-20261016')
  fs.mkdirSync(artifacts, { recursive: true })
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname
    return route.fulfill({ json: pathname === '/api/dashboard' ? {
      uptime_secs: 405, adapter_connected: true, mood: 'calm',
      messages_in_today: 12, messages_out_today: 3, decision_calls_today: 5, active_tasks: 0,
      tokens_today: 300, tokens_in_today: 200, tokens_out_today: 100, llm_calls_today: 3,
      tokens_total: 900, tokens_in_total: 600, tokens_out_total: 300, llm_calls_total: 9,
      mem_rss_bytes: 33554432, mem_total_bytes: 1073741824, cpu_percent: 1.5,
    } : pathname === '/api/events' ? { events: [] } : pathname === '/api/dashboard/token-heatmap' ? usageSnapshot() : {} })
  })
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto('/dashboard')
  const today = page.getByRole('group', { name: '今日 Token 总量' })
  const total = page.getByRole('group', { name: '累计 Token 总量' })
  await expect(today.getByText('300', { exact: true })).toBeVisible()
  await expect(total.getByText('900', { exact: true })).toBeVisible()
  await expect(total.getByText('9 次调用', { exact: true })).toBeVisible()
  await expect(total.getByRole('group', { name: '输入' }).getByText('600', { exact: true })).toBeVisible()
  await expect(total.getByRole('group', { name: '输出' }).getByText('300', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(artifacts, 'dashboard-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(total).toBeVisible()
  expect(await page.getByRole('region', { name: '资源与模型消耗' }).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: path.join(artifacts, 'dashboard-mobile.png'), fullPage: true })
})

test('retires saved colours, preserves dark mode and keeps quick jump accessible', async ({page}) => {
  await page.addInitScript(() => {
    if (window.top !== window || sessionStorage.getItem('legacy-seeded')) return
    localStorage.setItem('yt_preset', 'legacy')
    sessionStorage.setItem('legacy-seeded', 'yes')
  })
  await openAdminNavigation(page)
  const root = page.locator('html')
  const toggle = page.getByRole('button',{name:'切换主题',exact:true})
  // A missing picker is only meaningful once the application has mounted.
  await expect(toggle).toBeVisible()
  await expect(page.getByRole('button', {name:'主题风格',exact:true})).toHaveCount(0)
  await expect(root).not.toHaveAttribute('data-theme-preset', /.+/)
  expect(await page.evaluate(() => [sessionStorage.getItem('legacy-seeded'), localStorage.getItem('yt_preset')])).toEqual(['yes', null])
  await toggle.click()
  await expect(root).toContainClass('dark')
  await page.reload()
  await expect(root).toContainClass('dark')
  await expect(toggle).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('yt_preset'))).toBeNull()
  await expect(page.getByRole('region',{name:'Token 消耗热力图'})).toHaveCSS('background-color','rgb(22, 29, 25)')
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox',{name:'搜索页面、渠道或功能'})
  await expectCenteredPanel(page, page.locator('.yt-cmdk-panel'))
  await page.screenshot({ path: '../data/artifacts/admin-layout-quickjump.png', animations: 'disabled' })
  await search.fill('不存在的入口')
  await expect(page.getByText('没有匹配的功能入口')).toBeVisible()
  await expectCenteredPanel(page, page.locator('.yt-cmdk-panel'))
  await search.fill('OneBot')
  await expect(page.getByRole('option')).toHaveCount(2)
  await search.press('ArrowDown')
  await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected','true')
  await search.fill('OneBot 记忆库')
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Enter')
  await expect(page).toHaveURL(/\/memories\/onebot$/)
  await expect(page.getByRole('dialog',{name:'快速跳转命令面板'})).toHaveCount(0)
})

function usageSnapshot(total=123, peak=2) {
  const bucket = active => ({
    tokens: active ? total : 0, calls: active ? 2 : 0, input_tokens: active ? total - 3 : 0,
    output_tokens: active ? 3 : 0, cache_hit_tokens: 0, cache_hit_rate: 0,
    is_peak:active, level:active ? 4 : 0, est_cost_usd: active ? 0.02 : 0,
  })
  const daily = Array.from({length:364},(_,i) => ({
    date:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10), weekday:i%7, ...bucket(i===peak && total>0),
  }))
  return {
    daily, models:['model/a','model+b'],
    summary:{total_tokens:total,total_calls:total ? 2 : 0,cache_hit_rate:0,est_cost_usd:total ? 0.02 : 0,
      p95_daily_tokens:total,p95_hourly_tokens:total,peak_day:total ? daily[peak].date : ''},
    weekday_hours:Array.from({length:7},(_,weekday)=>Array.from({length:24},(_,hour)=>({
      weekday,hour,...bucket(weekday===2 && hour===8 && total>0),
    }))),
  }
}

test('heatmap inspects 52 weeks and 7×24 slots, cancels superseded filters and retries a failed request',async ({page})=>{
  let release, blocked = false, retry = false
  const gate = new Promise(resolve=>{release=resolve})
  await openAdminNavigation(page,null,async route=>{
    const params = new URL(route.request().url()).searchParams
    expect(params.get('days')).toBe('364')
    expect(params.has('utc_offset_minutes')).toBe(true)
    const model = params.get('model')
    if(model==='model/a' && !blocked) {
      blocked = true
      await gate
    }
    if(model==='model+b' && !retry) return route.fulfill({status:503,json:{}})
    return route.fulfill({json:usageSnapshot(model==='model+b'? 456 : model ? 0 : 123)})
  })
  const card=page.getByRole('region',{name:'Token 消耗热力图'})
  const info=card.getByRole('group',{name:'用量详情'})
  await expect(card.locator('.yt-hm-cell')).toHaveCount(364)
  await expect(info).toContainText('2024-01-03')
  await expect(card.locator('.yt-hm-cell.is-peak').first()).toHaveCSS('background-color', 'rgb(25, 71, 32)')
  await expect(card.getByText(/P95 峰值/)).not.toHaveCSS('color', 'rgb(190, 51, 59)')
  await card.locator('.yt-hm-cell.is-selected').press('ArrowRight')
  await expect(info).toContainText('2024-01-10')
  await card.getByRole('button',{name:'7×24 时段'}).click()
  await expect(card.locator('.yt-hm-wh-cell')).toHaveCount(168)
  await expect(card.getByRole('button', { name: '7×24 时段' })).toHaveAttribute('aria-pressed', 'true')
  await expect(info).toContainText('周三 08:00')
  await card.locator('.yt-hm-wh-cell').first().click()
  await expect(info).toContainText('周一 00:00')
  await card.getByText('model/a',{exact:true}).click()
  await expect.poll(()=>blocked).toBe(true)
  await card.getByText('model+b',{exact:true}).click()
  release()
  await expect(card.getByRole('alert')).toContainText('热力图加载失败')
  await expect(info).toHaveCount(0)
  retry=true
  await card.getByRole('button',{name:'重试'}).click()
  await expect(info).toContainText('456')
  await expect(info).toContainText('453 / 3')
  await page.setViewportSize({width:390,height:844})
  await expect.poll(()=>card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await card.getByText('model/a',{exact:true}).click()
  await expect(card.getByText('近 52 周暂无 Token 消耗记录')).toBeVisible()
  await card.getByRole('button',{name:'全部模型'}).click()
  await expect(info).toContainText('123')
})
