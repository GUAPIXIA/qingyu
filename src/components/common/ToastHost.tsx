import { useEffect } from 'react'
import { AlertTriangle, Check, Info, X, XCircle } from 'lucide-react'
import { cn } from '../../lib/utils'
import { TOAST_Z_INDEX, useToastStore, type ToastItem, type ToastVariant } from '../../store/useToastStore'

/* 修复 M5：variant 边框走语义 token，不再硬编码 green/amber/red-500。
   注意：tavern 色值为裸 var()，Tailwind 的 /NN 透明度修饰符对其不生效，
   故用 color-mix 显式合成透明度（Electron Chromium 原生支持）。 */
const variantClass: Record<ToastVariant, string> = {
  info: 'border-tavern-border bg-tavern-bg-card text-tavern-text',
  success: 'border-[color-mix(in_srgb,var(--tavern-success)_40%,transparent)] bg-tavern-bg-card text-tavern-text',
  warning: 'border-[color-mix(in_srgb,var(--tavern-warning)_50%,transparent)] bg-tavern-bg-card text-tavern-text',
  error: 'border-[color-mix(in_srgb,var(--tavern-danger)_50%,transparent)] bg-tavern-bg-card text-tavern-text',
}

/* 修复 L5：图标统一 lucide 线性语言，替换文本符号 ℹ✓!✕ */
const variantIcon: Record<ToastVariant, typeof Info> = {
  info: Info,
  success: Check,
  warning: AlertTriangle,
  error: XCircle,
}

const variantIconClass: Record<ToastVariant, string> = {
  info: 'text-tavern-text-muted',
  success: 'text-tavern-success',
  warning: 'text-tavern-warning',
  error: 'text-tavern-danger',
}

function ToastCard({ toast }: { toast: ToastItem }) {
  const dismiss = useToastStore((s) => s.dismiss)

  useEffect(() => {
    if (!toast.durationMs || toast.durationMs <= 0) return
    const timer = setTimeout(() => dismiss(toast.id), toast.durationMs)
    return () => clearTimeout(timer)
  }, [toast.id, toast.durationMs, dismiss])

  return (
    <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto w-[min(22rem,calc(100vw-2rem))] rounded-xl border px-3 py-2.5 shadow-lg backdrop-blur-sm',
        variantClass[toast.variant],
      )}
    >
      <div className="flex items-start gap-2">
        {(() => {
          const Icon = variantIcon[toast.variant]
          return (
            <Icon
              className={cn('mt-0.5 h-4 w-4 shrink-0', variantIconClass[toast.variant])}
              aria-hidden
            />
          )
        })()}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug">{toast.title}</p>
          {toast.description && (
            <p className="mt-1 text-xs text-tavern-text-muted leading-relaxed break-words">{toast.description}</p>
          )}
          {toast.action && (
            <button
              type="button"
              className="mt-2 text-xs font-medium text-tavern-accent hover:underline"
              onClick={() => {
                toast.action?.onClick()
                dismiss(toast.id)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭提示"
          className="shrink-0 rounded p-1.5 text-tavern-text-muted hover:text-tavern-text"
          onClick={() => dismiss(toast.id)}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

/** 全局 Toast 宿主：挂在 MainLayout，z-index 60（高于 Modal 50，低于图片预览 100） */
export function ToastHost() {
  const toasts = useToastStore((s) => s.toasts)
  return (
    <div
      className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col-reverse gap-2"
      style={{ zIndex: TOAST_Z_INDEX }}
      aria-live="polite"
    >
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  )
}
