import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Bookmark,
  Brain,
  GitBranch,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type {
  BranchColor,
  Character,
  GroupChat,
  SessionCheckpoint,
} from '../../../../shared/types'
import {
  BRANCH_COLORS,
  buildBranchForest,
  buildBranchRailGraph,
  type BranchableMessage,
  type BranchableSession,
  type BranchRailRow,
  type BranchTreeNode,
} from '../../../../shared/chat-core/branchTree'
import { getDisplayName } from '../../../../shared/chat-core/variables'
import { useChatStore } from '../../../store/useChatStore'
import { useGroupChatStore } from '../../../store/useGroupChatStore'
import { useCharacterStore } from '../../../store/useCharacterStore'
import { Modal } from '../../common/Modal'
import { cn } from '../../../lib/utils'
import { useOverlayRegistration } from '../../../lib/overlayRegistry'
import { formatTime } from '../../../utils/format'
import { BRANCH_COLOR_META, getRailColumnWidth } from './branchColors'
import { BranchRailCell } from './BranchRailCell'
import { BranchCompareDrawer } from './BranchCompareDrawer'

export interface BranchTreeModalProps {
  open: boolean
  onClose: () => void
  character: Character
  /** 可选初始聚焦会话 ID */
  initialFocusSessionId?: string | null
  onCreateNewTimeline: () => void
}

export interface GroupBranchTreeModalProps {
  open: boolean
  onClose: () => void
  group: GroupChat
  /** 可选初始聚焦会话 ID */
  initialFocusSessionId?: string | null
  onCreateNewTimeline: () => void
}

interface BranchTreeDialogProps {
  open: boolean
  onClose: () => void
  scopeKey: string
  ownerName: string
  sessions: ReadonlyArray<BranchableSession>
  currentSessionId: string | null
  initialFocusSessionId?: string | null
  onCreateNewTimeline: () => void
  onSwitchSession: (sessionId: string) => Promise<void>
  onJumpToMessage: (sessionId: string, messageId: string) => Promise<void>
  onForkFromMessage: (sessionId: string, messageId: string, opts?: { title?: string }) => Promise<{ id: string } | null>
  onUpdateBranchMeta: (sessionId: string, patch: { title?: string; branchNote?: string; branchColor?: BranchColor | null }) => Promise<void>
  onDeleteSession: (sessionId: string, opts?: { cascadeChildren?: boolean }) => Promise<void>
  loadMessages: (sessionId: string) => Promise<BranchableMessage[]>
  resolveSpeaker?: (msg: BranchableMessage) => { name: string; isUser: boolean }
}

const SESSION_ROW_HEIGHT = 54
const MILESTONE_ROW_HEIGHT = 40
const BRANCH_SCOPE_STORAGE_KEY = 'qingyu.branchTree.scope'

type BranchTreeScope = 'current-tree' | 'all'

function readSavedBranchScope(): BranchTreeScope {
  try {
    const raw = window.localStorage.getItem(BRANCH_SCOPE_STORAGE_KEY)
    if (raw === 'all' || raw === 'current-tree') return raw
  } catch {
    // 忽略隐私模式或无 localStorage 环境
  }
  return 'current-tree'
}

function saveBranchScope(scope: BranchTreeScope): void {
  try {
    window.localStorage.setItem(BRANCH_SCOPE_STORAGE_KEY, scope)
  } catch {
    // 忽略持久化受限环境
  }
}

/**
 * 极简低学习成本「Git Graph 垂直轨道」剧情分支管理窗口（单聊/群聊通用视图）：
 * - 左侧紧凑 SVG 轨道（主干加粗描边、支线向下 45° 分出、自动复用列宽），无需拖拽缩放画布；
 * - 斑马纹列表行：点击分支立即切换，点击存档点或分叉点直跳对应楼层；
 * - 悬停展示轻量行内操作（分叉 / 双支对比 / 编辑色标备注 / 安全重挂删除）。
 */
