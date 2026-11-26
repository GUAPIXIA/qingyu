import { flushSync } from 'react-dom'
import type { Settings } from '../../shared/types'

export type ThemeSetting = Settings['theme']
export type ResolvedTheme = 'light' | 'dark'

export interface ThemeTransitionEventLike {
  clientX: number
  clientY: number
  detail?: number
  currentTarget?: EventTarget | null
}

export interface SwitchThemeOptions {
  nextTheme: ThemeSetting
  applyState: () => void
  event?: ThemeTransitionEventLike | null
  originElement?: HTMLElement | null
}

interface ViewTransitionLike {
  ready: Promise<void>
  finished: Promise<void>
  updateCallbackDone?: Promise<void>
  skipTransition: () => void
}

type StartViewTransitionFn = (updateCallback: () => void | Promise<void>) => ViewTransitionLike

const THEME_TRANSITION_DURATION_MS = 400
const THEME_TRANSITION_EASING = 'ease-out'
// 连续点击中断一次 ViewTransition 后短暂冷却，避免同一/相邻帧内销毁与重建快照导致合成器黑屏
const RAPID_CLICK_COOLDOWN_MS = 120
const TRANSITION_WATCHDOG_MS = THEME_TRANSITION_DURATION_MS + 300
const TRANSITIONING_CLASS = 'theme-transitioning'

let activeTransition: ViewTransitionLike | null = null
let activeAnimation: Animation | null = null
let activeTransitionToken = 0
let watchdogTimer: ReturnType<typeof setTimeout> | null = null
let cooldownUntil = 0

/** 将主题设置解析为实际明暗模式。 */
export function resolveTheme(theme: ThemeSetting): ResolvedTheme {
  if (theme === 'system') {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    return 'dark'
  }
  return theme
}

/** 获取当前文档正在呈现的明暗主题。 */
export function getCurrentAppliedTheme(): ResolvedTheme | null {
  if (typeof document === 'undefined') return null
  const { classList } = document.documentElement
  if (classList.contains('dark')) return 'dark'
  if (classList.contains('light')) return 'light'
  return null
}

/** 同步将主题对应的 dark/light 类名应用到根元素。 */
export function applyThemeToDocument(theme: ThemeSetting): ResolvedTheme {
  const resolved = resolveTheme(theme)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.classList.remove('dark', 'light')
    root.classList.add(resolved)
  }
  return resolved
}

/** 计算主题扩散动画的圆心坐标：指针点击取点击位置，键盘触发取触发按钮中心。 */
export function getThemeTransitionOrigin(
  event?: ThemeTransitionEventLike | null,
  fallbackElement?: HTMLElement | null,
): { x: number; y: number } {
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0

  if (event) {
    const isKeyboardOrSyntheticZero =
      event.detail === 0 || (event.clientX === 0 && event.clientY === 0)
    if (!isKeyboardOrSyntheticZero) {
      return { x: event.clientX, y: event.clientY }
    }
    const targetElement =
      (event.currentTarget instanceof HTMLElement ? event.currentTarget : null) ??
      fallbackElement
    if (targetElement) {
      const rect = targetElement.getBoundingClientRect()
      if (rect.width > 0 || rect.height > 0) {
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        }
      }
    }
  } else if (fallbackElement) {
    const rect = fallbackElement.getBoundingClientRect()
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      }
    }
  }

  return { x: viewportWidth / 2, y: viewportHeight / 2 }
}

/** 计算圆心到当前视口四角的最大欧氏距离，确保扩散圆完全覆盖可见窗口。 */
export function getMaxRadiusToCorners(
  x: number,
  y: number,
  viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0,
  viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0,
): number {
  const dx = Math.max(Math.abs(x), Math.abs(viewportWidth - x))
  const dy = Math.max(Math.abs(y), Math.abs(viewportHeight - y))
  return Math.hypot(dx, dy)
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
}

function getStartViewTransition(): StartViewTransitionFn | null {
  if (typeof document === 'undefined') return null
  const doc = document as Document & { startViewTransition?: StartViewTransitionFn }
  return typeof doc.startViewTransition === 'function' ? doc.startViewTransition : null
}

function clearWatchdog(): void {
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer)
    watchdogTimer = null
  }
}

