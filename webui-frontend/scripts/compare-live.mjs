// CI: node scripts/compare-live.mjs <baseline static root> <candidate static root>
import { chromium } from '@playwright/test'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const pairs = 6, probes = 24, warmup = 3, interval = 150, apiDelay = 15, settle = 1400
const detailRoutes = ['memories/onebot', 'relations/onebot', 'plugins/example?tab=config']
const graphPeople = Array.from({ length: 159 }, (_, i) => ({ id: 'mock_' + i, name: '人物' + i }))
const example = {
  name: 'example', display_name: '示例插件', description: '参数对照', enabled: true, loaded: true,
  config_fields: Array.from({ length: 16 }, (_, i) => ({ key: 'field' + i, label: '配置项' + i, kind: 'string' })),
  settings: { enabled: true, config: {}, allowed_chats: null }, skills: [], tools: [],
}
const chatId = 'web-chat_private_s1'
const seed = 'YTinitial'
const now = () => Math.floor(Date.now() / 1000)
const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.wasm':'application/wasm',
  '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2' }

// Keep the dashboard's full grid mounted during the live feed workload.
const bucket = calls => ({ calls, tokens: calls * 100, input_tokens: calls * 80, output_tokens: calls * 20,
  cache_hit_tokens: 0, cache_hit_rate: 0, level: 4, is_peak: true, est_cost_usd: calls * .001 })
const daily = Array.from({ length: 364 }, (_, i) => ({
  date: new Date(Date.UTC(2025, 0, 6 + i)).toISOString().slice(0, 10), weekday: i % 7, ...bucket(24),
}))
const heatmap = {
  daily, models: ['mock/base'],
  summary: { total_tokens: 873600, total_calls: 8736, cache_hit_rate: 0, est_cost_usd: 8.736,
    p95_daily_tokens: 2400, p95_hourly_tokens: 5200, peak_day: daily[0].date },
  weekday_hours: Array.from({ length: 7 }, (_, weekday) =>
    Array.from({ length: 24 }, (_, hour) => ({ weekday, hour, ...bucket(52) }))),
}

