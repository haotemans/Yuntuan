import { cleanup, computed, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Action, Field } from './ProfileFields'
import { Label, read, ReplayFilter, surface, type Theme } from './DataControls'

const Link = nativeComponent<{ url: string, label: string }>('yuntuan.ExternalLink', { props: ['url', 'label'] })
const QR = nativeComponent<{ job: string }, { error: { job: string } }>('yuntuan.LoginQR', { props: ['job'], events: ['error'] })
const Upload = nativeComponent<{ disabled: boolean }, { change: { key: number, name: string, error?: string } }>(
  'yuntuan.ExtensionFile', { props: ['disabled'], events: ['change'] })

export function ExternalLink(props: Theme & { url: string, label: string }) {
  return <Link url={props.url} label={props.label} style={{ height: 24, width: '100%' }} />
}

type AuthProps = Theme & { name: string, disabled: boolean, onConnected: () => void, onBusy: (busy: boolean) => void }
type Status = { phase: string, hidden?: boolean, message?: string, qr?: string, link?: string, expires?: number, retry?: number }
const terms = 'https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html'

export function ConnectorAuth(props: AuthProps) {
  const video = props.name === 'douyin', quark = props.name === 'quark-drive'
  const status = signal<Status>({ phase: 'idle' })
  const phase = computed(() => status().phase)
  const waiting = computed(() => phase() === 'waiting')
  const value = signal(''), error = signal(''), failedQR = signal('')
  const submitting = signal(false), remaining = signal(0), retry = signal(0)
  const working = computed(() => submitting() || phase() === 'preparing' || phase() === 'connecting' || phase() === 'occupied')
  const disabled = computed(() => working() || props.disabled)
  const title = quark ? '连接夸克账号' : video ? '连接抖音账号' : '连接腾讯文档'
  const beginLabel = computed(() => video
    ? waiting() || phase() === 'error' ? '重新获取二维码' : phase() === 'connected' ? '检查现有登录' : '开始扫码连接'
    : phase() === 'unsupported' ? '重新检查运行环境' : waiting() || phase() === 'error' ? '重新获取授权链接' : '开始授权登录')
  let stopped = false, generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let clock: ReturnType<typeof setInterval> | undefined

  function countdown(data: Status) {
    clearInterval(clock)
    if (!video || data.phase !== 'waiting') return
    const start = Date.now()
    const tick = () => {
      const elapsed = Math.floor((Date.now() - start) / 1000)
      remaining.set(Math.max(0, (data.expires || 0) - elapsed))
      retry.set(Math.max(0, (data.retry || 0) - elapsed))
      if (!remaining()) clearInterval(clock)
    }
    tick()
    if (remaining()) clock = setInterval(tick, 1000)
  }

  async function update(action: 'status' | 'begin' | 'complete') {
    if (stopped || submitting() || (action !== 'status' && disabled())) return
    if (action === 'complete' && (video ? !remaining() || !!retry() : !value().trim())) return
    const seq = ++generation
    clearTimeout(timer)
    const submitted = action === 'complete' && !video ? value() : undefined
    if (action !== 'status') {
      value.set('')
      error.set('')
      submitting.set(true)
      props.onBusy(true)
    }
    try {
      const data = await read<Status>('extras.' + action, { plugin: props.name, value: submitted }, '授权操作失败，请重试')
      if (stopped || seq !== generation || data.hidden) return
      const connected = data.phase === 'connected' && phase() !== 'connected'
      if (data.qr !== status().qr) failedQR.set('')
      countdown(data)
      status.set(data)
      if (connected) { value.set(''); error.set(''); props.onConnected() }
    } catch (e) {
      if (!stopped && seq === generation) error.set((e as Error).message)
    } finally {
      if (!stopped && seq === generation) {
        submitting.set(false)
        props.onBusy(working() || (video && waiting()))
        timer = setTimeout(() => update('status'), 2000)
      }
    }
  }
  update('status')
  cleanup(() => {
    stopped = true
    clearTimeout(timer)
    clearInterval(clock)
    value.set('')
    props.onBusy(false)
  })
  return (
    <View style={surface(props.colors)}>
      <Text role="header" accessibilityLevel={2} style={{ color: props.colors.text, fontSize: 17, fontWeight: '600' }}>{title}</Text>
      <Label colors={props.colors} text={video ? '只读接入 · 扫码授权后，云团可查询你的作品、收藏和作品文本。' :
        quark ? '先检查夸克官方工具是否支持当前运行环境，通过后打开 OAuth 授权页登录并回填结果。' :
          '打开腾讯文档授权页获取个人 Token，回填后由云团检查并保存连接。'} />
      <If when={props.disabled}><Label colors={props.colors} text="请先保存或撤销尚未应用的修改。" /></If>
      <If when={video && waiting()}>
        <View style={{ flexDirection: windowSize().width < 720 ? 'column' : 'row', alignItems: 'center', gap: 12 }}>
          <If when={remaining() > 0 && status().qr && failedQR() !== status().qr}>
            <QR job={status().qr || ''} onError={event => failedQR.set(event.job)} style={{ width: 180, height: 180 }} />
          </If>
          <View style={{ gap: 8, flexGrow: 1, flexShrink: 1, width: windowSize().width < 720 ? '100%' : undefined }}>
            <Label strong colors={props.colors} text="用抖音「扫一扫」" />
            <Label colors={props.colors} text="扫描二维码，在抖音中确认登录授权。使用前请阅读 CLI 使用说明并知悉相关风险。" />
            <ExternalLink colors={props.colors} url={terms} label="CLI 使用说明" />
            <Label colors={props.colors} text={remaining() <= 0 ? '二维码已过期，请重新获取' :
              failedQR() ? '二维码无法加载，请重新获取' : '二维码约 ' + remaining() + ' 秒后过期'} />
            <Action colors={props.colors} primary label={retry() > 0 ? '稍候 ' + retry() + ' 秒' : '已扫码，检查登录'}
              disabled={disabled() || !remaining() || retry() > 0} onPress={() => update('complete')} />
          </View>
        </View>
      </If>
      <If when={video || quark} else={<ExternalLink colors={props.colors} url="https://docs.qq.com/open/auth/mcp.html" label="打开腾讯文档授权页" />}>
        <View style={{ alignItems: 'flex-start' }}>
          <Action colors={props.colors} label={beginLabel()} disabled={disabled()} primary={!video || !waiting()} onPress={() => update('begin')} />
        </View>
      </If>
      <If when={video}><Label muted colors={props.colors} text="官方 CLI 1.0.12 · 凭据保存在服务器专用目录" /></If>
      <If when={quark && waiting() && status().link}>
        <ExternalLink colors={props.colors} url={status().link || ''} label="打开夸克授权页" />
      </If>
      <If when={!video && (!quark || waiting())}>
        <Label colors={props.colors} text={quark ? '跳转链接或授权码' : '个人 Token'} />
        <Field colors={props.colors} name={quark ? '跳转链接或授权码' : '授权页个人 Token'} secret disabled={disabled()}
          value={value()} onChange={v => value.set(v)} placeholder={quark ? '粘贴授权完成后的完整跳转链接或授权码' : '粘贴官方授权页生成的个人 Token'} />
        <If when={quark}>
          <Label muted colors={props.colors} text="跳转页面无法打开时，也可复制地址栏链接回填。授权码仅使用一次。" />
          <Label muted colors={props.colors} text="若授权页显示 OpenCode，它对应卷耳的工具运行服务。" />
        </If>
        <View style={{ alignItems: 'flex-start' }}>
          <Action primary colors={props.colors} label="保存并连接" disabled={disabled() || !value().trim()} onPress={() => update('complete')} />
        </View>
      </If>
      <If when={error() || status().message}>
        <Text role="status" style={{ fontSize: 14, color: error() || phase() === 'error' || phase() === 'unsupported' ?
          props.colors.danger : phase() === 'connected' ? props.colors.ok : props.colors.secondary }}>{error() || status().message}</Text>
      </If>
    </View>
  )
}


