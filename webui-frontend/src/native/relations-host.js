import { api, isLoggedIn } from '../api'
import { fmtTs } from '../fmt'
import { normalizePlatform } from '../platforms'
import { palette } from './palette'
import mascot from '../assets/mascot.png'

// Keep vis-network's dataset local to the canvas. The NSH page receives
// counts, bounded search results and the currently selected neighbourhood.
let current
export async function relationsCall(name, args) {
  if (name !== 'relations.person' || !current || current.platform !== args.platform || current.id !== args.id) return { error: true }
  const graph = current
  graph.detail?.abort()
  const request = graph.detail = new AbortController()
  try {
    const { data } = await api.get('/relations/person/' + encodeURIComponent(args.id) + '?platform=' + graph.platform,
      { signal: request.signal })
    if (request.signal.aborted || graph !== current) return { error: true }
    return {
      profile: (data.profile || []).map(fact => ({
        content: fact.content, quote: fact.evidence_quote, source: '消息 ' + fact.source_msg_id + ' · ' + fmtTs(fact.updated_at),
      })),
      images: (data.visual_observations || []).map(image => ({
        summary: image.observation?.summary || (image.status === 'failed' ? '图片未能识别' : '尚未完成识图'),
        text: image.observation?.visible_text, uncertainty: image.observation?.uncertainty,
        source: '消息 ' + image.source_msg_id + ' · ' + fmtTs(image.ts) + ' · 分享者不等于图中人物',
      })),
      evidence: (data.relationship_evidence || []).map(event => ({
        peers: graph.peerName(event.from) + ' → ' + graph.peerName(event.to),
        quote: event.evidence || '历史记录未提供具体出处',
      })),
    }
  } catch { return { error: true } }
}

function avatar() {
  const element = document.createElement('img')
  element.style.objectFit = 'cover'
  return {
    element,
    setProp(key, value) {
      if (key !== 'person' || !value) return
      element.alt = value.name
      element.onerror = () => { element.onerror = null; element.src = value.fallback }
      element.src = value.url
    },
    destroy() { element.onerror = null; element.removeAttribute('src') },
  }
}

export function registerRelations(player) {
  player.registerComponent('yuntuan.RelationsGraph', graphCanvas)
  player.registerComponent('yuntuan.PersonAvatar', avatar)
}

