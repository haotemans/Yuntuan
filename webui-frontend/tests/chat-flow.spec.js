import { expect, test } from '@playwright/test'

const CHAT_ID = 'web-chat_private_s1'
const NOW = 1730000000

function session(overrides = {}) {
  return {
    chat_id: CHAT_ID,
    title: '第一个会话',
    created_at: NOW,
    updated_at: NOW,
    last_ts: NOW,
    message_count: 1,
    preview: '你好云团',
    ...overrides,
  }
}

function userMessage(overrides = {}) {
  return {
    msg_id: 1,
    sender: 'user',
    sender_pid: 'web_s1',
    nickname: '管理员',
    text: '你好云团',
    ts: NOW,
    has_image: false,
    images: [],
    state: 'done',
    reply_anchor_id: null,
    ...overrides,
  }
}

async function setup(page, { modelReady = true, sessions = [session()] } = {}) {
  const state = {
    socket: null,
    sessions,
    messages: [userMessage()],
    sends: [],
    created: 0,
    reads: [],
    modelWrites: [],
    selections: {},
    calls: [],
  }
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', socket => { state.socket = socket })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (path === '/api/chat/runtime') return route.fulfill({json:{chat_id:url.searchParams.get('chat_id'),selection:state.selections[url.searchParams.get('chat_id')] || null,
      models:[{provider:'mock',model:'base'},{provider:'mock',model:'chosen'}],bindings:[{role:'router',model:'router-model'},{role:'chat',provider:'mock',model:'base',reasoning_effort:'high'},{role:'agent',model:'agent-model'}],calls:state.calls,context_budget_chars:40000}})
    if (path === '/api/chat/model') {
      const body=request.postDataJSON();state.modelWrites.push(body);state.selections[body.chat_id]=body.selection
      return route.fulfill({json:{ok:true,...body}})
    }
    if (path === '/api/chat/status') {
      return route.fulfill({ json: { platform: 'web_chat', state: 'online', model_ready: modelReady, detail: modelReady ? null : '尚未配置 Decision 模型' } })
    }
    if (path === '/api/chat/sessions' && request.method() === 'GET') {
      return route.fulfill({ json: { sessions: state.sessions } })
    }
    if (path === '/api/chat/sessions' && request.method() === 'POST') {
      state.created += 1
      const chatId = `web-chat_private_s${state.created + 1}`
      const created = { chat_id: chatId, title: '', created_at: NOW, updated_at: NOW, last_ts: NOW, message_count: 0, preview: '' }
      state.sessions = [created, ...state.sessions]
      state.messages = []
      return route.fulfill({ json: { chat_id: chatId, title: '', created_at: NOW } })
    }
    if (path === '/api/chat/messages') {
      const chatId = url.searchParams.get('chat_id')
      const afterId = Number(url.searchParams.get('after_id') || 0)
      state.reads.push({ chatId, afterId })
      const rows = state.messages.filter(message => message.msg_id > afterId)
      return route.fulfill({ json: { messages: rows, has_more: false } })
    }
    if (path === '/api/chat/send') {
      const body = request.postDataJSON()
      state.sends.push(body)
      const msgId = state.messages.length + 1
      state.messages = [...state.messages, userMessage({ msg_id: msgId, text: body.text, state: 'pending', ts: NOW + msgId })]
      return route.fulfill({ json: { msg_id: msgId, chat_id: body.chat_id } })
    }
    if (path === '/api/events') return route.fulfill({ json: { events: state.events || [] } })
    return route.fulfill({ json: {} })
  })
  return state
}

