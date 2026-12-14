import React, { useState } from 'react'
import { ChevronDown, ChevronRight, MessageCircleHeart } from 'lucide-react'

export interface ThoughtBlockProps {
  thought: string
  defaultExpanded?: boolean
}

/**
 * 角色心理描写（`<thought>`）折叠区块：单聊与群聊共用，保持视觉、交互与无障碍语义一致。
 */
export const ThoughtBlock = React.memo(function ThoughtBlock({
  thought,
  defaultExpanded = false,
}: ThoughtBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)

  return (
    <div className="mb-2 rounded-lg bg-tavern-bg-soft border border-tavern-border-soft px-3 py-2">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-label={expanded ? '收起思考内容' : '展开思考内容'}
        className="text-[0.8125rem] text-tavern-text-muted flex items-center gap-1 hover:text-tavern-text-soft"
      >
        <MessageCircleHeart className="w-3.5 h-3.5" aria-hidden /> 内心想法
        {expanded
          ? <ChevronDown className="w-3.5 h-3.5" aria-hidden />
          : <ChevronRight className="w-3.5 h-3.5" aria-hidden />}
      </button>
      {expanded && (
        <div
          className="mt-1.5 text-sm italic text-tavern-text-muted select-text whitespace-pre-wrap"
          style={{ userSelect: 'text' }}
        >
          {thought}
        </div>
      )}
    </div>
  )
})

export interface MessageEmptyFallbackProps {
  isStreaming: boolean
  hasThought: boolean
  hasImages?: boolean
}

/**
 * 正文为空时的统一占位（单聊与群聊共用）：
 * - 流式生成中不展示占位（避免仅输出 `<thought>` 时提前闪烁提示）；
 * - 仅有心理描写无正文时提示已归入“内心想法”，不把思考内容回退泄漏到正文区；
 * - 既无正文也无心理描写（且非纯图片消息）时展示“（空消息）”。
 */
export function MessageEmptyFallback({
  isStreaming,
  hasThought,
  hasImages = false,
}: MessageEmptyFallbackProps) {
  if (isStreaming) return null
  if (hasThought) {
    return (
      <p className="text-tavern-text-muted flex items-center gap-1">
        <MessageCircleHeart className="w-3.5 h-3.5" aria-hidden /> 内容已在&quot;内心想法&quot;中展开
      </p>
    )
  }
  if (hasImages) return null
  return <p className="text-tavern-text-muted">（空消息）</p>
}
