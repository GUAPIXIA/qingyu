/**
 * 弹层注册表（修复 M13）。
 *
 * 此前 App 的全局 Esc「停止生成」用 `document.querySelector('.fixed.inset-0')`
 * 判断是否有弹层——样式类成了行为契约，改类名即静默破坏快捷键，
 * 且透明点击遮罩也会误伤。改为显式注册：任何弹层打开时登记，关闭时注销，
 * 全局 Esc 只查询计数，与 CSS 完全解耦。
 */
import { useEffect } from 'react'

let openCount = 0

/** 登记一个打开的弹层；返回注销函数（幂等，重复调用不会多减） */
export function registerOverlay(): () => void {
  openCount += 1
  let released = false
  return () => {
    if (released) return
    released = true
    openCount = Math.max(0, openCount - 1)
  }
}

export function hasOpenOverlay(): boolean {
  return openCount > 0
}

/** React 便捷钩子：open 为 true 期间登记弹层 */
export function useOverlayRegistration(open: boolean): void {
  useEffect(() => {
    if (!open) return
    return registerOverlay()
  }, [open])
}