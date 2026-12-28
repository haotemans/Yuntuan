import { cleanup, computed, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import { Badge, Label, read } from './DataControls'
import { Action, Entry, field } from './OpsControls'
import type { Target } from './TaskWorkspace'

const Preview = nativeComponent<{ frame: number, zoom: boolean }, { point: { x: number, y: number, frame: number } }>(
  'yuntuan.TaskPreview', { props: ['frame', 'zoom'], events: ['point'] })
type Control = { kind: string, reference: number, label: string }
type Page = {
  frame: number, expires: number, origin?: string, title?: string, image?: boolean, login?: boolean,
  controls?: Control[], artifact?: { original_name: string }, blocked?: number, closed?: boolean, warning?: string,
}
const type: Record<string, string> = { link: '链接', file: '上传', button: '按钮', field: '输入', password: '私密输入' }
const reason: Record<string, string> = { upload: '上传文件', confirmation: '人工确认', login: '登录或验证' }

export function TaskBrowser(props: Target & { available: boolean, wait?: string, done: () => void }) {
  const address = signal(''), page = signal<Page | null>(null), busy = signal(false)
  const error = signal(''), notice = signal(''), consent = signal(false), entry = signal('')
  const selected = signal<Control | null>(null), file = signal('')
  const zoom = signal(false)
  const artifacts = computed(() => props.files.filter(f => f.id))
  const secure = computed(() => !!page()?.origin?.startsWith('https://'))
  const height = computed(() => {
    const width = windowSize().width
    return Math.max(158, Math.min(520, Math.round((width < 900 ? width - 66 : width < 1080 ? width - 300 : (width - 300) * .59) * .625)))
  })
  let disposed = false, timeout: ReturnType<typeof setTimeout> | undefined
  cleanup(() => { disposed = true; clearTimeout(timeout) })
  function reset() {
    selected.set(null); file.set(''); entry.set(''); consent.set(false)
  }
  function show(next: Page) {
    clearTimeout(timeout)
    reset()
    page.set(next.closed ? null : next)
    if (next.closed) { address.set(''); return }
    timeout = setTimeout(() => {
      page.set(null); reset(); error.set('浏览器会话已过期，请重新连接')
    }, next.expires * 1000)
    if (next.warning) error.set(next.warning)
    if (next.artifact) {
      notice.set('已保存成果 ' + next.artifact.original_name)
      props.saved()
    }
  }
  async function operate(op: string, args: Record<string, unknown> = {}) {
    if (busy() || disposed) return
    error.set(''); notice.set(''); busy.set(true)
    const allow = consent() && ['click', 'enter', 'upload'].includes(op)
    consent.set(false)
    if (op === 'fill') entry.set('')
    const send = (command: Record<string, unknown>) => read<Page>('data.taskBrowser',
      { id: props.id, revision: props.revision, frame: page()?.frame, command },
      '浏览器没有返回结果。涉及提交时请先核实，勿重复操作。')
    try {
      if (op === 'open' && !page()) {
        const first = await send({ op: 'claim' })
        if (disposed) return
        show(first)
      }
      const result = await send({ op, ...args, allow_post: allow })
      if (disposed) return
      show(result)
      if (op === 'open' && result.image) address.set('')
      if (op === 'complete' || op === 'decline') props.done()
    } catch (e) {
      if (disposed) return
      const message = (e as Error).message
      if (/过期|已失效|会话中断/.test(message)) { page.set(null); reset() }
      error.set(message)
    } finally { if (!disposed) busy.set(false) }
  }
  function open() {
    const url = address().trim()
    if (url) operate('open', { url: /^https?:\/\//i.test(url) ? url : 'https://' + url })
  }
  function choose(control: Control) {
    entry.set(''); file.set('')
    selected.set(selected()?.reference === control.reference ? null : control)
  }
  if (props.available) operate('restore')
  return (
    <View role="group" accessibilityLabel="任务浏览器" style={{ gap: 12 }}>
      <If when={props.wait}>
        <View style={{ borderRadius: 10, padding: 12, gap: 6, backgroundColor: props.colors.primarySoft }}>
          <Label colors={props.colors} strong text={(page() ? '已接管 · ' : '等待接管 · ') + (reason[props.wait || ''] || '人工操作')} />
          <Label colors={props.colors} text="结束接管后关闭浏览器，任务从原版本继续。需要保留的文件请先保存为成果。" />
        </View>
      </If>
      <If when={!props.available}><Label colors={props.colors} muted text="当前未启用浏览器镜像。" /></If>
      <If when={props.available}>
        <View style={{ gap: 9 }}>
          <If when={!page()}>
            <Label colors={props.colors} muted text="独立临时浏览器仅访问公开网页。空闲 3 分钟或累计 10 分钟后关闭，不保留登录状态。" />
            <If when={props.wait}>
              <Action colors={props.colors} label="接管浏览器" primary disabled={busy()} onPress={() => operate('claim')} />
            </If>
          </If>
          <If when={!props.wait || !!page()}>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <View style={{ flexGrow: 1, flexBasis: 175, minWidth: 0 }}>
                <Entry colors={props.colors} label="网页地址" placeholder="https://example.org" value={address()}
                  onChange={v => address.set(v)} onSubmit={open} disabled={busy()} />
              </View>
              <Action colors={props.colors} primary label="打开网页" disabled={busy() || !address().trim()} onPress={open} />
            </View>
            <Label colors={props.colors} muted text="打开新地址会清空当前页面和登录状态。请勿在地址中填写密钥或密码。" />
          </If>
          <If when={page() && !page()?.image && !busy()}>
            <View style={{ gap: 6, alignItems: 'flex-start' }}>
              <Label colors={props.colors} muted text="暂无画面。可重新获取当前页面，或输入新网址。" />
              <Action colors={props.colors} label="重新获取画面" onPress={() => operate('observe')} />
            </View>
          </If>
        </View>
      </If>
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{error()}</Text></If>
      <If when={busy() || notice()}>
        <Text role="status" style={{ color: props.colors.primary, fontSize: 13 }}>{busy() ? '正在操作浏览器…' : notice()}</Text>
      </If>
      <If when={page()?.image}>
        <View style={{ gap: 9 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <Badge colors={props.colors} text={secure() ? 'HTTPS' : '明文 · 禁止输入'} color={secure() ? props.colors.ok : props.colors.danger} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 13, color: props.colors.text, fontWeight: '600', numberOfLines: 1 }}>{page()?.title || '网页'}</Text>
              <Text style={{ fontSize: 12, color: props.colors.muted, numberOfLines: 1 }}>{page()?.origin || ''}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Action colors={props.colors} label="后退" disabled={busy()} onPress={() => operate('back')} />
            <Action colors={props.colors} label="重载" disabled={busy()} onPress={() => operate('refresh')} />
            <Action colors={props.colors} label="更新画面" disabled={busy()} onPress={() => operate('observe')} />
            <Action colors={props.colors} label="上滚" disabled={busy()} onPress={() => operate('scroll', { direction: 'up' })} />
            <Action colors={props.colors} label="下滚" disabled={busy()} onPress={() => operate('scroll', { direction: 'down' })} />
            <Action colors={props.colors} label={zoom() ? '适应宽度' : '原始大小'} disabled={busy()} onPress={() => zoom.set(!zoom())} />
            <Action colors={props.colors} label="保存截图" disabled={busy() || !!page()?.login} onPress={() => operate('screenshot')} />
          </View>
          <Preview frame={page()?.frame || 0} zoom={zoom()} onPoint={point => {
            if (point.frame === page()?.frame) operate('click', { x: point.x, y: point.y })
          }} style={{ width: '100%', minWidth: 0, height: zoom() ? Math.min(640, windowSize().height * .55) : height(), backgroundColor: props.colors.surfaceSoft,
            borderWidth: 1, borderColor: props.colors.border, borderRadius: 8, opacity: busy() ? .6 : 1 }} />
          <Label colors={props.colors} muted text={(zoom() ? '滑动画面查看细节，点击即可操作。' : '可点击画面，或在下方选择控件。') + (page()?.blocked ? '有 ' + page()?.blocked + ' 个请求受限或加载失败。' : '')} />
          <If when={page()?.login}><Label colors={props.colors} muted text="登录或验证页面不能保存截图或下载文件。请核对上方网站域名。" /></If>
          <If when={secure()}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
              <Action colors={props.colors} disabled={busy()} primary={consent()} label={consent() ? '撤销提交授权' : '允许下一次提交'}
                onPress={() => consent.set(!consent())} />
              <Action colors={props.colors} label="回车" disabled={busy()} onPress={() => operate('enter')} />
            </View>
            <If when={consent()}>
              <Label colors={props.colors} danger text={'下一次点击、上传或回车可以向 ' + page()?.origin + ' 发出一次 POST 请求。请先核对操作内容。'} />
            </If>
          </If>
          <If when={page()?.controls?.length}>
            <Label colors={props.colors} strong text="当前页面控件" />
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              <Each of={page()?.controls || []}>
                {c => (
                  <Button accessibilityLabel={type[c().kind] + ' ' + c().label}
                    accessibilityState={{ pressed: selected()?.reference === c().reference }} onPress={() => choose(c())} disabled={busy()}
                    style={{ paddingHorizontal: 10, paddingVertical: 7, maxWidth: '100%', borderRadius: 8,
                      backgroundColor: selected()?.reference === c().reference ? props.colors.primarySoft : props.colors.surfaceSoft }}>
                    <Text style={{ color: props.colors.text, fontSize: 13, numberOfLines: 1 }}>{c().reference + ' · ' + c().label}</Text>
                  </Button>
                )}
              </Each>
            </View>
          </If>
          <If when={selected()}>
            {c => (
              <View style={{ padding: 12, borderRadius: 9, gap: 10, backgroundColor: props.colors.surfaceSoft }}>
                <Label colors={props.colors} strong text={type[c().kind] + ' · ' + c().label} />
                <If when={['link', 'button'].includes(c().kind)}>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Action colors={props.colors} label="点击控件" primary disabled={busy()}
                      onPress={() => operate('click', { reference: c().reference })} />
                    <If when={c().kind === 'link'}>
                      <Action colors={props.colors} label="下载为成果" disabled={busy() || !!page()?.login}
                        onPress={() => operate('download', { reference: c().reference })} />
                    </If>
                  </View>
                </If>
                <If when={['field', 'password'].includes(c().kind)}>
                  <Input accessibilityLabel="网页输入内容" autoComplete="off" masked={c().kind === 'password'} value={entry()}
                    disabled={busy() || !secure()} onChange={({ value }) => entry.set(value)} placeholder="仅传给当前网页"
                    style={{ ...field(props.colors), fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted }} />
                  <Action colors={props.colors} label="填入网页" primary disabled={busy() || !secure()}
                    onPress={() => operate('fill', { reference: c().reference, text: entry() })} />
                </If>
                <If when={c().kind === 'file'}>
                  <Label colors={props.colors} muted text={artifacts().length ? '选中的文件将交给当前网站。' : '请先在沙箱中保存成果。'} />
                  <Each of={artifacts()}>
                    {f => <Action colors={props.colors} disabled={busy()} primary={file() === f().id}
                      label={f().name + ' · ' + f().hash.slice(0, 8)} onPress={() => file.set(f().id)} />}
                  </Each>
                  <Action colors={props.colors} label="上传至网页" primary disabled={busy() || !secure() || !file()}
                    onPress={() => operate('upload', { reference: c().reference, artifact_id: file() })} />
                </If>
              </View>
            )}
          </If>
        </View>
      </If>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <If when={props.wait}>
          <Action colors={props.colors} label="完成接管" primary disabled={busy() || !page()?.image} onPress={() => operate('complete')} />
          <Action colors={props.colors} label="放弃接管" disabled={busy()} onPress={() => operate('decline')} />
        </If>
        <If when={page() && !props.wait}>
          <Action colors={props.colors} label="关闭浏览器" disabled={busy()} onPress={() => operate('close')} />
        </If>
      </View>
    </View>
  )
}
