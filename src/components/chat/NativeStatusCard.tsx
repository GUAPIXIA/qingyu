import { useState } from 'react'
import { Activity, ChevronDown, Code2, Sparkles, ArrowUpRight, Loader2 } from 'lucide-react'
import type {
  StatusField,
  StatusMeterItem,
  StructuredStatusCard,
} from '../../../shared/chat-core/statusWidget'
import { cn } from '../../lib/utils'
import { applyDirectionToDraft, type DraftScope } from './draftBridge'
import { pushToast } from '../../store/useToastStore'

export interface NativeStatusCardProps {
  card: StructuredStatusCard
  draftScope?: DraftScope
  /** 是否默认折叠 */
  defaultCollapsed?: boolean
  /** 嵌入顶部悬浮面板时隐藏外框与重复头部，由 StatusBar 统一承载标题与控制栏 */
  embedded?: boolean
  /** 外部控制是否展示源码（embedded 模式下使用） */
  externalShowSource?: boolean
  className?: string
}

function MeterDeltaBadge({ delta }: { delta?: number }) {
  if (typeof delta !== 'number' || delta === 0) return null
  const positive = delta > 0
  return (
    <span
      className={cn(
        'inline-flex items-center px-1.5 py-0.5 rounded-md text-[0.625rem] font-semibold tabular-nums leading-none',
        positive
          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25'
          : 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border border-rose-500/25',
      )}
      data-status-delta={delta}
    >
      {positive ? `▲+${delta}` : `▼${delta}`}
    </span>
  )
}

function formatMeterValue(field: StatusMeterItem): string {
  if (field.unit === '%') return `${field.value}%`
  return field.unit ? `${field.value}/${field.max} ${field.unit}` : `${field.value}/${field.max}`
}

