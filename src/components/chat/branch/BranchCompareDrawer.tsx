import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, GitBranch, Loader2, X } from 'lucide-react'
import type {
  BranchableMessage,
  BranchableSession,
} from '../../../../shared/chat-core/branchTree'
import {
  computeBranchComparison,
  sanitizeBranchPreview,
} from '../../../../shared/chat-core/branchTree'
import { cn } from '../../../lib/utils'

interface BranchCompareDrawerProps {
  /** 用于触发重新加载的作用域键（如 characterId 或 groupId） */
  scopeKey: string
  fallbackSpeakerName: string
  sessions: ReadonlyArray<BranchableSession>
  leftSessionId: string
  rightSessionId: string
  loadMessages: (sessionId: string) => Promise<BranchableMessage[]>
  resolveSpeaker?: (msg: BranchableMessage) => { name: string; isUser: boolean }
  onChangeLeft: (sessionId: string) => void
  onChangeRight: (sessionId: string) => void
  onSwitchToSession: (sessionId: string) => void
  onClose: () => void
}

function CompareMessageColumn({
  messages,
  startFloor,
  fallbackSpeakerName,
  resolveSpeaker,
  emptyText,
}: {
  messages: BranchableMessage[]
  startFloor: number
  fallbackSpeakerName: string
  resolveSpeaker?: (msg: BranchableMessage) => { name: string; isUser: boolean }
  emptyText: string
}) {
  if (messages.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-tavern-border-soft p-4 text-center text-xs text-tavern-text-muted">
        {emptyText}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {messages.slice(0, 30).map((msg, idx) => {
        const speaker = resolveSpeaker
          ? resolveSpeaker(msg)
          : {
              isUser: msg.role === 'user' || msg.characterId === '__user__',
              name: msg.role === 'user' || msg.characterId === '__user__' ? '你' : fallbackSpeakerName,
            }
        const text = sanitizeBranchPreview(msg.content, 240)
        return (
          <div
            key={msg.id}
            className={cn(
              'rounded-xl border p-2.5 text-xs leading-relaxed',
              speaker.isUser
                ? 'border-tavern-user/30 bg-tavern-user/10'
                : 'border-tavern-border-soft bg-tavern-bg-soft/75',
            )}
          >
            <div className="flex items-center justify-between gap-2 mb-1 text-[0.625rem] text-tavern-text-muted">
              <span className="font-semibold text-tavern-text-soft">
                {speaker.name}
              </span>
              <span className="tabular-nums">#{startFloor + idx}</span>
            </div>
            <p className="text-tavern-text whitespace-pre-wrap break-words">{text || '（空消息）'}</p>
          </div>
        )
      })}
      {messages.length > 30 && (
        <div className="text-center text-[0.6875rem] text-tavern-text-muted py-1">
          后文还有 {messages.length - 30} 条消息，切换至该分支可阅读完整记录
        </div>
      )}
    </div>
  )
}

/** 双支剧情并排对照抽屉（单聊/群聊通用）：自动计算共同分叉点（LCA），左右并排对比分叉后的走向差异 */
export function BranchCompareDrawer({
  scopeKey,
  fallbackSpeakerName,
  sessions,
  leftSessionId,
  rightSessionId,
  loadMessages,
  resolveSpeaker,
  onChangeLeft,
  onChangeRight,
  onSwitchToSession,
  onClose,
}: BranchCompareDrawerProps) {
  const [loading, setLoading] = useState(true)
  const [leftMsgs, setLeftMsgs] = useState<BranchableMessage[]>([])
  const [rightMsgs, setRightMsgs] = useState<BranchableMessage[]>([])

  useEffect(() => {
    let canceled = false
    setLoading(true)
    Promise.all([
      loadMessages(leftSessionId),
      loadMessages(rightSessionId),
    ])
      .then(([left, right]) => {
        if (canceled) return
        setLeftMsgs(left)
        setRightMsgs(right)
      })
      .catch(() => {
        if (canceled) return
        setLeftMsgs([])
        setRightMsgs([])
      })
      .finally(() => {
        if (!canceled) setLoading(false)
      })
    return () => {
      canceled = true
    }
  }, [scopeKey, leftSessionId, rightSessionId, loadMessages])

  const diff = useMemo(
    () => computeBranchComparison(leftMsgs, rightMsgs),
    [leftMsgs, rightMsgs],
  )

  return (
    <aside
      className="w-[540px] max-w-[92vw] shrink-0 border-l border-tavern-border bg-tavern-bg-card flex flex-col overflow-hidden"
      data-branch-compare-drawer="true"
    >
      {/* 标题栏 */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-tavern-border-soft bg-tavern-bg-soft/55">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="w-4 h-4 text-tavern-accent" />
          <span className="text-sm font-semibold text-tavern-text">双支剧情对比</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors"
          title="关闭对比"
          aria-label="关闭对比"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 左右分支选择器 */}
      <div className="grid grid-cols-2 gap-2.5 p-3 border-b border-tavern-border-soft bg-tavern-bg/40">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[0.6875rem]">
            <span className="font-semibold text-sky-500">分支 A</span>
            <button
              type="button"
              onClick={() => onSwitchToSession(leftSessionId)}
              className="text-tavern-accent hover:underline"
            >
              切至此支
            </button>
          </div>
          <select
            aria-label="对比分支 A"
            value={leftSessionId}
            onChange={(e) => onChangeLeft(e.target.value)}
            className="input w-full text-xs py-1.5"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}（{s.messageCount} 楼）
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[0.6875rem]">
            <span className="font-semibold text-tavern-accent">分支 B</span>
            <button
              type="button"
              onClick={() => onSwitchToSession(rightSessionId)}
              className="text-tavern-accent hover:underline"
            >
              切至此支
            </button>
          </div>
          <select
            aria-label="对比分支 B"
            value={rightSessionId}
            onChange={(e) => onChangeRight(e.target.value)}
            className="input w-full text-xs py-1.5"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}（{s.messageCount} 楼）
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 内容对比区 */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-tavern-text-muted">
            <Loader2 className="w-4 h-4 animate-spin text-tavern-accent" />
            <span>正在加载分支消息…</span>
          </div>
        ) : (
          <>
            {/* 共同分叉点锚定卡 */}
            <div className="rounded-xl border border-tavern-accent/30 bg-tavern-accent-soft/60 px-3 py-2.5 text-xs">
              {diff.forkPointMessage ? (
                <>
                  <div className="flex items-center gap-1.5 font-semibold text-tavern-accent mb-1">
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>共同历史前 {diff.commonCount} 楼 · 分叉点（第 {diff.commonCount} 楼）</span>
                  </div>
                  <p className="text-tavern-text-soft leading-relaxed">
                    {sanitizeBranchPreview(diff.forkPointMessage.content, 120)}
                  </p>
                </>
              ) : (
                <div className="text-tavern-text-muted">
                  两条分支暂无共同前缀消息，以下从第 1 楼起并排对照。
                </div>
              )}
            </div>

            {/* 分叉后并排两栏 */}
            <div className="grid grid-cols-2 gap-3 items-start">
              <CompareMessageColumn
                messages={diff.leftAfterFork}
                startFloor={diff.commonCount + 1}
                fallbackSpeakerName={fallbackSpeakerName}
                resolveSpeaker={resolveSpeaker}
                emptyText="分叉点后暂无新增剧情"
              />
              <CompareMessageColumn
                messages={diff.rightAfterFork}
                startFloor={diff.commonCount + 1}
                fallbackSpeakerName={fallbackSpeakerName}
                resolveSpeaker={resolveSpeaker}
                emptyText="分叉点后暂无新增剧情"
              />
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
