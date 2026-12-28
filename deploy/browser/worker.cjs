'use strict'
// No network, mounts, HTTP server or persistent profile. Only the parent
// process on the Docker pipe can answer a request or send an operation.
const { chromium } = require('playwright-core')
const { createInterface } = require('node:readline')
const { mkdirSync } = require('node:fs')
const viewport = { width: 1024, height: 640 }
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
let seq = 0, nextReference = 0
let active, context, page, refs = []
const pending = new Map()
const chromiumProcess = start()

async function start() {
  mkdirSync(process.env.HOME, { recursive: true })
  return chromium.launch({
    executablePath: '/usr/bin/chromium', headless: true,
    args: ['--disable-background-networking', '--disable-extensions', '--disable-sync',
      '--disable-crash-reporter', '--disable-gpu', '--disable-breakpad', '--disable-quic']
  })
}

function relay(session, fields) {
  if (!session || session !== active || pending.size >= 24) return Promise.resolve(null)
  const id = ++seq
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(null), 16000)
    const finish = data => {
      clearTimeout(timer)
      pending.delete(id)
      resolve(data && !data.blocked && active === session ? data : null)
    }
    pending.set(id, finish)
    send({ fetch: { seq: id, ...fields } })
  })
}

async function intercept(route) {
  const session = active
  try {
    if (!session) throw Error()
    const request = route.request()
    const method = request.method()
    if (!['GET', 'HEAD', 'POST'].includes(method)) throw Error()
    const headers = {}
    const all = await request.allHeaders()
    for (const key of ['accept', 'content-type', 'accept-language', 'user-agent', 'cookie']) {
      if (all[key] && (session.human || key !== 'cookie')) headers[key] = all[key]
    }
    const bytes = request.postDataBuffer()
    if (bytes && bytes.length > 8454144) throw Error()
    const res = await relay(session, {
      url: request.url(), method, headers, body: bytes ? bytes.toString('base64') : null
    })
    if (!res) throw Error()
    await route.fulfill({ status: res.status, headers: res.headers, body: Buffer.from(res.body, 'base64') })
  } catch {
    if (session) session.blocked++
    await route.abort('blockedbyclient').catch(() => {})
  }
}

async function fresh() {
  if (context) await context.close()
  refs = []
  const browser = await chromiumProcess
  context = await browser.newContext({
    viewport, acceptDownloads: false, locale: 'zh-CN', serviceWorkers: 'block',
    permissions: [], ignoreHTTPSErrors: false, reducedMotion: 'reduce'
  })
  await context.route('**/*', intercept)
  await context.routeWebSocket('**/*', ws => ws.close())
  page = await context.newPage()
  page.setDefaultTimeout(4000)
  page.setDefaultNavigationTimeout(19000)
  context.on('page', other => { if (other !== page) other.close().catch(() => {}) })
  page.on('dialog', dialog => dialog.dismiss().catch(() => {}))
}

// Keep real handles instead of re-querying an index after the DOM changes.
// Page-provided text is untrusted. Never read input values, storage or cookies
// into the result. Show only visible controls in the current viewport.
async function view(human) {
  await page.waitForTimeout(230)
  const origin = new URL(page.url()).origin
  if (!/^https?:\/\//.test(origin)) throw Error()
  for (const old of refs) await old.handle.dispose().catch(() => {})
  refs = []
  const login = await page.locator('input[type=password], input[autocomplete=one-time-code], iframe[src*="captcha" i], [id*="captcha" i]').evaluateAll(nodes => nodes.some(n => n.getClientRects().length > 0))
  const controls = []
  const query = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [contenteditable=true]'
  const nodes = await page.evaluateHandle(selector => {
    const out = []
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect()
      if (el.disabled || !r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight ||
          r.right <= 0 || r.left >= innerWidth || getComputedStyle(el).visibility === 'hidden') continue
      out.push(el)
      if (out.length >= 24) break
    }
    return out
  }, query)
  const props = await nodes.getProperties()
  await nodes.dispose()
  for (const handle of props.values()) {
    const element = handle.asElement()
    if (!element) continue
    const info = await element.evaluate(el => {
      const kind = el.matches('a[href]') ? 'link' : el.matches('input[type=file]') ? 'file' :
        el.matches('input[type=password], input[autocomplete=one-time-code]') ? 'password' :
        el.matches('input:not([type=button],[type=submit],[type=checkbox],[type=radio]),textarea,[contenteditable=true]') ? 'field' : 'button'
      const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') ||
        el.labels?.[0]?.innerText || (['link', 'button'].includes(kind) && el.innerText) || el.title || el.name || kind
      return { kind, label: label.replace(/\s+/g, ' ').trim().slice(0, 72) }
    })
    // The model may follow the first link on several successive pages. Old
    // observations must never select the same position on a different page.
    const reference = human ? refs.length + 1 : ++nextReference
    refs.push({ handle: element, kind: info.kind, reference })
    controls.push({ reference, ...info })
  }
  const { text, needsInput } = login ? { text: '', needsInput: true } :
    await page.locator('body').evaluate((body, human) => {
      const sample = body.innerText.slice(0, 16000).replace(/\s+/g, ' ').trim()
      const needsInput = /扫码登录|短信验证码|请完成验证|人机验证|verify you are human/i.test(sample)
      return { text: human || needsInput ? '' : sample.slice(0, 1800), needsInput }
    }, human)
  return { origin, title: (await page.title()).slice(0, 120), controls, text, needsInput,
    ...(human ? { preview: (await snap()).toString('base64') } : {}) }
}

