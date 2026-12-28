import { cleanup, computed, Scroll, signal, Text, View } from 'nsh'
import { Button, Input } from 'nsh/base'
import { Badge, Label, read, surface, type Theme } from './DataControls'
import { Action, Entry, field } from './OpsControls'

export type TaskFile = {
  id: string, name: string, index: number, revision: number, parent?: number | null,
  hash: string, type: string, size: string, source: string,
}
export type Workspace = { files?: boolean, browser?: boolean, browser_wait?: string }
export type Target = Theme & { id: string, revision: number, files: TaskFile[], saved: () => void }
type Item = { name: string, directory: boolean, size_bytes: number }
type Listing = { entries: Item[], has_more: boolean, total: number }
type Preview = { text?: string, binary?: boolean, truncated?: boolean, size_bytes: number, name: string }

function size(bytes: number) {
  return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB'
    : (bytes / 1048576).toFixed(1) + ' MiB'
}

export function CreateWorkspace(props: Theme & { workspace?: Workspace, created: (id: string) => void, cancel: () => void }) {
  const title = signal(''), busy = signal(false), error = signal('')
  async function create() {
    if (busy() || !title().trim()) return
    busy.set(true)
    error.set('')
    try {
      const reply = await read<{ task_id: string }>('data.createWorkspace', { title: title().trim() }, '创建工作区失败')
      props.created(reply.task_id)
    } catch (e) { error.set((e as Error).message); busy.set(false) }
  }
  return (
    <View role="group" accessibilityLabel="创建手动工作区" style={{ ...surface(props.colors), borderColor: props.colors.primary }}>
      <Label colors={props.colors} strong text="新建手动工作区" />
      <Label colors={props.colors} muted text={'不会调用模型或发送消息。'
        + (props.workspace?.files ? '可处理沙箱文件' : '文件沙箱未启用')
        + (props.workspace?.browser ? '，可操作浏览器。' : '，浏览器未启用。') + '结束时可保存归档说明。'} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <View style={{ flexBasis: 240, flexGrow: 1, minWidth: 0 }}>
          <Entry colors={props.colors} value={title()} label="工作区名称" placeholder="例如，整理项目周报"
            onChange={value => title.set(value)} onSubmit={create} />
        </View>
        <Action colors={props.colors} label="取消" onPress={props.cancel} disabled={busy()} />
        <Action colors={props.colors} label="创建工作区" primary onPress={create} disabled={busy() || !title().trim()} />
      </View>
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{error()}</Text></If>
    </View>
  )
}

export function FinishWorkspace(props: Theme & { id: string, revision: number, done: () => void }) {
  const show = signal(false), busy = signal(false), summary = signal(''), error = signal('')
  async function finish() {
    if (busy()) return
    busy.set(true)
    error.set('')
    try {
      await read('data.finishWorkspace', { id: props.id, revision: props.revision, summary: summary() }, '归档失败')
      props.done()
    } catch (e) { error.set((e as Error).message); busy.set(false) }
  }
  return (
    <View style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderColor: props.colors.border }}>
      <If when={!show()}>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <Action colors={props.colors} label="结束并归档" onPress={() => show.set(true)} />
        </View>
      </If>
      <If when={show()}>
        <Label colors={props.colors} strong text="确认结束工作区" />
        <Label colors={props.colors} muted text="结束后停止写入并关闭浏览器。归档仅引用已保存的成果，请先把需要的文件保存为成果。" />
        <Input accessibilityLabel="归档说明" value={summary()} multiline maxLength={1000} placeholder="简短记录处理结果（选填）"
          onChange={({ value }) => summary.set(value)} style={{ ...field(props.colors), paddingVertical: 8, height: 84,
            fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted }} />
        <If when={error()}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{error()}</Text></If>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Action colors={props.colors} label="继续处理" disabled={busy()} onPress={() => show.set(false)} />
          <Action colors={props.colors} label="确认归档" disabled={busy()} primary onPress={finish} />
        </View>
      </If>
    </View>
  )
}

