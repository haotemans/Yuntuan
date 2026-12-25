// @ts-check
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const output = '../crates/webui/static'
const sites = readdirSync('dist/site', { withFileTypes: true }).filter(entry => entry.isDirectory())
if (sites.length !== 1) throw new Error('Expected exactly one packaged NSH site')
const source = join('dist/site', sites[0].name)
const styles = readdirSync('dist/panel').filter(file => file.endsWith('.css'))
if (styles.length !== 1) throw new Error('Expected one bundled stylesheet for the Web host')

// Rust serves identity and gzip. Avoid embedding unused Brotli copies, and
// regenerate the index's gzip after adding the host stylesheet.
cpSync(source, output, {
  recursive: true,
  filter: file => !file.endsWith('.br') && !file.endsWith('index.html.gz'),
})
cpSync('dist/panel', join(output, 'panel'), { recursive: true })
// NSH dynamically imports the host after loading its runtime. Let the HTML
// parser start only the host's static module graph, never lazy screens.
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
const entry = Object.keys(manifest).find(key => manifest[key].file === 'host.js')
const host = readdirSync(source).find(file => /^host\.[a-f\d]+\.js$/.test(file))
if (!entry || !host) throw new Error('Missing Web host entry')
const imports = new Set([entry])
for (const key of imports) {
  for (const dependency of manifest[key].imports || []) imports.add(dependency)
}
const preload = [...imports].map(key =>
  `<link rel="modulepreload" href="/${key === entry ? host : manifest[key].file}">`
).join('\n')
const index = join(output, 'index.html')
const html = readFileSync(index, 'utf8')
  .replace('<html lang="en">', '<html lang="zh-CN">')
  .replace('maximum-scale=1, ', '')
  .replace('</head>', preload + '\n' + `<link rel="stylesheet" href="/panel/${styles[0]}">\n</head>`)
writeFileSync(index, html)
writeFileSync(index + '.gz', gzipSync(html, { level: 9 }))
for (const file of readdirSync('dist/panel', { recursive: true, encoding: 'utf8' })) {
  if (!/\.(js|css|svg|json)$/.test(file)) continue
  const path = join(output, 'panel', file)
  const bytes = readFileSync(path)
  if (bytes.length >= 1024) writeFileSync(path + '.gz', gzipSync(bytes, { level: 9 }))
}
