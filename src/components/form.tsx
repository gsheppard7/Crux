import { useId, useState, type ReactNode } from 'react'

export function Section({
  title,
  right,
  children,
  defaultOpen = true,
}: {
  title: string
  right?: ReactNode
  children: ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="border-t border-white/10">
      <div className="flex items-center justify-between gap-3 px-4 py-1">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="flex min-h-11 items-center gap-2 text-base font-semibold tracking-tight text-white"
          aria-expanded={open}
        >
          <span className={`inline-block text-xs text-stone-400 transition ${open ? 'rotate-90' : ''}`}>▸</span>
          {title}
        </button>
        {right}
      </div>
      {open && <div className="space-y-4 px-4 pb-5">{children}</div>}
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium text-stone-300">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs leading-snug text-stone-400">{hint}</p>}
    </div>
  )
}

export const inputClass =
  'min-h-11 w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 disabled:opacity-50'

export function TextInput({
  id,
  value,
  onChange,
  placeholder,
  maxLength,
}: {
  id?: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  maxLength?: number
}) {
  return (
    <input
      id={id}
      type="text"
      className={inputClass}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/**
 * Numeric input that keeps a local draft while typing, commits only valid
 * numbers, and reverts to the model value on blur.
 */
export function NumberInput({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  nullable,
  placeholder,
  precision,
  ariaLabel,
}: {
  id?: string
  value: number | null
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  nullable?: boolean
  placeholder?: string
  precision?: number
  ariaLabel?: string
}) {
  const format = (v: number | null) => (v === null ? '' : precision !== undefined ? String(Number(v.toFixed(precision))) : String(v))
  const [draft, setDraft] = useState(format(value))
  const [focused, setFocused] = useState(false)
  const shown = focused ? draft : format(value)
  const invalid = (() => {
    if (!focused) return false
    if (draft.trim() === '') return !nullable
    const n = Number(draft)
    return !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max)
  })()
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      type="number"
      inputMode="decimal"
      className={`${inputClass} ${invalid ? 'border-rose-500 focus:border-rose-500' : ''}`}
      aria-invalid={invalid}
      value={shown}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      onFocus={() => {
        setDraft(format(value))
        setFocused(true)
      }}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const text = e.target.value
        setDraft(text)
        if (text.trim() === '') {
          if (nullable) onChange(null)
          return
        }
        const n = Number(text)
        if (Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n)
      }}
    />
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  title,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  title?: string
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-stone-100" title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="switch" />
      {label}
    </label>
  )
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: { value: T; label: string; title?: string }[]
  onChange: (v: T) => void
  ariaLabel: string
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap gap-1 rounded-3xl bg-white/5 p-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`min-h-11 min-w-11 flex-auto rounded-full px-3 text-sm font-medium transition ${
            o.value === value ? 'bg-white/20 text-white shadow' : 'text-stone-300 hover:bg-white/10'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function MenuItem({ onClick, title, detail, disabled }: { onClick: () => void; title: string; detail?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="block min-h-11 w-full rounded-2xl px-4 py-2.5 text-left hover:bg-white/10 disabled:opacity-40"
    >
      <div className="text-[15px] font-medium">{title}</div>
      {detail && <div className="text-xs text-stone-400">{detail}</div>}
    </button>
  )
}

export function Button({
  children,
  onClick,
  variant = 'default',
  disabled,
  title,
  className = '',
  type = 'button',
  'aria-label': ariaLabel,
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  disabled?: boolean
  title?: string
  className?: string
  type?: 'button' | 'submit'
  'aria-label'?: string
}) {
  const styles = {
    default: 'border border-white/10 bg-white/10 text-stone-100 hover:bg-white/20',
    primary: 'bg-amber-500 text-stone-950 hover:bg-amber-400',
    danger: 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30',
    ghost: 'text-stone-200 hover:bg-white/10',
  }[variant]
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
    >
      {children}
    </button>
  )
}