type Extension = { id: string, description?: string, kind: string, enabled: boolean, previous: boolean, sha256?: string }
type Inventory = { configured: boolean, tools: number, items: Extension[] }
const methods = [{ id: 'upload', title: '上传文件' }, { id: 'url', title: 'GitHub / 官方链接' }, { id: 'local', title: '服务器文件' }]
const kinds = [{ value: 'skill', title: 'Skill 技能包' }, { value: 'cli', title: 'CLI 工具' }]
const line = { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' } as const

export function RuntimeExtensions(props: Theme & { disabled: boolean }) {
  const inventory = signal<Inventory>({ configured: false, tools: 0, items: [] })
  const busy = signal(false), loading = signal(false), error = signal(''), notice = signal(''), failed = signal(false)
  const receipt = signal(''), id = signal(''), kind = signal('skill'), method = signal('upload'), source = signal('')
  const file = signal({ key: 0, name: '' }), description = signal(''), entry = signal(''), setup = signal(''), sha = signal('')
  const probe = signal('["--version"]'), advanced = signal(false)
  const disabled = computed(() => busy() || props.disabled)
  let stopped = false, sequence = 0
  cleanup(() => { stopped = true })
  async function load() {
    const request = ++sequence
    loading.set(true)
    error.set('')
    try {
      const result = await read<Inventory>('extras.inventory', {}, '无法读取扩展状态')
      if (!stopped && request === sequence) inventory.set(result)
    } catch (e) { if (!stopped && request === sequence) error.set((e as Error).message) }
    finally { if (!stopped && request === sequence) loading.set(false) }
  }
  async function send(operation: string, target = '') {
    if (disabled()) return
    busy.set(true)
    error.set('')
    notice.set('')
    receipt.set('')
    try {
      const install = operation === 'install'
      const body = install ? {
        operation, id: id(), kind: kind(), description: description(), entrypoint: entry() || (kind() === 'skill' ? 'SKILL.md' : undefined),
        source: { ...(method() === 'upload' ? {} : { [method()]: source() }), sha256: sha() || undefined },
        setup: setup() || undefined, probe_args: kind() === 'cli' ? JSON.parse(probe()) : undefined,
      } : { operation, id: target }
      const result = await read<{ failed: boolean, receipt: string }>('extras.operate',
        { body, key: install && method() === 'upload' ? file().key : 0 }, '扩展操作失败')
      if (stopped) return
      failed.set(result.failed)
      notice.set(result.failed ? '验证未通过，已有版本保持可用' : '操作已完成，目录已更新')
      receipt.set(result.receipt)
      await load()
    } catch (e) { if (!stopped) error.set((e as Error).message || '请检查验证参数格式') }
    finally { if (!stopped) busy.set(false) }
  }
  load()
  return (
    <View style={surface(props.colors)}>
      <View style={{ ...line, justifyContent: 'space-between' }}>
        <Text role="header" accessibilityLevel={2} style={{ fontSize: 17, fontWeight: '600', color: props.colors.text }}>让云团学会新能力</Text>
        <Action colors={props.colors} label="刷新状态" disabled={loading() || busy()} onPress={load} />
      </View>
      <Label colors={props.colors} text="导入 Skill 或 CLI，在独立环境验证后即可使用。" />
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger }}>{error()}</Text></If>
      <If when={props.disabled}><Label colors={props.colors} text="启用自知插件后即可安装扩展。" /></If>
      <Label colors={props.colors} text={inventory().items.length + ' 个运行时扩展 · ' + inventory().tools + ' 个已注册工具 · 沙箱 ' +
        (inventory().configured ? '已配置，执行时检查' : '尚未配置')} />
      <View style={{ ...line, alignItems: 'flex-start' }}>
        <View style={{ flexGrow: 1, minWidth: 180, gap: 6 }}>
          <Label colors={props.colors} text="能力名称" />
          <Field colors={props.colors} name="扩展标识" placeholder="例如 notes-helper" disabled={disabled()} value={id()} onChange={v => id.set(v)} />
        </View>
        <View style={{ gap: 6 }}>
          <Label colors={props.colors} text="类型" />
          <ReplayFilter label="扩展类型" value={kind()} options={kinds} disabled={disabled()} colors={props.colors} onChange={v => kind.set(v)} />
        </View>
      </View>
      <Label colors={props.colors} text="导入方式" />
      <View role="group" accessibilityLabel="导入方式" style={line}>
        <Each of={methods} key={m => m.id}>
          {m => <Action colors={props.colors} primary={method() === m().id} label={m().title} disabled={disabled()}
            onPress={() => { if (method() !== m().id) { method.set(m().id); file.set({ key: 0, name: '' }); source.set('') } }} />}
        </Each>
      </View>
      <If when={method() === 'upload'} else={
        <View style={{ gap: 6 }}>
          <Label colors={props.colors} text={method() === 'url' ? '下载链接' : 'inbox 内的文件名'} />
          <Field colors={props.colors} disabled={disabled()} name="扩展来源" value={source()} onChange={v => source.set(v)}
            placeholder={method() === 'url' ? 'https://github.com/…/blob/main/SKILL.md' : '例如 skill.zip'} />
        </View>
      }>
        <Upload disabled={disabled()} onChange={v => { file.set(v); error.set(v.error || '') }} style={{ height: 34, width: '100%' }} />
        <If when={file().name}><Label colors={props.colors} text={file().name} muted /></If>
      </If>
      <Label colors={props.colors} muted text="支持 SKILL.md、单文件 CLI、ZIP 和 tar.gz，最大 32 MiB。服务器文件放到 data/extensions-inbox，归档内的相对资源一起保留。" />
      <Label colors={props.colors} text="用途" />
      <Field colors={props.colors} name="扩展用途" placeholder="让云团知道何时使用这个能力" disabled={disabled()}
        value={description()} onChange={v => description.set(v)} />
      <Label colors={props.colors} text="包内入口" />
      <Field colors={props.colors} name="扩展入口" placeholder={kind() === 'skill' ? 'SKILL.md' : '例如 bin/example'} disabled={disabled()}
        value={entry()} onChange={v => entry.set(v)} />
      <Action colors={props.colors} label="安装与验证选项" onPress={() => advanced.set(!advanced())} />
      <If when={advanced()}>
        <Label colors={props.colors} text="预期 SHA256（可选）" />
        <Field colors={props.colors} name="预期SHA256" placeholder="" disabled={disabled()} value={sha()} onChange={v => sha.set(v)} />
        <Label colors={props.colors} text="依赖安装命令（可选）" />
        <Field colors={props.colors} name="依赖安装命令" placeholder="只在扩展沙箱运行" rows={3} disabled={disabled()} value={setup()} onChange={v => setup.set(v)} />
        <If when={kind() === 'cli'}>
          <Label colors={props.colors} text="CLI 验证参数（JSON 数组）" />
          <Field colors={props.colors} name="CLI验证参数" placeholder="" disabled={disabled()} value={probe()} onChange={v => probe.set(v)} />
        </If>
      </If>
      <View style={line}>
        <Label colors={props.colors} muted text="验证失败保留已有版本，新包不会覆盖宿主程序。" />
        <Action colors={props.colors} primary label="安装并验证" disabled={disabled() || !id() || (method() === 'upload' ? !file().key : !source())}
          onPress={() => send('install')} />
      </View>
      <If when={notice()}><Text role="status" style={{ color: failed() ? props.colors.danger : props.colors.ok }}>{notice()}</Text></If>
      <If when={receipt()}><Label colors={props.colors} text={receipt()} /></If>
      <Label colors={props.colors} text="已安装能力" strong />
      <If when={!inventory().items.length}><Label colors={props.colors} muted text="还没有运行时扩展。也可以在主人私聊中让云团按链接安装。" /></If>
      <Each of={inventory().items} key={item => item.id}>
        {item => (
          <View web={{ element: 'article' }} style={line}>
            <View style={{ flexGrow: 1, gap: 6, minWidth: 160 }}>
              <Label colors={props.colors} strong text={item().id} />
              <Label colors={props.colors} text={(item().kind === 'skill' ? 'Skill' : 'CLI') + (item().enabled ? ' · 已启用' : ' · 已停用')} />
              <Label colors={props.colors} text={item().description || '未填写用途'} />
              <Text accessibilityHint={item().sha256} style={{ color: props.colors.muted, fontSize: 12 }}>{'SHA256 ' + item().sha256?.slice(0,12) + '…'}</Text>
            </View>
            <Action colors={props.colors} disabled={disabled()} label={item().enabled ? '停用' : '启用'} onPress={() => send(item().enabled ? 'disable' : 'enable', item().id)} />
            <If when={item().previous}><Action colors={props.colors} disabled={disabled()} label="回退版本" onPress={() => send('rollback', item().id)} /></If>
          </View>
        )}
      </Each>
      <Label colors={props.colors} muted text="Skill 是外部操作参考，通过自知桥接工具读取和执行。账号扫码、OAuth 在对应连接器完成，新的原生插件或接入渠道仍需发布版本。" />
    </View>
  )
}
