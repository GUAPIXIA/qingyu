/**
 * 弹出面板（非 Modal 的 dialog/menu 浮层）的键盘语义钩子（修复 M3）。
 *
 * 提供：打开时焦点移入首个可聚焦项；↑↓/Home/End 循环；
 * Esc 关闭并把焦点归还触发器（capture 阶段拦截，避免连带关闭下层 Modal）；
 * 关闭后焦点悬空（body）时归还触发器；并通过弹层注册表登记（M13）。
 */
import { useEffect, useRef, type RefObject } from 'react'
import { useOverlayRegistration } from './overlayRegistry'

function getItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [role="menuitem"]:not([aria-disabled="true"]), [role="radio"]:not([aria-disabled="true"]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null)
}

export function usePopoverKeyboard(
  open: boolean,
  onClose: () => void,
  panelRef: RefObject<HTMLElement | null>,
  triggerRef: RefObject<HTMLElement | null>,
): void {
  useOverlayRegistration(open)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    if (!open) return
    // 触发器节点在浮层打开期间稳定；复制到局部变量供 cleanup 安全使用
    const triggerEl = triggerRef.current
    const timer = setTimeout(() => {
      const panel = panelRef.current
      if (!panel) return
      getItems(panel)[0]?.focus()
    }, 0)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onCloseRef.current()
        triggerEl?.focus()
        return
      }
      const panel = panelRef.current
      if (!panel || !panel.contains(document.activeElement)) return
      const items = getItems(panel)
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
      if (document.activeElement === document.body) triggerEl?.focus()
    }
    // onClose 经 ref 转发，避免每次渲染重跑 effect 导致焦点被重置
  }, [open, panelRef, triggerRef])
}