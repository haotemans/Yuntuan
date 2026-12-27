import { expectCentered } from './modal-geometry.js'
import { expect, test } from '@playwright/test'

test('runtime extension upload, failed probe, toggle and mobile layout',async({page})=>{
  const state=await openPlugins(page,{includeSelfManager:true})
  await page.getByRole('button',{name:'查看自知详情'}).click()
  await page.getByText('连接配置',{exact:true}).click()
  await page.getByLabel('扩展标识',{exact:true}).fill('example')
  await page.getByLabel('扩展用途',{exact:true}).fill('整理笔记')
  await page.getByLabel('上传扩展文件',{exact:true}).setInputFiles({name:'SKILL.md',mimeType:'text/markdown',buffer:Buffer.from('# Notes\nKeep evidence.')})
  await page.getByRole('button',{name:'安装并验证',exact:true}).click()
  await expect(page.getByText('操作已完成，目录已更新',{exact:true})).toBeVisible()
  expect(state.extensionWrites[0].source.content_base64).toBe(Buffer.from('# Notes\nKeep evidence.').toString('base64'))
  await page.getByRole('button',{name:'停用',exact:true}).click()
  await expect(page.getByText('Skill · 已停用',{exact:true})).toBeVisible()
  await page.getByLabel('扩展标识',{exact:true}).fill('failed')
  await page.getByText('GitHub / 官方链接',{exact:true}).click()
  await page.getByLabel('扩展来源',{exact:true}).fill('https://github.com/owner/repo/blob/main/SKILL.md')
  await page.getByRole('button',{name:'安装并验证',exact:true}).click()
  await expect(page.getByText('验证未通过，已有版本保持可用',{exact:true})).toBeVisible()
  await expect(page.getByText('probe failed',{exact:true})).toBeVisible()
  expect(Object.keys(state.extensions)).toEqual(['example'])
  await page.setViewportSize({width:390,height:844})
  await expect(page.getByRole('button',{name:'安装并验证',exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy()
})

test('douyin QR stays private and completion requires an explicit scan confirmation',async ({page})=>{
  const state=await openPlugins(page,{includeDouyin:true})
  await page.getByRole('button',{name:'查看清扬详情'}).click()
  await page.getByText('连接配置',{exact:true}).click()
  await page.getByRole('button',{name:'开始扫码连接'}).click()
  const image=page.getByRole('img',{name:'抖音账号登录二维码'})
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('src',/^blob:/)
  await expect(page.getByRole('link',{name:'CLI 使用说明',exact:true})).toHaveAttribute('href',/^https:\/\/lf3-cdn-tos\.draftstatic\.com\//)
  // Status polling must never perform provider completion.
  await expect.poll(()=>state.douyinRequests.filter(r=>r.method==='GET'&&r.url.endsWith('/auth')).length).toBeGreaterThan(1)
  expect(state.authWrites).toEqual(['/api/plugins/douyin/auth'])
  expect(state.douyinRequests.filter(r=>r.url.includes('/qr/'))).toHaveLength(1)
  const qrRequest=state.douyinRequests.find(r=>r.url.includes('/qr/'))
  expect(qrRequest.headers.authorization).toBe('Bearer test-only')
  expect(new URL(qrRequest.url).search).toBe('')
  await page.setViewportSize({width:390,height:844})
  await expect(image).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await page.getByRole('button',{name:'已扫码，检查登录',exact:true}).click()
  await expect(page.getByText('抖音本地授权已保存',{exact:true})).toBeVisible()
  await expect(image).toHaveCount(0)
  expect(state.authWrites).toEqual(['/api/plugins/douyin/auth','/api/plugins/douyin/auth/complete'])
})

test('douyin occupied and expired flows cannot submit stale QR confirmation',async ({page})=>{
  const state=await openPlugins(page,{includeDouyin:true})
  state.auth={phase:'occupied',message:'另一个管理会话正在连接抖音'}
  await page.getByRole('button',{name:'查看清扬详情'}).click()
  await page.getByText('连接配置',{exact:true}).click()
  await expect(page.getByRole('button',{name:'开始扫码连接'})).toBeDisabled()
  expect(state.douyinRequests.some(r=>r.url.includes('/qr/'))).toBe(false)
  state.auth={phase:'waiting',message:'请扫码',expires_in:1,qr_id:'expired-fixture'}
  await expect(page.getByRole('img',{name:'抖音账号登录二维码'})).toBeVisible()
  state.auth={phase:'idle',message:'上一二维码已过期'}
  await expect(page.getByText('上一二维码已过期',{exact:true})).toBeVisible()
  await expect(page.getByRole('img',{name:'抖音账号登录二维码'})).toHaveCount(0)
  expect(state.authWrites||[]).toHaveLength(0)
})

function catalog() {
  return [
    ['nai-image', '琼华', 'NAI 生图与提示词优化', ['/image', '/画', '/prompt']],
    ['social-media', '采薇', '视频与图文解析下载', ['/下载', '/download']],
    ['anysearch', '采苓', '联网搜索与网页提取', ['/搜索', '/search']],
    ['moderator', '敬之', '撤回、禁言与群聊管理', ['/撤回', '/禁言']],
    ['tencent-docs', '子衿', '腾讯文档搜索与编辑', ['/文档']],
    ['quark-drive', '卷耳', '夸克网盘文件与分享', ['/夸克']],
    ['qzone', '鹿鸣', 'QQ空间动态发布', ['/说说', '/空间记录']],
  ].map(([name, display_name, purpose, commands]) => ({
    name, display_name, description:purpose, version:'0.1.0', enabled:true, loaded:true, updating:false,
    category: ['moderator','qzone'].includes(name) ? 'channel' : 'core',
    pending_reload:false, pending_restart:false,
    requires_onebot:['moderator','qzone'].includes(name), requires_group:name === 'moderator',
    presentation:{ purpose, examples: name==='nai-image' ? ['/image -m nai5 -r 2:3 成年女性在图书馆阅读'] : ['请直接描述任务'] },
    skills:[{ name:name==='qzone'?'qzone.publish':['tencent-docs','quark-drive'].includes(name)?name+'.assist':name+'.generate', description:purpose, commands }],
    tools:(name==='tencent-docs'?['catalog','read','call']:name==='quark-drive'?['account','search','inspect_share','share_updates','updated_files','create_share']:name==='qzone'?['publish']:['generate']).map(op=>({name:name+'.'+op,description:purpose})),
    invocations:{active:0,succeeded:3,failed:0,rejected:0,cancelled:0,last_status:'succeeded',last_duration_ms:1250},
    config_fields: name==='nai-image' ? [
      {key:'api_key',label:'API Key',kind:'string',secret:true,has_value:true},
      {key:'base_url',label:'API 地址',kind:'string',default:'https://nai.rinko.ai'},
      {key:'default_model',label:'默认模型',kind:'choice',default:'nai4.5',options:[{value:'nai4.5',label:'NAI 4.5'},{value:'nai5',label:'NAI 5'}]},
      {key:'enabled_option',label:'启用提示词优化',kind:'boolean',default:true},
    ] : name==='qzone' ? [
      {key:'default_visibility',label:'默认可见范围',kind:'choice',default:'friends',options:[{value:'friends',label:'好友可见'},{value:'private',label:'仅自己可见'}]},
      {key:'daily_limit',label:'每日发布上限',kind:'integer',default:10},
    ] : name==='tencent-docs' ? [
      {key:'token_env',label:'Token 环境变量名',kind:'string',default:''},
      {key:'token',label:'个人 Token',kind:'string',secret:true,has_value:true},
      {key:'allow_writes',label:'允许文档写入',kind:'boolean',default:false},
    ] : name==='quark-drive' ? [
      {key:'cli_script',label:'官方 CLI 脚本路径',kind:'string',default:''},
      {key:'allow_share_creation',label:'允许创建分享',kind:'boolean',default:false},
    ] : [],
    settings:{enabled:true,allowed_chats:null,timeout_ms:360000,max_concurrency:1,max_output_bytes:65536,
      config:name==='nai-image'?{base_url:'https://nai.rinko.ai',default_model:'nai4.5',enabled_option:true}:name==='qzone'?{default_visibility:'friends',daily_limit:10}:{}},
  }))
}

async function openPlugins(page, { deferred=false,error=false,includeQq=false,includeChannels=false,includeDouyin=false,includeSelfManager=false }={}) {
  const state={plugins:catalog(),reads:0,writes:[],capabilityWrites:[],released:false,watches:[],onebotState:'online',historyQueries:[]}
  if(includeSelfManager)state.plugins.push({...catalog()[0],name:'self-manager',display_name:'自知',description:'运行时Skill和CLI扩展',config_fields:[],skills:[],tools:[],settings:{enabled:true,allowed_chats:null,config:{}}})
  if (includeQq) state.plugins.push({
    ...catalog()[0], name:'qq',display_name:'鸿雁',description:'QQ 平台交互与官方通道兼容',
    category:'channel',
    requires_onebot:false,requires_group:false,config_fields:[],
    skills:[{name:'qq.current_identity',description:'当前身份',commands:['/我的身份']}],
    tools:[{name:'qq.current_identity'},{name:'qq.capabilities'}],
    settings:{enabled:true,allowed_chats:null,config:{}},
  })
  if (includeDouyin) state.plugins.push({
    name:'douyin',display_name:'清扬',description:'抖音官方只读工具',category:'core',enabled:false,loaded:false,
    config_fields:[{key:'cli_path',label:'官方 CLI 路径',kind:'string',default:''}],
    skills:[{name:'douyin.assist',commands:['/抖音'],description:'抖音查询'}],
    tools:['account','videos','favorites','video_text'].map(op=>({name:`douyin.${op}`})),
    settings:{enabled:false,allowed_chats:null,config:{cli_path:''}},
  })
  state.capabilities=state.plugins.flatMap(p=>[
    ...p.skills.map(s=>({name:s.name,kind:'skill',enabled:true,scopes:['group:42'],calls:3})),
    ...p.tools.map(t=>({name:t.name,kind:'tool',enabled:true,scopes:['group:42'],calls:2,tool_contract:{input_schema:{type:'object',properties:t.name==='qzone.publish'?{content:{type:'string'}}:{prompt:{type:'string'}}}}})),
  ])
  if (includeQq) state.capabilities.filter(c=>c.name.startsWith('qq.')).forEach(c=>{ c.scopes=[] })
  await page.addInitScript(() => localStorage.setItem('yt_token','test-only'))
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**',async route=>{
    const url = new URL(route.request().url())
    const pathname = url.pathname
    if(pathname==='/api/extensions'){
      state.extensions ||= {};state.extensionWrites ||= []
      if(route.request().method()==='POST'){
        const body=route.request().postDataJSON();state.extensionWrites.push(body)
        if(body.id==='failed')return route.fulfill({json:{data:{success:false,stderr:'probe failed'}}})
        if(body.operation==='install')state.extensions[body.id]={enabled:true,current:{kind:body.kind,description:body.description,sha256:'a'.repeat(64)}}
        else state.extensions[body.id].enabled=body.operation==='enable'
        return route.fulfill({json:{data:{success:true}}})
      }
      return route.fulfill({json:{active:true,sandbox:{configured:true},tools:[],extensions:state.extensions}})
    }
    if (pathname === '/api/platforms') return route.fulfill({json:{platforms:[{id:'onebot',state:state.onebotState}]}})
    if (pathname === '/api/plugins/moderator/history') {
      state.historyQueries.push(Object.fromEntries(url.searchParams))
      const items = url.searchParams.has('from_ts') ? [] : [{id:'event',kind:'tool',name:'moderator.review',chat_id:'42',chat_type:'group',anchor_id:17,task_id:'task-1',status:'unknown',started_at:1800000000,elapsed_ms:1200}]
      return route.fulfill({json:{items}})
    }
    if (pathname.startsWith('/api/plugins/douyin/auth')) {
      state.auth ||= {phase:'idle',message:''}
      state.douyinRequests ||= []
      state.douyinRequests.push({url:route.request().url(),headers:route.request().headers(),method:route.request().method()})
      if (pathname.includes('/qr/')) return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64')})
      if (route.request().method()==='POST') {
        state.authWrites ||= [];state.authWrites.push(pathname)
        if (pathname.endsWith('/complete')) state.auth={phase:'connected',message:'抖音本地授权已保存'}
        else state.auth={phase:'waiting',message:'请扫码',expires_in:120,retry_after_seconds:0,qr_id:'private-job'}
        return route.fulfill({json:{phase:pathname.endsWith('/complete')?'connecting':'preparing'}})
      }
      return route.fulfill({json:state.auth})
    }
    if (pathname.startsWith('/api/plugins/auth/')) {
      state.auth ||= {phase:'idle',message:''}
      if (route.request().method()==='POST') {
        state.authWrites ||= []
        state.authWrites.push({path:pathname,body:route.request().postDataJSON()})
        if (pathname.endsWith('/complete')) {
          state.auth={phase:'connected',message:'账号连接检查已通过，配置已保存并启用'}
          return route.fulfill({json:{ok:true,phase:'connecting'}})
        }
        state.auth={phase:'waiting',message:'打开夸克授权页，完成登录后回填跳转链接或授权码',authorization_url:'https://pan.quark.cn/oauth?client_id=official&page_code=opaque'}
        return route.fulfill({json:{ok:true,phase:'preparing'}})
      }
      return route.fulfill({json:state.auth})
    }
    if (pathname === '/api/plugins/connection/check') {
      state.connectionChecks ||= []
      state.connectionChecks.push(route.request().postDataJSON())
      return route.fulfill({json:{ok:true,summary:'连接成功，已获取实际工具目录'}})
    }
    if (pathname === '/api/plugins/quark/watches') {
      if (route.request().method() === 'POST') {
        const body=route.request().postDataJSON()
        const item={id:state.watches.length+1,title:body.title||'夸克分享链接',tool_name:'quark-drive.inspect_share',
          resource_key:body.url,enabled:true,next_run_at:1794783600,last_run_at:null,last_status:'pending',last_summary:''}
        state.watches.push(item)
        return route.fulfill({json:{ok:true,id:item.id}})
      }
      return route.fulfill({json:{ok:true,watches:state.watches}})
    }
    if (pathname.startsWith('/api/plugins/quark/watches/')) {
      const id=Number(pathname.split('/')[5])
      const item=state.watches.find(w=>w.id===id)
      if (!item) return route.fulfill({status:404,json:{error:'任务不存在'}})
      if (pathname.endsWith('/check')) {
        item.last_status='accessible'
        item.last_run_at=1794780000
        item.last_summary='夸克官方 CLI 已执行'
      } else if (route.request().method()==='DELETE') {
        state.watches=state.watches.filter(w=>w.id!==id)
      } else item.enabled=route.request().postDataJSON().enabled
      return route.fulfill({json:{ok:true}})
    }
    if (pathname==='/api/capabilities') {
      if (route.request().method()==='PATCH') {
        const body=route.request().postDataJSON()
        state.capabilityWrites.push(body)
        if (body.scopes?.some(scope => !/^(group|private):\S+$/.test(scope))) {
          return route.fulfill({status:400,json:{error:'会话范围格式不正确'}})
        }
        const item=state.capabilities.find(c=>c.name===body.name&&c.kind===body.kind)
        Object.assign(item,body)
        return route.fulfill({json:{ok:true,enabled:item.enabled,scopes:item.scopes}})
      }
      return route.fulfill({json:{capabilities:state.capabilities}})
    }
    if (pathname==='/api/plugins/list') {
      state.reads++
      if (state.released) state.plugins[0].updating=false
      return route.fulfill({json:{ok:true,plugins:state.plugins,channels:includeChannels ? [
        {id:'onebot',state:'disabled',account:null},
        {id:'qq_official',state:'online',account:'123'},
        {id:'web_chat',state:'online',account:'panel'},
      ] : []}})
    }
    if (['/api/plugins/config','/api/plugins/toggle'].includes(pathname)) {
      const body=route.request().postDataJSON()
      state.writes.push(body)
      if (error) return route.fulfill({status:400,json:{error:'API 地址必须是有效的 HTTP(S) 链接'}})
      const plugin=state.plugins.find(p=>p.name===body.name)
      if (body.settings) plugin.settings=body.settings
      else { plugin.enabled=body.enabled;plugin.loaded=body.enabled }
      plugin.updating=deferred && !state.released
      return route.fulfill({status:deferred?202:200,json:{ok:true,applying:deferred}})
    }
    return route.fulfill({json:{}})
  })
  await page.goto('/plugins')
  await expect(page.getByRole('heading',{name:'琼华',exact:true})).toBeVisible()
  return state
}

test('mixed QQ plugin accepts official private preflight while OneBot is offline', async ({page}) => {
  const state=await openPlugins(page,{includeQq:true})
  state.onebotState='offline'
  await page.getByRole('button',{name:'查看鸿雁详情'}).click()
  await expect(page.getByText('通过 OneBot 执行',{exact:false})).toHaveCount(0)
  await page.getByRole('button',{name:'查看能力与授权'}).click()
  await page.getByLabel('预检会话类型').click()
  await page.getByText('私聊',{exact:true}).click()
  await page.getByLabel('预检会话 ID').fill('qq-official_private_102030_member_A-1')
  await page.getByRole('button',{name:'检查会话'}).click()
  await expect(page.getByText('会话配置允许',{exact:true})).toHaveCount(3)
  await expect(page.getByText('该插件只支持群聊',{exact:true})).toHaveCount(0)
  await expect(page.getByText('该插件需要 OneBot',{exact:true})).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
  expect(state.capabilityWrites).toHaveLength(0)
})

const plugins = page => page.getByRole('region',{name:'工具插件',exact:true}).getByRole('article')
const channels = page => page.getByRole('region',{name:'渠道接入插件'}).getByRole('article')

async function openConfig(page) {
  await plugins(page).filter({has:page.getByRole('heading',{name:'琼华',exact:true})})
    .getByRole('button',{name:'配置与用法'}).click()
  await expect(page).toHaveURL(/\/plugins\/nai-image\?tab=config/)
  await expect(page.getByRole('button',{name:'保存并应用'})).toBeVisible()
}

test('independent plugin pages, search, official instructions and responsive layout',async ({page})=>{
  await page.setViewportSize({width:1440,height:1000})
  await openPlugins(page)
  await expect(plugins(page).getByRole('heading',{level:2})).toHaveText(['琼华','采薇','采苓','子衿','卷耳','敬之','鹿鸣'])
  await page.getByRole('button',{name:'查看琼华详情'}).click()
  await expect(page).toHaveURL(/\/plugins\/nai-image/)
  await expect(page.getByText('/image -m nai5 -r 2:3 成年女性在图书馆阅读',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'返回插件列表'}).click()
  await page.getByPlaceholder('搜索插件名称或用途').fill('夸克')
  await expect(plugins(page)).toHaveCount(1)
  await page.getByRole('button', { name: '清空插件搜索' }).click()
  await expect(page.getByPlaceholder('搜索插件名称或用途')).toHaveValue('')
  await page.setViewportSize({width:390,height:844})
  await expect(plugins(page)).toHaveCount(7)
  expect(await page.getByRole('main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await page.getByRole('button',{name:'查看子衿详情'}).click()
  await expect(page.getByText('腾讯文档搜索与编辑').first()).toBeVisible()
  await expect(page.getByRole('link',{name:/查看官方授权及安装说明/})).toHaveAttribute('href','https://docs.qq.com/open/auth/mcp.html')
})

async function closeCredentials(page) {
  const dialog = page.getByRole('dialog', { name: '连接与凭据' })
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('input[aria-label="API Key"]')).toHaveCount(0)
}

test('deferred configuration save is sent only once and masks saved secrets',async ({page})=>{
  const state=await openPlugins(page,{deferred:true})
  await openConfig(page)
  await page.getByRole('button', { name: '连接与凭据' }).click()
  await page.getByPlaceholder('已保存，留空保持不变').fill('')
  const address=page.getByRole('textbox',{name:'API 地址',exact:true})
  await address.fill('https://example.com/v1')
  await closeCredentials(page)
  await page.getByRole('button',{name:'保存并应用'}).click()
  await expect(page.getByText('已提交配置，正在后台应用')).toBeVisible()
  expect(state.writes).toHaveLength(1)
  expect(state.writes[0].settings.config).not.toHaveProperty('api_key')
  await expect(page.getByRole('button',{name:'保存并应用'})).toBeDisabled()
  state.released=true
  await expect.poll(()=>state.reads,{timeout:8000}).toBeGreaterThan(2)
  await expect(page.getByText('配置已应用',{exact:true})).toBeVisible()
  expect(state.writes).toHaveLength(1)
})

test('checks conversation access without executing and shows dated persisted receipts', async ({page}) => {
  const state = await openPlugins(page)
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'查看敬之详情'}).click()
  await page.getByRole('button',{name:'查看能力与授权'}).click()
  const id = page.getByLabel('预检会话 ID')
  const check = page.getByRole('button',{name:'检查会话'})
  await id.fill('qq-official_group_123_room')
  await check.click()
  await expect(page.getByText('该插件需要 OneBot',{exact:true})).toHaveCount(2)
  await id.fill('99')
  await check.click()
  await expect(page.getByText('能力未授权此会话',{exact:true})).toHaveCount(2)
  await id.fill('42')
  await check.click()
  await expect(page.getByText('会话配置允许',{exact:true})).toHaveCount(2)
  state.onebotState = 'offline'
  await check.click()
  await expect(page.getByText('OneBot 未连接',{exact:true})).toHaveCount(2)
  await page.getByText('运行记录',{exact:true}).click()
  await expect(page.getByText('结果待核实',{exact:true})).toBeVisible()
  await expect(page.getByText('来源消息 #17',{exact:true})).toBeVisible()
  await page.getByLabel('插件调用日期').fill('2026-11-23')
  await expect(page.getByText('暂无匹配的调用记录')).toBeVisible()
  expect(state.historyQueries.at(-1)).toHaveProperty('from_ts')
  expect(state.historyQueries.at(-1)).toHaveProperty('until_ts')
  expect(await page.getByRole('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(state.writes).toEqual([])
  expect(state.capabilityWrites).toEqual([])
})

test('unsaved drafts survive polling and failed saves display the error',async ({page})=>{
  const state=await openPlugins(page,{error:true})
  await openConfig(page)
  await page.getByRole('button', { name: '连接与凭据' }).click()
  const secret=page.getByPlaceholder('已保存，留空保持不变')
  await secret.fill('not-a-real-key')
  const previous=state.reads
  await expect.poll(()=>state.reads,{timeout:8000}).toBeGreaterThan(previous)
  await expect(secret).toHaveValue('not-a-real-key')
  await closeCredentials(page)
  await page.getByRole('button',{name:'保存并应用'}).click()
  await expect(page.getByText('API 地址必须是有效的 HTTP(S) 链接')).toBeVisible()
  await page.getByRole('button', { name: '连接与凭据' }).click()
  await expect(secret).toHaveValue('not-a-real-key')
  await closeCredentials(page)
  await expect(page.getByRole('button',{name:'保存并应用'})).toBeEnabled()
})

test('tool toggle retains scopes and is independent of the skill with identical name',async ({page})=>{
  const state=await openPlugins(page)
  await openConfig(page)
  await page.getByText('Skills / Tools',{exact:true}).click()
  const tool=page.getByRole('switch',{name:'工具 nai-image.generate'})
  await expect(tool).toBeVisible()
  const row=page.getByRole('group',{name:/^能力 /}).filter({has:tool})
  await row.getByText('调用参数',{exact:true}).click()
  await expect(row.getByRole('group',{name:'参数定义'})).toContainText('prompt')
  await tool.click()
  await expect.poll(()=>state.capabilityWrites.length).toBe(1)
  expect(state.capabilityWrites[0]).toEqual({name:'nai-image.generate',kind:'tool',enabled:false})
  expect(state.capabilities.find(c=>c.name==='nai-image.generate'&&c.kind==='tool').scopes).toEqual(['group:42'])
  expect(state.capabilities.find(c=>c.name==='nai-image.generate'&&c.kind==='skill').enabled).toBe(true)
  await expect(tool).toHaveAttribute('aria-checked','false')
})

test('edits only the selected capability scope and keeps the draft on rejection', async ({page}) => {
  const state=await openPlugins(page)
  await openConfig(page)
  await page.getByText('Skills / Tools',{exact:true}).click()
  const edit=page.getByRole('button',{name:'编辑工具 nai-image.generate 的会话范围'})
  await edit.click()
  await expectCentered(page, '编辑会话范围', 470)
  await page.screenshot({ path: '../data/artifacts/admin-layout-scope.png', animations: 'disabled' })
  const desktop = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 300 })
  await expectCentered(page, '编辑会话范围', 470)
  const submit = page.getByRole('button', { name: '保存范围' })
  await submit.scrollIntoViewIfNeeded()
  await expect(submit).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(desktop)
  await expectCentered(page, '编辑会话范围', 470)
  const input=page.getByRole('textbox',{name:'会话 ID',exact:true})
  await expect(input).toHaveValue('group:42')
  const save=page.getByRole('button',{name:'保存范围'})
  await input.fill('')
  await save.click()
  await expect(page.getByText('请填写至少一个会话，或选择全部会话。')).toBeVisible()
  expect(state.capabilityWrites).toHaveLength(0)
  await input.fill('group:')
  await save.click()
  await expect(page.getByText('会话范围格式不正确')).toBeVisible()
  await expect(input).toHaveValue('group:')
  await input.fill('group:12\nprivate:dm_345\ngroup:12')
  await save.click()
  await expect(edit).toHaveText('2 个会话')
  expect(state.capabilityWrites[1]).toEqual({
    name:'nai-image.generate',kind:'tool',scopes:['group:12','private:dm_345'],
  })
  const skill=state.capabilities.find(c=>c.name==='nai-image.generate'&&c.kind==='skill')
  expect(skill.scopes).toEqual(['group:42'])
  await expect(page.getByRole('switch',{name:'工具 nai-image.generate'})).toHaveAttribute('aria-checked','true')
  await page.reload()
  await edit.click()
  await expect(input).toHaveValue('group:12\nprivate:dm_345')
})


test('QQ Space uses the common independent settings route without asking for cookies',async ({page})=>{
  const state=await openPlugins(page)
  await page.getByRole('button',{name:'查看鹿鸣详情'}).click()
  await expect(page).toHaveURL(/\/plugins\/qzone/)
  await expect(page.getByText('无需另填 Cookie',{exact:false})).toBeVisible()
  await expect(page.getByRole('switch',{name:'启用插件'})).toBeVisible()
  const tabs = page.getByRole('tablist', { name: '插件详情' })
  await expect(tabs.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true')
  await tabs.getByRole('tab', { name: '连接配置' }).click()
  await expect(tabs.getByRole('tab', { name: '连接配置' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/\/plugins\/qzone\?tab=config/)
  const visibility=page.getByRole('combobox',{name:'默认可见范围'})
  await visibility.click()
  await page.getByRole('option',{name:'仅自己可见',exact:true}).click()
  await page.getByRole('button',{name:'保存并应用'}).click()
  await expect.poll(()=>state.writes.length).toBe(1)
  expect(state.writes[0].settings.config.default_visibility).toBe('private')
  await page.getByText('Skills / Tools',{exact:true}).click()
  const tool=page.getByRole('switch',{name:'工具 qzone.publish'})
  await expect(tool).toBeVisible()
  const row=page.getByRole('group',{name:/^能力 /}).filter({has:tool})
  await row.getByText('调用参数',{exact:true}).click()
  await expect(row.getByRole('group',{name:'参数定义'})).toContainText('content')
})

test('quark share watcher uses the shared persistent schedule API',async ({page})=>{
  const state=await openPlugins(page)
  await page.getByRole('button',{name:'查看卷耳详情'}).click()
  await page.getByText('分享守护',{exact:true}).click()
  await expect(page.getByText('尚未登记分享链接',{exact:false})).toBeVisible()
  await page.getByPlaceholder('任务名称（可选）').fill('学习资料')
  await page.getByPlaceholder('https://pan.quark.cn/s/...').fill('https://pan.quark.cn/s/demo123')
  await page.getByRole('button',{name:'添加每日检查'}).click()
  await expect(page.getByText('学习资料',{exact:true})).toBeVisible()
  expect(state.watches).toHaveLength(1)
  await page.getByRole('button',{name:'立即检查'}).click()
  await expect(page.getByText('链接可访问',{exact:false})).toBeVisible()
  await page.getByRole('switch',{name:'启用守护 1'}).click()
  await expect.poll(()=>state.watches[0].enabled).toBe(false)
  await expect(page.getByRole('switch',{name:'启用守护 1'})).toHaveAttribute('aria-checked','false')
  const remove=page.getByRole('button',{name:'删除',exact:true})
  await remove.click()
  await expectCentered(page, '确认删除守护', 400)
  await page.getByRole('button',{name:'取消',exact:true}).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(state.watches).toHaveLength(1)
  await remove.click()
  await page.getByRole('button',{name:'确认删除',exact:true}).click()
  await expect(page.getByText('尚未登记分享链接',{exact:false})).toBeVisible()
  expect(state.watches).toHaveLength(0)
})

test('connector check uses saved configuration and the shared probe endpoint',async ({page})=>{
  const state=await openPlugins(page)
  await page.getByRole('button',{name:'查看子衿详情'}).click()
  await page.getByText('连接配置',{exact:true}).click()
  await page.getByRole('button',{name:'高级配置与调用限制',exact:true}).click()
  await page.getByRole('textbox',{name:'Token 环境变量名',exact:true}).fill('TENCENT_DOCS_TOKEN')
  await expect(page.getByRole('button',{name:'检查连接',exact:true})).toBeDisabled()
  await page.getByRole('button',{name:'保存并应用'}).click()
  await expect.poll(()=>state.writes[0]?.settings.config.token_env).toBe('TENCENT_DOCS_TOKEN')
  expect(state.writes[0].settings.config).not.toHaveProperty('token')
  await page.getByRole('button',{name:'检查连接',exact:true}).click()
  await expect(page.getByText('连接成功，已获取实际工具目录')).toBeVisible()
  expect(state.connectionChecks).toEqual([{name:'tencent-docs'}])
})

test('quark authorization prepares the link, resumes after refresh and submits callback once',async ({page})=>{
  const state=await openPlugins(page)
  const plugin=state.plugins.find(p=>p.name==='quark-drive')
  plugin.enabled=false;plugin.loaded=false
  await page.getByRole('button',{name:'查看卷耳详情'}).click()
  await page.getByRole('button',{name:'前往连接账号'}).click()
  await expect(page.getByRole('textbox',{name:'官方 CLI 脚本路径'})).not.toBeVisible()
  await page.getByRole('button',{name:'开始授权登录'}).click()
  await expect(page.getByRole('link',{name:'打开夸克授权页'})).toHaveAttribute('href',/https:\/\/pan\.quark\.cn\/oauth\?client_id=/)
  await page.reload()
  await expect(page.getByRole('link',{name:'打开夸克授权页'})).toBeVisible()
  const input=page.locator('input').and(page.getByLabel('跳转链接或授权码',{exact:true}))
  await input.fill('https://localhost/callback?code=private-fixture')
  await page.getByRole('button',{name:'保存并连接',exact:true}).click()
  await expect(page.getByText('账号连接检查已通过，配置已保存并启用')).toBeVisible()
  expect(state.authWrites).toEqual([
    {path:'/api/plugins/auth/quark-drive',body:{}},
    {path:'/api/plugins/auth/quark-drive/complete',body:{value:'https://localhost/callback?code=private-fixture'}},
  ])
  expect(state.writes).toHaveLength(0)
  await expect(page.getByText('private-fixture',{exact:false})).not.toBeVisible()
  state.auth={phase:'waiting',message:'fixture',authorization_url:'https://pan.quark.cn.evil.test/?client_id=x'}
  await expect(page.getByRole('link',{name:'打开夸克授权页'})).not.toBeVisible()
})

test('tencent docs uses the official personal token page and clears the submitted secret',async ({page})=>{
  const state=await openPlugins(page)
  await page.getByRole('button',{name:'查看子衿详情'}).click()
  await page.getByRole('button',{name:'前往连接账号'}).click()
  await expect(page.getByRole('link',{name:'打开腾讯文档授权页'})).toHaveAttribute('href','https://docs.qq.com/open/auth/mcp.html')
  const token=page.getByLabel('授权页个人 Token',{exact:true})
  await token.fill('private-fixture-token')
  await page.getByRole('button',{name:'保存并连接',exact:true}).click()
  await expect(page.getByText('账号连接检查已通过，配置已保存并启用')).toBeVisible()
  await expect(token).toHaveValue('')
  expect(state.authWrites).toEqual([{path:'/api/plugins/auth/tencent-docs/complete',body:{value:'private-fixture-token'}}])
  expect(state.writes).toHaveLength(0)
})

test('quark runtime rejection does not pretend to be an OAuth login or retry automatically',async ({page})=>{
  const state=await openPlugins(page)
  state.auth={phase:'unsupported',message:'夸克官方工具不支持当前 Agent 运行环境（-104），尚未进入 OAuth 登录',authorization_url:null}
  await page.getByRole('button',{name:'查看卷耳详情'}).click()
  await page.getByRole('button',{name:'前往连接账号'}).click()
  await expect(page.getByText('夸克官方工具不支持当前 Agent 运行环境（-104），尚未进入 OAuth 登录',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'重新检查运行环境',exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'打开夸克授权页'})).not.toBeVisible()
  await expect(page.locator('input').and(page.getByLabel('跳转链接或授权码',{exact:true}))).not.toBeVisible()
  expect(state.authWrites || []).toHaveLength(0)
  await expect.poll(()=>state.reads,{timeout:8000}).toBeGreaterThan(2)
  expect(state.authWrites || []).toHaveLength(0)
})

test('channel adapters and platform tools are separated from core plugins', async ({page}) => {
  await page.setViewportSize({width:1440,height:1000})
  await openPlugins(page,{includeQq:true,includeChannels:true})
  const categories=page.getByRole('group',{name:'插件分类'})
  await expect(channels(page)).toHaveCount(3)
  await categories.getByRole('button',{name:'核心插件',exact:true}).click()
  await expect(channels(page)).toHaveCount(0)
  await expect(plugins(page).getByRole('heading',{level:2})).toHaveText(['琼华','采薇','采苓','子衿','卷耳'])
  await categories.getByRole('button',{name:'渠道插件',exact:true}).click()
  await expect(page.getByRole('group',{name:'筛选插件'}).getByRole('button',{name:'全部 6',exact:true})).toBeVisible()
  await expect(plugins(page).getByRole('heading',{level:2})).toHaveText(['敬之','鹿鸣','鸿雁'])
  await expect(channels(page).getByRole('heading',{level:3})).toHaveText(['OneBot 11','QQ 官方机器人','Web Chat'])
  await expect(channels(page).filter({hasText:'OneBot 11'})).toContainText('未启用')
  await expect(channels(page).filter({hasText:'QQ 官方机器人'})).toContainText('已连接')
  await expect(channels(page).filter({hasText:'Web Chat'}).getByRole('link',{name:/打开聊天/})).toBeVisible()
  await page.getByPlaceholder('搜索插件名称或用途').fill('官方')
  await expect(channels(page)).toHaveCount(1)
  await expect(plugins(page)).toHaveCount(1)
  await page.getByPlaceholder('搜索插件名称或用途').fill('')
  await page.setViewportSize({width:390,height:844})
  expect(await page.getByRole('main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await page.screenshot({path:'../data/artifacts/plugin-channel-categories-mobile.png',animations:'disabled',fullPage:true})
  await channels(page).filter({hasText:'Web Chat'}).getByRole('link').click()
  await expect(page).toHaveURL(/\/chat(?:[?#]|$)/)
})

for (const name of ['quark-drive','tencent-docs']) {
  test(`connector ${name} shows the actionable failure once`,async({page})=>{
    const state=await openPlugins(page)
    const plugin=state.plugins.find(p=>p.name===name)
    plugin.loaded=false;plugin.pending_reload=true
    plugin.error=name==='quark-drive'?'夸克官方组件尚未准备好，请到「连接配置」点击「开始授权登录」':'MCP 服务协议版本 2099-01-01 尚未支持，授权结果尚未保存'
    await page.goto(`/plugins/${name}`)
    await expect(page.getByText(plugin.error,{exact:true})).toHaveCount(1)
    await expect(page.getByText('配置尚未应用，请检查连接配置后重试。',{exact:true})).toHaveCount(0)
    await page.getByText('连接配置',{exact:true}).click()
    await expect(page.getByRole('heading',{name:name==='quark-drive'?'连接夸克账号':'连接腾讯文档',exact:true})).toBeVisible()
    expect(state.authWrites||[]).toHaveLength(0)
  })
}

test('NSH plugin drafts survive tab changes and undo restores saved fields without writing', async ({ page }) => {
  const state = await openPlugins(page)
  await openConfig(page)
  await expect(page.locator('[data-screen="PluginSettings"]')).toHaveCount(0)
  await page.getByRole('button', { name: '连接与凭据' }).click()
  const address = page.getByRole('textbox', { name: 'API 地址', exact: true })
  const saved = await address.inputValue()
  await address.fill('https://example.org/unsaved')
  await closeCredentials(page)
  const tabs = page.getByRole('tablist', { name: '插件详情' })
  await tabs.getByRole('tab', { name: '运行记录' }).click()
  await expect(page.getByRole('tabpanel', { name: '运行记录' })).toBeVisible()
  await tabs.getByRole('tab', { name: '连接配置' }).click()
  await page.getByRole('button', { name: '连接与凭据' }).click()
  await expect(address).toHaveValue('https://example.org/unsaved')
  await closeCredentials(page)
  await page.getByRole('button', { name: '撤销修改' }).click()
  await page.getByRole('button', { name: '连接与凭据' }).click()
  await expect(address).toHaveValue(saved)
  await closeCredentials(page)
  await expect(page.getByRole('button', { name: '保存并应用' })).toBeDisabled()
  expect(state.writes).toEqual([])
})

test('NAI inherits primary and backup from the image catalog without sending a second credential', async ({ page }) => {
  const state = await openPlugins(page)
  const nai = state.plugins[0]
  nai.config_fields.unshift(
    { key: 'model_ref', label: '主生图模型', kind: 'string', default: '' },
    { key: 'fallback_ref', label: '备用生图模型', kind: 'string', default: '' },
  )
  nai.image_models = [
    { reference: 'art::nai-diffusion-4-5-full', provider: 'art', model: 'nai-diffusion-4-5-full', protocol: 'openai', ready: true },
    { reference: 'backup::nai-diffusion-5-curated', provider: 'backup', model: 'nai-diffusion-5-curated', protocol: 'nai', ready: true },
  ]
  await openConfig(page)
  await page.getByRole('combobox', { name: '主生图模型' }).click()
  await page.getByRole('option', { name: 'art · nai-diffusion-4-5-full' }).click()
  await expect(page.getByText('art · OpenAI Images · 已继承密钥')).toBeVisible()
  await expect(page.getByRole('button', { name: '连接与凭据' })).toHaveCount(0)
  await page.getByRole('combobox', { name: '备用生图模型' }).click()
  await page.getByRole('option', { name: 'backup · nai-diffusion-5-curated' }).click()
  await page.getByRole('button', { name: '保存并应用' }).click()
  await expect.poll(() => state.writes.length).toBe(1)
  expect(state.writes[0].settings.config).toEqual({
    model_ref: 'art::nai-diffusion-4-5-full', fallback_ref: 'backup::nai-diffusion-5-curated', enabled_option: true,
  })
  await expect(page.getByText('配置已应用', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '备用生图模型' })).toContainText('backup')
})
