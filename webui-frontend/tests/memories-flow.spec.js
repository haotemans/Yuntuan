import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const artifacts = path.resolve('../data/artifacts/memories')
fs.mkdirSync(artifacts, { recursive: true })
const people = [
  { id: 'p_101', name: '小冰猪', qq: '101', kind: 'person', avatar_url: 'https://q1.qlogo.cn/g?b=qq&nk=101&s=100', profile_updated_at: 1700000000,
    profile: [{ field: 'technical_preferences', content: '长期使用 Rust', evidence_quote: '我长期使用 Rust', source_msg_id: 1, updated_at: 1700000000 },
      { field: 'ongoing_projects', content: '正在训练 LoRA', evidence_quote: '我在训练 LoRA', source_msg_id: 3, updated_at: 1700000000 }] },
  { id: 'p_202', name: 'SkyLoong', qq: '202', kind: 'person', avatar_url: 'https://q1.qlogo.cn/g?b=qq&nk=202&s=100', profile_updated_at: 1700000000,
    profile: [{ field: 'technical_preferences', content: '使用 Python 测试模型', evidence_quote: '我用 Python 测试模型', source_msg_id: 4, updated_at: 1700000000 }] },
]
const conversations = [
  { id: '100', chat_type: 'group', label: '群聊 100' }, { id: '200', chat_type: 'group', label: '群聊 200' },
  { id: '101', chat_type: 'private', label: '私聊 101' },
]
test('imported history stays browseable in the selected space without refreshing another channel',async ({page})=>{
  const state=await openMemories(page,{platform:'qq_official',imported:true})
  await page.getByRole('button', { name: /^选择人物 / }).filter({hasText:'小冰猪'}).click()
  await expect(page.getByText('历史导入 · 未绑定当前渠道',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'整理画像',exact:true})).toBeDisabled()
  await expect.poll(()=>state.requests.some(r=>r.path==='/api/relations/person/p_101'&&r.platform==='qq_official')).toBe(true)
  await page.getByRole('button',{name:'画像变更',exact:true}).click()
  await expect.poll(()=>state.requests.some(r=>r.path==='/api/memories/people/p_101/profile-history'&&r.platform==='qq_official')).toBe(true)
})
async function openMemories(page, options = {}) {
  const state = { requests: [], fail: !!options.fail, slowPerson: options.slowPerson, refreshed: false, refreshFail: false, rows: Array.from({ length: 251 }, (_, i) => {
    const person = i % 2 ? people[1] : people[0]
    return { id: i + 1, owner_id: person.id, owner_type: 'person', owner: person, content: `${person.name} 的训练记录 ${i + 1}`,
      source: 'consolidation', updated_at: 1700000000 + i, source_msg_id: 1, source_end_msg_id: 3, conversation: conversations[i % 3] }
  }) }
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('https://q1.qlogo.cn/**', route => route.abort())
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), q = url.searchParams
    state.requests.push({ path: url.pathname, platform: q.get('platform'), person: q.get('person_id'), chat: q.get('chat_id'), page: q.get('page') })
    if (url.pathname === '/api/platforms') return route.fulfill({ json: { platforms: [{ id: 'onebot', state: 'online', account: '10001' }, { id: 'qq_official', state: 'disabled', account: null }] } })
    if (url.pathname === '/api/memories/platforms') {
      return route.fulfill({ json: { platforms: [
        { id: 'onebot', people: 2, memories: 251, summaries: 1, nodes: 3, edges: 0 },
        { id: 'qq_official', people: 1, memories: 3, summaries: 0, nodes: 2, edges: 0 },
      ] } })
    }
    if (/\/api\/memories\/people\/[^/]+\/refresh$/.test(url.pathname)) {
      expect(route.request().method()).toBe('POST')
      if (state.refreshFail) return route.fulfill({ status: 503, json: { error: '未配置 Decision 模型' } })
      state.refreshed = true
      return route.fulfill({ json: { status: 'updated', updated_fields: 1, inspected_messages: 80 } })
    }
    if (url.pathname === '/api/memories/people') {
      if (state.fail) return route.fulfill({ status: 500, json: { error: '读取失败' } })
      const term = (q.get('search') || '').toLowerCase()
      const found = (options.people || people).filter(p => !term || [p.name, p.qq, ...(p.profile || []).map(f => f.content)].join(' ').toLowerCase().includes(term))
        .map(p => options.imported ? { ...p, imported_only:true, can_refresh:false } : p)
      return route.fulfill({ json: { people: found, page: 1, total: found.length, has_more: false } })
    }
    if (url.pathname === '/api/memories/conversations') return route.fulfill({ json: { conversations } })
    if (url.pathname.endsWith('/activity')) return route.fulfill({ json: options.activity || { today_count: 11, last_seen: 1700000100, pending: !state.refreshed, profile_refresh: state.refreshed ? { completed_at: 1700000200, status: 'updated' } : {} } })
    if (url.pathname.endsWith('/profile-history')) {
      if (state.historyFail) return route.fulfill({status:500,json:{error:'变更读取失败'}})
      return route.fulfill({json:{total:2,page:1,versions:[
        {id:12,field:'technical_preferences',content:'长期使用 Rust',evidence_quote:'我长期使用 Rust',source_ts:1700000000,current:true,source_valid:true,conversation:conversations[0]},
        {id:11,field:'technical_preferences',content:'使用 C++',evidence_quote:'我之前使用 C++',source_ts:1699900000,current:false,source_valid:true,conversation:conversations[2]},
      ]}})
    }
    if (/\/api\/memories\/people\/[^/]+\/messages$/.test(url.pathname)) {
      const id = url.pathname.split('/').at(-2)
      if (id === state.slowPerson) await new Promise(resolve => setTimeout(resolve, 450))
      if (state.fail) return route.fulfill({ status: 500, json: { error: '发言读取失败' } })
      let rows = Array.from({ length: 27 }, (_, i) => ({ msg_id: i + 1, text: i === 0 ? '' : `${id} 的原始发言 ${i + 1}`, has_image: i === 0, ts: 1700000000 + i, conversation: conversations[i % 3] }))
      if (q.get('chat_id')) rows = rows.filter(m => m.conversation.id === q.get('chat_id'))
      if (q.get('search')) rows = rows.filter(m => m.text.includes(q.get('search')))
      const current = Number(q.get('page') || 1), total = rows.length
      return route.fulfill({ json: { messages: rows.slice((current - 1) * 24, current * 24), total, page: current, page_size: 24 } }).catch(() => {})
    }
    if (url.pathname.startsWith('/api/relations/person/')) {
      const id = url.pathname.split('/').pop()
      if (id === state.slowPerson) await new Promise(resolve => setTimeout(resolve, 450))
      return route.fulfill({ json: { profile: [...(people.find(p => p.id === id)?.profile || []), ...(state.refreshed && id === 'p_101' ? [{ field: 'interests', content: '喜欢玩明日方舟', evidence_quote: '我喜欢玩明日方舟', updated_at: 1700000000 }] : [])] } }).catch(() => {})
    }
    if (/\/api\/memories\/-?\d+\/source/.test(url.pathname)) return route.fulfill({ json: { is_window: q.get('kind') !== 'profile', conversation: url.pathname.includes('/11/') ? conversations[2] : conversations[0], messages: [{ msg_id: 1, person_id: 'p_101', name: '冰猪', text: url.pathname.includes('/11/') ? '我之前使用 C++' : '我长期使用 Rust', ts: 1700000000 }] } })
    if (url.pathname === '/api/memories' || url.pathname === '/api/summaries') {
      if (state.fail) return route.fulfill({ status: 500, json: { error: '读取失败' } })
      let rows = state.rows.filter(r => (!q.get('person_id') || r.owner_id === q.get('person_id')) && (!q.get('chat_id') || (r.conversation.id === q.get('chat_id') && r.conversation.chat_type === q.get('chat_type'))))
      const search = (q.get('search') || '').toLowerCase()
      rows = rows.filter(r => !search || [r.content, r.owner.name, r.owner.qq].join(' ').toLowerCase().includes(search))
      rows.sort((a, b) => b.id - a.id)
      const counts = { memories: rows.length, summaries: rows.length ? 1 : 0 }
      const summary = url.pathname === '/api/summaries'
      if (summary) rows = rows.length ? [{ ...rows[0], summary: state.summaryContent || '今日讨论训练参数', content: state.summaryContent || '今日讨论训练参数', date: '2026-11-04' }] : []
      const total = rows.length, size = Number(q.get('page_size') || 24), current = Math.min(Number(q.get('page') || 1), Math.max(1, Math.ceil(total / size)))
      if (q.get('person_id') === state.slowPerson) await new Promise(resolve => setTimeout(resolve, 450))
      return route.fulfill({ json: { [summary ? 'summaries' : 'memories']: rows.slice((current - 1) * size, current * size), total, counts, page: current, page_size: size } }).catch(() => {})
    }
    if (url.pathname === '/api/relations') return route.fulfill({ json: { nodes: people.map(p => ({ id: p.id, name: p.name, first_seen: 1, last_seen: 2 })), edges: [] } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/memories')
  if (!options.stayOnHub) {
    await page.getByRole('button', { name: `进入 ${options.platform === 'qq_official' ? 'QQ 官方机器人' : 'OneBot 11'}记忆库` }).click()
    if (!state.fail) await expect(page.getByRole('button', { name: /^查看画像 / })).toHaveCount(2)
  }
  return state
}
test('YunTuan has a personal library outside the channel and person directories', async ({ page }) => {
  const state = await openMemories(page, { stayOnHub: true })
  const items = [{ id: 1, kind: 'lesson', status: 'pending', revision: 1, origin: 'reflection',
    created_at: 1700000000, content: '我发现一个具体的小例子能说清很多事。' }]
  const changes = []
  await page.route('**/api/memories/self*', async route => {
    const req = route.request(), q = new URL(req.url()).searchParams
    expect(q.has('platform')).toBe(false)
    if (req.method() === 'POST') {
      const op = req.postDataJSON()
      changes.push(op)
      if (op.action === 'add') {
        items.unshift({ id: 2, origin: 'manual', revision: 1, status: 'active', created_at: 1700000001, ...op })
      } else {
        const item = items.find(i => i.id === op.id)
        expect(op.revision).toBe(item.revision)
        if (op.action === 'delete') items.splice(items.indexOf(item), 1)
        if (op.action === 'edit') Object.assign(item, { content: op.content, cues: op.cues, important: op.important })
        if (op.action === 'set_important') item.important = op.important
        if (op.action === 'set_active') item.status = op.active ? 'active' : 'paused'
        item.revision++
      }
      return route.fulfill({ json: { ok: true } })
    }
    if (q.get('view') === 'growth') {
      const page = Number(q.get('page'))
      return route.fulfill({ json: { page, more: page === 1, start: 1697472000, end: 1700000001, habits: [
        { key: 'example', text: '我试着先举一个直观的例子。', channels: 2, observations: 5, corrections: 1,
          shared: true, phase: 'established', confirmed_days: 3 },
      ], days: page === 1 ? [{ date: '2023-11-15', summary: '我回应了 4 次，其中有 1 次回怼。', metrics: {
        replies: 4, retorts: 1, pictures: 2, learned: 1, corrections: 0,
        practices: ['我会先举个小例子。'], notes: items.filter(i => i.status === 'active').map(i => i.content),
      } }] : [] } })
    }
    if (q.get('view') === 'recall') return route.fulfill({ json: { items: items
      .filter(i => i.status === 'active' && i.cues?.some(cue => q.get('search').includes(cue)))
      .map(i => ({ kind: i.kind, recorded: '2023-11-15', content: i.content })) } })
    const rows = items.filter(i => (!q.get('status') || q.get('status') === i.status) && i.content.includes(q.get('search') || ''))
    const counts = { all: items.length, active: 0, pending: 0, paused: 0 }
    for (const i of items) counts[i.status]++
    return route.fulfill({ json: { items: rows, total: rows.length, counts, page: 1, more: false,
      last_review: { status: 'completed', inspected: 7, learned: 2, drafts: 1, started_at: 1700000001 } } })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('打开云团记忆').click()
  await expect(page).toHaveURL('/memories/self')
  await expect(page.getByRole('heading', { name: '云团自己的记忆' })).toBeVisible()
  await expect(page.getByText(/检查 7 次互动，采纳 2 条经验，新增 1 条待确认记忆/)).toBeVisible()
  await button('确认启用').click()
  await button('启用').click()
  await expect(button('暂停')).toBeVisible()
  await button('暂停').click()
  await expect(button('恢复')).toBeVisible()
  await button('新增记忆').click()
  await button('偏好').click()
  await page.getByLabel('记忆内容').fill('我喜欢看雨后的彩虹。')
  await page.getByLabel('联想词', { exact: true }).fill('雨')
  await expect(button('保存并启用')).toBeDisabled()
  await page.getByLabel('联想词', { exact: true }).fill('阵雨，七色光、阵雨')
  await button('保存并启用').click()
  await expect(page.getByText('联想词 · 阵雨、七色光')).toBeVisible()
  expect(changes.at(-1).cues).toEqual(['阵雨', '七色光'])
  await expect(page.getByText('我喜欢看雨后的彩虹。')).toBeVisible()
  await page.getByLabel('搜索云团记忆').fill('彩虹')
  await expect(button('恢复')).toHaveCount(0)
  await button('标为重要').click()
  await expect(button('取消重要')).toBeVisible()
  await button('编辑').click()
  await expect(page.getByLabel('联想词', { exact: true })).toHaveValue('阵雨，七色光')
  await page.getByLabel('记忆内容').fill('我喜欢画雨后的彩虹。')
  await button('保存').click()
  await expect(page.getByText('我喜欢画雨后的彩虹。')).toBeVisible()
  await button('试试召回').click()
  const query = page.getByLabel('试说一句话')
  await query.fill('今天吃什么')
  await button('查看匹配').click()
  await expect(page.getByText('这句话没有匹配的记忆')).toBeVisible()
  await query.fill('阵雨来了')
  await button('查看匹配').click()
  await expect(page.getByText('我喜欢画雨后的彩虹。')).toBeVisible()
  await button('成长日记').click()
  await expect(page.getByText('已养成 · 3 天获肯定')).toBeVisible()
  await expect(page.getByText('下次 · 我会先举个小例子。')).toBeVisible()
  await expect(page.getByText(/我回应了 4 次/)).toBeVisible()
  await expect(page.getByText('我喜欢画雨后的彩虹。')).toBeVisible()
  await expect(page.getByText('我发现一个具体的小例子能说清很多事。')).toHaveCount(0)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(button('早 30 天')).toBeVisible()
    if (width > 320) await page.screenshot({ path: path.join(artifacts, '..', 'admin-layout-growth-' + width + '.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  }
  await button('早 30 天').click()
  await expect(page.getByText('这段时间还没有可展示的经历。')).toBeVisible()
  await button('晚 30 天').click()
  await expect(page.getByText('我正在养成的习惯')).toBeVisible()
  await button('记忆库').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('删除').click()
  await button('确认删除').click()
  await expect(page.getByText('没有匹配的记忆')).toBeVisible()
  expect(changes.map(c => c.action)).toEqual(['set_active', 'set_active', 'add', 'set_important', 'edit', 'delete'])
  expect(state.requests.some(r => r.path === '/api/memories/people')).toBe(false)
})

const person = (page, id) => page.getByRole('button', { name: /^选择人物 / }).filter({ hasText: id })

test('official identities stay compact and real avatars display with fallback on failure', async ({ page }) => {
  const id = 'qq-official_user_1906510453_C1352B6E78DB0A79803D92DC63562401'
  await page.route('https://thirdqq.qlogo.cn/**', route => route.request().url().endsWith('/missing') ? route.abort() : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="blue"/></svg>' }))
  await openMemories(page, { platform: 'qq_official', people: [
    { id, name: '暂时躺平的咸鱼(待业中)', platform: 'qq_official', avatar_url: 'https://thirdqq.qlogo.cn/avatar/actual', profile: [] },
    { id: 'qq-official_user_1906510453_B', name: '吾鱼', platform: 'qq_official', avatar_url: 'https://thirdqq.qlogo.cn/avatar/missing', profile: [] },
  ] })
  await expect(page.getByRole('button', { name: /^查看画像 / }).first()).toContainText('QQ 官方用户')
  await expect(page.getByRole('button', { name: /^选择人物 / }).nth(1)).not.toContainText(id)
  await expect(page.getByRole('region', { name: '画像目录' })).not.toContainText('qq-official_user_')
  await expect.poll(() => page.getByRole('button', { name: /^查看画像 / }).first().locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true)
  await expect(page.getByRole('button', { name: /^查看画像 / }).nth(1).locator('img')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^查看画像 / }).nth(1).getByText('吾', { exact: true })).toHaveText('吾')
  await page.getByRole('button', { name: /^查看画像 / }).first().click()
  await expect(page.getByRole('group', { name: '已选人物' }).getByText('QQ 官方用户', { exact: true })).toHaveText('QQ 官方用户')
  await expect(page.getByText(id, { exact: true })).toBeHidden()
  await page.getByText('身份标识', { exact: true }).click()
  await expect(page.getByText(id, { exact: true })).toBeVisible()
  await page.getByText('身份标识', { exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('memories overview shows separate platform cards and enters scoped view', async ({ page }) => {
  const state = await openMemories(page, { stayOnHub: true })
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('article', { name: 'OneBot 11' })).toContainText('OneBot 11')
  await expect(page.getByRole('article', { name: 'OneBot 11' })).toContainText('251')
  await expect(page.getByRole('article', { name: 'QQ 官方机器人' })).toContainText('QQ 官方机器人')
  expect(state.requests.some(r => r.path === '/api/memories/people')).toBe(false)
  await page.getByRole('button', { name: '进入 QQ 官方机器人记忆库' }).click()
  await expect(page).toHaveURL('/memories/qq_official')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('记忆库 · QQ 官方机器人')
  await expect.poll(() => state.requests.some(r => r.path === '/api/memories/people' && r.platform === 'qq_official')).toBe(true)
  await page.getByRole('button', { name: '返回平台列表' }).click()
  await expect(page).toHaveURL('/memories')
})

test('profile versions load on demand, retain old values and link to source speech', async ({page})=>{
  const state=await openMemories(page)
  await person(page,'101').click()
  expect(state.requests.some(r=>r.path.endsWith('/profile-history'))).toBe(false)
  state.historyFail=true
  await page.getByRole('button',{name:'画像变更',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('变更读取失败')
  state.historyFail=false
  await page.getByRole('alert').getByRole('button',{name:'重试',exact:true}).click()
  const previous=page.getByRole('article', { name: '画像版本' }).filter({hasText:'使用 C++'})
  await expect(previous).toContainText('历史资料')
  await expect(page.getByRole('article', { name: '画像版本' }).filter({hasText:'长期使用 Rust'})).toContainText('当前资料')
  await previous.getByRole('button',{name:'查看出处'}).click()
  await expect(page.getByRole('article', { name: '出处消息' })).toContainText('我之前使用 C++')
})

test('portrait refresh is explicit, reloads the selected person and preserves the portrait on failure', async ({ page }) => {
  const state = await openMemories(page)
  await person(page, '101').click()
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('长期使用 Rust')
  expect(state.requests.some(r => r.path.endsWith('/refresh'))).toBe(false)
  await page.getByRole('button', { name: '整理画像', exact: true }).click()
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('兴趣爱好')
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('喜欢玩明日方舟')
  state.refreshFail = true
  await page.getByRole('button', { name: '整理画像', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('未配置 Decision 模型')
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('长期使用 Rust')
})

test('real activity opens original speech with day, conversation, paging and retry controls', async ({ page }) => {
  const state = await openMemories(page)
  await person(page, '101').click()
  await expect(page.getByRole('group', { name: '发言与整理进度' })).toContainText('今天 11 条发言')
  await expect(page.getByRole('group', { name: '发言与整理进度' })).toContainText('尚未整理')
  expect(state.requests.some(r => r.path.endsWith('/messages'))).toBe(false)
  await page.getByRole('button', { name: '今天 11 条发言', exact: true }).click()
  await expect(page.getByRole('article', { name: '发言记录' })).toHaveCount(24)
  await expect(page.getByRole('region', { name: '发言列表' })).toContainText('图片消息')
  await expect(page.getByRole('region', { name: '发言列表' })).toContainText('p_101 的原始发言')
  await page.getByRole('group', { name: '记录翻页' }).getByRole('button').filter({ hasText: /^2$/ }).click()
  await expect(page.getByRole('article', { name: '发言记录' })).toHaveCount(3)
  await page.getByRole('button', { name: '全部日期', exact: true }).click()
  await expect(page.getByLabel('发言日期')).toHaveValue('')
  await expect(page.getByRole('article', { name: '发言记录' })).toHaveCount(24)
  await page.getByRole('combobox', { name: '来源会话' }).click()
  await page.getByRole('option').getByText('私聊 101', { exact: true }).click()
  await expect(page.getByRole('article', { name: '发言记录' })).toHaveCount(9)
  await expect(page.getByRole('region', { name: '发言列表' })).not.toContainText('群聊 100')
  state.fail = true
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '发言读取失败' })).toBeVisible()
  state.fail = false
  await page.getByRole('alert').filter({ hasText: '发言读取失败' }).getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('article', { name: '发言记录' })).toHaveCount(9)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.screenshot({ path: path.join(artifacts, 'messages-mobile.png'), fullPage: true })
})

test('switching people cancels old speech, and old window counts are labelled honestly', async ({ page }) => {
  const state = await openMemories(page, { slowPerson: 'p_101' })
  await person(page, '101').click()
  await page.getByText('原始发言', { exact: true }).click()
  await person(page, '202').click()
  await page.getByText('原始发言', { exact: true }).click()
  await expect(page.getByRole('region', { name: '发言列表' })).toContainText('p_202 的原始发言')
  await page.waitForTimeout(550)
  await expect(page.getByRole('region', { name: '发言列表' })).not.toContainText('p_101 的原始发言')
  // The old record remains stored; only its misleading display label is corrected.
  state.summaryContent = '今日发言 22 条。'
  await page.getByText('每日摘要', { exact: true }).click()
  await expect(page.getByRole('article', { name: '记忆记录' })).toContainText('归纳窗口内发言 22 条。')
  await expect(page.getByRole('article', { name: '记忆记录' })).not.toContainText('今日发言')
})

test('one portrait per person stays primary even with 251 history records', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const state = await openMemories(page)
  await expect(page.getByText('2 位人物', { exact: true })).toBeVisible()
  await expect(page.locator('[data-screen="Memories"]')).toHaveCount(0)
  await expect(page.getByRole('article', { name: '记忆记录' })).toHaveCount(0)
  expect(state.requests.some(r => ['/api/memories', '/api/summaries'].includes(r.path))).toBe(false)
  expect(state.requests.some(r => r.path.startsWith('/api/relations/person/'))).toBe(false)
  await expect(page.getByRole('status').filter({ hasText: '正在读取记忆' })).toHaveCount(0)
  await page.screenshot({ path: path.join(artifacts, 'desktop.png'), fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: '历史记录', exact: true }).click()
  await expect(page.getByRole('article', { name: '记忆记录' })).toHaveCount(24)
  expect(state.requests.some(r => r.path === '/api/memories' && !r.person)).toBe(true)
  await page.getByRole('button', { name: '全部画像', exact: true }).click()
  await expect(page.getByRole('button', { name: /^查看画像 / })).toHaveCount(2)
  const initialHistoryRequests = state.requests.filter(r => r.path === '/api/memories').length
  await person(page, '101').click()
  await expect(page.getByRole('group', { name: '已选人物' }).getByText('小冰猪', { exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: '人物画像记录' })).toHaveCount(1)
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('长期使用 Rust')
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('正在训练 LoRA')
  await expect(page.getByRole('article', { name: '记忆记录' })).toHaveCount(0)
  expect(state.requests.filter(r => r.path === '/api/memories').length).toBe(initialHistoryRequests)
  await page.screenshot({ path: path.join(artifacts, 'person.png'), fullPage: true })
  await page.getByText('来源依据', { exact: true }).click()
  await expect(page.getByRole('group', { name: '原话' }).first()).toHaveText('我长期使用 Rust')
  await page.getByText('历史记忆', { exact: true }).click()
  await expect(page.getByRole('article', { name: '记忆记录' })).toHaveCount(24)
  await expect(page.getByRole('article', {name:'记忆记录'}).getByText('小冰猪', {exact:true}).first()).toHaveText('小冰猪')
  await expect(page.getByRole('region', { name: '历史记录列表' })).toContainText('私聊 101')
  await expect(page.getByRole('region', { name: '历史记录列表' })).toContainText('群聊 100')
  await expect(page.getByRole('region', { name: '历史记录列表' })).toContainText('群聊 200')
  await page.getByRole('group', { name: '记录翻页' }).getByRole('button').filter({ hasText: /^2$/ }).click()
  await expect.poll(() => state.requests.some(r => r.path === '/api/memories' && r.page === '2')).toBe(true)
  await person(page, '101').click()
  await expect(page.getByRole('combobox', { name: '来源会话' })).toHaveCount(0)
  await expect(page.getByRole('article', { name: '人物画像记录' })).toHaveCount(1)
  await expect(page.getByRole('article', { name: '记忆记录' })).toHaveCount(0)
  await page.getByRole('button', { name: '关系图谱', exact: true }).click()
  await expect(page).toHaveURL(/\/relations\/onebot\?person=p_101/)
  await expect(page.getByRole('region', { name: '人物详情' }).getByRole('heading', {level: 2})).toHaveText('小冰猪')
})

test('conversation filter keeps a unified person, and sources load only when opened', async ({ page }) => {
  const state = await openMemories(page)
  await person(page, '101').click()
  await page.getByText('历史记忆', { exact: true }).click()
  await page.getByRole('combobox', { name: '来源会话' }).click()
  await page.getByRole('option').getByText('群聊 100', { exact: true }).click()
  await expect.poll(() => state.requests.some(r => r.path === '/api/memories' && r.person === 'p_101' && r.chat === '100')).toBe(true)
  await expect(page.getByRole('group', { name: '已选人物' }).getByText('小冰猪', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '历史记录列表' })).not.toContainText('私聊 101')
  expect(state.requests.some(r => r.path.endsWith('/source'))).toBe(false)
  await page.getByRole('button', { name: '查看出处' }).first().click()
  await expect(page.getByRole('article', { name: '出处消息' })).toContainText('我长期使用 Rust')
  await expect(page.getByRole('group', { name: '出处会话' })).toHaveText('群聊 100')
})

test('search, late-response isolation, retry and phone/dark layouts', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  const state = await openMemories(page, { slowPerson: 'p_101' })
  await person(page, '101').click()
  await person(page, '202').click()
  await expect(page.getByRole('group', { name: '已选人物' }).getByText('SkyLoong', { exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('使用 Python 测试模型')
  await page.waitForTimeout(550)
  await expect(page.getByRole('article', { name: '人物画像记录' })).toContainText('使用 Python 测试模型')
  await expect(page.getByRole('article', { name: '人物画像记录' })).not.toContainText('长期使用 Rust')
  await page.getByPlaceholder('搜索昵称、账号或记忆内容').fill('不存在的词')
  await expect(page.getByRole('region', { name: '记忆内容' }).getByText('暂无匹配人物', { exact: true })).toBeVisible()
  await page.getByPlaceholder('搜索昵称、账号或记忆内容').fill('')
  await expect(page.getByRole('button', { name: /^查看画像 / })).toHaveCount(2)
  state.fail = true
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('读取失败')
  state.fail = false
  await page.getByRole('button', { name: '重试', exact: true }).last().click()
  await expect(page.getByRole('button', { name: /^查看画像 / })).toHaveCount(2)
  await page.getByRole('button', { name: '切换主题' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('status').filter({ hasText: '正在读取记忆' })).toHaveCount(0)
  await page.screenshot({ path: path.join(artifacts, 'dark.png'), fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('region', { name: '记忆内容' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.screenshot({ path: path.join(artifacts, 'mobile.png'), fullPage: true, animations: 'disabled' })
  expect(errors).toEqual([])
})


test('portrait progress distinguishes checked messages, successful time and failed runs', async ({ page }) => {
  await openMemories(page, { activity: { today_count: 22, last_seen: 1700000100, pending: true,
    pending_messages: 341, processed_messages: 160, recent_pending_messages: 11,
    profile_refresh: { status: 'failed', last_success_at: 1700000200 },
    last_run: { status: 'failed', error_kind: 'invalid_evidence', model: 'test-model', elapsed_ms: 6800,
      started_at: 1700000300, inspected_messages: 160, updated_fields: 0, repairs: 1, rejected_updates: 2,
      source_start_ts: 1600000000, source_end_ts: 1700000100 } } })
  await person(page, '101').click()
  await expect(page.getByRole('group', { name: '发言与整理进度' }).first()).toContainText('待整理 341 条')
  await expect(page.getByRole('group', { name: '发言与整理进度' }).first()).toContainText('近30天 11 条')
  await expect(page.getByRole('group', { name: '发言与整理进度' }).first()).toContainText('最近成功整理')
  await expect(page.getByRole('group', { name: '发言与整理进度' }).first()).toContainText('依据未通过校验')
  await expect(page.getByRole('group', { name: '整理运行记录' })).not.toBeVisible()
  await page.getByText('整理详情', { exact: true }).click()
  await expect(page.getByRole('group', { name: '整理运行记录' })).toContainText('test-model · 6.8 秒')
  await expect(page.getByRole('group', { name: '整理运行记录' })).toContainText('原始发言')
  await expect(page.getByRole('group', { name: '整理运行记录' })).toContainText('格式修复 1 次')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