function fixture(route) {
  const events = [], messages = []
  function append(text) {
    if (route === 'dashboard') {
      const payload = { kind: 'MessageReceived', msg_id: events.length + 1, chat_id: '42',
        chat_type: 'group', sender_pid: 'p_2001', text, ts: now() }
      events.unshift({ id: payload.msg_id, kind: payload.kind, payload, ts: payload.ts })
      return payload
    }
    messages.push({ msg_id: messages.length + 1, sender: 'bot', sender_pid: 'self', nickname: '云团',
      text, ts: now(), has_image: false, images: [], state: 'done', reply_anchor_id: null })
    // The frame deliberately omits the marker. Only the incremental HTTP response contains it.
    return { kind: 'BubbleSent', chat_id: chatId, bubble_index: 1, total: 1, ok: true, note: null }
  }
  if (route === 'dashboard' || route === 'chat') {
    for (let i = 1; i < 80; i++) append('历史消息 ' + i)
    append(seed)
  }
  function read({ pathname, searchParams }) {
    switch (pathname) {
      // Match the configuration, agent status and read-only policy used by
      // models-flow, agent-schedules and trace-flow respectively.
      case '/api/memories/people': return { people: graphPeople.slice(0, 24).map(p => ({
        ...p, portrait_preview: '交流偏好与项目进展', profile: [], platform: 'onebot',
      })), total: 24, page: 1, has_more: false }
      case '/api/relations': return { nodes: graphPeople,
        edges: Array.from({ length: 247 }, (_, i) => ({
          from: 'mock_' + (i % 159), to: 'mock_' + ((i + (i < 159 ? 1 : 7)) % 159), trust: .7, familiar: .4,
        })) }
      case '/api/plugins/list': return { plugins: [example] }
      case '/api/capabilities': return { capabilities: [] }
      case '/api/config': return { config: {
        consolidation: { enabled: true, daily_time: '03:00', run_on_startup: false },
        sandbox: { enabled: false, image: 'existing-sandbox', network: 'none', timeout_secs: 45 },
      } }
      case '/api/runtime/agent': return {
        model_configured: false, bash: { state: 'disabled', message: 'Bash 未启用，请先部署沙箱' },
        tools: [{ name: 'sandbox_exec', available: true }],
      }
      case '/api/decisions/status': return { policy: {
        max_failures: 3, max_pending_age_secs: 600, group_interval_secs: 30, periodic_concurrency: 2,
        max_batch_messages: 40, max_batch_chars: 10000, direct_mode: 'immediate',
      } }
      case '/api/dashboard': return {
        mood: 'calm', uptime_secs: 9000, cpu_percent: 2, mem_rss_bytes: 50000000, mem_total_bytes: 4000000000,
        messages_in_today: events.length, messages_out_today: 32, decision_calls_today: 28, active_tasks: 1,
        platforms: [{ id: 'onebot', state: 'online' }, { id: 'qq_official', state: 'online' }],
        hour_series: Array.from({ length: 24 }, (_, h) => h === new Date().getUTCHours()
          ? { in: events.length, out: 32 } : { in: 0, out: 0 }),
      }
      case '/api/dashboard/token-heatmap': return heatmap
      case '/api/events': return { events: events.slice(0, Number(searchParams.get('limit') || 500)) }
      case '/api/chat/status': return { platform: 'web_chat', state: 'online', model_ready: true, detail: null }
      case '/api/chat/sessions': return { sessions: [{ chat_id: chatId, title: '第一个会话',
        created_at: messages[0].ts, updated_at: now(), last_ts: now(), message_count: messages.length, preview: '固定摘要' }] }
      case '/api/chat/runtime': return { chat_id: chatId, selection: null, models: [{ provider: 'mock', model: 'base' }],
        bindings: [{ role: 'router', model: 'router-model' }, { role: 'chat', provider: 'mock', model: 'base' },
          { role: 'agent', model: 'agent-model' }], calls: [], context_budget_chars: 40000 }
      case '/api/chat/messages': {
        const rows = messages.filter(m => m.msg_id > Number(searchParams.get('after_id') || 0))
        const limit = Number(searchParams.get('limit') || 200)
        return { messages: rows.slice(0, limit), has_more: rows.length > limit }
      }
      default: return null
    }
  }
  return { read, append }
}

async function serve(root, route) {
  const data = fixture(route)
  const writes = []
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname
    if (path.startsWith('/api/')) {
      if ((route === 'params' || detailRoutes.includes(route)) && req.method !== 'GET') {
        writes.push(req.method + ' ' + path)
        return res.writeHead(405).end()
      }
      const json = JSON.stringify(data.read(url))
      res.writeHead(json === 'null' ? 404 : 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      setTimeout(() => res.end(json), apiDelay)
      return
    }
    const file = resolve(root, extname(path) ? '.' + path : 'index.html')
    if (!file.startsWith(root + sep) || !mime[extname(file)] || !existsSync(file)) return res.writeHead(404).end()
    const compressed = existsSync(file + '.gz')
    if (compressed) res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Type', mime[extname(file)])
    res.end(readFileSync(compressed ? file + '.gz' : file))
  })
  // A receive-only client and short, unfragmented server frames. Keep the browser's
  // native WebSocket dispatch, rather than Playwright's in-page socket emulation.
  let socket
  server.on('upgrade', (req, client) => {
    const key = req.headers['sec-websocket-key']
    if (!key || new URL(req.url, 'http://localhost').pathname !== '/ws') return client.destroy()
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    client.on('error', () => client.destroy())
    client.setNoDelay(true)
    client.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    socket = client
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/' + route,
    writes,
    send(text) {
      if (!socket?.writable) throw Error('Missing /ws connection')
      const body = Buffer.from(JSON.stringify(data.append(text)))
      const header = body.length < 126 ? [0x81, body.length] : [0x81, 126, body.length >> 8, body.length & 255]
      socket.write(Buffer.concat([Buffer.from(header), body]))
    },
    close() { socket?.destroy(); server.close() },
  }
}

