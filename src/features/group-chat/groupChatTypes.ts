/**
 * 群聊 store 的界面状态与动作契约（结构阶段 4B 由 `src/store/groupChatTypes.ts` 迁入）。
 *
 * 状态定义归群聊 feature；`src/store/useGroupChatStore.ts` 仍是页面消费的稳定状态入口。
 */
import type { BranchColor, GroupChat, GroupMessage, GroupSession, Preset, MemoryFactRecord, NarrativeMode, SessionCheckpoint } from '../../../shared/types'
import type { BudgetLoreItem, LorebookDiagnostics } from '../../../shared/chat-core/lorebook'
import type { GroupContextBuildResult } from '../../store/groupChatContext'
import type { FactSearchHit } from '../../../shared/domain/semanticFacts'

/** 群聊 store 的完整状态与动作接口 */
export interface GroupChatState {
  groupChats: GroupChat[]
  currentGroup: GroupChat | null
  sessions: GroupSession[]
  currentSessionId: string | null
  messages: GroupMessage[]
  isStreaming: boolean
  currentStreamingCharId: string | null
  error: string | null
  /** 正在执行长记忆总结的会话键（`${groupId}:${sessionId}`），无任务时为 null */
  summarizingMemoryKey: string | null
  /** 最近一次长记忆总结的失败原因（key 标记归属会话，避免跨会话串提示） */
  memorySummaryError: { key: string; message: string } | null
  /** 待定位滚动的消息 ID（由分支树点击存档点/分叉点触发，GroupChatPage 消费后清零） */
  pendingScrollMessageId: string | null
  /** 刚跳转定位的高亮消息 ID（柔和闪烁提示 2.4 秒后清零） */
  highlightedMessageId: string | null

  loadGroups: () => Promise<void>
  setCurrentGroup: (group: GroupChat) => void
  saveGroup: (group: GroupChat) => Promise<void>
  deleteGroup: (id: string) => Promise<void>
  selectGroup: (groupId: string) => Promise<void>

  loadSessions: (groupId: string) => Promise<void>
  createSession: (groupId: string) => Promise<void>
  /** 从指定消息原子分叉新群聊会话并自动切换 */
  forkSession: (
    groupId: string,
    sourceSessionId: string,
    branchMessageId: string,
    opts?: {
      title?: string
      branchNote?: string
      branchColor?: BranchColor
      memoryPolicy?: 'auto' | 'inherit' | 'clear'
    },
  ) => Promise<GroupSession | null>
  switchSession: (groupId: string, sessionId: string) => Promise<void>
  /** 切换会话并定位滚动到指定消息（用于分支树存档点/分叉点直达） */
  jumpToMessage: (groupId: string, sessionId: string, messageId: string) => Promise<void>
  clearPendingScroll: () => void
  setHighlightedMessage: (messageId: string | null) => void
  /** 保存或更新群聊会话某条消息的剧情存档点 */
  saveCheckpoint: (groupId: string, sessionId: string, messageId: string, label: string) => Promise<SessionCheckpoint | null>
  /** 删除群聊剧情存档点 */
  removeCheckpoint: (groupId: string, sessionId: string, messageIdOrCheckpointId: string) => Promise<void>
  /** 更新群聊分支展示元信息（标题 / 备注 / 色标） */
  updateBranchMeta: (
    groupId: string,
    sessionId: string,
    patch: { title?: string; branchNote?: string; branchColor?: BranchColor | null },
  ) => Promise<void>
  deleteSession: (groupId: string, sessionId: string, opts?: { cascadeChildren?: boolean }) => Promise<void>
  renameSession: (groupId: string, sessionId: string, title: string) => Promise<void>
  setSessionPersona: (personaId: string | null) => Promise<void>
  setSessionNarrativeMode: (mode: NarrativeMode) => Promise<void>
  /** 更新当前群聊会话的世界状态。 */
  updateNarrativeSession: (patch: Pick<GroupSession, 'memoryCurrentState'>) => Promise<void>
  /** 会话级“下一步方向”开关（流式期间也允许切换，只影响下一次完成的回复）。 */
  setDialogueDirections: (enabled: boolean) => Promise<void>

  loadMessages: (groupId: string, sessionId: string) => Promise<void>
  sendMessage: (content: string, images: string[], targetCharId?: string, replyToId?: string | null) => Promise<void>
  sendPollingRound: (charId: string) => Promise<void>
  /** 让指定群成员仅根据当前上下文回复一次，不启动或推进自动接力。 */
  triggerCharacterReply: (charId: string) => Promise<void>
  stopStreaming: () => void
  clearChat: (groupId: string) => Promise<void>
  clearMessages: () => void
  deleteMessage: (groupId: string, sessionId: string, messageId: string) => Promise<void>
  editMessage: (groupId: string, sessionId: string, messageId: string, content: string) => Promise<void>
  regenerateMessage: (messageId: string) => Promise<void>
  translateMessage: (messageId: string) => Promise<void>
  insertCharacterMessage: (charId: string, content: string) => Promise<void>
  /** 插入系统开场旁白（不触发 AI 回复；speakerKind narrator） */
  insertNarrationMessage: (content: string) => Promise<void>

  buildGroupContext: (targetCharId?: string, preset?: Preset | null, opts?: {
    configuration?: import('../../../shared/chatConnection').ChatConfigurationSnapshot
    spatialContext?: import('../../../shared/spatial').SpatialGroupContext | null
    trackUsage?: boolean
    lorebookDiagnosticsMode?: 'live' | 'preview'
  }) => { role: 'system' | 'user' | 'assistant'; content: string }[]
  buildGroupContextReport: (targetCharId?: string, preset?: Preset | null) => GroupContextBuildResult
  ensureLorebooksLoaded: (lorebookIds: string[]) => Promise<void>
  /** 语义触发（向量 RAG）命中条目缓存：群聊发言前预取，buildGroupContext 合并注入（不持久化） */
  _semanticLoreHits: BudgetLoreItem[]
  /** 最近一次世界书向量检索是否成功；用于区分“零命中”与“服务不可用”。 */
  _semanticLoreAvailable: boolean | undefined
  /** 记忆事实语义检索命中缓存（不持久化） */
  _semanticFactsHits: Array<FactSearchHit | string>
  /** 上一轮真实发送的世界书触发轨迹（仅内存）。 */
  lastLorebookDiagnostics: LorebookDiagnostics | null
  lastLorebookDiagnosticsSessionId: string | null

  toggleMemory: (groupId: string, sessionId: string, enabled: boolean) => Promise<void>
  setMemoryMode: (groupId: string, sessionId: string, mode: 'manual' | 'auto', interval?: number) => Promise<void>
  /** 手动维护当前群聊会话的关键事实，并使旧事实向量失效 */
  updateMemoryFacts: (groupId: string, sessionId: string, facts: MemoryFactRecord[]) => Promise<void>
  triggerMemorySummary: () => Promise<void>
}

/** zustand store 的 set/get 类型（供拆分出的模块级函数使用） */
export type GroupStoreSet = (
  partial: Partial<GroupChatState> | GroupChatState | ((state: GroupChatState) => Partial<GroupChatState> | GroupChatState),
) => void
export type GroupStoreGet = () => GroupChatState
