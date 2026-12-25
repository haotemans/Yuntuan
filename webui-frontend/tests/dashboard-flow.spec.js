import { expect, test } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

async function openAdminNavigation(page,preference){
  await page.addInitScript(value=>{localStorage.setItem('yt_token','test-only');if(value)localStorage.setItem('yt_sider',value)},preference)
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**',route=>route.fulfill({json:new URL(route.request().url()).pathname==='/api/events'?{events:[]}:{messages_in_today:0,messages_out_today:0,decision_calls_today:0,active_tasks:0,mood:'calm',platforms:[],hour_series:Array.from({length:24},()=>({in:0,out:0}))}}))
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
    const stats=page.locator('.stat-card')
    await expect(stats).toHaveCount(4)
    expect(await page.locator('.dashboard-stats').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    if(width===960) {
      // Viewport alone is not enough: expanding navigation narrows the content container.
      await page.getByRole('button',{name:'切换导航栏'}).click()
      const bounds=await page.locator('.dashboard-columns').evaluate(el=>Array.from(el.children).map(child=>child.getBoundingClientRect().toJSON()))
      expect(bounds[1].top).toBeGreaterThanOrEqual(bounds[0].bottom)
    }
    if(width<=960) {
      const rows=await stats.evaluateAll(elements=>elements.map(el=>Math.round(el.getBoundingClientRect().top)))
      expect(rows[0]).toBe(rows[1])
      expect(rows[2]).toBe(rows[3])
      expect(rows[2]).toBeGreaterThan(rows[0])
    }
    await page.getByRole('heading',{level:1,name:'总览',exact:true}).evaluate(el=>el.blur())
    fs.mkdirSync('../data/artifacts',{recursive:true})
    await page.screenshot({path:`../data/artifacts/modern-workspace-${width}.png`,animations:'disabled'})
    if(width>=900) {
      await page.getByRole('button',{name:'切换导航栏'}).click()
      const nav=page.getByRole('navigation',{name:'主导航'})
      await expect(nav.getByRole('region',{name:'接入与扩展'})).toBeVisible()
      await nav.getByRole('link',{name:'知识库',exact:true}).click()
      await expect(page).toHaveTitle('知识库 · 云团')
      await expect(nav.locator('[aria-current="page"]')).toHaveAttribute('aria-label','知识库')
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
  fs.mkdirSync('../data/artifacts',{recursive:true})
  await page.screenshot({path:'../data/artifacts/modern-workspace-dark.png'})
  await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
  await page.locator('.yt-rail-item[aria-current="page"]').focus()
  await expect(page.locator('.yt-rail-item[aria-current="page"]')).toHaveCSS('outline-style','solid')
  expect(await page.locator('.yt-rail-item').first().evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration)<.001)).toBe(true)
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
  await expect(navigation).toHaveClass(/is-collapsed/)
  const memories=navigation.getByRole('link',{name:'记忆库',exact:true})
  await expect(memories.locator('.yt-rail-label')).toBeHidden()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await memories.hover()
  await expect(page.getByRole('tooltip',{name:'记忆库',exact:true})).toBeVisible()
  const hintId=await memories.getAttribute('aria-describedby')
  await expect(page.locator(`[id="${hintId}"]`)).toHaveText('记忆库')
  expect(await page.getByRole('tooltip',{name:'记忆库',exact:true}).evaluate(el=>el.closest('.yt-rail')===null)).toBe(true)
  await page.screenshot({path:'../data/artifacts/admin-icon-hints-desktop.png'})
  await page.mouse.move(450,200)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.keyboard.press('Tab');await memories.focus()
  await expect(page.getByRole('tooltip',{name:'记忆库',exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(memories).toBeFocused()
  await page.setViewportSize({width:1280,height:540})
  await navigation.getByRole('link',{name:'数据备份',exact:true}).hover()
  await expect(page.getByRole('tooltip',{name:'数据备份',exact:true})).toBeVisible()
  await expect(navigation.getByRole('link',{name:'总览',exact:true})).toHaveAttribute('aria-current','page')
  await page.getByRole('button',{name:'切换导航栏',exact:true}).click()
  await expect(memories.locator('.yt-rail-label')).toBeVisible()
  await page.reload()
  await expect(navigation).not.toHaveClass(/is-collapsed/)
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
  const memories=navigation.getByRole('link',{name:'记忆库',exact:true})
  await expect(memories.locator('.yt-rail-label')).toBeVisible()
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
  const count=page.locator('.stat-card').filter({hasText:'今日接收消息'}).locator('.stat-num')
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
  const gradients = page.locator('.stat-card .sparkline linearGradient')
  await expect(gradients).toHaveCount(4)
  expect(await gradients.evaluateAll(items => new Set(items.map(item => item.id)).size)).toBe(4)
  await expect(page.locator('.n-alert')).toHaveCount(0)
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
  await expect(page.locator('.mini-text').filter({hasText:'独立加载的事件'})).toBeVisible()
  await expect(page.locator('.stat-num')).toHaveText(['—','—','—','—'])
  release()
  await expect(page.getByText(/运行指标暂时无法加载/)).toBeVisible()
  await expect(page.locator('.stat-num')).toHaveText(['—','—','—','—'])
  await expect(page.getByText('今日暂无消息记录',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'刷新',exact:true})).not.toHaveClass(/n-button--loading/)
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

test('HTTP and live copies appear once while separate identical messages remain visible', async ({ page }) => {
  const { state, first } = await eventFixture(page)
  await page.goto('/dashboard')
  const messages = page.locator('.mini-event').filter({ hasText: '收到消息' })
  await expect(messages).toHaveCount(1)
  state.socket.send(JSON.stringify(first))
  state.inbound = 2
  state.socket.send(JSON.stringify({ ...first, msg_id: 12 }))
  state.socket.send(JSON.stringify({ kind: 'MoodChanged', text: '实时推送已处理' }))
  await expect(page.locator('.mini-text').filter({ hasText: '实时推送已处理' })).toBeVisible()
  await expect(messages).toHaveCount(2)
  await expect(messages.locator('.mini-text')).toHaveText(['1', '1'])
  const count = page.locator('.stat-card').filter({ hasText: '今日接收消息' }).locator('.stat-num')
  await expect(count).toHaveText('2')
  state.socket.send(JSON.stringify({ ...first, msg_id: 12 }))
  state.socket.send(JSON.stringify({ kind: 'MoodChanged', text: '重复推送已处理' }))
  await expect(page.locator('.mini-text').filter({ hasText: '重复推送已处理' })).toBeVisible()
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
  const messages = page.locator('.mini-event').filter({ hasText: '收到消息' })
  await expect(messages).toHaveCount(2)
  await expect(messages.locator('.mini-text')).toHaveText(['加载期间的新消息', '1'])
  await expect(page.locator('.stat-card').filter({ hasText: '今日接收消息' }).locator('.stat-num')).toHaveText('2')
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
    } : pathname === '/api/events' ? { events: [] } : {} })
  })
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto('/dashboard')
  const today = page.locator('.resource-block').filter({ hasText: '今日 Token 总量' })
  const total = page.locator('.resource-block').filter({ hasText: '累计 Token 总量' })
  await expect(today.locator('.resource-value')).toHaveText('300')
  await expect(total.locator('.resource-value')).toHaveText('900')
  await expect(total.locator('.resource-cap')).toHaveText('9 次调用')
  await expect(total.locator('.token-item .v')).toHaveText(['600', '300'])
  await page.screenshot({ path: path.join(artifacts, 'dashboard-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(total).toBeVisible()
  expect(await page.locator('.resource-card').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: path.join(artifacts, 'dashboard-mobile.png'), fullPage: true })
})