// Installed before the application's onmessage handler. Only scan changed subtrees,
// so a polling loop over the entire dashboard doesn't become the workload.
function installProbe() {
  localStorage.setItem('yt_token', 'fixture')
  let pending
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', () => {
        const start = performance.now()
        const { marker, done } = pending
        const observer = new MutationObserver(records => {
          for (const record of records) {
            const nodes = record.type === 'characterData' ? [record.target] : record.addedNodes
            for (const node of nodes) {
              if (!node.textContent?.includes(marker)) continue
              const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
              let hit = node
              while (hit && !hit.nodeValue?.includes(marker)) hit = walker.nextNode()
              if (!hit) continue
              const current = () => pending?.marker === marker && hit.isConnected && hit.nodeValue.includes(marker)
              if (!current()) continue
              // Intersection also accounts for the scroll container. A second
              // unconditional rAF would penalize DOM updates made inside rAF.
              const visible = new IntersectionObserver(([entry]) => {
                if (!current()) return visible.disconnect()
                if (entry.intersectionRatio < .01) return
                visible.disconnect()
                requestAnimationFrame(function finish() {
                  if (!current()) return
                  if (!hit.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
                    requestAnimationFrame(finish)
                    return
                  }
                  observer.disconnect()
                  pending = null
                  done(performance.now() - start)
                })
              }, { threshold: .01 })
              visible.observe(hit.parentElement)
            }
          }
        })
        observer.observe(document.body, { childList: true, characterData: true, subtree: true })
      })
    }
  }
  window.runLive = async ({ offset, count, interval }) => {
    const times = []
    for (let i = 0; i < count; i++) {
      const marker = 'YTlive' + (i + offset) + 'X'
      const sent = performance.now()
      times.push(await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('No visible WS update for ' + marker)), 5000)
        pending = { marker, done(ms) { clearTimeout(timer); resolve(ms) } }
        window.sendFixture(marker).catch(reject)
      }))
      // 150 ms is exactly nine 60 Hz frames. Use the same deterministic
      // offset sequence for both builds to sample different paint phases.
      const spacing = interval + (i * 7 % 17)
      await new Promise(resolve => setTimeout(resolve, Math.max(0, sent + spacing - performance.now())))
    }
    return times
  }
}

async function processes(cdp) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  return { time: performance.now(), cpu: new Map(processInfo.map(p => [p.id, p.cpuTime])) }
}

function footprint(pids) {
  let pss = 0, rss = 0
  for (const pid of pids) {
    let status
    try { status = readFileSync('/proc/' + pid + '/status', 'utf8') }
    catch (error) {
      if (error.code === 'ENOENT') continue // A short-lived utility process exited.
      throw error
    }
    const resident = status.match(/^VmRSS:\s+(\d+)/m)
    if (!resident) continue
    rss += Number(resident[1])
    try {
      const rollup = readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8')
      pss += Number(rollup.match(/^Pss:\s+(\d+)/m)[1])
    } catch { pss = NaN } // Some Linux runners restrict access to smaps.
  }
  if (!rss) throw Error('No Chromium process memory available in /proc')
  return { pss: pss / 1024, rss: rss / 1024 }
}

async function measure(cdp, run) {
  const start = await processes(cdp)
  const times = await run()
  const end = await processes(cdp)
  const seconds = (end.time - start.time) / 1000
  let cpu = 0
  for (const [pid, time] of end.cpu) cpu += time - (start.cpu.get(pid) ?? 0)
  return { times, seconds, cpu: cpu / seconds * 100 }
}

