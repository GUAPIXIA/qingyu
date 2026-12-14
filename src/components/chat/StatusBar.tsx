import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ChevronDown, Code2, Heart, MapPin, Smile } from 'lucide-react'
import type { Message, RegexRule } from '../../../shared/types'
import { applyDisplayRegexRules } from '../../../shared/chat-core/regex'
import {
  attachStatusMeterDeltas,
  buildCardFromInlineStatus,
  parseInlineStatusEntries,
  type StatusField,
  type StructuredStatusCard,
} from '../../../shared/chat-core/statusWidget'
import { extractMessageWidgets } from '../../../shared/chat-core/widgetExtractor'
import { cn } from '../../lib/utils'
import { NativeStatusCard } from './NativeStatusCard'
import type { DraftScope } from './draftBridge'

interface StatusBarProps {
  messages: Message[]
  draftScope?: DraftScope
  /** 展示层非破坏性正则（用于同步识别经正则替换出的状态块） */
  displayRegexRules?: ReadonlyArray<RegexRule>
}

interface SummaryChip {
  key: string
  displayValue: string
  delta?: number
  pct?: number
  icon: typeof Heart
}

const ICON_MAP: Record<string, typeof Heart> = {
  '好感': Heart,
  '好感度': Heart,
  '心情': Smile,
  '情绪': Smile,
  '位置': MapPin,
  '地点': MapPin,
}

/** 顶栏胶囊最多直出 4 项（优先进度条数值），多余字段收入「详情」悬浮面板，绝不出现丑陋的横向滚动条 */
const MAX_PILL_CHIPS = 4

/**
 * 扫描助手消息历史，得到最新完整状态卡与上一轮状态卡：
 * - 同时兼容结构化 ```status / <status> 块与旧版行内 [Status: k=v] / 【状态: k=v】；
 * - 若历史中仅有增量行内语法，仍按时间合并所有键值对以保持旧对话完全兼容。
 */
function resolveSessionStatus(
  messages: Message[],
  displayRegexRules?: ReadonlyArray<RegexRule>,
): {
  card: StructuredStatusCard | null
  chips: SummaryChip[]
  hiddenCount: number
} {
  let latestCard: StructuredStatusCard | null = null
  let prevCard: StructuredStatusCard | null = null
  const mergedInline = new Map<string, string>()
  let prevInlineSnapshot: StructuredStatusCard | null = null
  let lastInlineSnapshot: StructuredStatusCard | null = null
  const total = messages.length

  for (let i = 0; i < total; i++) {
    const msg = messages[i]
    if (msg.role !== 'assistant' || !msg.content) continue
    const content =
      displayRegexRules && displayRegexRules.length > 0
        ? applyDisplayRegexRules(msg.content, displayRegexRules, { depth: total - 1 - i })
        : msg.content

    const { statusCards } = extractMessageWidgets(content, {
      phase: 'final',
      enableNativeStatus: true,
      enableHtmlCards: false,
    })
    if (statusCards.length > 0) {
      const card = statusCards[statusCards.length - 1]
      prevCard = latestCard ?? lastInlineSnapshot
      latestCard = card
      continue
    }

    const inlineEntries = parseInlineStatusEntries(content)
    if (inlineEntries.length > 0) {
      prevInlineSnapshot = lastInlineSnapshot
      for (const entry of inlineEntries) {
        mergedInline.set(entry.key, entry.value)
      }
      lastInlineSnapshot = buildCardFromInlineStatus(
        [...mergedInline.entries()].map(([key, value]) => ({ key, value })),
        `inline-${msg.id}`,
      )
      prevCard = latestCard ?? prevInlineSnapshot
      latestCard = lastInlineSnapshot
    }
  }

  if (!latestCard) return { card: null, chips: [], hiddenCount: 0 }

  const cardWithDeltas = attachStatusMeterDeltas(latestCard, prevCard)
  const flatFields: StatusField[] = cardWithDeltas.sections.flatMap((s) => s.fields)

  // 优先展示数值进度条，再补短文本，避免超长情绪句挤占整个顶栏
  const ordered = [
    ...flatFields.filter((f) => f.kind === 'meter'),
    ...flatFields.filter((f) => f.kind === 'text'),
    ...flatFields.filter((f) => f.kind === 'tags'),
  ]

  const chips: SummaryChip[] = []
  for (const field of ordered) {
    if (chips.length >= MAX_PILL_CHIPS) break
    if (field.kind === 'meter') {
      const displayValue =
        field.unit === '%'
          ? `${field.value}%`
          : field.unit
            ? `${field.value}/${field.max} ${field.unit}`
            : `${field.value}/${field.max}`
      chips.push({
        key: field.key,
        displayValue,
        delta: field.delta,
        pct: Math.max(0, Math.min(100, (field.value / field.max) * 100)),
        icon: ICON_MAP[field.key] || Activity,
      })
    } else if (field.kind === 'text') {
      chips.push({
        key: field.key,
        displayValue: field.value,
        icon: ICON_MAP[field.key] || Heart,
      })
    } else if (field.kind === 'tags' && field.tags.length > 0) {
      chips.push({
        key: field.key,
        displayValue:
          field.tags.slice(0, 2).join('、') +
          (field.tags.length > 2 ? ` +${field.tags.length - 2}` : ''),
        icon: Activity,
      })
    }
  }

  return {
    card: cardWithDeltas,
    chips,
    hiddenCount: Math.max(0, flatFields.length - chips.length),
  }
}

