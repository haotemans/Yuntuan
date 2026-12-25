// CI only. Compare two already packaged panels in one browser, without rebuilding either.
import { chromium } from '@playwright/test'
import { createServer } from 'node:http'
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'

const runs = 15
const delay = 35
const fixtures = {
  '/api/dashboard': { mood: 'calm' },
  '/api/kb/status': { enabled: true, docs: 367 },
  '/api/platforms': { platforms: [
    { id: 'onebot', state: 'online', account: '729153' },
    { id: 'qq_official', state: 'offline' },
  ] },
  '/api/memories/platforms': { platforms: [
    { id: 'onebot', people: 95, memories: 218, summaries: 5, nodes: 18, edges: 94 },
    { id: 'qq_official', people: 63, memories: 307, summaries: 9, nodes: 23, edges: 56 },
  ] },
}
const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.wasm':'application/wasm',
  '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json' }

async function serve(root) {
  const assets = new Map()
  let revision = 0
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (fixtures[path]) {
      res.setHeader('Content-Type','application/json')
      res.setHeader('Cache-Control','no-store')
      const response = structuredClone(fixtures[path])
      if (path === '/api/memories/platforms') {
        // An updated counter distinguishes a preview from both fresh responses.
        response.platforms[1].memories = ++revision % 2 ? 307 : 308
      }
      setTimeout(() => res.end(JSON.stringify(response)), delay)
      return
    }
    const file = resolve(root, !extname(path) ? 'index.html' : '.' + path)
    if (!file.startsWith(root + sep) || !mime[extname(file)] || !existsSync(file)) {
      res.writeHead(404).end()
      return
    }
    if (!assets.has(file)) {
      assets.set(file, existsSync(file + '.gz') ? readFileSync(file + '.gz') : gzipSync(readFileSync(file)))
    }
    res.setHeader('Content-Encoding','gzip')
    res.setHeader('Content-Type', mime[extname(file)])
    res.setHeader('Cache-Control','max-age=3600')
    setTimeout(() => res.end(assets.get(file)), delay)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return { server, url:'http://127.0.0.1:' + server.address().port }
}

const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined})
async function sample(url) {
  const context = await browser.newContext({ viewport:{width:1440,height:900}, reducedMotion:'reduce' })
  try {
    const page = await context.newPage()
    await page.routeWebSocket('**/ws**', () => {})
    await page.addInitScript(() => {
      localStorage.setItem('yt_token','fixture')
      localStorage.setItem('yt_admin_navigation','expanded')
      window.measureHub = (fresh = false) => new Promise((resolve, reject) => {
        const deadline = performance.now() + 10000
        function frame() {
          if (performance.now() > deadline) return reject(new Error('Channel counters did not arrive'))
          const text = document.body?.innerText || ''
          if (text.includes('729153') && (text.includes('308 / 9') || (!fresh && text.includes('307 / 9'))) && text.includes('218 / 5')) {
            requestAnimationFrame(() => resolve(performance.now()))
          } else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      })
      window.firstHub = window.measureHub()
    })
    await page.goto(url + '/memories', { waitUntil:'commit' })
    await page.waitForFunction(() => document.body?.innerText.includes('307 / 9'), null, { timeout:10000 })
    await page.waitForLoadState('networkidle', {timeout:10000})
    const cold = await page.evaluate(async () => {
      const ms = await window.firstHub
      const assets = performance.getEntriesByType('resource').filter(entry =>
        /\.(js|wasm|css|png|svg)$/.test(new URL(entry.name).pathname))
      return { ms, files: assets.length, bytes: assets.reduce((sum, entry) => sum + entry.encodedBodySize, 0) }
    })
    await page.getByRole('link',{name:'知识库',exact:true}).click({timeout:5000})
    await page.getByText('367',{exact:true}).waitFor({timeout:5000})
    // Measure a real history traversal, not a reload or an automation click delay.
    await page.evaluate(() => {
      const start = performance.now()
      history.back()
      window.returnHub = Promise.all([window.measureHub(), window.measureHub(true)]).then(times => times.map(end => end - start))
    })
    const [warm, fresh] = await page.evaluate(() => window.returnHub)
    return { cold:cold.ms, warm, fresh, files:cold.files, bytes:cold.bytes }
  } finally { await context.close() }
}

const variants = []
try {
  for (const path of process.argv.slice(2)) variants.push({ ...await serve(resolve(path)), samples:[] })
  if (variants.length !== 2) throw new Error('Expected baseline and candidate directories')
  // Alternate order, discard a warm-up pair, isolate storage and HTTP cache per cold visit.
  for (let i = 0; i <= runs; i++) {
    for (const variant of i % 2 ? [...variants].reverse() : variants) {
      const sampleData = await sample(variant.url)
      if (i) variant.samples.push(sampleData)
    }
  }
  const lines = []
  for (const [field, quantile] of [['cold',.5],['cold',.9],['warm',.5],['warm',.9],['fresh',.5],['fresh',.9],['files',.5],['bytes',.5]]) {
    const [before, after] = variants.map(({samples}) => samples.map(s => s[field]).sort((a,b) => a-b)[Math.ceil(runs * quantile)-1])
    lines.push(field + ' p' + quantile*100 + ' ' + before.toFixed(1) + ' → ' + after.toFixed(1))
  }
  const report = 'Channels · ' + runs + ' pairs · ' + delay + 'ms/request · ' + lines.join(' | ')
  console.log('::notice title=Channel benchmark::' + report)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Channel benchmark\n\n' + report + '\n\nCold, warm (first visible) and fresh (updated after return) in ms. Static resource counts and gzip bytes exclude HTML and API payloads. Mock API and local HTTP.\n')
  }
} finally {
  await browser.close()
  for (const {server} of variants) server.close()
}
