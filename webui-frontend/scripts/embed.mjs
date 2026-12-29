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
cpSync('node_modules/@fontsource-variable/figtree/LICENSE', join(output, 'panel', 'figtree-OFL.txt'))
const host = readdirSync(source).find(file => /^host\.[a-f\d]+\.js$/.test(file))
if (!host) throw new Error('Missing NSH Web host')
const preload = `<link rel="modulepreload" href="/${host}">`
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
