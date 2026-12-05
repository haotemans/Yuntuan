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
      models:[{provider:'mock',model:'base'},{provider:'mock',model:'chosen'}],bindings:[{role:'router',model:'router-model'},{role:'chat',provider:'mock',model:'base'},{role:'agent',model:'agent-model'}],calls:state.calls,context_budget_chars:40000}})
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
    if (path === '/api/events') return route.fulfill({ json: { events: [] } })
    return route.fulfill({ json: {} })
  })
  return state
}

test('default route opens the chat view and sends a message that reaches the bot reply', async ({ page }) => {
  const state = await setup(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page).toHaveURL('/chat')
  await expect(page.locator('.chat-session').filter({ hasText: '第一个会话' })).toBeVisible()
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

test('a new session starts empty and can be searched', async ({ page }) => {
  const state = await setup(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/chat')
  await expect(page.locator('.chat-session')).toHaveCount(1)

  await page.getByRole('button', { name: '新建会话' }).first().click()
  await expect(page.locator('.chat-session')).toHaveCount(2)
  await expect(page.getByText('还没有消息', { exact: true })).toBeVisible()
  await expect(page.getByLabel('消息输入框')).toBeEnabled()

  await page.getByLabel('搜索会话').fill('不存在的会话')
  await expect(page.getByText('没有匹配的会话', { exact: true })).toBeVisible()
  await page.getByLabel('搜索会话').fill('')
  await expect(page.locator('.chat-session')).toHaveCount(2)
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
  await expect(page.locator('.chat-sessions')).toBeHidden()
  await page.getByRole('button', { name: '切换会话列表' }).click()
  await expect(page.locator('.chat-sessions')).toBeVisible()
  await page.locator('.chat-session').first().click()
  await expect(page.locator('.chat-sessions')).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('chat workbench selects a session model and displays measured speed and context', async ({ page }) => {
  const state=await setup(page)
  state.calls=[{id:1,role:'chat',anchor_msg_id:1,model:'base',prompt_tokens:8192,completion_tokens:25,elapsed_ms:2500,queue_ms:100,tokens_per_second:10,context_window:32768}]
  await page.goto('/chat')
  await expect(page.locator('.token-speed')).toHaveText('10.0 t/s')
  await expect(page.getByRole('progressbar',{name:'上下文窗口占用'})).toHaveAttribute('aria-valuenow','25')
  await expect(page.locator('.role-summary')).toContainText(['Router','Chat','Agent'])
  await page.locator('.model-workbench .n-select').click()
  await page.getByText('chosen · mock',{exact:true}).click()
  await page.locator('.context-label input').fill('65536')
  await page.locator('.context-label input').press('Tab')
  await page.getByRole('button',{name:'应用到本会话',exact:true}).click()
  await expect.poll(()=>state.modelWrites.length).toBe(1)
  expect(state.modelWrites[0]).toEqual({chat_id:CHAT_ID,selection:{provider:'mock',model:'chosen',context_window:65536}})
  await expect(page.locator('.chat-live-model')).toHaveText('chosen')
  // Existing-call occupancy remains tied to its original window, not the draft.
  await expect(page.getByRole('progressbar',{name:'上下文窗口占用'})).toHaveAttribute('aria-valuenow','25')
  await page.screenshot({path:'../data/artifacts/chat-workbench-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'切换上下文面板'}).click()
  await expect(page.locator('.chat-panel')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.screenshot({path:'../data/artifacts/chat-workbench-mobile.png',fullPage:true})
  await page.getByRole('button',{name:'收起模型面板'}).click()
  await expect(page.locator('.chat-panel')).toHaveCount(0)
})

test('missing usage stays unknown and runtime errors can be retried', async ({page})=>{
  await setup(page)
  await page.goto('/chat')
  await expect(page.locator('.token-speed')).toHaveText('— t/s')
  await expect(page.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  await page.route('**/api/chat/runtime?**',route=>route.fulfill({status:503,json:{error:'指标读取失败'}}))
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('指标读取失败')
  await page.unroute('**/api/chat/runtime?**')
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByText('指标读取失败',{exact:true})).toHaveCount(0)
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