async function sample(root, route) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  const host = await serve(root, route)
  try {
    const page = await browser.newPage({ viewport: route === 'params' ? { width: 960, height: 640 } : { width: 1440, height: 1440 }, timezoneId: 'UTC', reducedMotion: 'reduce' })
    const cdp = await browser.newBrowserCDPSession()
    const renderer = await page.context().newCDPSession(page)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const detail = detailRoutes.includes(route)
    const editor = detail || route === 'params'
    if (editor) {
      await page.addInitScript(() => localStorage.setItem('yt_token', 'fixture'))
    } else {
      await page.exposeFunction('sendFixture', host.send)
      await page.addInitScript(installProbe)
    }
    await renderer.send('Performance.enable')
    const metrics = async () => Object.fromEntries((await renderer.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
    const navigate = () => page.goto(host.url, { waitUntil: 'networkidle', timeout: 15000 })
    if (!detail) await navigate()
    const before = await metrics()
    let workload
    if (detail) {
      workload = await measure(cdp, async () => {
        await navigate()
        if (route.startsWith('memories')) {
          await page.getByText('人物23', { exact: true }).last().waitFor({ timeout: 8000 })
        } else if (route.startsWith('relations')) {
          await page.getByText('159 节点 · 247 关系', { exact: true }).first().waitFor({ timeout: 8000 })
          await page.locator('.graph-canvas canvas').first().waitFor({ timeout: 8000 })
        } else {
          await page.getByRole('button', { name: '保存并应用' }).waitFor({ timeout: 8000 })
          await page.getByText('配置项15', { exact: true }).first().waitFor({ timeout: 8000 })
        }
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
        return []
      })
    } else if (editor) {
      // A heading alone also appears while the lazy editor is still loading.
      for (const label of ['执行时刻（北京时间）', 'Bash 未启用，请先部署沙箱', '每 30 秒']) {
        await page.getByText(label, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 8000 })
      }
      // Replay equal wheel input at a viewport where both forms overflow.
      // Check real content movement, independent of the player's scroll implementation.
      const anchor = page.getByText('执行时刻（北京时间）', { exact: true }).filter({ visible: true }).first()
      await page.mouse.move(550, 430)
      workload = await measure(cdp, async () => {
        const y = () => anchor.evaluate(el => el.getBoundingClientRect().top)
        const start = await y()
        for (let i = 0; i < 32; i++) {
          await page.mouse.wheel(0, i < 16 ? 140 : -140)
          await sleep(80)
          if (i === 15 && start - await y() < 100) throw Error('Parameter form did not scroll')
        }
        if (Math.abs(start - await y()) > 4) throw Error('Parameter form did not return to the top')
        return []
      })
    } else {
      await page.getByText(seed).first().waitFor({ timeout: 8000 })
      const run = (offset, count) => page.evaluate(options => window.runLive(options), { offset, count, interval })
      await run(0, warmup)
      workload = await measure(cdp, () => run(warmup, probes))
    }
    const after = await metrics()
    const delta = key => (after[key] - before[key]) * 1000
    workload.cpuMs = workload.seconds * workload.cpu * 10
    workload.script = delta('ScriptDuration')
    workload.layout = delta('LayoutDuration') + delta('RecalcStyleDuration')
    await sleep(settle)
    await renderer.send('HeapProfiler.collectGarbage')
    const { usedSize } = await renderer.send('Runtime.getHeapUsage')
    const { nodes } = await renderer.send('Memory.getDOMCounters')
    const memory = footprint((await processes(cdp)).cpu.keys())
    if (host.writes.length) throw Error('Unexpected editor mutation: ' + host.writes.join(', '))
    if (errors.length) throw Error(errors.join('\n'))
    return { ...workload, nodes, heap: usedSize / 1048576, ...memory }
  } finally {
    host.close()
    await browser.close()
  }
}

function percentile(values, q = .5) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1].toFixed(2)
}

