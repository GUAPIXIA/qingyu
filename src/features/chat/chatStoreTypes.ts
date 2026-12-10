/**
 * 单聊 store 的界面状态与动作接口（原 shared/chat-core/chatTypes.ts，阶段 1 迁入渲染层）。
 *
 * 结构优化目标：界面状态归 `src/features/chat`，跨宿主 DTO 留在 shared。
 * 共享侧保留的纯 DTO 见 `shared/chat-core/chatTypes.ts`（ContextMessage）。
 */
import type {
  Message,
  Character,
  Preset,
  Lorebook,
  RegexRule,
  SessionPreview,
  ChatSession,
  MemoryFactRecord,
  NarrativeMode,
  MessageGenerationKind,
  ResponsePolicy,
  BranchColor,
  SessionCheckpoint,
} from '../../../shared/types'
import type { BudgetLoreItem, LorebookDiagnostics } from '../../../shared/chat-core/lorebook'
import type { BuildResult } from '../../../shared/chat-core/contextBuilder'
import type { ContextMessage } from '../../../shared/chat-core/chatTypes'
import type { FactSearchHit } from '../../../shared/domain/semanticFacts'
import type { RequestBudget } from '../../../shared/modelOutputProfile'

export type ImageGenerationStage = 'prompting' | 'generating'

/** 仅存在于渲染进程内的生图任务，不写入会话文件。 */
export interface ImageGenerationJob {
  id: string
  characterId: string
  sessionId: string
  stage: ImageGenerationStage
  startedAt: number
}