/**
 * 对话页顶部动态状态胶囊：
 * - 与 ChatHeader `.session-toolbar` 保持一致的居中悬浮毛玻璃设计语言（两侧透明不遮挡滚动正文）；
 * - 无横向滚动条；清晰可见进度条轨道与跨轮 delta；
 * - 点击「详情」在胶囊下方展开单一聚合毛玻璃浮层（点击外部或按 Esc 自动收起），无双层重复标题。
 */
export function StatusBar({ messages, draftScope = 'single', displayRegexRules }: StatusBarProps) {
  const [expanded, setExpanded] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const { card, chips, hiddenCount } = useMemo(
    () => resolveSessionStatus(messages, displayRegexRules),
    [messages, displayRegexRules],
  )

  useEffect(() => {
    if (!expanded) return
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [expanded])

  if (!card || chips.length === 0) return null

  return (
    <div className="pointer-events-none flex justify-center px-3 pt-1">
      <div
        ref={containerRef}
        className="session-toolbar relative w-fit max-w-[min(100%,768px)] rounded-[14px] border border-tavern-border"
      >
        {/* 复用顶栏同款毛玻璃 backdrop */}
        <span className="session-toolbar__backdrop" aria-hidden="true" />

        {/* 紧凑摘要行 */}
        <div className="relative flex items-center justify-between gap-2 px-3 py-1.5 min-w-0">
          <div className="flex items-center gap-x-3.5 gap-y-1 flex-wrap min-w-0">
            {chips.map((chip) => {
              const Icon = chip.icon
              return (
                <div
                  key={chip.key}
                  className="flex items-center gap-1.5 text-xs whitespace-nowrap min-w-0"
                >
                  <Icon className="w-3.5 h-3.5 text-tavern-accent shrink-0" />
                  <span className="text-tavern-text-muted">{chip.key}:</span>
                  <span
                    className="text-tavern-text font-medium tabular-nums max-w-[130px] truncate"
                    title={chip.displayValue}
                  >
                    {chip.displayValue}
                  </span>
                  {typeof chip.pct === 'number' && (
                    <span className="inline-block w-11 h-1.5 rounded-full bg-black/[0.09] dark:bg-white/[0.12] overflow-hidden align-middle shrink-0">
                      <span
                        className="block h-full rounded-full bg-tavern-accent transition-[width] duration-300"
                        style={{ width: `${chip.pct}%` }}
                      />
                    </span>
                  )}
                  {typeof chip.delta === 'number' && chip.delta !== 0 && (
                    <span
                      className={cn(
                        'text-[0.625rem] font-semibold tabular-nums',
                        chip.delta > 0
                          ? 'text-tavern-success'
                          : 'text-tavern-danger',
                      )}
                    >
                      {chip.delta > 0 ? `+${chip.delta}` : chip.delta}
                    </span>
                  )}
                </div>
              )
            })}
            {hiddenCount > 0 && !expanded && (
              <span className="text-[0.6875rem] text-tavern-text-muted">+{hiddenCount} 项</span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 pl-1 border-l border-[color-mix(in_srgb,var(--tavern-border-soft)_80%,transparent)]">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--tavern-accent)_40%,transparent)]',
                expanded
                  ? 'bg-tavern-accent-soft text-tavern-accent'
                  : 'text-tavern-text-soft hover:text-tavern-text hover:bg-tavern-bg-hover',
              )}
              aria-expanded={expanded}
              title={expanded ? '收起完整状态面板' : '展开完整状态面板'}
            >
              <span>{expanded ? '收起' : '详情'}</span>
              <ChevronDown
                className={cn(
                  'w-3.5 h-3.5 transition-transform duration-200',
                  expanded && 'rotate-180',
                )}
              />
            </button>
          </div>
        </div>

        {/* 展开态：统一单层标题 + 清晰卡片内容（无双层重复头） */}
        {expanded && (
          <div className="relative border-t border-tavern-border-soft max-h-[60vh] overflow-y-auto w-[min(calc(100vw-32px),680px)]">
            {(card.title || card.subtitle || card.rawSource) && (
              <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1">
                <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                  <span className="text-xs font-semibold text-tavern-text truncate">
                    {card.title || '当前状态详情'}
                  </span>
                  {card.subtitle && (
                    <span className="text-[0.6875rem] text-tavern-text-muted truncate">
                      {card.subtitle}
                    </span>
                  )}
                </div>
                {card.rawSource && (
                  <button
                    type="button"
                    onClick={() => setShowSource((v) => !v)}
                    title={showSource ? '返回面板视图' : '查看原始状态文本'}
                    aria-label={showSource ? '返回面板视图' : '查看原始状态文本'}
                    className={cn(
                      'p-1 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--tavern-accent)_40%,transparent)]',
                      showSource
                        ? 'bg-tavern-accent-soft text-tavern-accent'
                        : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover',
                    )}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            <NativeStatusCard
              card={card}
              draftScope={draftScope}
              embedded
              externalShowSource={showSource}
            />
          </div>
        )}
      </div>
    </div>
  )
}
