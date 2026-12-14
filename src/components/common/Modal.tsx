import { type ReactNode, useEffect, useRef, useId } from 'react'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useOverlayRegistration } from '../../lib/overlayRegistry'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: string
  /** 自定义 header，优先级高于 title */
  header?: ReactNode
  /** 自定义 header 容器 className */
  headerClassName?: string
  children: ReactNode
  width?: 'sm' | 'md' | 'lg' | 'xl' | 'custom'
  /** width 为 custom 时使用的自定义宽度类名 */
  widthClassName?: string
  footer?: ReactNode
  /** 遮罩层 className，默认 backdrop-blur-sm */
  overlayClassName?: string
  /** 内容区 className */
  contentClassName?: string
  /** false 时遮罩/Esc/X 均不关闭（Confirm busy）；默认 true 行为不变 */
  dismissible?: boolean
}

/**
 * 修复 M2：模态栈。嵌套弹窗（如 Modal 之上再弹全局确认）时，
 * 只有栈顶 Modal 响应 Esc/Tab/Enter，避免一次按键同时关掉两层。
 */
const modalStack: symbol[] = []

export function Modal({
  open,
  onClose,
  title,
  header,
  headerClassName,
  children,
  width = 'md',
  widthClassName,
  footer,
  overlayClassName,
  contentClassName,
  dismissible = true,
}: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  const dismissibleRef = useRef(dismissible)
  // 修复 M13：显式登记弹层，全局 Esc 不再依赖 CSS 类查询
  useOverlayRegistration(open)
  useEffect(() => {
    onCloseRef.current = onClose
    dismissibleRef.current = dismissible
  })
  const requestClose = () => {
    if (!dismissibleRef.current) return
    onCloseRef.current()
  }

  // S2-D 可访问性：焦点管理与 trap
  useEffect(() => {
    if (!open) return
    prevFocusRef.current = document.activeElement as HTMLElement | null
    const stackToken = Symbol('modal')
    modalStack.push(stackToken)
    const isTopmost = () => modalStack[modalStack.length - 1] === stackToken
    // 修复 M2：初始焦点策略 —— 表单首个输入控件 → 默认按钮（data-modal-primary）
    // → 关闭按钮 → 首个可聚焦元素。破坏性确认由 ConfirmDialog 把默认标记放在「取消」，
    // 避免 Enter 直接触发删除（buttons.md › Role）。
    const timer = setTimeout(() => {
      const dialog = dialogRef.current
      if (!dialog) return
      const firstField = dialog.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])'
      )
      const primary = dialog.querySelector<HTMLElement>('[data-modal-primary]:not([disabled])')
      const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-modal-close]')
      const target = firstField ?? primary ?? closeBtn ?? dialog.querySelector<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )
      target?.focus()
    }, 0)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopmost()) return
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); return }
      // 修复 M2：Enter 激活默认按钮（焦点在输入框时也可确认；按钮/链接/多行文本交给原生行为）
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = e.target as HTMLElement
        const tag = t.tagName
        if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || t.isContentEditable) return
        const primary = dialogRef.current?.querySelector<HTMLElement>('[data-modal-primary]:not([disabled])')
        if (primary) { e.preventDefault(); primary.click() }
        return
      }
      if (e.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter(el => el.offsetParent !== null || el.getAttribute('data-modal-close') !== null)
      if (focusable.length === 0) { e.preventDefault(); return }
      const first = focusable[0]; const last = focusable[focusable.length - 1]
      if (e.shiftKey) { if (document.activeElement === first) { e.preventDefault(); last.focus() } }
      else { if (document.activeElement === last) { e.preventDefault(); first.focus() } }
    }
    window.addEventListener('keydown', handleKeyDown)
    // 防止背景滚动
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', handleKeyDown)
      const idx = modalStack.indexOf(stackToken)
      if (idx >= 0) modalStack.splice(idx, 1)
      document.body.style.overflow = prevOverflow
      // 焦点恢复
      prevFocusRef.current?.focus?.()
    }
  }, [open])

  if (!open) return null

  const widths = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    custom: widthClassName ?? '',
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" ref={overlayRef}>
      <div className={cn('motion-overlay absolute inset-0 bg-black/60 backdrop-blur-[2px]', overlayClassName)} onClick={requestClose} aria-hidden />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={cn(
          'modal-pop relative w-full bg-tavern-bg-card border border-tavern-border rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden',
          widths[width],
        )}
      >
        {(title || header) && (
          <div className={cn(
            'flex items-center justify-between px-5 py-4 border-b border-tavern-border-soft shrink-0',
            headerClassName,
          )}>
            {header ?? (
              <h2 id={titleId} className="font-display text-lg font-bold text-tavern-text">{title}</h2>
            )}
            <button
              data-modal-close
              onClick={requestClose}
              aria-label="关闭"
              className="p-1 rounded-lg text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-tavern-accent focus-visible:outline-none"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}
        <div className={cn('flex-1 overflow-y-auto p-5', contentClassName)}>{children}</div>
        {footer && (
          <div className="px-5 py-4 border-t border-tavern-border-soft flex justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
