import { nextTick, ref, screen, uniqueId, useContext, watch } from '../screen'
import { classes, FieldLabel, FormDisabled } from './shared'
import { Floating } from './floating'

export const NSelect = screen(function NSelect(props) {
  const opened = ref(false)
  const filter = ref('')
  const cursor = ref(0)
  const dropdown = uniqueId()
  let anchor, search
  function setOpen(value) {
    opened.value = value
    if (value) nextTick(() => search?.focus())
  }
  function setQuery(value) { filter.value = value }
  function setActive(value) { cursor.value = value }
  watch([opened, cursor, filter], () => nextTick(() => {
    if (opened.value) document.getElementById(dropdown + '-' + cursor.value)?.scrollIntoView({ block: 'nearest' })
  }))
  return () => {
    const open = opened.value, query = filter.value, active = cursor.value
    const { value, onUpdateValue, options = [], multiple, filterable, tag, clearable, loading, size } = props
    const formDisabled = useContext(FormDisabled)
    const labelledBy = useContext(FieldLabel)
    const disabled = formDisabled || props.disabled || loading
    const selected = multiple ? value || [] : value == null || value === '' ? [] : [value]
    const label = v => options.find(o => o.value === v)?.label ?? String(v)
    const term = query.trim().toLowerCase()
    const choices = term ? options.filter(o => String(o.label).toLowerCase().includes(term)) : options
    if (tag && term && !choices.some(o => o.value === query.trim())) {
      choices.unshift({ value: query.trim(), label: query.trim() })
    }
    function close() {
      setOpen(false)
      setQuery('')
    }
    function expand() {
      if (disabled) return
      setActive(Math.max(options.findIndex(o => selected.includes(o.value)), 0))
      setOpen(true)
    }
    function choose(option) {
      if (!option || disabled || option.disabled) return
      const item = option.value
      const next = selected.includes(item) ? selected.filter(v => v !== item) : [...selected, item]
      onUpdateValue?.(multiple ? next : item)
      close()
      anchor?.focus()
    }
    function keyDown(event) {
      if (event.isComposing || disabled) return
      if (event.key === 'Tab') return close()
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (!open) return expand()
        if (choices.length) setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length)
      } else if (event.key === 'Enter' && open) {
        event.preventDefault()
        choose(choices[active])
      }
    }
    const aria = {
      'aria-expanded': open, 'aria-controls': open ? dropdown : undefined,
      'aria-activedescendant': open && choices.length ? dropdown + '-' + active : undefined,
      'aria-label': props['aria-label'], 'aria-labelledby': props['aria-label'] ? undefined : labelledBy,
    }
    return (
      <div class="n-select-wrap" style={props.style}>
        <button type="button" ref={node => { anchor = node }} class={classes('n-select', props)} role="combobox" {...aria}
          data-size={size} disabled={disabled} onKeyDown={keyDown} onClick={open ? close : expand}>
          {selected.length
            ? <span class={multiple ? 'n-selected-many' : 'n-selected'}>{selected.map(label).join('、')}</span>
            : <span class="n-placeholder">{loading ? '加载中…' : props.placeholder || '请选择'}</span>}
          <span aria-hidden="true">⌄</span>
        </button>
        {!!selected.length && clearable && <button class="n-clear" type="button" disabled={disabled}
          aria-label="清空选择" onClick={() => { close(); onUpdateValue?.(multiple ? [] : null) }}>×</button>}
        {open && !disabled && <Floating anchor={anchor} width={Math.max(180, anchor.offsetWidth)}
          className="n-base-select-menu" onDismiss={close}>
          {filterable && <input type="search" ref={node => { search = node }} value={query} aria-label="搜索选项" placeholder="搜索选项"
            onKeyDown={keyDown} onInput={event => { setQuery(event.currentTarget.value); setActive(0) }} />}
          <div id={dropdown} role="listbox" aria-multiselectable={!!multiple} class="n-select-options">
            {choices.map((option, i) => (
              <button type="button" key={option.value} role="option" tabIndex={-1} id={dropdown + '-' + i}
                class="n-base-select-option" data-active={active === i ? '' : undefined}
                aria-selected={selected.includes(option.value)} disabled={option.disabled}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                {option.label}
              </button>
            ))}
            {!choices.length && <div class="n-no-options">暂无选项</div>}
          </div>
        </Floating>}
      </div>
    )
  }
})
