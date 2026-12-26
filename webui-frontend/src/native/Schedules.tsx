import { cleanup, computed, host, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Dialog, Link, NumberInput, Popover } from 'nsh/base'
import { nativeBridge, Panel, type PageProps } from './Panel'
import { Action, Field } from './ProfileFields'
import { read, surface, type Theme } from './DataControls'
import { palette } from './palette'

const Time = nativeComponent<{ value: string, label: string, type: string }, { change: { value: string } }>(
  'yuntuan.Calendar', { props: ['value', 'label', 'type'], events: ['change'] })
type Option = { name: string, title: string, input?: string, unavailable?: string }
type Run = { id: number, phase?: string, last: string, url: string, error?: string }
type Job = Run & {
  enabled: boolean, running?: boolean, title: string, next: string, time: string, goal: string,
  tools: string, max_calls: number, timeout_secs: number, triggered_at?: number, result?: string,
  tool_name: string, resource: string, last_status: string, last_run_at?: number, last_summary?: string
}
type Batch = { jobs: Job[], options: Option[], model: boolean, bash?: { state: string, message: string }, skipped?: boolean }
const phase: Record<string, string> = {
  queued: '已触发，排队中', executing: '执行中', waiting_input: '等待补充，请查看任务回放', waiting_children: '等待子任务',
  paused: '任务已暂停', finished: '执行完成', failed: '执行失败', cancelled: '已取消',
  accessible: '执行成功', check_failed: '执行失败', checking: '等待恢复',
}
const bash: Record<string, string> = { disabled: '未启用', unavailable: '环境不可用', restricted: '权限受限', ready: '已注册' }
const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, flexWrap: 'wrap' as const }
const valid = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
const active = (job: Job) => job.running || ['queued', 'executing', 'waiting_input', 'waiting_children', 'paused'].includes(job.phase || '')
const state = (run: Run) => phase[run.phase || ''] || (run.error ? '未能启动' : '等待执行')

function Jump(props: Theme & { url: string, label: string }) {
  return (
    <Link href={props.url} accessibilityLabel={props.label} openWith="app" onOpen={() => host.post('app.navigate', { url: props.url })}>
      <Text style={{ fontSize: 13, color: props.colors.primary }}>{props.label}</Text>
    </Link>
  )
}
function Tools(props: Theme & { agent: boolean, items: Option[], chosen: string[], change: (value: string[]) => void, disabled: boolean }) {
  const open = signal(false), search = signal('')
  const label = computed(() => props.agent ? '允许使用的工具' : '执行工具')
  const options = computed(() => props.items.filter(item => (item.title + item.name).toLowerCase().includes(search().trim().toLowerCase())))
  const names = computed(() => props.chosen.map(name => props.items.find(o => o.name === name)?.title || name).join('、'))
  function close() { open.set(false); search.set('') }
  function choose(item: Option) {
    if (item.unavailable || props.disabled) return
    props.change(!props.agent ? [item.name] : props.chosen.includes(item.name)
      ? props.chosen.filter(key => key !== item.name) : [...props.chosen, item.name])
    close()
  }
  return (
    <Popover open={open()} onOpenChange={event => { if (!event.open) close(); else if (!props.disabled) open.set(true) }}
      placement="bottom" align="start" popupStyle={{ ...surface(props.colors), width: Math.min(windowSize().width - 40, 330) }}
      trigger={
        <View role="combobox" accessibilityLabel={label()} accessibilityState={{ expanded: open(), disabled: props.disabled }}
          style={{ borderRadius: 8, borderWidth: 1, borderColor: props.colors.border, padding: 10 }}>
          <Text style={{ fontSize: 14, color: props.colors.secondary }}>{(names() || (props.agent ? '选择本任务可以调用的工具' : '选择只读工具')) + '  ⌄'}</Text>
        </View>
      }>
      <Field name="搜索工具" placeholder="搜索工具" colors={props.colors} value={search()} onChange={v => search.set(v)} disabled={false} />
      <Scroll style={{ maxHeight: windowSize().height * .4 }}>
        <Each of={options()} key={item => item.name}>
          {item => (
            <View role="option" accessibilityLabel={item().title} onPress={() => choose(item())}
              accessibilityState={{ selected: props.chosen.includes(item().name), disabled: !!item().unavailable }}
              style={{ paddingVertical: 10, backgroundColor: props.chosen.includes(item().name) ? props.colors.primarySoft : props.colors.surface }}>
              <Text style={{ fontSize: 14, color: item().unavailable ? props.colors.muted : props.colors.text }}>
                {item().title + (item().unavailable ? '（' + item().unavailable + '）' : '')}
              </Text>
            </View>
          )}
        </Each>
      </Scroll>
    </Popover>
  )
}

