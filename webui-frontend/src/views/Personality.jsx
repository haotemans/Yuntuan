import { api } from '../api'
import { fmtTs } from '../fmt'
import EmptyState from '../components/EmptyState'
import { NButton, NCard, NCheckbox, NGi, NGrid, NInput, NPopconfirm, NTag } from '../controls'
import { classes, onMounted, ref, screen } from '../screen'
import './Personality.css'

export default screen(function Personality(props) {
  const versions = ref([])
  const draft = ref('')
  const examples = ref([])
  const loading = ref(true)
  const loaded = ref(false)
  const note = ref('')
  const saving = ref(false)
  const msg = ref('')
  const ok = ref(false)
  const diffSel = ref([])
  const diffLines = ref(null)
  const contents = ref({})

  function reportError(e, fallback) {
    ok.value = false
    msg.value = e.response?.data?.error || fallback
  }
  function applyDraft(data) {
    draft.value = data.content || ''
    examples.value = (data.reply_examples || []).map(e => ({ question: e.question, answer: e.answer }))
    loaded.value = true
  }
  function diffText(data) {
    return `${data.content}\n\n回复对话示例：\n${JSON.stringify(data.reply_examples || [], null, 2)}`
  }
  async function load(reloadDraft = false) {
    loading.value = true
    try {
      const { data } = await api.get('/personality/versions')
      versions.value = data.versions || []
      if (reloadDraft || !loaded.value) {
        const active = versions.value.find((v) => v.active)
        if (active) await loadOne(active.version_no)
        else await loadDefaults()
      }
    } catch (e) { reportError(e, '加载人设版本失败') }
    finally { loading.value = false }
  }
  async function loadOne(no) {
    loading.value = true
    try {
      const { data } = await api.get(`/personality/versions/${no}`)
      applyDraft(data)
      contents.value[no] = diffText(data)
    } catch (e) { reportError(e, '载入人设版本失败') }
    finally { loading.value = false }
  }
  async function loadDefaults() {
    loading.value = true
    try {
      const { data } = await api.get('/personality/defaults')
      applyDraft(data)
      note.value = '云团性格与回复示例'
      ok.value = true
      msg.value = '已载入云团模板，保存并激活后生效'
    } catch (e) { reportError(e, '载入云团模板失败') }
    finally { loading.value = false }
  }
  async function saveNew() {
    if (!draft.value.trim()) { ok.value = false; msg.value = '提示词内容不能为空'; return }
    const incomplete = examples.value.findIndex(e => !e.question.trim() || !e.answer.trim())
    if (incomplete >= 0) { ok.value = false; msg.value = `第 ${incomplete + 1} 组示例的问题和回答都不能为空`; return }
    saving.value = true
    try {
      const { data } = await api.post('/personality/versions', { content: draft.value, reply_examples: examples.value, note: note.value })
      ok.value = true
      msg.value = `已保存 v${data.version_no} 并设为当前生效版本`
      note.value = ''
      await load()
    } catch (e) {
      ok.value = false
      msg.value = e.response?.data?.error || '保存失败'
    } finally {
      saving.value = false
    }
  }
  async function rollback(no) {
    saving.value = true
    try {
      const { data } = await api.post(`/personality/rollback/${no}`)
      ok.value = true
      msg.value = `已回滚并生成 v${data.version_no}`
      await load(true)
    } catch (e) {
      ok.value = false
      msg.value = e.response?.data?.error || '回滚失败'
    } finally { saving.value = false }
  }
  async function toggleDiff(no, checked) {
    const s = diffSel.value.filter((x) => x !== no)
    if (checked) s.push(no)
    diffSel.value = s.slice(-2)
    if (diffSel.value.length === 2) {
      const [a, b] = [...diffSel.value].sort((x, y) => x - y)
      try {
        for (const n of [a, b]) if (!contents.value[n]) {
          const { data } = await api.get(`/personality/versions/${n}`)
          contents.value[n] = diffText(data)
        }
        if (diffSel.value.includes(a) && diffSel.value.includes(b)) {
          diffLines.value = lineDiff(contents.value[a], contents.value[b])
        }
      } catch (e) {
        diffLines.value = null
        reportError(e, '加载版本对比失败')
      }
    } else {
      diffLines.value = null
    }
  }

  function lineDiff(a, b) {
    const A = a.split('\n'); const B = b.split('\n')
    const n = Math.max(A.length, B.length)
    const out = []
    for (let i = 0; i < n; i++) {
      if (A[i] === B[i]) out.push({ tag: ' ', text: A[i] ?? '', bg: 'transparent' })
      else if (A[i] !== undefined && B[i] !== undefined) out.push({ tag: '~', text: `- ${A[i]}  →  + ${B[i]}`, bg: 'var(--yt-warning-soft)' })
      else if (A[i] !== undefined) out.push({ tag: '-', text: A[i], bg: 'var(--yt-danger-soft)' })
      else out.push({ tag: '+', text: B[i], bg: 'var(--yt-ok-soft)' })
    }
    return out
  }

  onMounted(load)

  return () => (
    <div class="yt-page">
      <div class="yt-page-head">
        <div class="yt-page-head-left">
          <h1 class="yt-page-title" tabIndex={-1}>{"人设设置"}</h1>
          <span class="yt-page-sub mono">
            {versions.value.length}
            {" 个版本"}
          </span>
        </div>
        <NButton size="small" secondary disabled={saving.value || loading.value} onClick={$event => { load() }}>{"刷新"}</NButton>
      </div>
      <NGrid cols="1 l:2" xGap={16} yGap={16} responsive="screen">
        <NGi>
          <NCard
            title="人物性格系统提示词"
            size="small"
            slots={{ headerExtra: () => (<>
              <NButton size="tiny" secondary disabled={saving.value || loading.value} onClick={loadDefaults}>{"载入云团模板"}</NButton>
            </>) }}
          >
            <p class="editor-help">{"定义云团的性格、回答长度和表达方式。模板包含专业简洁的技术回答与自然俏皮的日常聊天风格。"}</p>
            <NInput
              onUpdateValue={$event => { draft.value = $event }}
              value={draft.value}
              type="textarea"
              rows={16}
              maxlength={16000}
              disabled={saving.value || loading.value}
              placeholder="输入人物性格系统提示词"
             />
            <div class="examples-head">
              <span>
                {"回复对话示例 · "}
                {examples.value.length}
                {" / 20"}
              </span>
              <NButton
                size="tiny"
                secondary
                disabled={saving.value || loading.value || examples.value.length >= 20}
                onClick={$event => { examples.value.push({ question: '', answer: '' }) }}
              >{"添加一问一答"}</NButton>
            </div>
            <p class="editor-help">{"通过一问一答让云团参考语气和篇幅。示例仅用于学习表达风格，保存后与系统提示词一起生效。"}</p>
            {((examples.value) ?? []).map((example, i) => (<div key={i} class="example-pair">
              <div class="example-head">
                <span>
                  {"示例 "}
                  {i + 1}
                </span>
                <NButton
                  size="tiny"
                  quaternary
                  type="error"
                  disabled={saving.value || loading.value}
                  onClick={$event => { examples.value.splice(i, 1) }}
                >
                  {"删除示例 "}
                  {i + 1}
                </NButton>
              </div>
              <label for={`example-question-${i}`}>{"用户提问"}</label>
              <NInput
                onUpdateValue={$event => { example.question = $event }}
                value={example.question}
                inputProps={{ id: `example-question-${i}` }}
                type="textarea"
                autosize={{ minRows: 2, maxRows: 5 }}
                maxlength={1000}
                disabled={saving.value || loading.value}
                placeholder="例如：Python 的列表和元组有什么区别？"
               />
              <label for={`example-answer-${i}`}>{"云团回复"}</label>
              <NInput
                onUpdateValue={$event => { example.answer = $event }}
                value={example.answer}
                inputProps={{ id: `example-answer-${i}` }}
                type="textarea"
                autosize={{ minRows: 3, maxRows: 10 }}
                maxlength={4000}
                disabled={saving.value || loading.value}
                placeholder="填写希望云团参考的回答，可包含代码块"
               />
            </div>))}
            {(!examples.value.length) ? <p class="editor-help">{"还没有回复示例，可以添加一组，或载入云团模板。"}</p> : null}
            <div class="editor-bar">
              <NInput
                onUpdateValue={$event => { note.value = $event }}
                value={note.value}
                size="small"
                disabled={saving.value || loading.value}
                placeholder="版本变更备注"
                style="flex: 1"
               />
              <NButton type="primary" size="small" loading={saving.value} disabled={loading.value} onClick={saveNew}>{"保存并激活新版本"}</NButton>
            </div>
            {(msg.value) ? <div class={classes(['status-text', ok.value ? 'ok' : 'fail'])}>{msg.value}</div> : null}
          </NCard>
          {(diffLines.value) ? <NCard title="版本差异对比" size="small" style="margin-top: 16px">
            <div class="diff-box mono">
              {((diffLines.value) ?? []).map((l, i) => (<div key={i} class="diff-line" style={{ background: l.bg }}>
                <span class="diff-tag">{l.tag}</span>
                <span>{l.text}</span>
              </div>))}
            </div>
          </NCard> : null}
        </NGi>
        <NGi>
          <NCard title="版本历史" size="small">
            {(versions.value.length) ? <div class="version-list">
              {((versions.value) ?? []).map((v) => (<div key={v.version_no} class={classes("version-row", { active: v.active })}>
                <div class="version-main">
                  <div class="version-head">
                    <span class="version-no mono">
                      {"v"}
                      {v.version_no}
                    </span>
                    {(v.active) ? <NTag size="tiny" type="success" bordered={false}>{"当前生效"}</NTag> : null}
                    <span class="version-note">{v.note || '无备注'}</span>
                  </div>
                  <div class="version-meta mono">
                    {fmtTs(v.created_at)}
                    {" · "}
                    {v.content_len}
                    {" 字符 · "}
                    {v.reply_examples_count || 0}
                    {" 组示例 "}
                  </div>
                </div>
                <div class="version-actions">
                  <NCheckbox checked={diffSel.value.includes(v.version_no)} onUpdateChecked={(c) => toggleDiff(v.version_no, c)}>{" 对比 "}</NCheckbox>
                  <NButton size="tiny" secondary disabled={saving.value || loading.value} onClick={$event => { loadOne(v.version_no) }}>{"载入"}</NButton>
                  <NPopconfirm
                    positiveText="确认"
                    negativeText="取消"
                    disabled={saving.value || loading.value}
                    onPositiveClick={$event => { rollback(v.version_no) }}
                    slots={{ trigger: () => (<>
                      <NButton size="tiny" type="warning" secondary disabled={saving.value || loading.value}>{"回滚"}</NButton>
                    </>) }}
                  >
                    {" 确认以 v"}
                    {v.version_no}
                    {" 的提示词和回复示例生成并激活新版本？ "}
                  </NPopconfirm>
                </div>
              </div>))}
            </div> : <EmptyState title="暂无历史版本" />}
          </NCard>
        </NGi>
      </NGrid>
    </div>
  )
})
