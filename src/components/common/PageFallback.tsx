import { Loader2 } from 'lucide-react'

/**
 * 路由级加载占位（修复 H2）。
 * 懒加载页面 chunk 下载期间显示旋转指示 + 文案，替代原来的空白
 *（loading.md：超过片刻的等待必须有进度反馈）。
 */
export function PageFallback() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 py-24 text-tavern-text-muted" role="status">
      <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
      <span className="text-sm">正在加载…</span>
    </div>
  )
}