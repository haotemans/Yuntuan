import { createContext } from 'preact'
import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { classes, FieldLabel, FormDisabled, styleOf, tone } from './shared'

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

export function NFormItem({ label, children }) {
  const id = useId()
  return (
    <div class="n-form-item">
      {label && <div class="n-field-label" id={id}>{label}</div>}
      <FieldLabel.Provider value={label ? id : undefined}>{children}</FieldLabel.Provider>
    </div>
  )
}

function useField(props) {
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

export function NInput(props) {
  const { inputProps, type, status, autosize, rows, value, size, placeholder, onUpdateValue, clearable, showPasswordOn } = props
  const [visible, setVisible] = useState(false)
  const field = useField(props)
  const input = useRef(null)
  const textarea = type === 'textarea'
  useLayoutEffect(() => {
    const el = input.current
    if (!textarea || !autosize) return
    const line = parseFloat(getComputedStyle(el).lineHeight)
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, (autosize.maxRows || 10) * line + 12) + 'px'
  }, [value, textarea, autosize?.maxRows])
  const Element = textarea ? 'textarea' : 'input'
  return (
    <div class={classes('n-input', props, status === 'error' && 'n-invalid')} data-size={size} style={props.style}>
      <Element {...field} ref={input} value={value ?? ''} placeholder={placeholder}
        type={textarea ? undefined : visible ? 'text' : type || 'text'}
        rows={textarea ? rows || autosize?.minRows || 3 : undefined}
        maxLength={props.maxlength ?? props.maxLength} autoComplete={props.autocomplete ?? props.autoComplete}
        onInput={event => onUpdateValue?.(event.currentTarget.value)}
        onKeyUp={props.onKeyUp || props.onKeyup} {...inputProps} />
      {clearable && !!value && <button type="button" disabled={field.disabled} aria-label="清空"
        onClick={() => { onUpdateValue?.(''); input.current.focus() }}>×</button>}
      {type === 'password' && showPasswordOn === 'click' &&
        <button type="button" disabled={field.disabled} aria-pressed={visible} onClick={() => setVisible(!visible)}>
          {visible ? '隐藏' : '显示'}
        </button>}
    </div>
  )
}

export function NInputNumber(props) {
  const { min = -Infinity, max = Infinity, step = 1, value, precision, onUpdateValue, clearable } = props
  const field = useField(props)
  const [draft, setDraft] = useState(null)
  function commit(raw) {
    setDraft(null)
    if (raw === '' && clearable) return onUpdateValue?.(null)
    if (raw === '' || !Number.isFinite(Number(raw))) return
    const number = precision == null ? Number(raw) : Number(Number(raw).toFixed(precision))
    const bounded = Math.min(max, Math.max(min, number))
    if (bounded !== value) onUpdateValue?.(bounded)
  }
  function input(raw) {
    setDraft(raw)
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
      <input {...field} type="text" inputMode={precision === 0 ? 'numeric' : 'decimal'} value={draft ?? value ?? ''}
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

export function NTimePicker(props) {
  const field = useField(props)
  return <input {...field} type="time" class="n-time-picker" value={props.formattedValue || ''} style={props.style}
    onChange={event => props.onUpdateFormattedValue?.(event.currentTarget.value)} />
}

export function NCheckbox(props) {
  const field = useField(props)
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
  const field = useField(props)
  return <button {...field} type="button" role="switch" aria-checked={!!props.value} class="n-switch" data-size={props.size}
    onClick={() => props.onUpdateValue?.(!props.value)} />
}

const RadioGroup = createContext(null)

export function NRadioGroup(props) {
  const name = useId()
  return (
    <div role="radiogroup" class="n-radio-group" aria-label={props['aria-label']}>
      <RadioGroup.Provider value={{ name, value: props.value, select: props.onUpdateValue }}>{props.children}</RadioGroup.Provider>
    </div>
  )
}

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
