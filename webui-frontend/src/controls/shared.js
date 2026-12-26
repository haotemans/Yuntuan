import { createContext } from '../screen'

export const FormDisabled = createContext(false)
export const FieldLabel = createContext(undefined)

export function classes(base, props, ...modifiers) {
  return [base, props.class || props.className, ...modifiers].filter(Boolean).join(' ')
}

export function styleOf(style) {
  if (typeof style !== 'string') return style
  const result = {}
  for (const rule of style.split(';')) {
    const end = rule.indexOf(':')
    if (end > 0) result[rule.slice(0, end).trim()] = rule.slice(end + 1).trim()
  }
  return result
}

export function tone(type) {
  return ['primary', 'info', 'success', 'warning', 'error'].includes(type) ? 'n-' + type : ''
}