const roots = process.argv.slice(2).map(path => resolve(path))
if (roots.length !== 2 || roots.some(root => !existsSync(resolve(root, 'index.html')))) {
  throw Error('Expected baseline and candidate directories with index.html')
}
const routes = ['dashboard', 'chat', 'params', ...detailRoutes]
const results = Object.fromEntries(routes.map(r => [r, [[], []]]))
for (let i = 0; i <= pairs; i++) {
  for (const route of i % 2 ? [...routes].reverse() : routes) {
    for (const variant of i % 2 ? [1, 0] : [0, 1]) {
      console.log(route, variant ? 'candidate' : 'baseline', i ? 'pair ' + i : 'warmup')
      const row = await sample(roots[variant], route)
      if (i) results[route][variant].push(row)
    }
  }
}
const summary = [
  '### Live panel benchmark · Chromium / Linux · local mock',
  '',
  '| Route | Build | WS → frame P50 ms | P95 ms | CPU % | PSS MiB | RSS MiB | JS heap MiB | Work s | DOM nodes | CPU ms | Script ms | Layout + style ms |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
]
for (const [route, variants] of Object.entries(results)) {
  const reports = []
  for (const [index, rows] of variants.entries()) {
    const label = index ? 'candidate' : 'baseline'
    const times = rows.flatMap(row => row.times)
    const median = key => rows.every(row => Number.isFinite(row[key])) ? percentile(rows.map(row => row[key])) : '—'
    const latency = times.length ? [percentile(times), percentile(times, .95)] : ['—', '—']
    const values = [...latency, ...['cpu', 'pss', 'rss', 'heap', 'seconds', 'nodes', 'cpuMs', 'script', 'layout'].map(median)]
    summary.push('| /' + route + ' | ' + label + ' | ' + values.join(' | ') + ' |')
    const units = ['P50 ms', 'P95 ms', 'CPU %', 'PSS MiB', 'RSS MiB', 'JS heap MiB', 'work s', 'DOM nodes', 'CPU ms', 'script ms', 'layout+style ms']
    const report = values.map((v, i) => units[i] + ' ' + v).join(' · ')
    const size = times.length ? 'n=' + times.length : 'read-only loads=' + rows.length
    reports.push(label + ': ' + size + ' · ' + report)
  }
  // Keep both variants together, below the runner's notice limit.
  console.log('::notice title=Live mock /' + route + '::' + reports.join(' | ').replaceAll('%', '%25'))
}
summary.push('',
  '- Alternating AB/BA, one discarded pair. Each live route/build: ' + pairs + ' fresh browsers × ' + probes + ' messages (' + pairs * probes + ' timings), after ' + warmup + ' warmups per page. Same deterministic 150–166 ms target spacing, one outstanding. Nearest-rank pooled latency, other columns P50 across loads.',
  '- Detail routes: cold navigation to network idle, data visible and two frames. 24 people, 159 nodes / 247 edges, or 16 text fields. Compare CPU ms per navigation. Script and layout/style are CDP renderer timings, not total process CPU.',
  '- /params: ' + pairs + ' fresh browsers per build. Read-only configuration, agent status and policy loaded. 960×640. CPU for 16 wheel steps of 140 px down and 16 up, with 80 ms settling per step. No WS probes, edits or saves.',
  '- Live routes: 1440×1440, reduced motion, 80 initial rows. Dashboard MessageReceived with 364-day heatmap. Chat BubbleSent includes client scheduling and incremental HTTP fetch (' + apiDelay + ' ms mock API delay).',
  '- Native WebSocket message listener → matching DOM text intersects viewport → next visible rAF. Includes browser instrumentation, excludes upstream delivery and physical presentation. No model or real service.',
  '- CPU = sum of Chromium CDP process CPU deltas / load wall time (one core = 100%, exited processes excluded). After ' + settle + ' ms settling and renderer GC: summed /proc PSS (— if inaccessible), RSS (shared pages counted per process), CDP page V8 used heap and DOM node count.', '')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n')
