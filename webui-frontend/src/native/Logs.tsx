import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Input } from 'nsh/base'
import { nativeBridge, Panel, type PageProps } from './Panel'
import { Action, Metrics, request } from './OpsControls'
import { ReplayFilter } from './DataControls'
import { palette } from './palette'

type Entry = { id: number, level: string, target: string, message: string, file?: string, line?: number, fields?: Record<string, unknown> }
type Row = { entry: Entry, day: string, time: string, full: string }
type Storage = { dropped_writes?: number, disk_errors?: number, capacity?: number, minimum_level?: string, persisting?: boolean }
type Batch = { entries: Row[], storage: Storage, targets: string[], latest: number, more: boolean, gap: boolean, skipped?: boolean }
type Runtime = {
  pid: string, cpu?: number, memory?: number, uptime?: number, restarts?: number, bash: boolean,
  components: { name: string, state: string, restarts: number, changed: string, reason?: string }[],
  platforms: { id: string, state: string }[],
  children: { name: string, pid: number, memory_bytes: number, run_time_secs: number }[]
}
const Calendar = nativeComponent<{ value: string, label: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value', 'label'], events: ['change'] })
const inline = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10, alignItems: 'center' as const }
const levels = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'].map(value => ({ value, title: value }))
const states: Record<string, string> = {
  starting: '启动中', running: '运行中', backoff: '等待重启', stopped: '已停止', failed: '启动失败',
  online: '已连接', offline: '等待连接', disabled: '未启用', error: '配置异常',
}
const components: Record<string, string> = { tracer: '事件记录', pipeline: '对话管线', task_runner: '任务执行器', scheduled_tools: '定时调度', steal_listener: '表情采集', meme_review: '图库审核' }
const reasons: Record<string, string> = { cancelled: '组件已取消', restart_limit: '重启次数达到上限，请检查错误日志', component_exited: '组件退出，正在退避重启' }
function duration(seconds?: number) {
  if (seconds == null) return '—'
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60)
  return hours ? hours + 'h ' + minutes + 'm' : minutes + 'm ' + Math.floor(seconds % 60) + 's'
}
const bytes = (value?: number) => value == null ? '—' : (value / 1048576).toFixed(1) + ' MB'
let nextSession = 0

