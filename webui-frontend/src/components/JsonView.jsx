import { classes, computed, onUnmounted, ref, screen } from '../screen'
import './JsonView.css'

export default screen(function JsonView(props) {
  const copied = ref(false)
  const copyFailed = ref(false)
  let copyTimer = null
  onUnmounted(() => clearTimeout(copyTimer))
  async function copy() {
    clearTimeout(copyTimer)
    copied.value = false
    copyFailed.value = false
    const text = JSON.stringify(props.data, null, 2) ?? ''
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      copyFailed.value = true
      return
    }
    copied.value = true
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copied.value = false }, 1600)
  }

  // 极简 JSON 语法高亮：字符串/键/数字/布尔/null/标点六类，逐 token 渲染（通过文本节点自动转义）
  const TOKEN_RE = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\btrue\b|\bfalse\b|\bnull\b/g

  const tokens = computed(() => {
    const src = JSON.stringify(props.data, null, 2) ?? ''
    const out = []
    let last = 0
    for (const m of src.matchAll(TOKEN_RE)) {
      const idx = m.index ?? 0
      if (idx > last) out.push({ cls: 'jk-punc', text: src.slice(last, idx) })
      const [whole, str, colon] = m
      if (str !== undefined) out.push({ cls: colon ? 'jk-key' : 'jk-str', text: whole })
      else if (whole === 'true' || whole === 'false') out.push({ cls: 'jk-bool', text: whole })
      else if (whole === 'null') out.push({ cls: 'jk-null', text: whole })
      else out.push({ cls: 'jk-num', text: whole })
      last = idx + whole.length
    }
    if (last < src.length) out.push({ cls: 'jk-punc', text: src.slice(last) })
    return out
  })

  return () => (
    <div class="json-wrap">
      <button type="button" class={classes("json-copy", { ok: copied.value })} onClick={copy}>{copied.value ? '已复制' : '复制'}</button>
      {(copyFailed.value) ? <span role="alert" class="json-copy-error">{"复制失败，请重试"}</span> : null}
      <pre class="json-view">
        <code>
          {((tokens.value) ?? []).map((t, i) => (<span key={i} class={classes(t.cls)}>{t.text}</span>))}
        </code>
      </pre>
    </div>
  )
}, { data: null })