function snap() {
  return page.screenshot({ type: 'jpeg', quality: 76, fullPage: false, animations: 'disabled', timeout: 5000 })
}

async function link(ref) {
  if (ref?.kind !== 'link') throw Error()
  const value = await ref.handle.getAttribute('href')
  if (!value) throw Error()
  const url = new URL(value, page.url())
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error()
  return url.href
}

async function download(ref) {
  let url = await link(ref)
  for (let i = 0; i < 5; i++) {
    const headers = {}
    if (active.human && url.startsWith('https:')) {
      const cookies = await context.cookies([url])
      if (cookies.length) headers.cookie = cookies.map(c => c.name + '=' + c.value).join('; ')
    }
    const res = await relay(active, { url, headers, method: 'GET', body: null })
    if (!res) throw Error()
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      url = res.headers.location
      continue
    }
    if (res.status !== 200 || !res.body) throw Error()
    const raw = new URL(url).pathname.split('/').pop() || 'download.bin'
    let name = raw
    try { name = decodeURIComponent(raw) } catch {}
    return { name: name.slice(0, 120), base64: res.body }
  }
  throw Error()
}

async function operate(cmd) {
  const ref = refs.find(r => r.reference === cmd.reference)
  if (cmd.reference && !ref) throw Error()
  let file
  switch (cmd.op) {
    case 'open':
      await fresh()
      await page.goto(cmd.url, { waitUntil: 'domcontentloaded' })
      break
    case 'observe': break
    case 'refresh': await page.reload({ waitUntil: 'domcontentloaded' }); break
    case 'back': await page.goBack({ waitUntil: 'domcontentloaded' }); break
    case 'scroll': await page.mouse.wheel(0, cmd.direction === 'up' ? -490 : 490); break
    case 'click':
      if (!cmd.human) {
        await page.goto(await link(ref), { waitUntil: 'domcontentloaded' })
      } else if (ref) {
        if (ref.kind === 'file') throw Error()
        await ref.handle.click()
      } else {
        await page.mouse.click(cmd.x, cmd.y)
      }
      break
    case 'fill':
      if (!cmd.human || !['field', 'password'].includes(ref?.kind)) throw Error()
      await ref.handle.fill(cmd.text)
      break
    case 'enter':
      if (!cmd.human) throw Error()
      await page.keyboard.press('Enter')
      break
    case 'upload':
      if (!cmd.human || ref?.kind !== 'file') throw Error()
      await ref.handle.setInputFiles({ name: cmd.name, mimeType: 'application/octet-stream',
        buffer: Buffer.from(cmd.base64, 'base64') })
      break
    case 'download': file = await download(ref); break
    case 'screenshot': file = { name: 'screenshot.jpg', base64: (await snap()).toString('base64') }; break
    default: throw Error()
  }
  return { ...(await view(cmd.human)), file, blocked: active.blocked }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
lines.on('line', line => {
  const command = JSON.parse(line)
  if (command.seq) {
    pending.get(command.seq)?.(command)
    return
  }
  if (active) return
  active = { human: command.human, blocked: 0 }
  operate(command).then(result => send({ result }), () => send({ error: true }))
    .finally(() => {
      active = null
      for (const finish of pending.values()) finish(null)
    })
})
lines.on('close', () => process.exit(0))
