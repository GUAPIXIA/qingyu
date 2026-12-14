import { create } from 'zustand'

export type ToastVariant = 'info' | 'success' | 'warning' | 'error'

export interface ToastItem {
  id: string
  variant: ToastVariant
  title: string
  description?: string
  durationMs?: number
  action?: { label: string; onClick: () => void }
  requestId?: string
}

export interface ToastInput {
  variant?: ToastVariant
  title: string
  description?: string
  durationMs?: number
  action?: { label: string; onClick: () => void }
  requestId?: string
}

/** 修复 M4：高于 Modal(50)，弹窗开着时 toast 不再被遮罩压暗；低于图片预览(100) */
export const TOAST_Z_INDEX = 60

const DEFAULT_DURATION: Record<ToastVariant, number> = {
  info: 4000,
  success: 4000,
  warning: 6000,
  // 修复 M4：错误常驻直到手动关闭（0 = 不自动消失），避免读屏/慢阅读用户错过唯一一次错误告知
  error: 0,
}

const MAX_TOASTS = 5

interface ToastState {
  toasts: ToastItem[]
  push: (input: ToastInput) => string
  dismiss: (id: string) => void
  dismissAll: () => void
}

let toastSeq = 0

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (input) => {
    const variant = input.variant ?? 'info'
    const id = `toast-${++toastSeq}`
    const item: ToastItem = {
      id,
      variant,
      title: input.title,
      description: input.description,
      durationMs: input.durationMs ?? DEFAULT_DURATION[variant],
      action: input.action,
      requestId: input.requestId,
    }
    set((s) => {
      let next = s.toasts.filter((t) => !(input.requestId && t.requestId === input.requestId))
      next = [...next, item]
      if (next.length > MAX_TOASTS) next = next.slice(next.length - MAX_TOASTS)
      return { toasts: next }
    })
    return id
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  dismissAll: () => set({ toasts: [] }),
}))

export function pushToast(input: ToastInput): string {
  return useToastStore.getState().push(input)
}

export function dismissToast(id: string): void {
  useToastStore.getState().dismiss(id)
}