export function Logs(props: PageProps) {
  const session = ++nextSession
  const colors = computed(() => palette(props.dark, props.preset))
  const wide = computed(() => windowSize().width >= 1100)
  const card = computed(() => ({ gap: 12, borderRadius: 12, padding: 14, backgroundColor: colors().surface }))
  const text = computed(() => ({ color: colors().text, fontSize: 14, lineHeight: 21 }))
  const note = computed(() => ({ color: colors().secondary, fontSize: 12, lineHeight: 18 }))
  const title = computed(() => ({ color: colors().text, fontSize: 16, fontWeight: '600' as const }))
  const process = signal(false), paused = signal(false), loading = signal(false)
  const date = signal(''), level = signal(''), target = signal(''), search = signal('')
  const gap = signal(false), more = signal(false), copied = signal(false)
  const warning = signal(''), error = signal('')
  const runtime = signal<Runtime | null>(null), storage = signal<Storage>({})
  const targets = signal<{ value: string, title: string }[]>([])
  const logs = signal<Row[]>([]), selected = signal<Row | null>(null)
  const fields = computed(() => Object.entries(selected()?.entry.fields || {}).map(([name, value]) =>
    ({ name, value: typeof value === 'string' ? value : JSON.stringify(value, null, 2) })))
  const live = computed(() => !process() && !paused() && !date())
  let active = {}, statusPending = false, disposed = false, generation = 0, cursor = 0

  async function status() {
    if (statusPending) return
    statusPending = true
    try {
      const next = await request<Runtime>('ops.logs.status')
      if (!disposed) { runtime.set(next); warning.set('') }
    } catch {
      if (!disposed) warning.set('无法获取运行状态')
    } finally { statusPending = false }
  }
  function select(item: Row | null) { selected.set(item); copied.set(false) }
  async function read(mode: 'reset' | 'older' | 'live' = 'reset') {
    if (mode !== 'reset' && loading()) return
    const id = ++generation
    if (mode === 'reset') {
      active = { search: search().trim(), level: level(), target: target(), date: date() }
      cursor = 0
      gap.set(false)
      more.set(false)
      logs.set([])
      select(null)
    }
    loading.set(true)
    try {
      const next = await request<Batch>('ops.logs.read', {
        ...active, session, live: mode === 'live', after: mode === 'live' ? cursor : 0,
        before: mode === 'older' ? logs()[logs().length - 1]?.entry.id : 0,
      })
      if (id !== generation || disposed || next.skipped) return
      if (mode === 'reset' || (mode === 'live' && !cursor)) {
        logs.set(next.entries)
        select(next.entries[0] || null)
        more.set(next.more)
        cursor = next.latest
      } else {
        if (next.entries.length) {
          const merged = new Map([...logs(), ...next.entries].map(item => [item.entry.id, item]))
          logs.set([...merged.values()].sort((a, b) => b.entry.id - a.entry.id).slice(0, 2000))
        }
        if (mode === 'older') more.set(next.more)
        else cursor = next.entries.length ? Math.max(...next.entries.map(item => item.entry.id)) : next.latest || cursor
      }
      gap.set(gap() || next.gap)
      storage.set(next.storage)
      targets.set(next.targets.map(value => ({ value, title: value })))
      error.set('')
    } catch (e) {
      if (id === generation && !disposed) error.set((e as Error).message)
    } finally { if (id === generation && !disposed) loading.set(false) }
  }
  function refresh() { read(); status() }
  async function copy() {
    const item = selected()
    if (!item) return
    try {
      await request('ops.logs.copy', { entry: item.entry })
      if (selected() === item) copied.set(true)
    } catch { error.set('复制失败，请手动选择内容') }
  }
  refresh()
  const tick = setInterval(() => { if (live()) read('live') }, 2000)
  const poll = setInterval(status, 10000)
  cleanup(() => {
    disposed = true
    clearInterval(tick)
    clearInterval(poll)
    host.post('ops.logs.cancel', { session })
  })
  return (
    <Panel page={props} bridge={nativeBridge} title="运行控制台" subtitle="日志与运行状态"
      notice={process() ? '每 10 秒更新' : date() ? '历史记录' : paused() ? '已暂停更新' : '每 2 秒更新'}
      tone={live() || process() ? 'ok' : 'muted'} warning={warning()} alert={error()}
      actions={[{ label: '刷新', disabled: loading(), onPress: refresh }]}
      tabLabel="控制台视图" tabs={[
        { label: '运行日志', selected: !process(), onPress: () => process.set(false) },
        { label: '进程与组件', selected: process(), onPress: () => process.set(true) },
      ]}>
      <Metrics page={props} label="主进程状态" cards={[
        { label: '主进程', value: (runtime()?.pid || '—') + ' PID' },
        { label: '运行时长', value: duration(runtime()?.uptime) },
        { label: 'CPU 占用', value: runtime()?.cpu == null ? '—' : runtime()?.cpu?.toFixed(1) + '%' },
        { label: '内存占用', value: bytes(runtime()?.memory) },
      ]} />
      <If when={!process()}>
        <View role="group" accessibilityLabel="日志筛选" style={{ ...card(), ...inline }}>
          <ReplayFilter label="日志级别" colors={colors()} disabled={false} options={levels} value={level()} clearable
            onChange={v => { level.set(v); read() }} />
          <ReplayFilter label="日志模块" colors={colors()} disabled={false} options={targets()} value={target()} clearable
            onChange={v => { target.set(v); read() }} />
          <Input accessibilityLabel="搜索日志" value={search()} placeholder="搜索日志内容或上下文" onSubmit={() => read()}
            onChange={({ value }) => search.set(value)} style={{ flex: 1, minWidth: 180, height: 34, borderWidth: 1,
              borderColor: colors().border, borderRadius: 8, paddingHorizontal: 8, fontSize: 14, color: colors().text }} />
          <Text style={note()}>日期</Text>
          <Calendar label="日志日期" value={date()} onChange={event => { date.set(event.value); read() }}
            style={{ width: 145, height: 34, borderWidth: 1, borderColor: colors().border, paddingHorizontal: 6, borderRadius: 8, backgroundColor: colors().surface }} />
          <Action label="筛选" colors={colors()} primary onPress={() => read()} />
          <If when={date() || search() || level() || target()}>
            <Action label="重置" colors={colors()} onPress={() => { date.set(''); search.set(''); level.set(''); target.set(''); read() }} />
          </If>
        </View>
        <If when={gap() || storage().dropped_writes || storage().disk_errors}>
          <Text role="status" style={{ ...text(), color: colors().danger }}>
            {(gap() ? '更新期间部分记录已移出缓存，请检查磁盘日志。' : '') +
              (storage().dropped_writes ? storage().dropped_writes + ' 条日志未能进入写盘队列。' : '') +
              (storage().disk_errors ? '日志写盘失败 ' + storage().disk_errors + ' 次。' : '')}
          </Text>
        </If>
        <View style={{ flexDirection: wide() ? 'row' : 'column', gap: 16 }}>
          <View role="region" accessibilityLabel="运行日志列表" style={{ ...card(), width: wide() ? '60%' : '100%' }}>
            <View style={{ ...inline, justifyContent: 'space-between' }}>
              <Text style={title()}>{'日志记录  ' + logs().length}</Text>
              <Action colors={colors()} label={paused() ? '恢复更新' : '暂停更新'} onPress={() => paused.set(!paused())} />
            </View>
            <If when={wide()}>
              <View style={inline}>
                <Text style={{ ...note(), width: 75 }}>时间</Text>
                <Text style={{ ...note(), width: 52 }}>级别</Text>
                <Text style={{ ...note(), width: 130 }}>模块</Text>
                <Text style={note()}>日志内容</Text>
              </View>
            </If>
            <Scroll style={{ maxHeight: Math.max(320, windowSize().height * .55) }}>
              <Each of={logs()} key={item => item.entry.id}>
                {item => (
                  <View role="button" accessibilityLabel={'日志记录 ' + item().entry.id}
                    accessibilityState={{ pressed: selected()?.entry.id === item().entry.id }} onPress={() => select(item())}
                    style={{ ...inline, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors().border,
                      backgroundColor: selected()?.entry.id === item().entry.id ? colors().primarySoft : colors().surface }}>
                    <Text style={{ ...note(), width: wide() ? 75 : 115 }}>{item().day + ' ' + item().time}</Text>
                    <Text style={{ ...note(), width: 52, color: item().entry.level === 'ERROR' ? colors().danger :
                      item().entry.level === 'WARN' ? '#d97706' : colors().primary }}>{item().entry.level}</Text>
                    <Text style={{ ...note(), width: 130, numberOfLines: 2 }}>{item().entry.target.split('::').slice(-2).join(' / ')}</Text>
                    <Text style={{ ...text(), flexGrow: 1, flexBasis: wide() ? 148 : '100%', numberOfLines: 3 }}>{item().entry.message}</Text>
                  </View>
                )}
              </Each>
              <If when={!logs().length}><Text style={note()}>{loading() ? '正在读取日志' : '暂无匹配日志'}</Text></If>
            </Scroll>
            <View style={{ ...inline, justifyContent: 'space-between' }}>
              <Text style={note()}>{'采集 ' + (storage().minimum_level || '—') + (storage().persisting ? ' · 已开启落盘' : ' · 内存缓存')}</Text>
              <If when={more()} else={<Text style={note()}>{'最近 ' + (storage().capacity ?? '—') + ' 条缓存'}</Text>}>
                <Action label="加载更早记录" colors={colors()} disabled={loading()} onPress={() => read('older')} />
              </If>
            </View>
          </View>
          <View role="region" accessibilityLabel="日志详情" style={{ ...card(), width: wide() ? '38%' : '100%' }}>
            <If when={selected()} else={<Text style={note()}>选择一条日志，查看来源、异常信息和关联上下文</Text>}>
              {item => (
                <View style={{ gap: 10 }}>
                  <View style={{ ...inline, justifyContent: 'space-between' }}>
                    <Text style={title()}>{item().entry.level === 'ERROR' ? '错误详情' : '日志详情'}</Text>
                    <Action label={copied() ? '已复制' : '复制记录'} colors={colors()} onPress={copy} />
                  </View>
                  <Text style={note()}>{item().entry.level + ' · ' + item().full}</Text>
                  <Text role="header" accessibilityLevel={2} style={title()}>{item().entry.message}</Text>
                  <Text style={note()}>来源模块</Text>
                  <Text style={text()}>{item().entry.target}</Text>
                  <If when={item().entry.file}>
                    <Text style={note()}>发生位置</Text>
                    <Text style={text()}>{item().entry.file + (item().entry.line ? ':' + item().entry.line : '')}</Text>
                  </If>
                  <If when={fields().length}><Text style={title()}>上下文与异常</Text></If>
                  <Each of={fields()} key={field => field.name}>
                    {field => (
                      <View style={{ gap: 5 }}>
                        <Text style={note()}>{field().name}</Text>
                        <Text style={{ ...text(), backgroundColor: colors().surfaceSoft, padding: 10, borderRadius: 8 }}>{field().value}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </If>
          </View>
        </View>
      </If>
      <If when={process()}>
        <View style={card()}>
          <Text style={title()}>后台组件</Text>
          <Text style={note()}>{'累计重启 ' + (runtime()?.restarts ?? '—') + ' 次'}</Text>
          <View style={inline}>
            <Each of={runtime()?.components || []} key={item => item.name}>
              {item => (
                <View style={{ minWidth: 200, flexGrow: 1, gap: 6, padding: 12, borderRadius: 9, backgroundColor: colors().surfaceSoft }}>
                  <Text style={text()}>{states[item().state] || item().state}</Text>
                  <Text style={title()}>{components[item().name] || item().name}</Text>
                  <Text style={note()}>{item().name + ' · 重启 ' + item().restarts + ' 次 · ' + item().changed}</Text>
                  <If when={item().reason}>{reason => <Text style={note()}>{reasons[reason()] || '状态需要核实'}</Text>}</If>
                </View>
              )}
            </Each>
          </View>
          <If when={runtime() && !runtime()?.components.length}><Text style={note()}>暂无受监督组件记录</Text></If>
          <Text style={title()}>平台与执行环境</Text>
          <Each of={runtime()?.platforms || []} key={platform => platform.id}>
            {platform => (
              <View style={inline}>
                <Text style={text()}>{platform().id === 'onebot' ? 'OneBot / NapCat' : platform().id === 'qq_official' ? 'QQ 官方机器人' : platform().id}</Text>
                <Text style={note()}>{states[platform().state] || platform().state}</Text>
              </View>
            )}
          </Each>
          <Text style={text()}>{'Bash 沙箱 · ' + (runtime()?.bash ? '已注册' : '未启用')}</Text>
        </View>
        <View role="region" accessibilityLabel="主进程的子进程" style={card()}>
          <Text style={title()}>主进程的子进程</Text>
          <Text style={note()}>进程 · PID · 内存 · 运行时间</Text>
          <Each of={runtime()?.children || []} key={child => child.pid}>
            {child => <Text style={text()}>{[child().name, child().pid, bytes(child().memory_bytes), duration(child().run_time_secs)].join(' · ')}</Text>}
          </Each>
          <If when={runtime() && !runtime()?.children.length}><Text style={note()}>当前没有可查询的子进程</Text></If>
        </View>
      </If>
    </Panel>
  )
}