test('default route opens the chat view and sends a message that reaches the bot reply', async ({ page }) => {
  const state = await setup(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page).toHaveURL('/chat')
  await expect(page.getByRole('region', { name: '历史会话' }).getByRole('button').filter({ hasText: '第一个会话' })).toBeVisible()
  await expect(page.locator('.chat-row.is-user .chat-text')).toHaveText('你好云团')

  await page.getByLabel('消息输入框').fill('帮我总结今天的群聊')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  expect(state.sends).toEqual([{ chat_id: CHAT_ID, text: '帮我总结今天的群聊' }])
  await expect(page.locator('.chat-row.is-user .chat-text').last()).toHaveText('帮我总结今天的群聊')
  await expect(page.getByText('思考中', { exact: true })).toBeVisible()
  await expect(page.getByLabel('消息输入框')).toHaveValue('')

  state.messages = [...state.messages, {
    msg_id: 9, sender: 'bot', sender_pid: 'self', nickname: '云团', text: '今天群里主要在讨论训练参数。',
    ts: NOW + 9, has_image: false, images: [], state: 'done', reply_anchor_id: 1,
  }]
  state.messages = state.messages.map(message => message.msg_id === 2 ? { ...message, state: 'done' } : message)
  state.socket.send(JSON.stringify({ kind: 'BubbleSent', chat_id: CHAT_ID, bubble_index: 1, total: 1, ok: true, note: null }))
  await expect(page.locator('.chat-row.is-bot .chat-text').last()).toHaveText('今天群里主要在讨论训练参数。')
  await expect(page.getByText('思考中', { exact: true })).toHaveCount(0)
  expect(state.reads.at(-1).chatId).toBe(CHAT_ID)
})

test('chat attaches, previews, removes and sends a local image without a URL', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/chat')
  const bytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const picker = page.getByLabel('选择聊天图片')
  await expect(page.getByRole('button', { name: '添加图片' })).toBeEnabled()
  const opened = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加图片' }).click()
  await (await opened).setFiles({ name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') })
  await expect(page.getByAltText('待发送图片')).toBeVisible()
  const send = page.getByRole('button', { name: '发送', exact: true })
  await expect(send).toBeEnabled()
  await page.getByRole('button', { name: '移除图片' }).click()
  await expect(send).toBeDisabled()
  await picker.setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') })
  await page.getByLabel('消息输入框').fill('图里是什么？')
  await send.click()
  await expect.poll(() => state.sends).toEqual([{ chat_id: CHAT_ID, text: '图里是什么？', image_base64: bytes }])
  await expect(page.getByAltText('待发送图片')).toBeHidden()
  await expect(page.getByLabel('消息输入框')).toHaveValue('')
})

test('numbered chat pictures retain upload order through removal, limits and retry', async ({ page }) => {
  const state = await setup(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/chat')
  const pixels = await page.evaluate(() => ['#0e779a', '#dc8328', '#7b47cf', '#068964'].map((color, i) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 144
    const c = canvas.getContext('2d')
    c.fillStyle = color
    c.fillRect(0, 0, 144, 144)
    c.fillStyle = 'white'
    c.textAlign = 'center'
    c.font = 'bold 52px sans-serif'
    c.fillText(['A', 'B', 'C', 'D'][i], 72, 90)
    return canvas.toDataURL().split(',')[1]
  }))
  const files = pixels.map((encoded, i) => ({
    name: (i + 1) + '.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
  }))
  const pick = async (label, images) => {
    const opened = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: label, exact: true }).click()
    const picker = await opened
    expect(picker.isMultiple()).toBe(true)
    await picker.setFiles(images)
  }
  await pick('添加图片', files.slice(0, 2))
  await expect(page.getByAltText('第 2 张待发送图片')).toBeVisible()
  await pick('继续添加图片', files.slice(2))
  await expect(page.getByText(/一次最多 3 张图片/)).toBeVisible()
  await expect(page.getByRole('group', { name: '图片草稿' }).getByRole('img')).toHaveCount(2)
  await pick('继续添加图片', files[2])
  await expect(page.getByRole('button', { name: '继续添加图片' })).toBeDisabled()
  await page.getByRole('button', { name: '移除第 2 张图片' }).click()
  await expect(page.getByAltText('第 3 张待发送图片')).toHaveCount(0)
  await expect(page.getByAltText('第 2 张待发送图片').locator('..')).toHaveAttribute('title', /^3\.png/)
  await page.getByLabel('消息输入框').fill('请对照两张图')
  await page.screenshot({ path: '../data/artifacts/chat-pictures-mobile.png' })
  await page.route('**/api/chat/send', route => route.fulfill({ status: 503, json: { error: '图片提交失败' } }), { times: 1 })
  const send = page.getByRole('button', { name: '发送', exact: true })
  await send.click()
  await expect(page.getByText('图片提交失败', { exact: true })).toBeVisible()
  await expect(page.getByAltText('第 2 张待发送图片')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await send.click()
  await expect.poll(() => state.sends).toEqual([{
    chat_id: CHAT_ID, text: '请对照两张图', images_base64: [files[0], files[2]].map(f => f.buffer.toString('base64')),
  }])
  await expect(page.getByRole('group', { name: '图片草稿' })).toBeHidden()
})