function StatusFieldView({ field }: { field: StatusField }) {
  if (field.kind === 'meter') {
    const pct = Math.max(0, Math.min(100, (field.value / field.max) * 100))
    return (
      <div className="rounded-xl bg-tavern-bg-soft/85 border border-tavern-border-soft px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-tavern-text-soft truncate" title={field.key}>
            {field.key}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <MeterDeltaBadge delta={field.delta} />
            <span className="font-semibold text-tavern-text tabular-nums">
              {formatMeterValue(field)}
            </span>
          </div>
        </div>
        <div className="h-1.5 w-full rounded-full bg-black/[0.08] dark:bg-white/[0.11] overflow-hidden">
          <div
            className="h-full rounded-full bg-tavern-accent transition-[width] duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    )
  }

  if (field.kind === 'tags') {
    return (
      <div className="sm:col-span-2 rounded-xl bg-tavern-bg-soft/85 border border-tavern-border-soft px-3 py-2.5 space-y-2">
        <div className="text-[0.6875rem] font-medium text-tavern-text-muted">{field.key}</div>
        <div className="flex flex-wrap gap-1.5">
          {field.tags.map((tag, idx) => (
            <span
              key={`${tag}-${idx}`}
              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-tavern-bg-card text-tavern-text-soft border border-tavern-border/80 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-xl bg-tavern-bg-soft/85 border border-tavern-border-soft px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
      <span className="font-medium text-tavern-text-muted shrink-0">{field.key}</span>
      <span className="text-tavern-text font-medium text-right break-words select-text leading-snug">
        {field.value}
      </span>
    </div>
  )
}

/**
 * 轨 A：轻语原生结构化动态状态面板（纯 React + Tailwind，零 HTML 注入，统一沿用轻语卡片设计语言）
 */
export function NativeStatusCard({
  card,
  draftScope = 'single',
  defaultCollapsed = false,
  embedded = false,
  externalShowSource,
  className,
}: NativeStatusCardProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const [internalShowSource, setInternalShowSource] = useState(false)
  const showSource = externalShowSource ?? internalShowSource

  const handleActionClick = (label: string, fillText: string) => {
    const ok = applyDirectionToDraft(draftScope, fillText)
    if (ok) {
      pushToast({
        variant: 'success',
        title: '已填入输入框',
        description: label,
        durationMs: 2200,
      })
    } else {
      pushToast({
        variant: 'info',
        title: '当前页面无可填入的输入框',
        durationMs: 2200,
      })
    }
  }

  const showSectionHeader =
    card.sections.length > 1 || (card.sections[0] && card.sections[0].title !== '概览')

  const bodyContent = (
    <div className={cn('space-y-3', embedded ? 'p-3.5' : 'p-3.5')}>
      {showSource ? (
        <pre className="text-[0.6875rem] leading-relaxed font-mono text-tavern-text-soft bg-tavern-bg-soft border border-tavern-border-soft rounded-xl p-3 overflow-x-auto whitespace-pre-wrap select-text">
          {card.rawSource}
        </pre>
      ) : (
        <>
          {card.sections.map((section, sIdx) => (
            <div key={`${section.title}-${sIdx}`} className="space-y-2">
              {showSectionHeader && (
                <div className="text-[0.6875rem] font-semibold tracking-wide text-tavern-text-muted flex items-center gap-1.5">
                  <span className="w-1 h-3 rounded-full bg-tavern-accent/80" />
                  <span>{section.title}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {section.fields.map((field, fIdx) => (
                  <StatusFieldView key={`${field.key}-${fIdx}`} field={field} />
                ))}
              </div>
            </div>
          ))}

          {/* 快捷互动区（K2：仅填入输入框，绝不自动发送） */}
          {card.actions.length > 0 && (
            <div className="pt-2.5 border-t border-tavern-border-soft space-y-2">
              <div className="flex items-center gap-1.5 text-[0.6875rem] text-tavern-text-muted">
                <Sparkles className="w-3 h-3 text-tavern-accent" />
                <span>快捷行动（点击填入输入框）</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {card.actions.map((act, idx) => (
                  <button
                    key={`${act.label}-${idx}`}
                    type="button"
                    onClick={() => handleActionClick(act.label, act.fillText)}
                    title={`填入输入框：${act.fillText}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-tavern-accent-soft hover:bg-tavern-accent/20 text-tavern-accent border border-tavern-accent/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent/40"
                  >
                    <span>{act.label}</span>
                    <ArrowUpRight className="w-3 h-3 opacity-80" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )

  if (embedded) {
    return (
      <div className={cn('not-prose', className)} data-native-status-card="true">
        {bodyContent}
      </div>
    )
  }

  return (
    <section
      className={cn(
        'my-2.5 rounded-2xl border border-tavern-border/80 bg-tavern-bg-card shadow-sm overflow-hidden not-prose',
        className,
      )}
      data-native-status-card="true"
    >
      {/* 头部标题栏 */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-tavern-border-soft bg-tavern-bg-soft/55">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 min-w-0 flex-1 text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent/40"
          aria-expanded={!collapsed}
        >
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-tavern-accent-soft text-tavern-accent">
            <Activity className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
            <span className="text-xs font-semibold text-tavern-text truncate">
              {card.title || '动态状态面板'}
            </span>
            {card.subtitle && (
              <span className="text-[0.6875rem] text-tavern-text-muted truncate">
                {card.subtitle}
              </span>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {card.rawSource && (
            <button
              type="button"
              onClick={() => {
                setInternalShowSource((v) => !v)
                if (collapsed) setCollapsed(false)
              }}
              title={showSource ? '返回面板视图' : '查看原始状态文本'}
              aria-label={showSource ? '返回面板视图' : '查看原始状态文本'}
              className={cn(
                'p-1.5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent/40',
                showSource
                  ? 'bg-tavern-accent-soft text-tavern-accent'
                  : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover',
              )}
            >
              <Code2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? '展开状态面板' : '折叠状态面板'}
            aria-label={collapsed ? '展开状态面板' : '折叠状态面板'}
            className="p-1.5 rounded-lg text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent/40"
          >
            <ChevronDown
              className={cn(
                'w-3.5 h-3.5 transition-transform duration-200',
                collapsed && '-rotate-90',
              )}
            />
          </button>
        </div>
      </div>

      {/* 主体内容 */}
      {!collapsed && bodyContent}
    </section>
  )
}

/** 流式期未闭合小组件轻量占位（防半截 HTML/状态源码刷屏抖动） */
export function PendingWidgetPill({ kind, chars }: { kind: 'status' | 'html'; chars: number }) {
  return (
    <div
      className="my-2 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-tavern-border-soft bg-tavern-bg-soft/90 text-xs text-tavern-text-muted not-prose"
      data-pending-widget={kind}
    >
      <Loader2 className="w-3.5 h-3.5 text-tavern-accent animate-spin shrink-0" />
      <span>{kind === 'status' ? '正在接收动态状态面板…' : '正在接收前端美化卡…'}</span>
      <span className="text-[0.6875rem] opacity-70 tabular-nums">{chars} 字符</span>
    </div>
  )
}