function Limit(props: Theme & { label: string, min: number, max: number, value: number, change: (n: number) => void }) {
  return (
    <View style={{ flex: 1, minWidth: 126, gap: 6 }}>
      <Text style={{ fontSize: 13, color: props.colors.secondary }}>{props.label}</Text>
      <NumberInput value={props.value} accessibilityLabel={props.label} min={props.min} max={props.max} step={1}
        onChange={({ value }) => props.change(value ?? props.max)}
        style={{ flexDirection: 'row', alignItems: 'center', borderColor: props.colors.border, borderWidth: 1, borderRadius: 8 }}
        inputStyle={{ flex: 1, minWidth: 0, fontSize: 14, height: 34, color: props.colors.text, textAlign: 'center' }}
        incrementButtonStyle={{ width: 32, alignItems: 'center' }} decrementButtonStyle={{ width: 32, alignItems: 'center' }}
        decrementButton={<Text style={{ fontSize: 16, color: props.colors.primary }}>−</Text>}
        incrementButton={<Text style={{ fontSize: 16, color: props.colors.primary }}>+</Text>} />
    </View>
  )
}

export function Schedules(props: PageProps) {
  const agent = signal(true), loading = signal(false), busy = signal(false), checking = signal(false)
  const colors = computed(() => palette(props.dark, props.preset))
  const wide = computed(() => windowSize().width > 1100)
  const body = computed(() => ({ fontSize: 13, lineHeight: 20, color: colors().secondary }))
  const title = computed(() => ({ fontSize: 16, fontWeight: '600' as const, color: colors().text }))
  const box = computed(() => ({ width: 150, height: 35, borderColor: colors().border, backgroundColor: colors().surface,
    borderWidth: 1, paddingHorizontal: 8, borderRadius: 8 }))
  const data = signal<Batch>({ jobs: [], options: [], model: false })
  const page = signal(1)
  const jobs = computed(() => agent() ? data().jobs : data().jobs.slice((page() - 1) * 10, page() * 10))
  const error = signal(''), notice = signal(''), probe = signal('')
  const history = signal<{ id: number, runs: Run[] } | null>(null)
  const details = signal<number[]>([])
  const deleting = signal<Job | null>(null), editing = signal(0), time = signal('')
  const name = signal(''), goal = signal(''), daily = signal('09:00'), chosen = signal<string[]>([])
  const toolName = signal(''), toolInput = signal(''), toolTime = signal('09:00'), fixed = signal<string[]>([])
  const limit = signal(10), timeout = signal(900)
  const tool = computed(() => data().options.find(item => item.name === fixed()[0]))
  const inputLabel = computed(() => tool()?.input === 'url' ? '夸克分享链接' : '搜索关键词')
  const enabled = computed(() => !busy() && (agent()
    ? data().model && !!name().trim() && !!goal().trim() && !!chosen().length && valid(daily()) &&
      chosen().every(key => data().options.some(item => item.name === key && !item.unavailable))
    : !!tool() && !tool()?.unavailable && valid(toolTime()) && (!tool()?.input || !!toolInput().trim())))
  let generation = 0, stopped = false
  async function load(poll = false) {
    const id = ++generation
    if (!poll) loading.set(true)
    try {
      const result = await read<Batch>('schedules.list', { agent: agent(), poll }, '无法读取定时任务')
      if (id !== generation || result.skipped) return
      data.set(result)
      page.set(Math.min(page(), Math.max(1, Math.ceil(result.jobs.length / 10))))
      if (!poll) error.set('')
    } catch (e) {
      if (id === generation) error.set((e as Error).message)
    } finally { if (id === generation) loading.set(false) }
  }
  function switchMode(next: boolean) {
    if (busy() || agent() === next) return
    agent.set(next)
    data.set({ jobs: [], options: [], model: false })
    error.set(''); notice.set(''); editing.set(0); history.set(null); details.set([]); page.set(1)
    load()
  }
  async function check() {
    checking.set(true)
    try {
      const response = await read<{ message: string }>('schedules.probe', {}, '环境检查失败')
      if (!stopped) probe.set(response.message)
    } catch (e) { if (!stopped) error.set((e as Error).message) }
    finally { checking.set(false) }
  }
  async function change(action: string, job?: Job) {
    if (busy() || (!job && !enabled())) return
    const creating = !job
    const payload = job ? { id: job.id, action, enabled: !job.enabled, time: time() } : agent() ?
      { title: name(), daily_time: daily(), goal: goal(), allowed_tools: chosen(), max_calls: limit(), timeout_secs: timeout() } :
      { title: toolName(), daily_time: toolTime(), tool_name: fixed()[0], input: tool()?.input ? toolInput().trim() : '' }
    busy.set(true)
    deleting.set(null)
    error.set('')
    notice.set('')
    try {
      const response = await read<{ message?: string }>(creating ? 'schedules.create' : 'schedules.update', { ...payload, agent: agent() }, '操作失败')
      if (stopped) return
      if (creating) {
        if (agent()) { name.set(''); goal.set('') }
        else { toolName.set(''); fixed.set([]); toolInput.set(''); page.set(1) }
      }
      editing.set(0)
      notice.set(response.message || '')
      await load()
    } catch (e) {
      if (!stopped) { error.set((e as Error).message); await load(true) }
    } finally { busy.set(false) }
  }
  async function inspect(job: Job) {
    try {
      const result = await read<{ runs: Run[] }>('schedules.history', { agent: true, id: job.id }, '执行记录读取失败')
      if (!stopped && agent()) history.set({ id: job.id, runs: result.runs })
    } catch (e) { if (!stopped) error.set((e as Error).message) }
  }
  const poll = setInterval(() => { if (!loading() && !busy()) load(true) }, 10000)
  cleanup(() => { stopped = true; generation++; clearInterval(poll) })
  load()
  return (
    <Panel page={props} bridge={nativeBridge} title="定时任务" subtitle="北京时间" alert={error()} notice={notice()}
      actions={[{ label: '刷新', disabled: loading() || busy(), onPress: () => load() }]}
      tabLabel="任务类别" tabs={[
        { label: '云团任务', selected: agent(), disabled: busy(), onPress: () => switchMode(true) },
        { label: '固定工具', selected: !agent(), disabled: busy(), onPress: () => switchMode(false) },
      ]}>
      <If when={agent()}>
        <View style={surface(colors())}>
          <Text role="header" accessibilityLevel={2} style={title()}>执行能力</Text>
          <View style={row}>
            <Text style={body()}>Agent 模型</Text>
            <Text style={body()}>{data().model ? '已配置执行模型，实际调用结果以执行记录为准' : '尚未配置，请前往模型服务设置 Agent 执行模型'}</Text>
          </View>
          <View style={row}>
            <Text style={body()}>Bash 沙箱</Text>
            <Text style={body()}>{data().bash?.message || '正在查询执行环境'}</Text>
            <Text style={body()}>{bash[data().bash?.state || ''] || '查询中'}</Text>
          </View>
          <View style={row}>
            <Jump colors={colors()} url="/params" label="沙箱设置" />
            <Jump colors={colors()} url="/models" label="模型服务" />
            <Action colors={colors()} label="检查 Bash 环境" disabled={checking()} onPress={check} />
          </View>
          <If when={probe()}><Text role="status" style={body()}>{probe()}</Text></If>
        </View>
      </If>
      <View style={{ flexDirection: wide() ? 'row' : 'column', alignItems: 'flex-start', gap: 16 }}>
        <View style={{ ...surface(colors()), width: wide() ? '40%' : '100%' }}>
          <Text role="header" accessibilityLevel={2} style={title()}>{agent() ? '新建云团任务' : '新建定时任务'}</Text>
          <If when={agent()}>
            <Text style={body()}>任务名称</Text>
            <Field colors={colors()} name="云团任务名称" disabled={busy()} value={name()} onChange={v => name.set(v)} placeholder="例如：每日资料检查" />
            <Text style={body()}>任务要求</Text>
            <Field colors={colors()} name="任务要求" disabled={busy()} value={goal()} rows={4} maximumRows={12}
              onChange={v => goal.set(v)} placeholder="说明目标、需要处理的资料和希望得到的结果" />
          </If>
          <Text style={body()}>{agent() ? '允许使用的工具' : '执行工具'}</Text>
          <Tools colors={colors()} agent={agent()} items={data().options} chosen={agent() ? chosen() : fixed()} disabled={busy()}
            change={items => { if (agent()) chosen.set(items); else { fixed.set(items); toolInput.set('') } }} />
          <If when={!agent()}>
            <If when={data().options.length && !data().options.some(item => !item.unavailable)}>
              <Text style={body()}>在插件页启用工具，并检查是否允许定时任务会话。</Text>
            </If>
            <If when={tool()?.input}>
              <Text style={body()}>{inputLabel()}</Text>
              <Field colors={colors()} name={inputLabel()} disabled={busy()} value={toolInput()} onChange={v => toolInput.set(v)} placeholder={inputLabel()} />
            </If>
            <Text style={body()}>任务名称（可选）</Text>
            <Field colors={colors()} name="任务名称" disabled={busy()} value={toolName()} onChange={v => toolName.set(v)} placeholder="任务名称" />
          </If>
          <If when={agent()}><Text style={body()}>只展示只读工具与沙箱工作区工具。工具还需允许定时任务会话，任务不会获得未选工具的权限。</Text></If>
          <Text style={body()}>每日执行时间</Text>
          <Time type="time" label={agent() ? '云团每日执行时间' : '每日执行时间'} value={agent() ? daily() : toolTime()} style={box()}
            onChange={event => { if (agent()) daily.set(event.value); else toolTime.set(event.value) }} />
          <If when={agent()}>
            <View style={row}>
              <Limit colors={colors()} label="最多执行轮数" value={limit()} min={1} max={10} change={v => limit.set(v)} />
              <Limit colors={colors()} label="任务时限（秒）" value={timeout()} min={30} max={900} change={v => timeout.set(v)} />
            </View>
            <Text style={body()}>到点后进入任务队列，浏览器关闭不影响执行。结果保存在后台，本版不自动推送 QQ。暂停计划不会取消已经启动的任务。</Text>
          </If>
          <Action label={agent() ? '创建云团任务' : '创建定时任务'} primary disabled={!enabled()} colors={colors()} onPress={() => change('create')} />
        </View>
        <View style={{ ...surface(colors()), width: wide() ? '58%' : '100%' }}>
          <View style={{ ...row, justifyContent: 'space-between' }}>
            <Text role="header" accessibilityLevel={2} style={title()}>{agent() ? '云团任务计划' : '已登记任务 ' + data().jobs.length + ' 个'}</Text>
            <If when={agent()}><Action label="刷新计划" disabled={busy() || loading()} onPress={() => load()} colors={colors()} /></If>
          </View>
          <If when={!jobs().length && !loading() && !error()}>
            <Text style={body()}>{agent() ? '暂无云团任务' : '暂无定时任务'}</Text>
          </If>
          <Each of={jobs()} key={job => job.id}>
            {job => (
              <View role="group" accessibilityLabel={(agent() ? '云团计划 ' : '固定计划 ') + job().id}
                style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors().border, gap: 10 }}>
                <View style={{ ...row, justifyContent: 'space-between' }}>
                  <Text style={title()}>{job().title}</Text>
                  <Text style={body()}>{job().running ? '执行中' : job().enabled ? '已启用' : '已暂停'}</Text>
                </View>
                <If when={agent()}>
                  <Text style={body()}>{job().goal}</Text>
                  <Text style={body()}>{job().tools}</Text>
                </If>
                <If when={!agent()}>
                  <Text style={body()}>{data().options.find(o => o.name === job().tool_name)?.title || job().tool_name}</Text>
                  <If when={job().resource}><Text style={body()}>{job().resource}</Text></If>
                </If>
                <Text style={body()}>{'每日 ' + job().time + (agent() ? ' · ' + job().max_calls + ' 轮 · ' + job().timeout_secs + ' 秒' : '') +
                  (job().enabled ? ' · 下次 ' + job().next : '')}</Text>
                <If when={job().triggered_at || job().last_run_at}>
                  <Text style={body()}>{'最近一次 ' + job().last + ' · ' + (agent() ? state(job()) : phase[job().last_status] || '等待执行')}</Text>
                  <If when={job().error}><Text style={{ ...body(), color: colors().danger }}>{job().error}</Text></If>
                  <If when={job().result}><Text style={body()}>{job().result}</Text></If>
                  <If when={job().url}><Jump colors={colors()} label="查看完整执行过程" url={job().url} /></If>
                </If>
                <If when={job().last_summary}>
                  <Action label="查看最近结果" colors={colors()} onPress={() => details.set(details().includes(job().id)
                    ? details().filter(id => id !== job().id) : [...details(), job().id])} />
                  <If when={details().includes(job().id)}><Text style={body()}>{job().last_summary}</Text></If>
                </If>
                <If when={editing() === job().id}>
                  <View style={row}>
                    <Time type="time" label={agent() ? '云团新的执行时间' : '新的每日执行时间'}
                      value={time()} style={box()} onChange={event => time.set(event.value)} />
                    <Action label="保存时间" colors={colors()} disabled={busy() || !valid(time())} onPress={() => change('time', job())} />
                    <Action label="取消" colors={colors()} onPress={() => editing.set(0)} />
                  </View>
                </If>
                <If when={editing() !== job().id}>
                  <View style={row}>
                    <Action label="立即执行" colors={colors()} disabled={busy() || !!active(job()) || !job().enabled} onPress={() => change('run', job())} />
                    <Action label="更改时间" colors={colors()} disabled={busy() || job().running}
                      onPress={() => { time.set(job().time); editing.set(job().id) }} />
                    <Action label={(job().enabled ? '暂停' : '启用') + (agent() ? '计划' : '')} colors={colors()}
                      disabled={busy()} onPress={() => change('enable', job())} />
                    <If when={agent()}><Action label="执行记录" colors={colors()} onPress={() => inspect(job())} /></If>
                    <Action label={agent() ? '删除计划' : '删除'} colors={colors()} disabled={busy() || job().running}
                      onPress={() => deleting.set(job())} />
                  </View>
                </If>
                <If when={history()?.id === job().id}>
                  <View role="region" accessibilityLabel="执行记录" style={{ gap: 8 }}>
                    <If when={!history()?.runs.length}><Text style={body()}>暂无执行记录</Text></If>
                    <Each of={history()?.runs || []} key={item => item.id}>
                      {item => (
                        <View style={{ gap: 6 }}>
                          <Text style={body()}>{item().last + ' · ' + state(item())}</Text>
                          <If when={item().error}><Text style={{ ...body(), color: colors().danger }}>{item().error}</Text></If>
                          <If when={item().url}><Jump colors={colors()} label="查看任务" url={item().url} /></If>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              </View>
            )}
          </Each>
          <If when={!agent() && data().jobs.length > 10}>
            <View style={row}>
              <Action label="上一页" colors={colors()} disabled={page() <= 1} onPress={() => page.set(page() - 1)} />
              <Text style={body()}>{page() + ' / ' + Math.ceil(data().jobs.length / 10)}</Text>
              <Action label="下一页" colors={colors()} disabled={page() * 10 >= data().jobs.length} onPress={() => page.set(page() + 1)} />
            </View>
          </If>
        </View>
      </View>
      <Dialog open={!!deleting()} accessibilityLabel="操作确认" onOpenChange={event => { if (!event.open) deleting.set(null) }}
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.34)' }} style={{ ...surface(colors()), width: Math.min(380, windowSize().width - 24) }}>
        <Text style={body()}>{agent() ? '删除计划后保留已创建任务，正在执行的任务需在任务回放中取消。' : '删除定时任务「' + deleting()?.title + '」？'}</Text>
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Action colors={colors()} label="取消" onPress={() => deleting.set(null)} />
          <Action colors={colors()} label={agent() ? '确认' : '删除任务'} primary onPress={() => { const item = deleting(); if (item) change('delete', item) }} />
        </View>
      </Dialog>
    </Panel>
  )
}
