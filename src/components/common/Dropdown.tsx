import { type ReactNode, type ReactElement, useRef, useEffect, useCallback, isValidElement, cloneElement } from 'react'
import { cn } from '../../lib/utils'
import { useOverlayRegistration } from '../../lib/overlayRegistry'

interface DropdownProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  children: ReactNode
  align?: 'left' | 'right'
  panelClassName?: string
  /** 点击面板内容时不关闭（默认 true） */
  closeOnContentClick?: boolean
  /**
   * F5：面板语义角色（如 'menu'）。默认不设置（保持既有 DOM 结构）。
   * 需要时由消费者声明，使面板内的条目能被无障碍技术与自动化按角色区分于触发器。
   */
  panelRole?: string
  /** 面板的无障碍名称（与 panelRole 搭配使用） */
  panelAriaLabel?: string
}

function getFocusableItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [role="menuitem"]:not([aria-disabled="true"]), a[href], [tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null)
}

/**
 * 通用下拉菜单容器组件。
 * 负责管理打开/关闭状态、遮罩层点击关闭、Escape 键关闭。
 * 修复 M3：补齐菜单键盘语义 —— 打开时焦点移入首项，↑↓/Home/End 循环，
 * Esc/Tab 关闭并把焦点归还触发器；触发器带 aria-expanded/aria-haspopup。
 * 触发器和面板内容由消费者提供。
 */
export function Dropdown({
  open,
  onOpenChange,
  trigger,
  children,
  align = 'left',
  panelClassName,
  closeOnContentClick = false,
  panelRole,
  panelAriaLabel,
}: DropdownProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerWrapRef = useRef<HTMLDivElement>(null)

  const handleClose = useCallback(() => onOpenChange(false), [onOpenChange])

  // 修复 M13：显式登记弹层
  useOverlayRegistration(open)

  const focusTrigger = useCallback(() => {
    const el = triggerWrapRef.current?.querySelector<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')
    el?.focus()
  }, [])

  // 键盘语义：Esc/Tab 关闭归还焦点；↑↓/Home/End 在条目间循环
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      const panel = panelRef.current
      if (!panel) return
      getFocusableItems(panel)[0]?.focus()
    }, 0)

    const handleKeyDown = (e: KeyboardEvent) => {
      // 焦点在面板内的行内编辑输入框（如会话重命名）时，Esc/方向键交给输入框自身处理
      // （Esc=取消编辑）。菜单不能抢先关闭并归还焦点，否则输入框 blur 会把编辑误提交。
      const target = e.target as HTMLElement | null
      const editable = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (e.key === 'Escape') {
        if (editable) return
        // capture 阶段拦截：嵌套在 Modal 内时只关菜单，不连带关掉下层弹窗
        e.preventDefault()
        e.stopImmediatePropagation()
        handleClose()
        focusTrigger()
        return
      }
      if (e.key === 'Tab') {
        handleClose()
        focusTrigger()
        return
      }
      if (editable) return
      const panel = panelRef.current
      if (!panel) return
      const items = getFocusableItems(panel)
      if (items.length === 0) return
      const idx = items.indexOf(document.activeElement as HTMLElement)
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        items[idx < 0 ? 0 : (idx + 1) % items.length].focus()
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        items[idx <= 0 ? items.length - 1 : idx - 1].focus()
      } else if (e.key === 'Home') {
        e.preventDefault()
        items[0].focus()
      } else if (e.key === 'End') {
        e.preventDefault()
        items[items.length - 1].focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', handleKeyDown, true)
      // 条目点击后消费者关闭菜单：焦点悬空（body）时归还触发器
      if (document.activeElement === document.body) focusTrigger()
    }
  }, [open, handleClose, focusTrigger])

  // 触发器补充 aria-expanded / aria-haspopup（消费者通常传入 button）
  const triggerWithAria = isValidElement(trigger)
    ? cloneElement(trigger as ReactElement<Record<string, unknown>>, {
        'aria-expanded': open,
        'aria-haspopup': panelRole ?? 'menu',
      })
    : trigger

  return (
    <div className="relative">
      {/* 触发器 */}
      <div ref={triggerWrapRef} onClick={() => onOpenChange(!open)}>
        {triggerWithAria}
      </div>

      {/* 遮罩 + 面板 */}
      {open && (
        <>
          {/* 全屏遮罩，阻止点击穿透 */}
          <div className="fixed inset-0 z-20" onClick={() => { handleClose(); focusTrigger() }} />
          {/* 下拉面板 */}
          <div
            ref={panelRef}
            role={panelRole}
            aria-label={panelRole ? panelAriaLabel : undefined}
            onClick={closeOnContentClick ? undefined : (e) => e.stopPropagation()}
            className={cn(
              'dropdown-pop absolute top-full mt-1 z-50 bg-tavern-bg-card border border-tavern-border rounded-xl shadow-xl py-1',
              align === 'right' ? 'right-0' : 'left-0',
              panelClassName,
            )}
          >
            {children}
          </div>
        </>
      )}
    </div>
  )
}