import { BrandIcon } from './Navigation'
import { cleanup, computed, host, signal, Text, View, windowSize } from 'nsh'
import { CenteredDialog } from './Modal'
import { Panel, type PageProps } from './Panel'
import { palette } from './palette'
import { Action, Field } from './ProfileFields'

type Example = { question: string, answer: string }
type Draft = { content: string, reply_examples?: Example[] }
type Version = { version_no: number, active: boolean, note: string, time: string, content_len: number, reply_examples_count: number }
type Line = { text: string, tag: string }
type Experience = {
  key: string, text: string, enabled: boolean, shared: boolean, observations: number,
  corrections: number, channels: number, time: string,
}
type Review = { status: 'completed' | 'caught_up' | 'deferred', inspected: number, learned: number }
function compare(a: string, b: string) {
  const left = a.split('\n'), right = b.split('\n')
  const result: Line[] = []
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i] === right[i]) result.push({ tag: ' ', text: left[i] })
    else if (left[i] == null) result.push({ tag: '+', text: right[i] })
    else if (right[i] == null) result.push({ tag: '-', text: left[i] })
    else result.push({ tag: '~', text: '- ' + left[i] + '  →  + ' + right[i] })
  }
  return result
}

export function Personality(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const wide = computed(() => windowSize().width >= 1200)
  const help = computed(() => ({ fontSize: 13, lineHeight: 20, color: colors().secondary }))
  const heading = computed(() => ({ fontSize: 16, fontWeight: '600' as const, color: colors().text }))
  const card = computed(() => ({ padding: 16, gap: 12, borderRadius: 18, borderWidth: 1, borderColor: colors().border, backgroundColor: colors().surface }))
  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, alignItems: 'center' as const }
  const versions = signal<Version[]>([])
  const prompt = signal(''), note = signal(''), examples = signal<Example[]>([])
  const busy = signal(false), message = signal(''), ok = signal(false)
  const rollback = signal(0)
  const selected = signal<number[]>([])
  const lines = signal<Line[]>([])
  const pairs = computed(() => examples().map((entry, index) => ({ ...entry, index })))
  const sample = signal(0)
  const preview = computed(() => examples()[sample()] || examples()[0])
  const active = computed(() => versions().find(v => v.active))
  const experiences = signal<Experience[]>([]), expanded = signal(false)
  const experienceBusy = signal(false), reviewing = signal(false)
  const experienceStatus = signal(''), experienceError = signal(false)
  const visible = computed(() => expanded() ? experiences() : experiences().slice(0, 2))
  let loaded = false, disposed = false, request = 0
  cleanup(() => { disposed = true; request++ })

  async function call<T>(name: string, args: Record<string, unknown>, fallback: string): Promise<T> {
    const data = await host.call(name, args) as T & { failed?: boolean, error?: string }
    if (data.failed || disposed) throw Error(data.error || fallback)
    return data
  }
  function report(text: string, success = false) {
    ok.set(success)
    message.set(text)
  }
  async function loadExperience(change?: Experience | 'review') {
    if (experienceBusy()) return
    experienceBusy.set(true)
    reviewing.set(change === 'review')
    experienceError.set(false)
    experienceStatus.set('')
    try {
      if (change === 'review') {
        const review = await call<Review>('personality.review', {}, '复盘失败，请稍后重试')
        experienceStatus.set(review.status === 'completed'
          ? '已复盘 ' + review.inspected + ' 次互动，新增 ' + review.learned + ' 条经验'
          : review.status === 'caught_up' ? '暂无可复盘的新反馈' : '本次未复盘，请稍后或明天再试')
      } else if (change) {
        await call('personality.toggleExperience', { key: change.key, enabled: !change.enabled }, '经验设置保存失败')
        experienceStatus.set(change.enabled ? '已暂停这类经验，历史记录保留' : '已恢复这类经验')
      }
      const data = await call<{ items: Experience[] }>('personality.experience', {}, '读取经验失败')
      experiences.set(data.items)
    } catch (error) {
      if (!disposed) {
        experienceError.set(true)
        experienceStatus.set((error as Error).message)
      }
    } finally {
      if (!disposed) {
        reviewing.set(false)
        experienceBusy.set(false)
      }
    }
  }
  async function perform(action: () => Promise<void>) {
    if (busy()) return
    busy.set(true)
    try { await action() }
    catch (error) { if (!disposed) report((error as Error).message) }
    finally { if (!disposed) busy.set(false) }
  }
  function read(no: number) {
    return call<Draft>('personality.read', { no }, '载入人设版本失败')
  }
  async function load(no?: number) {
    const data = no ? await read(no) : await call<Draft>('personality.template', {}, '载入云团模板失败')
    sample.set(0)
    prompt.set(data.content || '')
    examples.set((data.reply_examples || []).map(({ question, answer }) => ({ question, answer })))
    loaded = true
    if (!no) {
      note.set('云团性格与回复示例')
      report('已载入云团模板，保存并激活后生效', true)
    }
  }
  async function refresh(reset = false) {
    const data = await call<{ versions: Version[] }>('personality.list', {}, '加载人设版本失败')
    versions.set(data.versions)
    if (reset || !loaded) await load(data.versions.find(v => v.active)?.version_no)
  }
  async function save() {
    if (!prompt().trim()) return report('提示词内容不能为空')
    const missing = examples().findIndex(pair => !pair.question.trim() || !pair.answer.trim())
    if (missing >= 0) return report('第 ' + (missing + 1) + ' 组示例的问题和回答都不能为空')
    const data = await call<{ version_no: number }>('personality.save', {
      content: prompt(), reply_examples: examples(), note: note(),
    }, '保存失败')
    report('已保存 v' + data.version_no + ' 并设为当前生效版本', true)
    note.set('')
    await refresh()
  }
  async function restore() {
    const no = rollback()
    if (!no) return
    rollback.set(0)
    const data = await call<{ version_no: number }>('personality.rollback', { no }, '回滚失败')
    report('已回滚并生成 v' + data.version_no, true)
    await refresh(true)
  }
  function update(index: number, key: keyof Example, value: string) {
    examples.set(examples().map((item, i) => index === i ? { ...item, [key]: value } : item))
  }
  async function toggle(no: number) {
    const id = ++request
    const picks = selected().includes(no) ? selected().filter(n => n !== no) : [...selected(), no].slice(-2)
    selected.set(picks)
    lines.set([])
    if (picks.length !== 2) return
    try {
      const [a, b] = await Promise.all([...picks].sort((x, y) => x - y).map(read))
      const text = (data: Draft) => data.content + '\n\n回复对话示例：\n' + JSON.stringify(data.reply_examples || [], null, 2)
      if (id === request) lines.set(compare(text(a), text(b)))
    } catch (error) { if (id === request) report((error as Error).message || '加载版本对比失败') }
  }
  perform(() => refresh())
  loadExperience()
  return (
    <Panel page={props} title="人设设置" subtitle={versions().length + ' 个版本'}
      actions={[{ label: '刷新', disabled: busy(), onPress: () => { perform(() => refresh()); loadExperience() } }]}>
      <View role="region" accessibilityLabel="人设名片" style={{ ...card(), flexDirection: wide() ? 'row' : 'column', gap: 22 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 12 }}>
          <View style={row}>
            <BrandIcon size={54} radius={18} />
            <View style={{ gap: 4 }}>
              <Text style={{ ...heading(), fontSize: 20 }}>云团</Text>
              <Text style={help()}>{active() ? '当前生效 · v' + active()!.version_no : '尚未激活版本'}</Text>
            </View>
          </View>
          <View style={row}>
            <Text style={{ ...help(), paddingHorizontal: 10, borderRadius: 15, paddingVertical: 3,
              backgroundColor: colors().primarySoft, color: colors().primary }}>{prompt().length + ' 字符'}</Text>
            <Text style={help()}>{examples().length + ' 组语气示例'}</Text>
          </View>
          <View style={row}>
            <Action colors={colors()} label="载入云团模板" disabled={busy()} onPress={() => perform(() => load())} />
            <If when={active()}>
              {v => <Action colors={colors()} label="载入当前版本" disabled={busy()} onPress={() => perform(() => load(v().version_no))} />}
            </If>
          </View>
        </View>
        <View role="group" accessibilityLabel="语气预览" style={{ width: wide() ? '56%' : '100%', gap: 10 }}>
          <View style={{ ...row, justifyContent: 'space-between' }}>
            <Text style={heading()}>语气预览</Text>
            <If when={examples().length > 1}>
              <Action colors={colors()} label="下一组" onPress={() => sample.set((sample() + 1) % examples().length)} />
            </If>
          </View>
          <Text style={{ ...help(), maxWidth: '92%', alignSelf: 'flex-end', backgroundColor: colors().surfaceSoft,
            padding: 11, borderRadius: 14, numberOfLines: 3 }}>{preview()?.question || '在下方填写用户提问'}</Text>
          <Text style={{ ...help(), maxWidth: '92%', alignSelf: 'flex-start', backgroundColor: colors().primarySoft,
            color: colors().text, padding: 11, borderRadius: 14, numberOfLines: 4 }}>{preview()?.answer || '这里会同步显示你填写的云团回复。'}</Text>
        </View>
      </View>
      <View role="region" accessibilityLabel="云团的经验" style={card()}>
        <View style={{ ...row, justifyContent: 'space-between' }}>
          <Text role="header" accessibilityLevel={2} style={heading()}>云团的经验</Text>
          <Action colors={colors()} label={reviewing() ? '复盘中…' : '复盘一次'}
            disabled={experienceBusy()} onPress={() => loadExperience('review')} />
        </View>
        <Text style={help()}>核心人设保持不变。云团从提问者的反馈中学习，两个渠道都印证过的做法可以通用，具体经历留在原会话。</Text>
        <If when={!experiences().length && !experienceBusy() && !experienceError()}>
          <Text style={help()}>还没有积累经验。夜间自动复盘，也可以手动使用一次会话归纳额度。</Text>
        </If>
        <If when={experienceStatus()}>
          <Text role="status" style={{ ...help(), color: experienceError() ? colors().danger : colors().secondary }}>{experienceStatus()}</Text>
        </If>
        <Each of={visible()} key={entry => entry.key}>
          {entry => (
            <View style={{ ...row, padding: 12, gap: 12, borderRadius: 12, backgroundColor: colors().surfaceSoft }}>
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Text style={{ fontSize: 14, lineHeight: 21, color: entry().enabled ? colors().text : colors().secondary }}>{entry().text}</Text>
                <Text style={help()}>{(entry().enabled ? entry().shared ? '跨渠道通用' : '仅原会话' : '已暂停') +
                  ' · ' + entry().channels + ' 个渠道 · ' + entry().observations + ' 次反馈（' +
                  entry().corrections + ' 次纠正） · ' + entry().time}</Text>
              </View>
              <Action colors={colors()} label={entry().enabled ? '暂停' : '恢复'}
                name={(entry().enabled ? '暂停经验 ' : '恢复经验 ') + entry().text}
                disabled={experienceBusy()} onPress={() => loadExperience(entry())} />
            </View>
          )}
        </Each>
        <If when={experiences().length > 2}>
          <View style={row}>
            <Action colors={colors()} label={expanded() ? '收起经验' : '查看全部 ' + experiences().length + ' 类经验'}
              onPress={() => expanded.set(!expanded())} />
          </View>
        </If>
      </View>
      <View style={{ flexDirection: wide() ? 'row' : 'column', gap: 16 }}>
        <View style={{ width: wide() ? '49%' : '100%', gap: 16 }}>
          <View style={card()}>
            <View style={{ ...row, justifyContent: 'space-between' }}>
              <Text role="header" accessibilityLevel={2} style={heading()}>人物性格系统提示词</Text>
              <Text style={help()}>System Prompt</Text>
            </View>
            <Text style={help()}>定义云团的性格、回答长度和表达方式。模板包含专业简洁的技术回答与自然俏皮的日常聊天风格。</Text>
            <Field colors={colors()} name="人物性格系统提示词" placeholder="输入人物性格系统提示词" value={prompt()}
              rows={16} limit={16000} onChange={value => prompt.set(value)} disabled={busy()} />
            <View style={{ ...row, justifyContent: 'space-between' }}>
              <Text style={help()}>{'回复对话示例 · ' + examples().length + ' / 20'}</Text>
              <Action colors={colors()} label="添加一问一答" disabled={busy() || examples().length >= 20}
                onPress={() => examples.set([...examples(), { question: '', answer: '' }])} />
            </View>
            <Text style={help()}>通过一问一答让云团参考语气和篇幅。示例仅用于学习表达风格，保存后与系统提示词一起生效。</Text>
            <Each of={pairs()} key="index">
              {pair => (
                <View role="group" accessibilityLabel={'示例 ' + (pair().index + 1)}
                  style={{ padding: 12, gap: 8, backgroundColor: colors().surfaceSoft, borderRadius: 10 }}>
                  <View style={{ ...row, justifyContent: 'space-between' }}>
                    <Text style={help()}>{'示例 ' + (pair().index + 1)}</Text>
                    <Action colors={colors()} label="删除" name={'删除示例 ' + (pair().index + 1)} disabled={busy()}
                      onPress={() => examples.set(examples().filter((_, i) => i !== pair().index))} />
                  </View>
                  <Text style={help()}>用户提问</Text>
                  <Field colors={colors()} name="用户提问" placeholder="例如：Python 的列表和元组有什么区别？"
                    rows={2} maximumRows={5} limit={1000} value={pair().question} disabled={busy()}
                    onChange={value => update(pair().index, 'question', value)} />
                  <Text style={help()}>云团回复</Text>
                  <Field colors={colors()} name="云团回复" placeholder="填写希望云团参考的回答，可包含代码块"
                    rows={3} maximumRows={10} limit={4000} value={pair().answer} disabled={busy()}
                    onChange={value => update(pair().index, 'answer', value)} />
                </View>
              )}
            </Each>
            <If when={!examples().length}><Text style={help()}>还没有回复示例，可以添加一组，或载入云团模板。</Text></If>
            <View style={row}>
              <View style={{ minWidth: 134, flex: 1 }}>
                <Field colors={colors()} name="版本变更备注" placeholder="版本变更备注" disabled={busy()}
                  value={note()} onChange={value => note.set(value)} />
              </View>
              <Action colors={colors()} primary label="保存并激活新版本" disabled={busy()} onPress={() => perform(save)} />
            </View>
            <If when={message()}>
              <Text role="status" style={{ ...help(), color: ok() ? colors().ok : colors().danger }}>{message()}</Text>
            </If>
          </View>
          <If when={lines().length}>
            <View role="region" accessibilityLabel="版本差异对比" style={card()}>
              <Text style={heading()}>版本差异对比</Text>
              <Each of={lines()} key="index">
                {line => (
                  <Text style={{ ...help(), backgroundColor: line().tag === '+' ? colors().primarySoft :
                    line().tag === '-' || line().tag === '~' ? colors().surfaceSoft : 'transparent' }}>
                    {line().tag + ' ' + line().text}
                  </Text>
                )}
              </Each>
            </View>
          </If>
        </View>
        <View style={{ width: wide() ? '49%' : '100%' }}>
          <View style={card()}>
            <Text role="header" accessibilityLevel={2} style={heading()}>版本历史</Text>
            <If when={!versions().length && !busy()}><Text style={help()}>暂无历史版本</Text></If>
            <Each of={versions()} key={v => v.version_no}>
              {v => (
                <View role="group" accessibilityLabel={'版本 v' + v().version_no} style={{ gap: 8, padding: 10, borderRadius: 8,
                  backgroundColor: v().active ? colors().primarySoft : colors().surface }}>
                  <View style={row}>
                    <Text style={heading()}>{'v' + v().version_no}</Text>
                    <If when={v().active}><Text style={{ ...help(), color: colors().ok }}>当前生效</Text></If>
                    <Text style={help()}>{v().note || '无备注'}</Text>
                  </View>
                  <Text style={help()}>{v().time + ' · ' + v().content_len + ' 字符 · ' + (v().reply_examples_count || 0) + ' 组示例'}</Text>
                  <View style={row}>
                    <View role="checkbox" accessibilityLabel={'对比 v' + v().version_no}
                      accessibilityState={{ checked: selected().includes(v().version_no) }} onPress={() => toggle(v().version_no)}
                      style={{ paddingVertical: 8 }}>
                      <Text style={{ ...help(), color: selected().includes(v().version_no) ? colors().primary : colors().secondary }}>
                        {selected().includes(v().version_no) ? '☑ 对比' : '☐ 对比'}
                      </Text>
                    </View>
                    <Action colors={colors()} label="载入" disabled={busy()} onPress={() => perform(() => load(v().version_no))} />
                    <Action colors={colors()} label="回滚" disabled={busy()} onPress={() => rollback.set(v().version_no)} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
      <CenteredDialog open={!!rollback()} label="回滚人设" colors={colors()} close={() => rollback.set(0)}>
        <Text style={help()}>{'确认以 v' + rollback() + ' 的提示词和回复示例生成并激活新版本？'}</Text>
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Action colors={colors()} label="取消" onPress={() => rollback.set(0)} />
          <Action colors={colors()} label="确认" primary onPress={() => perform(restore)} />
        </View>
      </CenteredDialog>
    </Panel>
  )
}