/** 单聊 store 的完整状态与动作接口 */
export interface ChatState {
  messages: Message[]
  sessions: SessionPreview[]
  currentSessionId: string | null
  isStreaming: boolean
  currentRequestId: string | null
  error: string | null
  pendingImageGenerations: Record<string, ImageGenerationJob>
  /** 正在执行长记忆总结的会话键（`${characterId}:${sessionId}`），无任务时为 null */
  summarizingMemoryKey: string | null
  /** 最近一次长记忆总结的失败原因（key 标记归属会话，避免跨会话串提示） */
  memorySummaryError: { key: string; message: string } | null
  activePresetId: string | null
  /** 已激活的世界书 ID 列表（支持多选） */
  activeLorebookIds: string[]
  /** 全局翻译状态：messageId -> 翻译结果 */
  translatingMessages: Record<string, { status: 'translating' | 'done' | 'error'; content: string; errorMsg?: string; source?: import('../../../shared/featureSource').FeatureSource; language?: string }>
  /** 哪些消息正在显示翻译（替换原文） */
  showTranslationIds: Set<string>
  /** 当前处于编辑态的消息 ID（提升到 store，避免 Virtuoso 重挂载丢失本地编辑状态） */
  editingMessageId: string | null
  /** 待定位滚动的消息 ID（由分支树点击存档点/分叉点触发，ChatPage 消费后清零） */
  pendingScrollMessageId: string | null
  /** 刚跳转定位的高亮消息 ID（柔和闪烁提示 2 秒后清零） */
  highlightedMessageId: string | null
  loadSessions: (characterId: string) => Promise<void>
  createSession: (characterId: string, title?: string) => Promise<ChatSession | null>
  /** 从指定消息原子分叉新会话并自动切换 */
  forkSession: (
    character: Character,
    sourceSessionId: string,
    branchMessageId: string,
    opts?: {
      title?: string
      branchNote?: string
      branchColor?: BranchColor
      memoryPolicy?: 'auto' | 'inherit' | 'clear'
    },
  ) => Promise<ChatSession | null>
  switchSession: (sessionId: string, character: Character) => Promise<void>
  /** 切换会话并定位滚动到指定消息（用于分支树存档点/分叉点直达） */
  jumpToMessage: (character: Character, sessionId: string, messageId: string) => Promise<void>
  clearPendingScroll: () => void
  setHighlightedMessage: (messageId: string | null) => void
  /** 保存或更新当前会话某条消息的剧情存档点 */
  saveCheckpoint: (characterId: string, sessionId: string, messageId: string, label: string) => Promise<SessionCheckpoint | null>
  /** 删除剧情存档点 */
  removeCheckpoint: (characterId: string, sessionId: string, messageIdOrCheckpointId: string) => Promise<void>
  /** 更新分支展示元信息（标题 / 备注 / 色标） */
  updateBranchMeta: (
    characterId: string,
    sessionId: string,
    patch: { title?: string; branchNote?: string; branchColor?: BranchColor | null },
  ) => Promise<void>
  deleteCurrentSession: (characterId: string) => Promise<void>
  /** 删除指定会话（支持 K4 安全重挂或显式级联删除子分支） */
  deleteSession: (characterId: string, sessionId: string, opts?: { cascadeChildren?: boolean }) => Promise<void>
  renameSession: (characterId: string, sessionId: string, title: string) => Promise<void>
  toggleMemory: (characterId: string, sessionId: string, enabled: boolean) => Promise<void>
  setMemoryMode: (characterId: string, sessionId: string, mode: 'manual' | 'auto', interval?: number) => Promise<void>
  /** 手动维护当前会话的关键事实，并使旧事实向量失效 */
  updateMemoryFacts: (characterId: string, sessionId: string, facts: MemoryFactRecord[]) => Promise<void>
  triggerMemorySummary: (character: Character) => Promise<string | null>
  getStats: (characterId: string, sessionId: string) => Promise<{
    totalMessages: number; userMessages: number; assistantMessages: number
    totalChars: number; durationStr: string
  } | null>
  loadMessages: (character: Character) => Promise<void>
  sendMessage: (content: string, images: string[], character: Character, preset: Preset | null, lorebooks: Lorebook[], replyToId?: string, generationKind?: MessageGenerationKind) => Promise<boolean>
  /** 添加独立消息（不触发 AI 回复，用于生图等） */
  addStandaloneMessage: (content: string, images: string[], character: Character, role?: 'user' | 'assistant' | 'system', sessionId?: string) => Promise<void>
  /** 同一角色会话只允许一个生图任务；冲突时返回 null。 */
  beginImageGeneration: (characterId: string, sessionId: string, stage: ImageGenerationStage) => ImageGenerationJob | null
  updateImageGeneration: (id: string, stage: ImageGenerationStage) => void
  finishImageGeneration: (id: string) => void
  stopStreaming: () => void
  regenerateMessage: (messageId: string, character: Character, preset: Preset | null, lorebooks: Lorebook[]) => Promise<void>
  /** 切换消息的 Swipe 候选 */
  swipeMessage: (messageId: string, direction: number, character: Character) => Promise<void>
  /** 继续续写：让 AI 从截断处继续生成，追加到现有消息末尾 */
  continueMessage: (messageId: string, character: Character, preset: Preset | null, lorebooks: Lorebook[]) => Promise<void>
  editMessage: (messageId: string, newContent: string, character: Character) => Promise<void>
  /** 更新消息的图片（用于重新生图） */
  updateMessageImages: (messageId: string, images: string[]) => Promise<void>
  deleteMessage: (messageId: string, character: Character) => Promise<void>
  clearChat: (characterId: string) => Promise<void>
  clearMessages: () => void
  setActivePreset: (id: string | null, characterId?: string) => void
  setActiveLorebooks: (ids: string[], characterId?: string) => void
  /** 保存世界书绑定到角色（作为新会话的默认值），仅在角色编辑器或用户明确操作时调用 */
  saveLorebookBinding: (characterId: string, ids: string[]) => Promise<void>
  applyRegex: (text: string, scope: 'input' | 'output', rules: RegexRule[]) => string
  buildContext: (character: Character, preset: Preset | null, opts?: {
    configuration?: import('../../../shared/chatConnection').ChatConfigurationSnapshot
    spatialContext?: import('../../../shared/contextTypes').ContextBuildData['spatialContext']
    continuation?: boolean
    narrativeMode?: NarrativeMode
    trackUsage?: boolean
    generationType?: 'normal' | 'continue' | 'impersonate' | 'swipe' | 'regenerate' | 'quiet'
    lorebookDiagnosticsMode?: 'live' | 'preview'
  }) => {
    messages: ContextMessage[]
    requestMaxTokens: number
    requestBudget: RequestBudget
    responsePolicy: ResponsePolicy
    responseIntent: ResponsePolicy['mode'] | null
    sceneFactor: number
    spatialContext?: BuildResult['spatialContext']
  }
  buildContextReport: (character: Character, preset: Preset | null, opts?: {
    spatialContext?: import('../../../shared/contextTypes').ContextBuildData['spatialContext']
    continuation?: boolean
    generationType?: 'normal' | 'continue' | 'impersonate' | 'swipe' | 'regenerate' | 'quiet'
  }) => BuildResult
  /** 启动 AI 翻译（全局状态，页面切换不中断） */
  translateMessage: (messageId: string, content: string) => void
  /** 切换翻译显示 */
  toggleTranslation: (messageId: string) => void
  /** 创建带开场白的新会话（统一入口，避免逻辑分散） */
  createSessionWithGreeting: (character: Character, greeting?: string) => Promise<ChatSession | null>
  /** 更新会话字段（如 personaId），同步后端和本地 state */
  updateSessionField: (characterId: string, sessionId: string, field: string, value: unknown) => Promise<void>
  /** P-7 修复：本地 patch 会话元数据（title/messageCount/lastMessage 等），
   *  避免 editMessage/deleteMessage/clearChat 后全量 listSessions（主进程要扫描每个会话文件） */
  patchLocalSession: (sessionId: string, patch: Partial<SessionPreview>) => void
  /** 向当前会话插入开场白消息（变量替换 + 保存），用于开场白选择/清空后重插 */
  insertGreetingMessage: (character: Character, greeting: string) => Promise<void>
  /** P-7 修复：加载当前激活的 preset 与世界书（regenerate/continue 共用，消除三处重复） */
  getActiveChatConfig: () => Promise<{ preset: Preset | null; lorebooks: Lorebook[] }>
  /** 从当前会话同步世界书到 activeLorebookIds（不持久化，仅读取） */
  syncLorebooksFromCurrentSession: (character: Character) => void
  /** 语义触发（向量 RAG）命中条目缓存：发送消息时预取，buildContext 合并注入（不持久化） */
  _semanticLoreHits: BudgetLoreItem[]
  /** 最近一次世界书向量检索是否成功；用于区分“零命中”与“服务不可用”。 */
  _semanticLoreAvailable: boolean | undefined
  /** 记忆事实语义检索命中缓存：仅注入相关事实（不持久化） */
  _semanticFactsHits: Array<FactSearchHit | string>
  /** 上次上下文构建的用量（P1-3 预警用，不持久化） */
  lastContextUsage: { used: number; max: number } | null
  /** 上一轮真实发送的世界书触发轨迹（仅内存）。 */
  lastLorebookDiagnostics: LorebookDiagnostics | null
  lastLorebookDiagnosticsSessionId: string | null
}

/** zustand store 的 set/get 类型（供拆分出的模块级函数使用） */
export type StoreSet = (
  partial: Partial<ChatState> | ChatState | ((state: ChatState) => Partial<ChatState> | ChatState),
) => void
export type StoreGet = () => ChatState

/**
 * 阶段 4B：单聊 store 的完整状态。
 * `messagesLoading`（UEX-P1-34 清空-加载空窗期加载态）是仅本 store 使用的可选扩展字段，
 * 不进共享 `ChatState`；动作实现拆分到 features/chat 后，类型随动作契约一起放在本文件。
 */
export type ChatStoreState = ChatState & { messagesLoading?: boolean }

/** 拆分出的单聊动作模块使用的 set/get（含 messagesLoading 扩展） */
export type ChatStoreSet = (
  partial: Partial<ChatStoreState> | ChatStoreState | ((state: ChatStoreState) => Partial<ChatStoreState> | ChatStoreState),
) => void
export type ChatStoreGet = () => ChatStoreState