function cancelActiveTransition(): void {
  clearWatchdog()
  if (activeAnimation) {
    try {
      activeAnimation.cancel()
    } catch {
      // 忽略已结束或不可取消的动画异常
    }
    activeAnimation = null
  }
  if (activeTransition) {
    try {
      activeTransition.skipTransition()
    } catch {
      // 忽略已跳过/已销毁的过渡实例异常
    }
    activeTransition = null
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove(TRANSITIONING_CLASS)
  }
}

function commitThemeSync(nextTheme: ThemeSetting, applyState: () => void): void {
  flushSync(() => {
    applyState()
  })
  applyThemeToDocument(nextTheme)
}

/**
 * 切换亮色/暗色主题，并在支持 View Transition API 且未开启减弱动态效果时执行圆形扩散动画。
 * 若上一次过渡尚未结束或在冷却窗口内再次触发，则中止旧过渡并直接提交目标主题，
 * 避免同一帧/相邻帧连续重建 ViewTransition 快照引发闪烁或合成器黑屏。
 */
export function switchThemeWithTransition({
  nextTheme,
  applyState,
  event,
  originElement,
}: SwitchThemeOptions): void {
  const currentApplied = getCurrentAppliedTheme()
  const nextResolved = resolveTheme(nextTheme)
  const startViewTransition = getStartViewTransition()
  const now = Date.now()
  const isInterruptingOrCoolingDown = activeTransition !== null || now < cooldownUntil

  // 实际明暗结果未变化、减弱动态效果、不支持 API、或处于连续点击中断/冷却期时直接切换
  if (
    (currentApplied !== null && currentApplied === nextResolved) ||
    prefersReducedMotion() ||
    !startViewTransition ||
    isInterruptingOrCoolingDown
  ) {
    const hadActive = activeTransition !== null
    activeTransitionToken += 1
    cancelActiveTransition()
    if (hadActive || now < cooldownUntil) {
      cooldownUntil = now + RAPID_CLICK_COOLDOWN_MS
    }
    commitThemeSync(nextTheme, applyState)
    return
  }

  const { x, y } = getThemeTransitionOrigin(event, originElement)
  const endRadius = getMaxRadiusToCorners(x, y)
  const root = document.documentElement

  const token = ++activeTransitionToken
  // 过渡快照期间临时屏蔽元素自身的 CSS transition，避免新快照截取到过渡中间态旧颜色
  root.classList.add(TRANSITIONING_CLASS)

  let transition: ViewTransitionLike
  try {
    transition = startViewTransition.call(document, () => {
      // 若触发回调前已被后续快速点击作废，则跳过过期提交以免回滚最新状态
      if (token !== activeTransitionToken) return
      commitThemeSync(nextTheme, applyState)
    })
  } catch {
    if (token === activeTransitionToken) {
      cancelActiveTransition()
    }
    commitThemeSync(nextTheme, applyState)
    return
  }

  activeTransition = transition
  clearWatchdog()
  watchdogTimer = setTimeout(() => {
    if (token !== activeTransitionToken) return
    activeTransitionToken += 1
    cancelActiveTransition()
  }, TRANSITION_WATCHDOG_MS)

  // 吞掉 skipTransition / abort 产生的拒绝，避免触发全局 unhandledrejection 错误提示
  void transition.updateCallbackDone?.catch(() => {})

  void transition.ready
    .then(() => {
      if (token !== activeTransitionToken) return
      if (typeof root.animate !== 'function') return
      try {
        activeAnimation = root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: THEME_TRANSITION_DURATION_MS,
            easing: THEME_TRANSITION_EASING,
            pseudoElement: '::view-transition-new(root)',
          },
        )
      } catch {
        // 某些环境不支持 pseudoElement 动画时静默回退
      }
    })
    .catch(() => {
      if (token === activeTransitionToken) {
        cancelActiveTransition()
      }
    })

  void transition.finished
    .catch(() => {})
    .finally(() => {
      if (token !== activeTransitionToken) return
      clearWatchdog()
      root.classList.remove(TRANSITIONING_CLASS)
      activeAnimation = null
      activeTransition = null
    })
}

/** 仅用于测试重置模块内部状态。 */
export function _resetThemeTransitionForTest(): void {
  activeTransitionToken += 1
  cooldownUntil = 0
  cancelActiveTransition()
}
