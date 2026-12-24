import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentPropsWithRef, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  icon: IconName
  label: string
  shortcut?: string
  tipSide?: 'above' | 'below' | 'right'
}

export function IconButton({ icon, label, shortcut, tipSide = 'above', className = '', ...props }: IconButtonProps) {
  return (
    <button {...props} aria-label={label} className={`editor-control ${className}`} type="button">
      <Icon name={icon} />
      <Hint label={label} shortcut={shortcut} side={tipSide} />
    </button>
  )
}

function Hint({ label, shortcut, side }: { label: string; shortcut?: string; side: string }) {
  return (
    <span aria-hidden="true" className={`editor-hint editor-hint-${side}`}>
      {label}{shortcut && <kbd>{shortcut}</kbd>}
    </span>
  )
}

export function Separator() {
  return <span aria-hidden="true" className="editor-separator" />
}

const OPEN_POPOVER = 'mirro:open-editor-popover'

interface PopoverProps {
  label: string
  icon?: IconName
  trigger?: ReactNode
  current?: boolean
  placement?: 'above' | 'below' | 'tools' | 'selection-above' | 'selection-below'
  tipSide?: 'above' | 'below' | 'right'
  children: (close: () => void) => ReactNode
}

export function EditorPopover({
  label, icon, trigger, current, placement = 'above', tipSide = 'above', children,
}: PopoverProps) {
  const [status, setStatus] = useState<'closed' | 'open' | 'restore-focus'>('closed')
  const open = status === 'open'
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const close = () => setStatus('restore-focus')

  useEffect(() => {
    if (status === 'restore-focus') triggerRef.current?.focus({ preventScroll: true })
    if (status !== 'open') return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setStatus('closed')
    }
    const otherPopover = (event: Event) => {
      if (event instanceof CustomEvent && event.detail !== id) setStatus('closed')
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener(OPEN_POPOVER, otherPopover)
    const firstEnabled = panelRef.current?.querySelector<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled)',
    )
    const focusTarget = firstEnabled ?? panelRef.current
    focusTarget?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener(OPEN_POPOVER, otherPopover)
    }
  }, [id, status])

  return (
    <div
      className={`editor-popover editor-popover-${placement}`}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
      ref={rootRef}
    >
      <button
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        aria-label={label}
        className="editor-control editor-popover-trigger"
        data-current={current || undefined}
        onClick={() => {
          if (!open) document.dispatchEvent(new CustomEvent(OPEN_POPOVER, { detail: id }))
          setStatus(open ? 'closed' : 'open')
        }}
        ref={triggerRef}
        type="button"
      >
        {icon && <Icon name={icon} />}
        {trigger}
        {!open && <Hint label={label} side={tipSide} />}
      </button>
      {open && (
        <div aria-label={label} className="editor-surface editor-popover-panel" id={id} ref={panelRef} role="group" tabIndex={-1}>
          {children(close)}
        </div>
      )}
    </div>
  )
}

interface ActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  label: string
  shortcut?: string
}

export function PopoverAction({ icon, label, shortcut, className = '', ...props }: ActionProps) {
  return (
    <button {...props} className={`editor-menu-action ${className}`} type="button">
      <Icon name={icon} />
      <span>{label}</span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
}