function graphCanvas(ctx) {
  const element = document.createElement('div')
  element.className = 'graph-canvas'
  element.setAttribute('role', 'img')
  element.setAttribute('aria-label', '人物关系图谱')
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const graph = { platform: '', id: '', detail: undefined, peerName }
  current = graph
  let colors = palette(false), selfQq = 0, requested = ''
  let net, graphNodes, graphEdges, graphController, settleTimer, frame, disposed = false
  let edges = []
  const people = new Map(), initials = new Map()
  const dashboardController = new AbortController()
  const avatarJobs = new Set()
  let updates = []

  function destroyGraph() {
    graphController?.abort()
    graph.detail?.abort()
    clearTimeout(settleTimer)
    cancelAnimationFrame(frame)
    frame = null
    updates = []
    for (const cancel of avatarJobs) cancel()
    avatarJobs.clear()
    net?.destroy()
    net = graphNodes = graphEdges = null
    graph.id = ''
    edges = []
    people.clear()
    initials.clear()
  }

  function replaceAvatar(id, image) {
    updates.push({ id, image })
    if (frame == null) frame = requestAnimationFrame(() => {
      frame = null
      if (!disposed && graphNodes) graphNodes.update(updates)
      updates = []
    })
  }

  // Limit simultaneous avatar requests. Canvas nodes start with local images so
  // slow or unreachable QQ servers cannot delay the first useful frame.
  async function loadAvatars(nodes, dataset) {
    let index = 0
    async function worker() {
      while (!disposed && graphNodes === dataset && index < nodes.length) {
        const node = nodes[index++]
        const url = avatarUrl(node)
        if (!/^https?:/.test(url)) continue
        await new Promise(resolve => {
          const image = new Image()
          const finish = () => {
            clearTimeout(timeout)
            image.onload = image.onerror = null
            image.src = ''
            avatarJobs.delete(finish)
            resolve(undefined)
          }
          const timeout = setTimeout(finish, 4000)
          avatarJobs.add(finish)
          image.onload = () => {
            if (!disposed && graphNodes === dataset) replaceAvatar(node.id, url)
            finish()
          }
          image.onerror = finish
          image.src = url
        })
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
  }

  function extractQq(id) {
    if (!id) return ''
    const m = String(id).match(/^(?:p_)?(\d{5,12})$/)
    return m ? m[1] : ''
  }

  function nodeQq(node) {
    const qq = String(node?.qq || '')
    return /^\d{5,12}$/.test(qq) ? qq : extractQq(node?.id)
  }

  function formatNodeId(node) {
    if (node.id === 'self') return selfQq ? `QQ ${selfQq}` : '云团'
    const qq = nodeQq(node)
    return qq ? `QQ ${qq}` : (node.platform === 'qq_official' || String(node.id).startsWith('qq-official_') ? 'QQ 官方用户' : '渠道用户')
  }

  function peerName(id) {
    // Avoid passing malformed UTF-16 to either SVG encoding or the NSH bridge.
    return String(people.get(id)?.name || id).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
  }

  function fallback(node) {
    return node.id === 'self' ? mascot : svgFallbackAvatar(node.name || node.id)
  }

  function svgFallbackAvatar(label) {
    // charAt splits emoji/supplementary characters into lone surrogates, which
    // make encodeURIComponent throw and prevent the entire graph from rendering.
    const initial = String(label || '?').replace(/^['"\s]+/, '').match(/^./u)?.[0] || 'U'
    const ch = initial.toUpperCase().replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
    if (initials.has(ch)) return initials.get(ch)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect width="120" height="120" rx="60" fill="#475569"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="52" font-weight="600">${ch.replace(/[<>&"']/g, '')}</text></svg>`
    const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
    initials.set(ch, url)
    return url
  }

  function avatarUrl(node) {
    if (!node) return ''
    if (/^https?:\/\//.test(node.avatar_url || '')) return node.avatar_url
    if (node.id === 'self') {
      return selfQq ? `https://q1.qlogo.cn/g?b=qq&nk=${selfQq}&s=100` : mascot
    }
    const qq = nodeQq(node)
    if (qq) return `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100`
    return svgFallbackAvatar(node.name || node.id)
  }

  const focusBorder = () => colors.danger

  function nodeStyle(id) {
    const { primary, border, surfaceSoft: background, text } = colors
    return {
      color: {
        border: id === 'self' ? primary : border,
        background,
        highlight: { border: focusBorder(), background },
        hover: { border: primary, background },
      },
      font: { color: text, size: 13, vadjust: 6 },
    }
  }

  function edgeColor(edge) {
    const touchesSelf = edge.from === 'self' || edge.to === 'self'
    return {
      color: touchesSelf ? colors.primary : colors.muted,
      opacity: 0.55,
      inherit: false,
    }
  }

  function describe(node) {
    const related = []
    for (const edge of edges) {
      if (edge.from !== node.id && edge.to !== node.id) continue
      const out = edge.from === node.id
      const id = out ? edge.to : edge.from
      related.push({ id, name: peerName(id), out, familiar: edge.familiar, trust: edge.trust })
    }
    return {
      id: node.id, name: peerName(node.id), identity: formatNodeId(node),
      avatar: { name: peerName(node.id), url: avatarUrl(node), fallback: fallback(node) },
      first: fmtTs(node.first_seen), last: fmtTs(node.last_seen), related,
    }
  }

  function selectPerson(id, focus = true) {
    const node = people.get(id)
    if (graph.id !== (node?.id || '')) graph.detail?.abort()
    graph.id = node?.id || ''
    if (focus && net) {
      net.selectNodes(node ? [node.id] : [])
      if (node) {
        clearTimeout(settleTimer)
        net.setOptions({ physics: false })
        net.focus(node.id, { scale: 1, animation: !reduceMotion })
      }
    }
    ctx.emit('pick', { person: node ? describe(node) : null })
  }

  function search(value) {
    const { text, page } = JSON.parse(value)
    const needle = text.trim().toLowerCase()
    const items = []
    let skip = 40 * page, more = false
    for (const node of people.values()) {
      if (needle && !peerName(node.id).toLowerCase().includes(needle)) continue
      if (skip-- > 0) continue
      if (items.length === 40) { more = true; break }
      items.push({ name: peerName(node.id), id: node.id })
    }
    ctx.emit('matches', { items, page, more })
  }

  async function loadGraph() {
    if (!graph.platform || disposed || !isLoggedIn()) return
    destroyGraph()
    const request = graphController = new AbortController()
    element.setAttribute('aria-busy', 'true')
    let error = ''
    try {
      const [{ data: d }, { DataSet, Network }] = await Promise.all([
        api.get('/relations?platform=' + graph.platform, { signal: request.signal }),
        import('vis-network/standalone'),
      ])
      if (disposed || request.signal.aborted) return
      if (!Array.isArray(d?.nodes) || !Array.isArray(d?.edges)) throw new Error('关系图谱数据格式异常')
      for (const node of d.nodes) people.set(node.id, node)
      edges = d.edges
      if (!people.size) return

      const degree = Object.create(null)
      for (const e of d.edges) {
        degree[e.from] = (degree[e.from] || 0) + 1
        degree[e.to] = (degree[e.to] || 0) + 1
      }
      const baseSize = (id) => (id === 'self' ? 28 : 24) + Math.min(12, (degree[id] || 0) * 2)
      // Seed a spread-out layout instead of running the blocking
      // improved-layout solver before the canvas has shown anything.
      const ordered = [...d.nodes].sort((a, b) =>
        Number(b.id === 'self') - Number(a.id === 'self') || (degree[b.id] || 0) - (degree[a.id] || 0))
      const positions = new Map(ordered.map((n, i) => {
        const angle = i * Math.PI * (3 - Math.sqrt(5))
        const radius = 95 * Math.sqrt(i)
        return [n.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }]
      }))

      // 画布内仅展示圆形头像 + 昵称，不挂载悬浮 title 气泡；点击头像再弹出右侧详情卡片
      /** @type {any} */
      const nodes = new DataSet(d.nodes.map((n) => ({
        id: n.id,
        ...positions.get(n.id),
        label: n.name || n.id,
        shape: 'circularImage',
        image: fallback(n),
        brokenImage: fallback(n),
        size: baseSize(n.id),
        borderWidth: n.id === 'self' ? 3 : 2,
        borderWidthSelected: 4,
        ...nodeStyle(n.id),
      })))

      const links = new DataSet(d.edges.map((e) => ({
        from: e.from,
        to: e.to,
        width: 1.1 + Math.max(0, Math.min(1, Number(e.familiar) || 0)) * 1.4,
        color: edgeColor(e),
        arrows: { to: { enabled: true, scaleFactor: 0.35 } },
      })))

      graphNodes = nodes
      graphEdges = links
      net = new Network(element, { nodes, edges: links }, {
        layout: { improvedLayout: false },
        physics: {
          enabled: !reduceMotion,
          stabilization: false,
          barnesHut: { gravitationalConstant: -5000, springLength: 180, springConstant: 0.04, avoidOverlap: 0.6 },
        },
        // Static curves soften the graph without adding physics support nodes.
        // Opposite directions bend to opposite sides instead of overlapping.
        edges: {
          smooth: { enabled: true, type: 'curvedCW', roundness: 0.12 },
          // vis-network applies the resting opacity to highlights by default.
          // Keep the focused edge as vivid as its selected node.
          chosen: {
            edge(values, id, selected) {
              values.color = selected ? focusBorder() : colors.primary
              values.opacity = 1
              values.width += selected ? 2 : 1
            },
          },
        },
        interaction: { hover: true, hideEdgesOnDrag: true },
        nodes: {
          font: {
            face: getComputedStyle(document.documentElement).getPropertyValue('--yt-font'),
            size: 13,
            color: colors.text,
            strokeWidth: 0,
          },
        },
      })

      net.fit({ animation: false })
      // Bound simulation time even for dense/disconnected graphs. Selection and
      // theme updates must never restart it after it has settled.
      const stopLayout = () => {
        clearTimeout(settleTimer)
        net?.setOptions({ physics: false })
        if (!graph.id) net?.fit({ animation: false })
      }
      if (!reduceMotion) {
        net.once('stabilized', stopLayout)
        settleTimer = setTimeout(stopLayout, 1500)
      }
      void loadAvatars(d.nodes, nodes)
      if (requested) selectPerson(requested)
      net.on('click', event => selectPerson(event.nodes[0], false))
    } catch (failure) {
      if (disposed || request.signal.aborted) return
      error = failure.response?.data?.error || failure.message || '关系图谱加载失败，请重试'
      destroyGraph()
    } finally {
      if (!disposed && graphController === request) {
        element.setAttribute('aria-busy', 'false')
        ctx.emit('status', { nodes: people.size, edges: edges.length, error })
      }
    }
  }

  function route(url) {
    const target = new URL(url, location.origin)
    const platform = normalizePlatform(target.pathname.split('/')[2])
    const id = target.searchParams.get('person') || ''
    if (!platform || !isLoggedIn()) return
    if (platform === graph.platform) {
      if (net && requested !== id) selectPerson(id)
      requested = id
      return
    }
    requested = id
    graph.platform = platform
    // Metadata is optional. Do not block layout or search on it.
    void api.get('/dashboard', { signal: dashboardController.signal }).then(({ data }) => {
      if (disposed || !data?.self_qq) return
      selfQq = data.self_qq
      if (graph.id === 'self') selectPerson('self', false)
    }).catch(() => {})
    void loadGraph()
  }

  return {
    element,
    setProp(key, value) {
      if (key === 'route' && value) route(value)
      if (key !== 'theme' || !value) return
      colors = palette(value.dark, value.preset)
      if (!net) return
      graphNodes.update(Array.from(people.keys(), id => ({ id, ...nodeStyle(id) })))
      graphEdges.update(graphEdges.get().map(e => ({ id: e.id, color: edgeColor(e) })))
      net.redraw()
    },
    command(action, value) {
      if (disposed || !isLoggedIn()) return
      if (action === 'reload') void loadGraph()
      if (action === 'choose') selectPerson(value)
      if (action === 'fit') net?.fit({ animation: !reduceMotion })
      if (action === 'search') search(value)
    },
    destroy() {
      disposed = true
      if (graph === current) current = null
      dashboardController.abort()
      destroyGraph()
    },
  }
}