function BranchTreeDialog({
  open,
  onClose,
  scopeKey,
  ownerName,
  sessions,
  currentSessionId,
  initialFocusSessionId,
  onCreateNewTimeline,
  onSwitchSession,
  onJumpToMessage,
  onForkFromMessage,
  onUpdateBranchMeta,
  onDeleteSession,
  loadMessages,
  resolveSpeaker,
}: BranchTreeDialogProps) {
  const [scope, setScopeState] = useState<BranchTreeScope>(() => readSavedBranchScope())
  const setScope = useCallback((next: BranchTreeScope) => {
    setScopeState(next)
    saveBranchScope(next)
  }, [])
  const [searchQuery, setSearchQuery] = useState('')
  const [compareIds, setCompareIds] = useState<[string | null, string | null]>([null, null])
  const [statusTip, setStatusTip] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 编辑节点弹窗状态
  const [editingSession, setEditingSession] = useState<BranchableSession | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editColor, setEditColor] = useState<BranchColor | null>(null)

  // 删除确认弹窗状态（K4 默认安全重挂，可选级联删除）
  const [deletingNode, setDeletingNode] = useState<BranchTreeNode | null>(null)
  const [cascadeDelete, setCascadeDelete] = useState(false)

  const listRef = useRef<HTMLDivElement>(null)

  const forest = useMemo(
    () => buildBranchForest(sessions, currentSessionId),
    [sessions, currentSessionId],
  )

  const visibleRoots = useMemo(() => {
    if (scope === 'current-tree' && forest.currentRootId) {
      const target = forest.roots.find((r) => r.id === forest.currentRootId)
      return target ? [target] : forest.roots
    }
    return forest.roots
  }, [forest, scope])

  const railTrees = useMemo(
    () => buildBranchRailGraph(visibleRoots, forest.activePathIds),
    [visibleRoots, forest.activePathIds],
  )

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const rowMatchesQuery = useCallback(
    (row: BranchRailRow): boolean => {
      if (!normalizedQuery) return false
      if (row.kind === 'session') {
        const hay = `${row.session.title} ${row.session.branchNote ?? ''} ${row.preview}`.toLowerCase()
        return hay.includes(normalizedQuery)
      }
      if (row.kind === 'checkpoint') {
        const hay = `${row.checkpoint?.label ?? ''} ${row.preview} 第${row.floor}楼`.toLowerCase()
        return hay.includes(normalizedQuery)
      }
      const hay = `第${row.floor}楼分叉 ${row.preview}`.toLowerCase()
      return hay.includes(normalizedQuery)
    },
    [normalizedQuery],
  )

  const matchedRowIds = useMemo(() => {
    const set = new Set<string>()
    if (!normalizedQuery) return set
    for (const tree of railTrees) {
      for (const row of tree.rows) {
        if (rowMatchesQuery(row)) set.add(row.id)
      }
    }
    return set
  }, [railTrees, normalizedQuery, rowMatchesQuery])

  // 打开弹窗时滚动到目标/当前分支行并清理临时状态
  useEffect(() => {
    if (!open) return
    setStatusTip(null)
    const targetSessionId = initialFocusSessionId ?? currentSessionId
    if (!targetSessionId) return
    const timer = window.setTimeout(() => {
      const el = listRef.current?.querySelector<HTMLElement>(
        `[data-branch-row-session="${targetSessionId}"]`,
      )
      if (typeof el?.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }, 30)
    return () => window.clearTimeout(timer)
  }, [open, initialFocusSessionId, currentSessionId])

  // 搜索命中时滚动到第一条命中行
  useEffect(() => {
    if (!open || !normalizedQuery || matchedRowIds.size === 0) return
    const firstId = Array.from(matchedRowIds)[0]
    const el = listRef.current?.querySelector<HTMLElement>(`[data-rail-row-id="${CSS.escape(firstId)}"]`)
    if (typeof el?.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [open, normalizedQuery, matchedRowIds])

  // Esc 快捷键关闭（子弹窗打开时优先关闭子弹窗）
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (editingSession) {
        e.stopPropagation()
        setEditingSession(null)
        return
      }
      if (deletingNode) {
        e.stopPropagation()
        setDeletingNode(null)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, editingSession, deletingNode, onClose])

  const showTransientTip = useCallback((msg: string) => {
    setStatusTip(msg)
    window.setTimeout(() => {
      setStatusTip((cur) => (cur === msg ? null : cur))
    }, 3500)
  }, [])

  const handleSwitch = useCallback(
    async (sessionId: string) => {
      if (sessionId !== currentSessionId) {
        await onSwitchSession(sessionId)
      }
      onClose()
    },
    [currentSessionId, onSwitchSession, onClose],
  )

  const handleJump = useCallback(
    async (sessionId: string, messageId: string | null) => {
      if (messageId) {
        await onJumpToMessage(sessionId, messageId)
      } else if (sessionId !== currentSessionId) {
        await onSwitchSession(sessionId)
      }
      onClose()
    },
    [currentSessionId, onJumpToMessage, onSwitchSession, onClose],
  )

  const handleForkLatest = useCallback(
    async (session: BranchableSession) => {
      if (busy) return
      setBusy(true)
      try {
        const msgs = await loadMessages(session.id)
        if (msgs.length === 0) {
          showTransientTip('该分支暂无消息，无法创建分支')
          return
        }
        const lastMsg = msgs[msgs.length - 1]
        const created = await onForkFromMessage(session.id, lastMsg.id)
        if (created) {
          showTransientTip(`已从「${session.title}」第 ${msgs.length} 楼创建新分支`)
        }
      } catch (err) {
        showTransientTip(`创建分支失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setBusy(false)
      }
    },
    [busy, loadMessages, onForkFromMessage, showTransientTip],
  )

  const handleForkCheckpoint = useCallback(
    async (session: BranchableSession, cp: SessionCheckpoint) => {
      if (busy) return
      setBusy(true)
      try {
        const created = await onForkFromMessage(session.id, cp.messageId, {
          title: `${session.title} · ${cp.label}`,
        })
        if (created) {
          showTransientTip(`已从存档点「${cp.label}」创建新分支`)
        }
      } catch (err) {
        showTransientTip(`创建分支失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setBusy(false)
      }
    },
    [busy, onForkFromMessage, showTransientTip],
  )

  const handleToggleCompare = useCallback(
    (sessionId: string) => {
      setCompareIds(([a, b]) => {
        if (a === sessionId) return [b, null]
        if (b === sessionId) return [a, null]
        if (!a && !b) {
          // 一步直达：未选任何分支时点击非当前分支，自动与当前激活分支并排对比
          if (currentSessionId && currentSessionId !== sessionId) {
            return [currentSessionId, sessionId]
          }
          return [sessionId, null]
        }
        if (!a) return [sessionId, b]
        if (!b) return [a, sessionId]
        return [a, sessionId]
      })
    },
    [currentSessionId],
  )

  const openEdit = useCallback((session: BranchableSession) => {
    setEditingSession(session)
    setEditTitle(session.title)
    setEditNote(session.branchNote ?? '')
    setEditColor(session.branchColor ?? null)
  }, [])

  const handleSaveEdit = async () => {
    if (!editingSession) return
    const trimmedTitle = editTitle.trim()
    if (!trimmedTitle) return
    setBusy(true)
    try {
      await onUpdateBranchMeta(editingSession.id, {
        title: trimmedTitle,
        branchNote: editNote.trim(),
        branchColor: editColor,
      })
      setEditingSession(null)
    } finally {
      setBusy(false)
    }
  }

  const openDelete = useCallback((treeNode: BranchTreeNode) => {
    setDeletingNode(treeNode)
    setCascadeDelete(false)
  }, [])

  const handleConfirmDelete = async () => {
    if (!deletingNode) return
    setBusy(true)
    try {
      const targetId = deletingNode.id
      await onDeleteSession(targetId, { cascadeChildren: cascadeDelete })
      setCompareIds(([a, b]) => [a === targetId ? null : a, b === targetId ? null : b])
      setDeletingNode(null)
    } finally {
      setBusy(false)
    }
  }

  const compareLeft = compareIds[0] ? sessions.find((s) => s.id === compareIds[0]) ?? null : null
  const compareRight = compareIds[1] ? sessions.find((s) => s.id === compareIds[1]) ?? null : null
  const isComparing = Boolean(compareLeft && compareRight)

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !editingSession && !deletingNode) {
          onClose()
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${ownerName} · 剧情分支树`}
    >
      <div
        className={cn(
          'h-[min(78vh,680px)] flex flex-col rounded-2xl border border-tavern-border bg-tavern-bg shadow-2xl overflow-hidden transition-[width] duration-200',
          isComparing ? 'w-[min(1200px,95vw)]' : 'w-[min(800px,94vw)]',
        )}
      >
        {/* 极简顶栏 */}
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-tavern-border-soft bg-tavern-bg-card">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-tavern-accent/12 text-tavern-accent flex items-center justify-center shrink-0">
              <GitBranch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-tavern-text truncate">
                {ownerName} · 剧情分支树
              </h2>
              <p className="text-[0.6875rem] text-tavern-text-muted">
                {forest.roots.length} 条时间线 · {sessions.length} 个对话分支
                {forest.totalCheckpoints > 0 ? ` · ${forest.totalCheckpoints} 个存档点` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {forest.roots.length > 1 && (
              <div className="inline-flex items-center rounded-lg border border-tavern-border-soft bg-tavern-bg-soft p-0.5 text-[0.6875rem]">
                <button
                  type="button"
                  onClick={() => setScope('current-tree')}
                  className={cn(
                    'px-2 py-1 rounded-[calc(0.375rem_-_1px)] transition-colors',
                    scope === 'current-tree'
                      ? 'bg-tavern-bg-card text-tavern-text shadow-sm font-medium'
                      : 'text-tavern-text-muted hover:text-tavern-text',
                  )}
                >
                  仅当前树
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={cn(
                    'px-2 py-1 rounded-[calc(0.375rem_-_1px)] transition-colors',
                    scope === 'all'
                      ? 'bg-tavern-bg-card text-tavern-text shadow-sm font-medium'
                      : 'text-tavern-text-muted hover:text-tavern-text',
                  )}
                >
                  全部
                </button>
              </div>
            )}

            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-tavern-text-muted absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选分支"
                aria-label="筛选分支"
                className="w-36 sm:w-44 pl-7 pr-6 py-1.5 rounded-lg text-xs bg-tavern-bg-soft border border-tavern-border-soft text-tavern-text placeholder:text-tavern-text-muted focus:outline-none focus:border-tavern-accent"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 p-0.5 text-tavern-text-muted hover:text-tavern-text"
                  aria-label="清空搜索"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                onCreateNewTimeline()
                onClose()
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-tavern-accent text-white hover:bg-tavern-accent-hover transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新时间线
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors"
              aria-label="关闭分支树"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* 主体区：左 Git-Graph 垂直轨道列表 + 右（可选）双支对照抽屉 */}
        <div className="flex-1 min-h-0 flex relative">
          <div ref={listRef} className="flex-1 min-w-0 overflow-y-auto">
            {railTrees.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-tavern-text-muted px-6 text-center">
                <GitBranch className="w-8 h-8 opacity-40" />
                <p className="text-sm text-tavern-text-soft">暂无对话分支</p>
                <p className="text-xs">在任意消息下方点击「新建分支」即可展开时间线轨道</p>
              </div>
            ) : (
              <div className="divide-y divide-tavern-border-soft/70">
                {railTrees.map((tree, treeIdx) => {
                  const railWidth = getRailColumnWidth(tree.maxLane)
                  const showTreeHeader = railTrees.length > 1

                  return (
                    <section key={tree.rootId} aria-label={`时间线 ${tree.rootTitle}`}>
                      {showTreeHeader && (
                        <div className="px-4 py-1.5 text-[0.6875rem] font-medium text-tavern-text-muted bg-tavern-bg-soft/80 border-b border-tavern-border-soft/60 flex items-center justify-between">
                          <span className="truncate">
                            时间线 {treeIdx + 1} · {tree.rootTitle}
                          </span>
                          <span>{tree.rows.filter((r) => r.kind === 'session').length} 个分支</span>
                        </div>
                      )}

                      <div role="list">
                        {tree.rows.map((row, rowIdx) => {
                          const rowHeight =
                            row.kind === 'session' ? SESSION_ROW_HEIGHT : MILESTONE_ROW_HEIGHT
                          const isZebra = rowIdx % 2 === 1
                          const isCurrentSession = row.kind === 'session' && row.treeNode.isCurrent
                          const isMatched = matchedRowIds.has(row.id)
                          const isDimmed = Boolean(normalizedQuery) && !isMatched
                          const compareSlot =
                            row.kind === 'session'
                              ? compareIds[0] === row.session.id
                                ? 'A'
                                : compareIds[1] === row.session.id
                                  ? 'B'
                                  : null
                              : null
                          const colorMeta = BRANCH_COLOR_META[row.color]

                          return (
                            <div
                              key={row.id}
                              role="listitem"
                              data-rail-row-id={row.id}
                              data-branch-row-session={row.kind === 'session' ? row.session.id : undefined}
                              onClick={() => {
                                if (row.kind === 'session') {
                                  void handleSwitch(row.session.id)
                                } else {
                                  void handleJump(row.session.id, row.targetMessageId)
                                }
                              }}
                              style={{ height: rowHeight }}
                              className={cn(
                                'group flex items-center pr-3 pl-1 cursor-pointer select-none transition-colors',
                                isCurrentSession
                                  ? 'bg-tavern-accent/10 hover:bg-tavern-accent/14'
                                  : isZebra
                                    ? 'bg-tavern-bg-soft/65 hover:bg-tavern-bg-hover/70'
                                    : 'bg-tavern-bg-card hover:bg-tavern-bg-hover/70',
                                isMatched && 'ring-1 ring-inset ring-tavern-accent/55',
                                isDimmed && 'opacity-40',
                              )}
                            >
                              {/* 左侧紧凑 Git-Graph SVG 轨道 */}
                              <BranchRailCell row={row} railWidth={railWidth} height={rowHeight} />

                              {/* 右侧行内容（按行类型精准分层） */}
                              {row.kind === 'session' && (
                                <div className="flex-1 min-w-0 flex items-center justify-between gap-3 pl-1.5">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className={cn(
                                          'text-[0.8125rem] truncate',
                                          isCurrentSession
                                            ? 'font-semibold text-tavern-text'
                                            : 'font-medium text-tavern-text',
                                        )}
                                      >
                                        {row.session.title}
                                      </span>
                                      {isCurrentSession && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[0.625rem] font-medium bg-tavern-accent text-white leading-none">
                                          当前
                                        </span>
                                      )}
                                      {row.session.branchNote?.trim() && (
                                        <span
                                          className={cn(
                                            'shrink-0 max-w-[140px] truncate px-1.5 py-0.5 rounded border text-[0.625rem] leading-none',
                                            colorMeta.badge,
                                          )}
                                        >
                                          {row.session.branchNote.trim()}
                                        </span>
                                      )}
                                      {compareSlot && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[0.625rem] font-medium bg-tavern-accent/15 text-tavern-accent leading-none">
                                          对比 {compareSlot}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[0.6875rem] text-tavern-text-muted mt-0.5 min-w-0">
                                      <span className="shrink-0 tabular-nums">{row.floor} 楼</span>
                                      {row.session.memoryEnabled && Boolean(row.session.memory?.trim()) && (
                                        <span
                                          className="shrink-0 inline-flex items-center text-tavern-accent/80"
                                          title="已启用长记忆"
                                        >
                                          <Brain className="w-3 h-3" />
                                        </span>
                                      )}
                                      {row.preview && (
                                        <span className="truncate opacity-85">{row.preview}</span>
                                      )}
                                    </div>
                                  </div>

                                  {/* 右侧时间 + 悬停轻量操作图标 */}
                                  <div className="shrink-0 flex items-center gap-1">
                                    <span className="text-[0.6875rem] text-tavern-text-muted tabular-nums group-hover:hidden">
                                      {formatTime(row.session.updatedAt)}
                                    </span>
                                    <div
                                      className={cn(
                                        'items-center gap-0.5',
                                        compareSlot ? 'flex' : 'hidden group-hover:flex group-focus-within:flex',
                                      )}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => void handleForkLatest(row.session)}
                                        className="p-1.5 rounded-md text-tavern-text-soft hover:text-tavern-accent hover:bg-tavern-bg-card transition-colors"
                                        title="从此分支最新处新建分支"
                                        aria-label={`从 ${row.session.title} 最新处分叉`}
                                      >
                                        <GitBranch className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleToggleCompare(row.session.id)}
                                        className={cn(
                                          'p-1.5 rounded-md transition-colors',
                                          compareSlot
                                            ? 'bg-tavern-accent/15 text-tavern-accent'
                                            : 'text-tavern-text-soft hover:text-tavern-accent hover:bg-tavern-bg-card',
                                        )}
                                        title={compareSlot ? '取消对比选择' : '选择该分支参与双支对比'}
                                        aria-label={`对比分支 ${row.session.title}`}
                                      >
                                        <ArrowLeftRight className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openEdit(row.session)}
                                        className="p-1.5 rounded-md text-tavern-text-soft hover:text-tavern-text hover:bg-tavern-bg-card transition-colors"
                                        title="编辑分支名称、备注与色标"
                                        aria-label={`编辑分支 ${row.session.title}`}
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      {sessions.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => openDelete(row.treeNode)}
                                          className="p-1.5 rounded-md text-tavern-text-soft hover:text-tavern-danger hover:bg-tavern-danger/10 transition-colors"
                                          title="删除此分支"
                                          aria-label={`删除分支 ${row.session.title}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              )}

                              {row.kind === 'checkpoint' && row.checkpoint && (
                                <div className="flex-1 min-w-0 flex items-center justify-between gap-2 pl-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <Bookmark className="w-3.5 h-3.5 text-tavern-accent shrink-0" />
                                    <span className="text-xs font-medium text-tavern-text truncate">
                                      {row.checkpoint.label}
                                    </span>
                                    <span className="shrink-0 text-[0.6875rem] text-tavern-text-muted tabular-nums">
                                      第 {row.floor} 楼
                                    </span>
                                    {row.preview && (
                                      <span className="text-[0.6875rem] text-tavern-text-muted truncate opacity-80 hidden sm:inline">
                                        {row.preview}
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="shrink-0 flex items-center gap-1"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => void handleForkCheckpoint(row.session, row.checkpoint!)}
                                      className="hidden group-hover:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] text-tavern-text-soft hover:text-tavern-accent hover:bg-tavern-bg-card transition-colors"
                                      title="从此存档点分叉"
                                    >
                                      <GitBranch className="w-3 h-3" />
                                      从此分叉
                                    </button>
                                  </div>
                                </div>
                              )}

                              {row.kind === 'fork' && (
                                <div className="flex-1 min-w-0 flex items-center gap-1.5 pl-1.5 text-[0.6875rem] text-tavern-text-muted">
                                  <GitBranch className="w-3 h-3 shrink-0 opacity-75" />
                                  <span className="shrink-0 font-medium text-tavern-text-soft tabular-nums">
                                    第 {row.floor} 楼分叉
                                  </span>
                                  {row.preview && (
                                    <span className="truncate opacity-80">{row.preview}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )
                })}
              </div>
            )}

            {/* 单选对比引导条或操作反馈提示 */}
            {(statusTip || (compareLeft && !compareRight)) && (
              <div className="sticky bottom-3 left-0 right-0 flex justify-center pointer-events-none px-4 mt-2">
                <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-tavern-bg-card/95 border border-tavern-border shadow-md text-xs text-tavern-text">
                  <span>
                    {statusTip ??
                      `已选「${compareLeft?.title}」作为对比 A，点击另一分支的对比按钮即可并排查看`}
                  </span>
                  {compareLeft && !compareRight && (
                    <button
                      type="button"
                      onClick={() => setCompareIds([null, null])}
                      className="text-tavern-text-muted hover:text-tavern-text underline"
                    >
                      取消
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 右侧双支对照抽屉（仅在选满 2 条分支时展开） */}
          {compareLeft && compareRight && (
            <BranchCompareDrawer
              scopeKey={scopeKey}
              fallbackSpeakerName={ownerName}
              sessions={sessions}
              leftSessionId={compareLeft.id}
              rightSessionId={compareRight.id}
              loadMessages={loadMessages}
              resolveSpeaker={resolveSpeaker}
              onChangeLeft={(sid) => setCompareIds(([, r]) => [sid, r])}
              onChangeRight={(sid) => setCompareIds(([l]) => [l, sid])}
              onSwitchToSession={(sid) => void handleSwitch(sid)}
              onClose={() => setCompareIds([null, null])}
            />
          )}
        </div>

        {/* 轻量底栏说明 */}
        <footer className="shrink-0 flex items-center justify-between gap-2 px-4 py-2 border-t border-tavern-border-soft bg-tavern-bg-card text-[0.6875rem] text-tavern-text-muted">
          <span className="truncate">
            点击分支立即切换 · 点击分叉点直跳对应楼层 · 悬停行可分叉或对比
          </span>
          <span className="shrink-0 hidden sm:inline">Esc 关闭</span>
        </footer>
      </div>

      {/* 编辑分支元数据弹窗 */}
      <Modal
        open={Boolean(editingSession)}
        onClose={() => setEditingSession(null)}
        title="编辑分支信息"
        width="md"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-tavern-text-soft mb-1.5">
              分支标题
            </label>
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              maxLength={80}
              className="w-full px-3 py-2 rounded-lg text-sm bg-tavern-bg-soft border border-tavern-border text-tavern-text focus:outline-none focus:border-tavern-accent"
              placeholder="例如：真结局线 · 拒绝交易"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-tavern-text-soft mb-1.5">
              剧情备注（可选）
            </label>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              maxLength={60}
              className="w-full px-3 py-2 rounded-lg text-sm bg-tavern-bg-soft border border-tavern-border text-tavern-text focus:outline-none focus:border-tavern-accent"
              placeholder="例如：如果当时选择隐瞒身份…"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-tavern-text-soft mb-1.5">
              轨道色标
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setEditColor(null)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs border transition-colors',
                  editColor === null
                    ? 'border-tavern-accent bg-tavern-accent/12 text-tavern-accent font-medium'
                    : 'border-tavern-border-soft text-tavern-text-muted hover:text-tavern-text',
                )}
              >
                自动
              </button>
              {BRANCH_COLORS.map((c) => {
                const meta = BRANCH_COLOR_META[c]
                const selected = editColor === c
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setEditColor(c)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors',
                      selected
                        ? 'border-tavern-accent bg-tavern-accent/12 text-tavern-text font-medium'
                        : 'border-tavern-border-soft text-tavern-text-soft hover:bg-tavern-bg-hover',
                    )}
                  >
                    <span className={cn('w-2.5 h-2.5 rounded-full', meta.dot)} />
                    {meta.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingSession(null)}
              className="px-3.5 py-1.5 rounded-lg text-xs text-tavern-text-soft hover:bg-tavern-bg-hover transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !editTitle.trim()}
              onClick={() => void handleSaveEdit()}
              className="px-4 py-1.5 rounded-lg text-xs font-medium bg-tavern-accent text-white hover:bg-tavern-accent-hover disabled:opacity-50 transition-colors"
            >
              保存
            </button>
          </div>
        </div>
      </Modal>

      {/* 删除分支确认弹窗（K4：默认安全重挂，可选级联删除） */}
      <Modal
        open={Boolean(deletingNode)}
        onClose={() => setDeletingNode(null)}
        title="删除分支确认"
        width="md"
      >
        {deletingNode && (
          <div className="space-y-4">
            <p className="text-sm text-tavern-text">
              确定要删除分支「<span className="font-semibold">{deletingNode.session.title}</span>」吗？该操作不可恢复。
            </p>

            {deletingNode.descendantCount > 0 && (
              <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-3 space-y-2.5">
                <p className="text-xs text-tavern-text-soft leading-relaxed">
                  该分支下还有 <span className="font-semibold text-tavern-text">{deletingNode.descendantCount}</span> 个子分支。
                  默认仅删除当前分支，其子分支会自动重挂到上级（或升级为独立时间线），保留原有的分叉摘要与剧情内容。
                </p>
                <label className="flex items-center gap-2 text-xs text-tavern-danger cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={cascadeDelete}
                    onChange={(e) => setCascadeDelete(e.target.checked)}
                    className="rounded border-tavern-border accent-tavern-danger"
                  />
                  <span>连同这 {deletingNode.descendantCount} 个子分支一起删除</span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeletingNode(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-tavern-text-soft hover:bg-tavern-bg-hover transition-colors"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-tavern-danger text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {cascadeDelete && deletingNode.descendantCount > 0
                  ? `确认删除共 ${deletingNode.descendantCount + 1} 条分支`
                  : '确认删除'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

/** 单聊剧情分支树弹窗 */
export function BranchTreeModal({
  open,
  onClose,
  character,
  initialFocusSessionId,
  onCreateNewTimeline,
}: BranchTreeModalProps) {
  // 修复 M13：显式登记弹层
  useOverlayRegistration(open)
  const sessions = useChatStore((s) => s.sessions)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const switchSession = useChatStore((s) => s.switchSession)
  const forkSession = useChatStore((s) => s.forkSession)
  const jumpToMessage = useChatStore((s) => s.jumpToMessage)
  const updateBranchMeta = useChatStore((s) => s.updateBranchMeta)
  const deleteSession = useChatStore((s) => s.deleteSession)

  const loadMessages = useCallback(
    (sessionId: string) => window.api.chat.listMessages(character.id, sessionId),
    [character.id],
  )
  const onSwitchSession = useCallback(
    (sessionId: string) => switchSession(sessionId, character),
    [switchSession, character],
  )
  const onJumpToMessage = useCallback(
    (sessionId: string, messageId: string) => jumpToMessage(character, sessionId, messageId),
    [jumpToMessage, character],
  )
  const onForkFromMessage = useCallback(
    (sessionId: string, messageId: string, opts?: { title?: string }) =>
      forkSession(character, sessionId, messageId, opts),
    [forkSession, character],
  )
  const onUpdateBranchMeta = useCallback(
    (sessionId: string, patch: { title?: string; branchNote?: string; branchColor?: BranchColor | null }) =>
      updateBranchMeta(character.id, sessionId, patch),
    [updateBranchMeta, character.id],
  )
  const onDeleteSession = useCallback(
    (sessionId: string, opts?: { cascadeChildren?: boolean }) =>
      deleteSession(character.id, sessionId, opts),
    [deleteSession, character.id],
  )

  return (
    <BranchTreeDialog
      open={open}
      onClose={onClose}
      scopeKey={`single:${character.id}`}
      ownerName={getDisplayName(character)}
      sessions={sessions}
      currentSessionId={currentSessionId}
      initialFocusSessionId={initialFocusSessionId}
      onCreateNewTimeline={onCreateNewTimeline}
      onSwitchSession={onSwitchSession}
      onJumpToMessage={onJumpToMessage}
      onForkFromMessage={onForkFromMessage}
      onUpdateBranchMeta={onUpdateBranchMeta}
      onDeleteSession={onDeleteSession}
      loadMessages={loadMessages}
    />
  )
}

/** 群聊剧情分支树弹窗（与单聊共用同一套 Git-Graph 垂直轨道与双支对照体验） */
export function GroupBranchTreeModal({
  open,
  onClose,
  group,
  initialFocusSessionId,
  onCreateNewTimeline,
}: GroupBranchTreeModalProps) {
  const sessions = useGroupChatStore((s) => s.sessions)
  const currentSessionId = useGroupChatStore((s) => s.currentSessionId)
  const switchSession = useGroupChatStore((s) => s.switchSession)
  const forkSession = useGroupChatStore((s) => s.forkSession)
  const jumpToMessage = useGroupChatStore((s) => s.jumpToMessage)
  const updateBranchMeta = useGroupChatStore((s) => s.updateBranchMeta)
  const deleteSession = useGroupChatStore((s) => s.deleteSession)
  const characters = useCharacterStore((s) => s.characters)

  const charNameMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of characters) map.set(c.id, getDisplayName(c))
    return map
  }, [characters])

  const loadMessages = useCallback(
    (sessionId: string) => window.api.group.listMessages(group.id, sessionId),
    [group.id],
  )
  const resolveSpeaker = useCallback(
    (msg: BranchableMessage) => {
      if (msg.characterId === '__user__' || msg.role === 'user') {
        return { name: '你', isUser: true }
      }
      if (msg.characterId === '__narrator__' || msg.characterId === '__free__') {
        return { name: '旁白', isUser: false }
      }
      return {
        name: (msg.characterId ? charNameMap.get(msg.characterId) : undefined) ?? group.name,
        isUser: false,
      }
    },
    [charNameMap, group.name],
  )
  const onSwitchSession = useCallback(
    (sessionId: string) => switchSession(group.id, sessionId),
    [switchSession, group.id],
  )
  const onJumpToMessage = useCallback(
    (sessionId: string, messageId: string) => jumpToMessage(group.id, sessionId, messageId),
    [jumpToMessage, group.id],
  )
  const onForkFromMessage = useCallback(
    (sessionId: string, messageId: string, opts?: { title?: string }) =>
      forkSession(group.id, sessionId, messageId, opts),
    [forkSession, group.id],
  )
  const onUpdateBranchMeta = useCallback(
    (sessionId: string, patch: { title?: string; branchNote?: string; branchColor?: BranchColor | null }) =>
      updateBranchMeta(group.id, sessionId, patch),
    [updateBranchMeta, group.id],
  )
  const onDeleteSession = useCallback(
    (sessionId: string, opts?: { cascadeChildren?: boolean }) =>
      deleteSession(group.id, sessionId, opts),
    [deleteSession, group.id],
  )

  return (
    <BranchTreeDialog
      open={open}
      onClose={onClose}
      scopeKey={`group:${group.id}`}
      ownerName={group.name}
      sessions={sessions}
      currentSessionId={currentSessionId}
      initialFocusSessionId={initialFocusSessionId}
      onCreateNewTimeline={onCreateNewTimeline}
      onSwitchSession={onSwitchSession}
      onJumpToMessage={onJumpToMessage}
      onForkFromMessage={onForkFromMessage}
      onUpdateBranchMeta={onUpdateBranchMeta}
      onDeleteSession={onDeleteSession}
      loadMessages={loadMessages}
      resolveSpeaker={resolveSpeaker}
    />
  )
}