test('a pasted chat picture belongs to its original draft across session switches', async ({ page }) => {
  const state = await setup(page, { sessions: [session(), session({ chat_id: 'web-chat_private_s2', title: '第二个会话' })] })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/chat')
  const field = page.getByLabel('消息输入框')
  await expect(field).toBeEnabled()
  await field.evaluate(input => {
    const data = new DataTransfer()
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const bytes = Uint8Array.from(atob(b64), b => b.charCodeAt(0))
    data.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }))
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(page.getByAltText('待发送图片')).toBeVisible()
  const history = page.getByRole('region', { name: '历史会话' })
  await history.getByRole('button', { name: '第二个会话' }).click()
  await expect(page.getByAltText('待发送图片')).toBeHidden()
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeDisabled()
  await history.getByRole('button', { name: '第一个会话' }).click()
  await expect(page.getByAltText('待发送图片')).toBeVisible()
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await expect.poll(() => state.sends.length).toBe(1)
  expect(state.sends[0]).toMatchObject({ chat_id: CHAT_ID, text: '' })
  expect(state.sends[0].image_base64).toBeTruthy()
})

test('live updates preserve media, reconcile receipts and follow a full window', async ({ page }) => {
  const state = await setup(page)
  state.messages = Array.from({ length: 300 }, (_, i) => userMessage({ msg_id: i + 1, text: '消息 ' + (i + 1) }))
  state.messages[299] = userMessage({
    msg_id: 300, state: 'pending', media: [{ url: '/api/chat/media/1', mime: 'video/mp4' }],
  })
  await page.goto('/chat')
  await expect(page.getByRole('article')).toHaveCount(300)
  const video = await page.locator('video').elementHandle()
  await page.getByLabel('消息输入框').fill('保留这条草稿')
  state.messages[299].state = 'done'
  state.messages.push(userMessage({ msg_id: 307, sender: 'bot', text: '窗口末尾的新回复' }))
  for (let i = 0; i < 4; i++) {
    state.socket.send(JSON.stringify({ kind: 'BubbleSent', payload: { chat_id: CHAT_ID, ok: true } }))
  }
  await expect(page.getByText('窗口末尾的新回复')).toBeInViewport()
  await expect(page.getByText('消息 1', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('article')).toHaveCount(300)
  await expect(page.getByText('思考中', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('消息输入框')).toHaveValue('保留这条草稿')
  expect(await video.evaluate(node => node === document.querySelector('video'))).toBe(true)
  expect(state.reads.at(-1).afterId).toBeGreaterThan(0)
})

test('a new session starts empty and can be searched', async ({ page }) => {
  const state = await setup(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/chat')
  await expect(page.getByRole('region', { name: '历史会话' }).getByRole('button')).toHaveCount(1)

  await page.getByRole('button', { name: '新建会话' }).first().click()
  await expect(page.getByRole('region', { name: '历史会话' }).getByRole('button')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: '今天想聊些什么？' })).toBeVisible()
  await expect(page.getByLabel('消息输入框')).toBeEnabled()

  await page.getByLabel('搜索会话').fill('不存在的会话')
  await expect(page.getByText('没有匹配的会话', { exact: true })).toBeVisible()
  await page.getByLabel('搜索会话').fill('')
  await expect(page.getByRole('region', { name: '历史会话' }).getByRole('button')).toHaveCount(2)
  expect(state.created).toBe(1)
})

test('an unready model is announced without blocking the composer', async ({ page }) => {
  await setup(page, { modelReady: false })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/chat')
  await expect(page.getByRole('alert')).toContainText('模型尚未就绪')
  await expect(page.getByLabel('消息输入框')).toBeEnabled()
})

test('the chat view fits a narrow screen with a collapsible session list', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/chat')
  await expect(page.getByLabel('会话列表', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: '切换会话列表' }).click()
  await expect(page.getByLabel('会话列表', { exact: true })).toBeVisible()
  await page.getByRole('region', { name: '历史会话' }).getByRole('button').first().click()
  await expect(page.getByLabel('会话列表', { exact: true })).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('chat workbench selects a session model and displays measured speed and context', async ({ page }) => {
  const state=await setup(page)
  state.events=[{ kind:'DecisionMade', payload:{ chat_id:CHAT_ID, anchor_msg_id:1, action:'reply',
    policy:{quick_reply:true}, elapsed_ms:875, timing:{first_reply_secs:2} } }]
  state.calls=[{id:1,role:'chat',anchor_msg_id:1,model:'base',prompt_tokens:8192,completion_tokens:25,elapsed_ms:2500,queue_ms:100,tokens_per_second:10,context_window:32768}]
  await page.goto('/chat')
  await expect(page.getByRole('dialog', { name: '会话信息' })).toHaveCount(0)
  const footer = page.getByRole('group', { name: '聊天发送操作' })
  await expect(page.getByLabel('聊天操作', { exact: true }).getByRole('button',{name:'选择聊天模型'})).toHaveCount(0)
  await expect(footer.getByRole('button',{name:'选择聊天模型'})).toContainText('base')
  await expect(footer.getByLabel('查看生成统计')).toContainText('上下文 25%')
  await expect(page.getByText('Enter 发送 · Shift + Enter 换行',{exact:true})).toHaveCount(0)
  await expect(page.getByLabel('查看生成统计')).toContainText('10.0 t/s')
  const effort = page.getByRole('button',{name:'思考强度 · 高，查看会话信息'})
  await expect(effort).toHaveText('思考强度 · 高')
  await effort.click()
  await expect(page.getByText(/Chat 思考强度 · 高/)).toBeVisible()
  await expect(page.getByText('直接短答 · 决策 875 ms · 首条约 2 秒')).toBeVisible()
  await expect(page.getByLabel('最近一次生成速度')).toHaveText('10.0 t/s')
  await expect(page.getByRole('progressbar',{name:'上下文窗口占用'})).toHaveAttribute('aria-valuenow','25')
  await expect(page.getByRole('group', { name: /^(Router|Chat|Agent) 模型$/ })).toContainText(['Router','Chat','Agent'])
  await page.getByRole('button',{name:'收起模型面板'}).click()
  await expect(page.getByRole('dialog', { name: '会话信息' })).toHaveCount(0)
  await page.getByRole('button',{name:'选择聊天模型'}).click()
  const settings = page.getByRole('group', { name: '会话模型设置', exact: true })
  await settings.getByRole('combobox', { name: 'Chat 模型', exact: true }).click()
  await page.getByRole('option', { name: 'chosen · mock', exact: true }).click()
  const context = settings.getByRole('textbox', { name: '上下文窗口', exact: true })
  await context.fill('123')
  await expect(page.getByText('请输入 16384 至 2097152 之间的整数')).toBeVisible()
  await expect(settings.getByRole('button', { name: '应用到本会话' })).toBeDisabled()
  await context.fill('65536')
  await context.press('Tab')
  const apply = settings.getByRole('button', { name: '应用到本会话', exact: true })
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect.poll(()=>state.modelWrites.length).toBe(1)
  expect(state.modelWrites[0]).toEqual({chat_id:CHAT_ID,selection:{provider:'mock',model:'chosen',context_window:65536}})
  await expect(page.getByRole('button', { name: '选择聊天模型' })).toContainText('chosen')
  await expect(page.getByRole('group', { name: '会话模型设置' })).toHaveCount(0)
  await page.getByRole('button',{name:'切换上下文面板'}).click()
  // Existing-call occupancy remains tied to its original window, not the draft.
  await expect(page.getByRole('progressbar',{name:'上下文窗口占用'})).toHaveAttribute('aria-valuenow','25')
  await page.screenshot({path:'../data/artifacts/chat-workbench-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'收起模型面板'}).click()
  await expect(page.getByRole('dialog', { name: '会话信息' })).toHaveCount(0)
  await page.getByRole('button',{name:'切换上下文面板'}).click()
  await expect(page.getByRole('dialog', { name: '会话信息' })).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.screenshot({path:'../data/artifacts/chat-workbench-mobile.png',fullPage:true})
  await page.getByRole('button',{name:'收起模型面板'}).click()
  await expect(page.getByRole('dialog', { name: '会话信息' })).toHaveCount(0)
})

test('missing usage stays unknown and runtime errors can be retried', async ({page})=>{
  await setup(page)
  await page.goto('/chat')
  await expect(page.getByRole('group', { name: '聊天发送操作' })).toContainText('— t/s')
  await expect(page.getByRole('group', { name: '聊天发送操作' })).toContainText('上下文 —')
  await page.getByRole('button',{name:'切换上下文面板'}).click()
  await expect(page.getByLabel('最近一次生成速度')).toHaveText('— t/s')
  await expect(page.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  await page.route('**/api/chat/runtime?**',route=>route.fulfill({status:503,json:{error:'指标读取失败'}}))
  const details = page.getByRole('dialog', { name: '会话信息', exact: true })
  const refresh = details.getByRole('button', { name: '刷新', exact: true })
  await refresh.click()
  await expect(details.getByRole('alert')).toHaveText('指标读取失败')
  await page.unroute('**/api/chat/runtime?**')
  await expect(refresh).toHaveCount(1)
  await refresh.click()
  await expect(details.getByRole('alert')).toHaveCount(0)
  await expect(refresh).toHaveCount(1)
})

test('mobile composer shows metrics and a long model without hiding send or the model menu',async({page})=>{
  const state=await setup(page)
  const model='provider-an-extremely-long-model-name-with-a-large-context-window'
  state.selections[CHAT_ID]={provider:'mock',model,context_window:65536}
  state.calls=[{role:'chat',model,prompt_tokens:8192,context_window:65536,tokens_per_second:12.3}]
  await page.setViewportSize({width:320,height:568})
  await page.goto('/chat')
  const footer=page.getByRole('group', { name: '聊天发送操作' })
  await expect(footer).toContainText('12.3 t/s')
  await expect(footer).toContainText('上下文 13%')
  const modelPicker = footer.getByRole('button', { name: '选择聊天模型' })
  await expect(modelPicker).toHaveAccessibleName('选择聊天模型，当前模型 ' + model)
  await expect(modelPicker).toContainText('provider-an-')
  await expect(modelPicker).toBeInViewport({ ratio: 1 })
  await page.getByLabel('消息输入框').fill('继续聊聊')
  await expect(footer.getByRole('button',{name:'发送',exact:true})).toBeEnabled()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  const send=await footer.getByRole('button',{name:'发送',exact:true}).boundingBox()
  expect(send.y+send.height).toBeLessThanOrEqual(568)
  await page.screenshot({path:'../data/artifacts/chat-composer-status-mobile.png'})
  await modelPicker.click()
  await expect(page.getByRole('group', { name: '会话模型设置' })).toBeVisible()
  const menu=await page.getByRole('group', { name: '会话模型设置' }).boundingBox()
  const trigger = await modelPicker.boundingBox()
  expect(menu.y).toBeGreaterThanOrEqual(0)
  expect(menu.y+menu.height).toBeLessThanOrEqual(trigger.y+2)
  const settings = page.getByRole('group', { name: '会话模型设置', exact: true })
  await settings.getByRole('combobox', { name: 'Chat 模型', exact: true }).click()
  await page.getByRole('option', { name: 'chosen · mock', exact: true }).click()
  const apply = settings.getByRole('button', { name: '应用到本会话', exact: true })
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect(footer.getByRole('button', { name: '选择聊天模型' })).toContainText('chosen')
  await expect(footer).toContainText('上下文 13%')
  expect(state.modelWrites).toHaveLength(1)
})

test('media renders images and video without exposing the session token to remote images',async({page})=>{
  const state=await setup(page)
  state.messages.push({msg_id:2,sender:'bot',text:'附件',ts:NOW,images:['/api/chat/media/1','https://media.example.test/image.png'],media:[{url:'/api/chat/media/2',mime:'video/mp4'}],reply_anchor_id:1})
  const remote=[]
  await page.route('https://media.example.test/**',route=>{remote.push(route.request().url());return route.abort()})
  await page.goto('/chat')
  await expect(page.locator('.chat-image').first()).toHaveAttribute('src','/api/chat/media/1?token=test-only')
  await expect(page.locator('video')).toHaveAttribute('src','/api/chat/media/2?token=test-only')
  await expect.poll(()=>remote.length).toBeGreaterThan(0)
  expect(remote.every(url=>!url.includes('token='))).toBe(true)
})

test('desktop chat uses the shared rail, one session sidebar, a centered reading column and both themes', async ({page}) => {
  const state = await setup(page, { sessions: [session(), session({chat_id:'web-chat_private_old',title:'一起梳理新的想法'})] })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  state.messages = [userMessage({text:'我想把复杂的事情整理得简单一点，你有什么建议？'}), {
    msg_id:2, sender:'bot', text:'可以先把眼前的事情写下来，再一起找到最值得开始的一步。\n\n先想清楚你希望得到什么结果。把大任务拆成几个可以完成的小步骤，每次只专注处理其中一件。\n\n你现在最想整理的是工作安排，还是一个还没成形的想法？',
    ts:NOW+10, reply_anchor_id:1,
  }]
  state.calls = [{role:'chat',anchor_msg_id:1,model:'base',tokens_per_second:24.8,prompt_tokens:8192,context_window:65536}]
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/chat')
  await expect(page.getByRole('article',{name:'云团的回复'})).toBeVisible()
  await expect(page.getByLabel('工作区顶栏', { exact: true })).toBeVisible()
  await expect(page.getByRole('navigation',{name:'主导航'}).getByRole('link')).toHaveCount(5)
  await expect(page.getByRole('group', { name: '页面导航' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '会话信息' })).toHaveCount(0)
  await expect(page.getByLabel('查看生成统计')).toContainText('24.8 t/s')
  await expect.poll(() => page.evaluate(() => {
    const icon = document.querySelector('link[rel="apple-touch-icon"]')?.href
    const logo = document.querySelector('.yt-brand-logo')
    return !!icon && logo?.currentSrc === icon && logo.naturalWidth === 180 && logo.clientWidth === 28
  })).toBe(true)
  const reading = await page.locator('.chat-stream-inner').boundingBox()
  const composer = await page.getByRole('group', { name: '消息编辑区' }).boundingBox()
  expect(reading.width).toBeLessThanOrEqual(816)
  expect(Math.abs(reading.x + reading.width/2 - composer.x - composer.width/2)).toBeLessThan(2)
  await page.screenshot({path:'../data/artifacts/chat-focused-desktop.png'})
  await page.getByRole('button',{name:'切换主题'}).click()
  await expect(page.getByRole('main', { name: '聊天工作台' })).toHaveCSS('background-color', 'rgb(22, 29, 25)')
  await page.screenshot({path:'../data/artifacts/chat-focused-dark.png'})
  await page.getByRole('button',{name:'收起会话列表'}).click()
  await expect(page.getByLabel('会话列表', { exact: true })).toBeHidden()
  await page.getByRole('button',{name:'切换会话列表'}).click()
  await expect(page.getByLabel('会话列表', { exact: true })).toBeVisible()
  state.calls = []
  await page.getByRole('button',{name:'新建会话',exact:true}).click()
  await expect(page.getByRole('heading',{name:'今天想聊些什么？'})).toBeVisible()
  await page.screenshot({path:'../data/artifacts/chat-focused-empty.png'})
  await page.getByRole('link',{name:'管理控制台'}).click()
  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible()
  await expect(page.getByRole('banner', { name: '工作区顶栏' })).toBeVisible()
  expect(errors).toEqual([])
})

test('mobile sidebar restores focus and composer grows without overflowing the viewport', async ({page}) => {
  await setup(page)
  await page.setViewportSize({width:390,height:844})
  await page.goto('/chat')
  const input = page.getByLabel('消息输入框')
  await expect(input).toBeEnabled()
  await input.fill('第一行\n第二行\n第三行\n第四行\n第五行')
  expect((await input.boundingBox()).height).toBeGreaterThan(90)
  await page.getByRole('button',{name:'切换会话列表'}).click()
  await expect(page.getByRole('dialog',{name:'会话列表'})).toBeVisible()
  await page.getByRole('button',{name:'切换主题'}).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link',{name:'云团',exact:true})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'切换会话列表'})).toBeFocused()
  await expect(input).toHaveValue('第一行\n第二行\n第三行\n第四行\n第五行')
  await expect(page.getByRole('dialog', { name: '会话列表' })).toBeHidden()
  await page.screenshot({path:'../data/artifacts/chat-focused-mobile.png'})
  await page.setViewportSize({width:390,height:500})
  await expect.poll(async () => {
    const send = await page.getByRole('button',{name:'发送',exact:true}).boundingBox()
    return send.y + send.height
  }).toBeLessThan(500)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true)
  await input.fill('换行测试')
  await input.press('Shift+Enter')
  await expect(input).toHaveValue('换行测试\n')
  await page.setViewportSize({width:390,height:844})
  const restored = page.getByRole('button',{name:'发送',exact:true})
  await expect.poll(async () => (await restored.boundingBox()).y).toBeGreaterThan(500)
  await expect(restored).toBeInViewport({ratio:1})
})

test('chat shares workspace themes and a single keyboard reachable page heading',async({page})=>{
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await setup(page,{sessions:[]})
  await page.goto('/chat')
  await expect(page).toHaveTitle('聊天 · 云团')
  await expect(page.getByRole('heading',{level:1,name:'云团',exact:true})).toHaveCount(1)
  await expect(page.getByRole('heading',{level:2,name:'今天想聊些什么？'})).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link',{name:'跳到主要内容'})).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading',{level:1,name:'云团',exact:true})).toBeFocused()
  await expect(page.getByRole('main', { name: '聊天工作台' })).toHaveCSS('background-color','rgb(22, 29, 25)')
  await page.emulateMedia({colorScheme:'light'})
  await expect(page.getByRole('main', { name: '聊天工作台' })).toHaveCSS('background-color','rgb(255, 255, 255)')
})

test('desktop and mobile sidebars only list web sessions and never load channel directories', async ({ page }) => {
  const state = await setup(page, { sessions: [
    session({ chat_id: 'qq-official_group_42', title: '渠道群聊' }),
    session({ chat_id: '42', title: '渠道私聊' }),
    session(),
  ] })
  const directories = [], history = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/memories/conversations') directories.push(url.href)
    if (url.pathname === '/api/events') history.push(url.searchParams.get('chat_id'))
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/chat')
  const list = page.getByRole('region', { name: '历史会话' })
  await expect(list.getByRole('button', { name: '第一个会话' })).toBeVisible()
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(page.getByRole('group', { name: '会话渠道' })).toHaveCount(0)
  await page.getByLabel('消息输入框').fill('保留草稿')
  state.socket.send(JSON.stringify({ kind: 'MessageReceived', chat_type: 'group', chat_id: 'qq-official_group_42' }))
  await page.getByLabel('搜索会话').fill('渠道')
  await expect(list.getByText('没有匹配的会话')).toBeVisible()
  await page.getByLabel('搜索会话').fill('')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '切换会话列表' }).click()
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(page.getByRole('group', { name: '会话渠道' })).toHaveCount(0)
  await list.getByRole('button', { name: '第一个会话' }).click()
  await expect(page.getByLabel('消息输入框')).toHaveValue('保留草稿')
  expect(directories).toEqual([])
  expect([...new Set(history)]).toEqual([CHAT_ID])
  expect(state.reads.every(row => row.chatId === CHAT_ID)).toBe(true)
  expect(state.sends).toHaveLength(0)
})
