import { useState, type KeyboardEvent } from 'react'
import { RefreshCw } from 'lucide-react'

/** Markdown 内嵌图片组件：加载失败时显示重试按钮。
 *  activatable：外层提供点击放大时，让图片可键盘聚焦并用 Enter/Space 触发（修复 C3）。 */
export function MarkdownImage({ src, alt, activatable = false }: { src?: string; alt?: string; activatable?: boolean }) {
  const [error, setError] = useState(false)
  if (!src) return null
  if (error) {
    return (
      <button
        onClick={() => setError(false)}
        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-tavern-bg-hover text-xs text-tavern-text-muted cursor-pointer hover:bg-tavern-bg-hover/80 transition-colors"
        title="点击重新加载图片"
      >
        <RefreshCw className="w-3 h-3" />
        <span>{alt || '图片加载失败'}</span>
      </button>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setError(true)}
      className="max-w-full rounded cursor-pointer hover:opacity-80 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent"
      {...(activatable ? {
        tabIndex: 0,
        role: 'button',
        'aria-label': alt ? `${alt}，按回车放大查看` : '图片，按回车放大查看',
        onKeyDown: (e: KeyboardEvent<HTMLImageElement>) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            e.currentTarget.click()
          }
        },
      } : {})}
    />
  )
}
