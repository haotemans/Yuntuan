import { createContext, nextTick, onMounted, ref, screen, uniqueId, useContext, watch } from '../screen'
import { classes, FieldLabel, FormDisabled, tone } from './shared'

export function NForm(props) {
  const { children, labelPlacement, labelWidth, disabled, onSubmit } = props
  return (
    <form class={classes('n-form', props, labelPlacement === 'left' && 'n-form-left')}
      style={{ '--label-width': labelWidth ? Number(labelWidth) + 'px' : undefined }}
      onSubmit={event => { event.preventDefault(); onSubmit?.(event) }}>
      <FormDisabled.Provider value={disabled}>{children}</FormDisabled.Provider>
    </form>
  )
}

export const NFormItem = screen(function NFormItem(props) {
  const id = uniqueId()
  return () => {
    const { label, children } = props
    return (
      <div class="n-form-item">
        {label && <div class="n-field-label" id={id}>{label}</div>}
        <FieldLabel.Provider value={label ? id : undefined}>{children}</FieldLabel.Provider>
      </div>
    )
  }
})

function fieldAttributes(props) {
  const formDisabled = useContext(FormDisabled)
  const labelledBy = useContext(FieldLabel)
  return {
    disabled: Boolean(props.disabled || props.loading || formDisabled),
    'aria-labelledby': props['aria-label'] || props.inputProps?.['aria-label'] ? undefined : labelledBy,
    'aria-label': props['aria-label'],
  }
}

export function NButton(props) {
  const { children, attrType, type, text, secondary, tertiary, quaternary, size, block, loading, disabled,
    class: className, className: extra, ...button } = props
  const formDisabled = useContext(FormDisabled)
  const variant = text ? 'text' : quaternary ? 'quiet' : secondary || tertiary ? 'soft' : tone(type) ? 'solid' : 'default'
  return (
    <button {...button} type={attrType || 'button'} disabled={disabled || loading || formDisabled}
      aria-busy={loading || undefined} class={classes('n-button', props, tone(type), 'n-btn-' + variant, block && 'n-block')} data-size={size}>
      {loading && <span class="n-spinner" aria-hidden="true" />}
      {typeof children === 'function' ? children() : children}
    </button>
  )
}

export const NInput = screen(function NInput(props) {
  const visible = ref(false)
  let input
  const attach = node => { input = node }
  function resize() {
    if (!input || props.type !== 'textarea' || !props.autosize) return
    const { lineHeight, fontSize } = getComputedStyle(input)
    const line = parseFloat(lineHeight) || parseFloat(fontSize) * 1.5
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, (props.autosize.maxRows || 10) * line + 12) + 'px'
  }
  function scheduleResize() {
    if (props.type === 'textarea' && props.autosize) nextTick(resize)
  }
  onMounted(scheduleResize)
  watch([() => props.autosize && props.value, () => props.type, () => props.autosize?.maxRows], scheduleResize)
  return () => {
    const { inputProps, type, status, autosize, rows, value, size, placeholder, onUpdateValue, clearable, showPasswordOn } = props
    const field = fieldAttributes(props)
    const textarea = type === 'textarea'
    const Element = textarea ? 'textarea' : 'input'
    return (
      <div class={classes('n-input', props, status === 'error' && 'n-invalid')} data-size={size} style={props.style}>
        <Element {...field} ref={attach} value={value ?? ''} placeholder={placeholder}
          type={textarea ? undefined : visible.value ? 'text' : type || 'text'}
          rows={textarea ? rows || autosize?.minRows || 3 : undefined}
          maxLength={props.maxlength ?? props.maxLength} autoComplete={props.autocomplete ?? props.autoComplete}
          onInput={event => onUpdateValue?.(event.currentTarget.value)}
          onKeyUp={props.onKeyUp || props.onKeyup} {...inputProps} />
        {clearable && !!value && <button type="button" disabled={field.disabled} aria-label="清空"
          onClick={() => { onUpdateValue?.(''); input?.focus() }}>×</button>}
        {type === 'password' && showPasswordOn === 'click' &&
          <button type="button" disabled={field.disabled} aria-pressed={visible.value} onClick={() => { visible.value = !visible.value }}>
            {visible.value ? '隐藏' : '显示'}
          </button>}
      </div>
    )
  }
})