export function FileWorkspace(props: Target & { editable: boolean }) {
  const directory = signal(''), offset = signal(0)
  const listing = signal<Listing>({ entries: [], total: 0, has_more: false })
  const selected = signal<Preview | null>(null), message = signal(''), error = signal(''), busy = signal(false)
  const mode = signal(''), name = signal(''), text = signal(''), artifact = signal('')
  const choices = computed(() => props.files.filter(f => f.id))
  let disposed = false
  cleanup(() => { disposed = true })
  const path = (file: string) => directory() ? directory() + '/' + file : file
  function file<T>(action: string, args: Record<string, unknown>) {
    return read<T>('data.workspaceFile', {
      id: props.id, revision: props.revision, action: 'file.' + action, arguments: args,
    }, '文件操作未完成，请刷新目录后核查')
  }
  async function run(body: () => Promise<void>) {
    if (disposed || busy()) return
    busy.set(true)
    message.set(''); error.set('')
    try { await body() }
    catch (e) { if (!disposed) error.set((e as Error).message) }
    finally { if (!disposed) busy.set(false) }
  }
  function edit(next: string) {
    mode.set(next); name.set(''); text.set(''); artifact.set(''); selected.set(null)
    error.set('')
  }
  function duplicate(preview: Preview) {
    if (preview.binary || preview.truncated || !props.editable) return
    const dot = preview.name.lastIndexOf('.')
    edit('write')
    name.set(dot > 0 ? preview.name.slice(0, dot) + ' (副本)' + preview.name.slice(dot) : preview.name + ' (副本)')
    text.set(preview.text || '')
    message.set('')
  }
  async function list(folder = directory(), start = offset()) {
    const result = await file<Listing>('list', { path: folder, offset: start })
    if (disposed) return
    directory.set(folder); offset.set(start); listing.set(result)
    edit('')
  }
  function show(item: Item) {
    run(async () => {
      if (item.directory) return list(path(item.name), 0)
      const result = await file<Preview>('read', { path: path(item.name) })
      if (!disposed) { edit(''); selected.set({ ...result, name: item.name }) }
    })
  }
  function save(item: Item) {
    run(async () => {
      const result = await file<{ reused: boolean }>('export', { path: path(item.name) })
      if (disposed) return
      message.set(item.name + (result.reused ? ' 已有相同成果' : ' 已保存为成果'))
      props.saved()
    })
  }
  function upload() {
    run(async () => {
      const result = await read<{ name: string, cancelled?: boolean }>('data.uploadWorkspaceFile',
        { id: props.id, revision: props.revision, directory: directory() }, '上传未完成，请检查文件名和大小')
      if (result.cancelled || disposed) return
      message.set('已上传 ' + result.name)
      await list(directory(), 0)
    })
  }
  function write() {
    run(async () => {
      const target = path(name().trim())
      if (mode() === 'import') await file('import', { path: target, artifact_id: artifact() })
      else await file('write', { path: target, text: text() })
      if (disposed) return
      message.set('已写入 ' + target)
      const folder = target.split('/').slice(0, -1).join('/')
      edit('')
      await list(folder, 0)
    })
  }
  run(() => list())
  return (
    <View role="group" accessibilityLabel="沙箱文件" style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Badge colors={props.colors} text={props.editable ? '可新建' : '只读'} color={props.colors.ok} />
        <Label colors={props.colors} muted text={'每个文件最多 8 MiB · 文本预览 16 KiB'} />
      </View>
      <If when={props.editable && !mode()}>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Action colors={props.colors} primary label="新建文本" disabled={busy()} onPress={() => edit('write')} />
          <Action colors={props.colors} label="上传文件" disabled={busy()} onPress={upload} />
          <Action colors={props.colors} label="导入成果" disabled={busy() || !choices().length} onPress={() => edit('import')} />
        </View>
      </If>
      <If when={mode()}>
        <View style={{ gap: 9, padding: 12, borderRadius: 9, backgroundColor: props.colors.surfaceSoft }}>
          <If when={mode() === 'import'}>
            <Label colors={props.colors} strong text="选择本任务已保存的成果" />
            <Scroll style={{ maxHeight: 144 }}>
              <Each of={choices()}>
                {f => (
                  <Button accessibilityLabel={'选择 ' + f().name} accessibilityState={{ pressed: artifact() === f().id }}
                    onPress={() => { artifact.set(f().id); name.set(f().name) }}
                    style={{ padding: 8, borderRadius: 7, backgroundColor: artifact() === f().id ? props.colors.primarySoft : props.colors.surface }}>
                    <Label colors={props.colors} text={f().name + ' · v' + f().revision + ' · ' + f().hash.slice(0, 8)} />
                  </Button>
                )}
              </Each>
            </Scroll>
          </If>
          <Entry colors={props.colors} label="相对文件名" value={name()} placeholder="例如，周报/摘要.md" onChange={v => name.set(v)} />
          <If when={mode() === 'write'}>
            <Input accessibilityLabel="文件正文" multiline value={text()} maxLength={16384} placeholder="输入 UTF-8 文本，最多 16 KiB"
              onChange={({ value }) => text.set(value)} style={{ ...field(props.colors), paddingVertical: 10, height: 132,
                fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted }} />
          </If>
          <Label colors={props.colors} muted text="自动创建子目录，同名文件不会被覆盖。" />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Action colors={props.colors} label="取消" disabled={busy()} onPress={() => edit('')} />
            <Action colors={props.colors} primary label={mode() === 'write' ? '写入文件' : '确认导入'}
              disabled={busy() || !name().trim() || (mode() === 'import' && !artifact())} onPress={write} />
          </View>
        </View>
      </If>
      <If when={error()}><Text role="alert" style={{ color: props.colors.danger, fontSize: 13 }}>{error()}</Text></If>
      <If when={busy() || message()}>
        <Text role="status" style={{ fontSize: 13, color: props.colors.primary }}>{busy() ? '正在处理…' : message()}</Text>
      </If>
      <If when={!mode()}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <If when={directory()}>
              <Action colors={props.colors} label="上一级" disabled={busy()} onPress={() => run(() => list(directory().split('/').slice(0, -1).join('/'), 0))} />
            </If>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: props.colors.text, numberOfLines: 2 }}>{'根目录' + (directory() ? ' / ' + directory() : '')}</Text>
            </View>
            <Action colors={props.colors} label="刷新目录" disabled={busy()} onPress={() => run(() => list())} />
          </View>
          <If when={!busy() && !error() && !listing().total}>
            <View style={{ padding: 18, alignItems: 'center', gap: 6, borderRadius: 9, backgroundColor: props.colors.surfaceSoft }}>
              <Label colors={props.colors} strong text="目录为空" />
              <If when={props.editable}><Label colors={props.colors} muted text="新建文本，或从本机上传一个文件。" /></If>
            </View>
          </If>
          <Scroll style={{ maxHeight: 345 }}>
            <Each of={listing().entries} key={entry => entry.name}>
              {item => (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', borderTopWidth: 1, borderColor: props.colors.border, paddingVertical: 8 }}>
                  <Button accessibilityLabel={(item().directory ? '进入 ' : '预览 ') + item().name} disabled={busy()} onPress={() => show(item())}
                    style={{ flex: 1, minWidth: 0, gap: 4, paddingVertical: 3 }}>
                    <Text style={{ color: props.colors.primary, fontWeight: '600', numberOfLines: 1, fontSize: 13 }}>{item().name}</Text>
                    <Label colors={props.colors} muted text={item().directory ? '目录' : size(item().size_bytes) + ' · 预览'} />
                  </Button>
                  <If when={!item().directory}>
                    <Action colors={props.colors} label="保存成果" disabled={busy() || !item().size_bytes || item().size_bytes > 8388608} onPress={() => save(item())} />
                  </If>
                  <If when={item().directory}><Label colors={props.colors} muted text="›" /></If>
                </View>
              )}
            </Each>
          </Scroll>
          <If when={offset() || listing().has_more}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Action colors={props.colors} label="上一批" disabled={busy() || !offset()} onPress={() => run(() => list(directory(), offset() - 50))} />
              <Label colors={props.colors} muted text={(offset() + 1) + '–' + (offset() + listing().entries.length) + ' / ' + listing().total} />
              <Action colors={props.colors} label="下一批" disabled={busy() || !listing().has_more} onPress={() => run(() => list(directory(), offset() + 50))} />
            </View>
          </If>
        </View>
      </If>
      <If when={selected()}>
        {preview => (
          <View role="group" accessibilityLabel="文件预览" style={{ gap: 8, padding: 12, backgroundColor: props.colors.surfaceSoft, borderRadius: 9 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}><Label colors={props.colors} strong text={preview().name} /></View>
              <If when={props.editable && !preview().binary && !preview().truncated}>
                <Action colors={props.colors} label="编辑副本" disabled={busy()} onPress={() => duplicate(preview())} />
              </If>
              <Action colors={props.colors} label="关闭预览" onPress={() => selected.set(null)} />
            </View>
            <Scroll style={{ maxHeight: 260 }}>
              <Text style={{ color: props.colors.text, fontSize: 13, lineHeight: 20 }}>{preview().binary
                ? '此文件无法作为 UTF-8 文本预览，可保存为成果后下载。' : preview().text || '空文件'}</Text>
            </Scroll>
            <If when={preview().truncated}><Label colors={props.colors} muted text="仅显示前 16 KiB" /></If>
          </View>
        )}
      </If>
    </View>
  )
}