export const NInputNumber = screen(function NInputNumber(props) {
  const draft = ref(null)
  return () => {
    const { min = -Infinity, max = Infinity, step = 1, value, precision, onUpdateValue, clearable } = props
    const field = fieldAttributes(props)
    function commit(raw) {
      draft.value = null
      if (raw === '' && clearable) return onUpdateValue?.(null)
      if (raw === '' || !Number.isFinite(Number(raw))) return
      const number = precision == null ? Number(raw) : Number(Number(raw).toFixed(precision))
      const bounded = Math.min(max, Math.max(min, number))
      if (bounded !== value) onUpdateValue?.(bounded)
    }
    function input(raw) {
      draft.value = raw
      const number = Number(raw)
      if (raw === '' && clearable) onUpdateValue?.(null)
      else if (raw !== '' && Number.isFinite(number) && number >= min && number <= max &&
        (precision !== 0 || Number.isInteger(number))) onUpdateValue?.(number)
    }
    function adjust(direction) {
      commit((value ?? 0) + step * direction)
    }
    return (
      <div class={classes('n-input n-input-number', props)} style={props.style}>
        <input {...field} type="text" inputMode={precision === 0 ? 'numeric' : 'decimal'} value={draft.value ?? value ?? ''}
          placeholder={props.placeholder} onInput={event => input(event.currentTarget.value)}
          onBlur={event => commit(event.currentTarget.value)} onKeyDown={event => {
            if (event.key === 'Enter') commit(event.currentTarget.value)
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              adjust(event.key === 'ArrowUp' ? 1 : -1)
            }
          }} />
        {clearable && value != null && <button type="button" disabled={field.disabled} aria-label="清空" onClick={() => commit('')}>×</button>}
        <button type="button" aria-label="减少" disabled={field.disabled || (value != null && value <= min)} onClick={() => adjust(-1)}>−</button>
        <button type="button" aria-label="增加" disabled={field.disabled || (value != null && value >= max)} onClick={() => adjust(1)}>+</button>
      </div>
    )
  }
})

export function NTimePicker(props) {
  const field = fieldAttributes(props)
  return <input {...field} type="time" class="n-time-picker" value={props.formattedValue || ''} style={props.style}
    onChange={event => props.onUpdateFormattedValue?.(event.currentTarget.value)} />
}

export function NCheckbox(props) {
  const field = fieldAttributes(props)
  return (
    <label class="n-checkbox">
      <input {...field} aria-labelledby={props.children ? undefined : field['aria-labelledby']}
        type="checkbox" checked={!!props.checked} indeterminate={!!props.indeterminate}
        onChange={event => props.onUpdateChecked?.(event.currentTarget.checked)} />
      {props.children}
    </label>
  )
}

export function NSwitch(props) {
  const field = fieldAttributes(props)
  return <button {...field} type="button" role="switch" aria-checked={!!props.value} class="n-switch" data-size={props.size}
    onClick={() => props.onUpdateValue?.(!props.value)} />
}

const RadioGroup = createContext(null)

export const NRadioGroup = screen(function NRadioGroup(props) {
  const name = uniqueId()
  return () => (
    <div role="radiogroup" class="n-radio-group" aria-label={props['aria-label']}>
      <RadioGroup.Provider value={{ name, value: props.value, select: props.onUpdateValue }}>{props.children}</RadioGroup.Provider>
    </div>
  )
})

export function NRadioButton(props) {
  const { name, value, select } = useContext(RadioGroup)
  const disabled = useContext(FormDisabled)
  return (
    <label>
      <input type="radio" name={name} disabled={disabled} value={props.value} checked={props.value === value}
        onChange={() => select(props.value)} />
      {props.children}
    </label>
  )
}
