import { lazy, Suspense, useEffect, useRef, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { useChatStore } from '../store/useChatStore'
import { useCharacterStore } from '../store/useCharacterStore'
import { isConnectionConfigured } from '../utils/defaults'
import { useSettingsStore } from '../store/useSettingsStore'
import { usePersonaStore } from '../store/usePersonaStore'
import { MessageBubble } from '../components/chat/MessageBubble'
import { ChatInput } from '../components/chat/ChatInput'
import { ChatGreetingPickerModal } from '../components/chat/ChatGreetingPickerModal'
import { ChatWelcomeGuide } from '../components/chat/ChatWelcomeGuide'
import { EmptyState } from '../components/common/EmptyState'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { ChatHeader } from '../components/chat/ChatHeader'
import { SpatialBoardPane } from '../components/chat/SpatialBoardPane'
import { QuickSettingsPanel } from '../components/chat/QuickSettingsPanel'
import { BackgroundPanel, PRESET_GRADIENTS } from '../components/chat/BackgroundPanel'
import { ContextViewer } from '../components/chat/ContextViewer'
import { StatusBar } from '../components/chat/StatusBar'
import { cn } from '../lib/utils'
import { logError } from '../lib/logger'
import { countChars } from '../utils/charCounter'
import { getDisplayName } from '../../shared/chat-core/variables'
import { getEffectiveLorebookIds } from '../../shared/chat-core/lorebook'
import { downloadFile } from '../utils/download'
import { charAssetUrl } from '../utils/asset'
// UEX-P2-12：会话滚动位置记忆（切走再回来恢复原滚动位置）
import { chatScrollKey, useSessionScrollMemory } from '../utils/scrollMemory'
import type { Message } from '../../shared/types'
import { resolveDialogueDirectionsEnabled } from '../../shared/dialogueDirections'
import { computeMessageWidgetWindow } from '../../shared/chat-core/widgetExtractor'
import { buildBranchesByMessageId } from '../../shared/chat-core/branchTree'
import { resolveDisplayRegexRules } from '../../shared/chat-core/regex'
import { resolveFrontendCardSettings } from '../../shared/defaults'
import { useRegexStore } from '../store/useRegexStore'
import { findLatestActionableSingleDirectionMessageId, findLatestActionableSingleReplyId } from '../components/chat/dialogueDirectionView'
import {
  MessageSquare,
  Users,
  Sparkles,
  X,
  AlertTriangle,
  Image as ImageIcon,
  Loader2,
} from 'lucide-react'
import type { ImageGenerationStage } from '../features/chat/chatStoreTypes'

/** 长对话摘要引导提示的消息数阈值 */
const MEMORY_HINT_THRESHOLD = 40

const BranchTreeModal = lazy(() =>
  import('../components/chat/branch/BranchTreeModal').then((m) => ({ default: m.BranchTreeModal })),
)

export function ImageGenerationPlaceholder({ stage }: { stage: ImageGenerationStage }) {
  // 修复 M7：不绑定具体后端名（ComfyUI 只是可选实现之一）
  const label = stage === 'prompting'
    ? '正在分析场景并生成提示词'
    : '正在生成图片'
  return (
    <div className="px-4 pb-4 pt-1 animate-fade-in-up">
      <div
        role="status"
        aria-label={label}
        aria-live="polite"
        className="mx-auto flex max-w-sm items-center gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--color-accent)_25%,transparent)] bg-tavern-bg-card p-3 shadow-[0_12px_34px_rgba(24,20,38,0.12)]"
      >
        <div
          data-testid="image-generation-icon"
          className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-tavern-border-soft bg-tavern-bg-soft"
        >
          <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-[color-mix(in_srgb,var(--color-accent)_5%,transparent)] via-transparent to-[color-mix(in_srgb,var(--color-accent)_15%,transparent)]" />
          <ImageIcon className="relative h-5 w-5 text-tavern-accent" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-tavern-accent shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-accent)_12%,transparent)]" />
            <p className="text-sm font-medium text-tavern-text">{label}</p>
          </div>
          <p className="mt-1 text-xs text-tavern-text-muted">
            {stage === 'prompting' ? '正在整理人物、场景与构图信息…' : '本地工作流处理中，完成后会在这里显示…'}
          </p>
        </div>
        <Loader2
          data-testid="image-generation-loader"
          className="ml-auto mr-1 h-5 w-5 shrink-0 animate-spin text-tavern-accent"
          aria-hidden
        />
      </div>
    </div>
  )
}

export function ChatPage() {
  const navigate = useNavigate()
  // P1 修复：选择性订阅 store 字段（此前无选择器订阅整个 store，
  // 任何字段变化都全页重渲染——流式 50ms flush 时每秒 20 次整树协调）
  const messages = useChatStore((s) => s.messages)
  // UEX-P1-34：切会话「清空 → 加载」空窗期的加载态（渲染加载占位，避免假空态）
  const messagesLoading = useChatStore((s) => s.messagesLoading)
  const sessions = useChatStore((s) => s.sessions)
  const isStreaming = useChatStore((s) => s.isStreaming)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const pendingImageGenerations = useChatStore((s) => s.pendingImageGenerations)
  const activeLorebookIds = useChatStore((s) => s.activeLorebookIds)
  const loadMessages = useChatStore((s) => s.loadMessages)
  const clearChat = useChatStore((s) => s.clearChat)
  const clearMessages = useChatStore((s) => s.clearMessages)
  const loadSessions = useChatStore((s) => s.loadSessions)
  const switchSession = useChatStore((s) => s.switchSession)
  const pendingScrollMessageId = useChatStore((s) => s.pendingScrollMessageId)
  const highlightedMessageId = useChatStore((s) => s.highlightedMessageId)
  const clearPendingScroll = useChatStore((s) => s.clearPendingScroll)
  const setHighlightedMessage = useChatStore((s) => s.setHighlightedMessage)
  const setActiveLorebooks = useChatStore((s) => s.setActiveLorebooks)
  const updateSessionField = useChatStore((s) => s.updateSessionField)
  const { currentCharacter } = useCharacterStore()
  const { settings, loaded, getActiveProfile } = useSettingsStore()
  const { loadPersonas } = usePersonaStore()
  const regexRules = useRegexStore((s) => s.rules)
  const refreshRegexRules = useRegexStore((s) => s.refreshRules)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [showCleanupHistoryConfirm, setShowCleanupHistoryConfirm] = useState(false)
  const [showQuickSettings, setShowQuickSettings] = useState(false)
  const [showBgPanel, setShowBgPanel] = useState(false)
  const [showContextViewer, setShowContextViewer] = useState(false)
  const [showSpatialBoard, setShowSpatialBoard] = useState(false)
  const [showBranchTree, setShowBranchTree] = useState(false)
  const [branchTreeFocusSessionId, setBranchTreeFocusSessionId] = useState<string | null>(null)
  const [openSpatialAssistant, setOpenSpatialAssistant] = useState(false)
  const requestSpatialCloseRef = useRef<() => void>(() => {})
  const [greetingPickerOpen, setGreetingPickerOpen] = useState(false)
  const [selectedGreeting, setSelectedGreeting] = useState('')
  // 世界书绑定确认弹窗
  const [showLorebookConfirm, setShowLorebookConfirm] = useState(false)
  const [pendingLorebookIds, setPendingLorebookIds] = useState<string[]>([])
  // 长对话摘要引导提示：记录已关闭提示的会话 ID
  const [memoryHintDismissed, setMemoryHintDismissed] = useState<string | null>(null)
  /** 引用回复：被引用的目标消息（P1-5） */
  const [replyToMessage, setReplyToMessage] = useState<Message | null>(null)
  const pendingSessionCallbackRef = useRef<(() => void) | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const virtuosoRef = useRef<VirtuosoHandle>(null)
  // 自动滚动「粘性跟随」：流式开始后开启，用户主动上滚阅读历史时关闭，回到底部时恢复。
  // 旧逻辑只在 isStreaming 期间滚动，但收尾正文/操作栏/续写按钮/方向卡片都在流式结束后
  // 才渲染增高，followOutput 又只响应「新增条目」，导致回复尾部被顶出视口需手动下滚。
  const followOutputRef = useRef(false)
  const scrollerElRef = useRef<HTMLElement | null>(null)
  const lastScrollTopRef = useRef(0)
  // 悬浮输入区：顶部/底部工具条改为覆盖层后，需要把输入区高度补进消息列表底部余量，
  // 否则最后一条消息会被悬浮胶囊盖住。用 ResizeObserver 跟随输入区高度（引用条/快捷回复会变高）。
  const [composerEl, setComposerEl] = useState<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(0)
  useEffect(() => {
    if (!composerEl) return
    const update = () => setComposerHeight(Math.ceil(composerEl.getBoundingClientRect().height))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(composerEl)
    return () => observer.disconnect()
  }, [composerEl])
  // UEX-P2-12：按 sessionId 记忆滚动位置——滚动即记录，回来且消息加载完成后恢复
  const scrollMemory = useSessionScrollMemory({
    key: currentCharacter && currentSessionId ? chatScrollKey(currentCharacter.id, currentSessionId) : null,
    ready: !messagesLoading,
  })
  // 稳定回调单独取出：供自动滚动 effect 作依赖（scrollMemory 对象每次渲染都是新引用）
  const { isRestoring } = scrollMemory
  // 背景图片拖拽状态
  const [isDraggingBg, setIsDraggingBg] = useState(false)
  const bgImgRef = useRef<HTMLImageElement>(null)
  const bgDragRef = useRef({ startX: 0, startY: 0, startPosX: 0, startPosY: 0 })

  const activeProfile = getActiveProfile()
  const isConnected = isConnectionConfigured(activeProfile)
  const currentImageGeneration = useMemo(() => {
    if (!currentCharacter || !currentSessionId) return null
    return Object.values(pendingImageGenerations).find(
      (job) => job.characterId === currentCharacter.id && job.sessionId === currentSessionId,
    ) ?? null
  }, [pendingImageGenerations, currentCharacter, currentSessionId])

  // 长对话且未开启长记忆时，引导开启自动摘要（节省 token + 保持主题连贯）
  const currentChatSession = sessions.find(s => s.id === currentSessionId)
  const showMemoryHint = !!currentCharacter && !!currentSessionId
    && messages.length >= MEMORY_HINT_THRESHOLD
    && !!currentChatSession && !currentChatSession.memoryEnabled
    && memoryHintDismissed !== currentSessionId

  const handleEnableAutoMemory = async () => {
    if (!currentCharacter || !currentSessionId) return
    setMemoryHintDismissed(currentSessionId)
    try {
      const store = useChatStore.getState()
      await store.toggleMemory(currentCharacter.id, currentSessionId, true)
      await store.setMemoryMode(currentCharacter.id, currentSessionId, 'auto')
    } catch (e) {
      logError('ChatPage:enableAutoMemory', e)
    }
  }

  // 上下文上限预警（P1-3）：读取最近一次 buildContext 的用量
  const lastContextUsage = useChatStore((s) => s.lastContextUsage)
  const contextUsage = lastContextUsage && lastContextUsage.max > 0
    ? {
        used: lastContextUsage.used,
        max: lastContextUsage.max,
        ratio: lastContextUsage.used / lastContextUsage.max,
        pct: Math.min(999, Math.round((lastContextUsage.used / lastContextUsage.max) * 100)),
      }
    : null

  const summarizingMemoryKey = useChatStore((s) => s.summarizingMemoryKey)
  const isMemorySummarizing = Boolean(
    currentCharacter && currentSessionId
    && summarizingMemoryKey === `${currentCharacter.id}:${currentSessionId}`
  )

  const handleSummarizeFromWarning = async () => {
    if (!currentCharacter) return
    try {
      const store = useChatStore.getState()
      const result = await store.triggerMemorySummary(currentCharacter)
      if (!result) {
        // 记忆未启用时提示引导
        if (currentSessionId) await store.toggleMemory(currentCharacter.id, currentSessionId, true)
      }
    } catch (e) {
      logError('ChatPage:summarizeFromWarning', e)
    }
  }

  // 加载消息（切换角色时）
  useEffect(() => {
    if (currentCharacter) {
      // 切换角色时取消任何进行中的流式请求
      if (useChatStore.getState().isStreaming) {
        useChatStore.getState().stopStreaming()
      }
      loadSessions(currentCharacter.id)
        .then(() => loadMessages(currentCharacter))
        .then(() => {
          // 检测是否有备选开场白
          const state = useChatStore.getState()
          const hasAltGreetings = currentCharacter.alternateGreetings && currentCharacter.alternateGreetings.length > 0
          // 双重检查：messages 为空 且 当前 session 的 messageCount 也为 0，才弹出选择器
          const currentSession = state.sessions.find(s => s.id === state.currentSessionId)
          const hasExistingMessages = currentSession && currentSession.messageCount > 0
          if (hasAltGreetings && state.messages.length === 0 && !hasExistingMessages) {
            setSelectedGreeting(currentCharacter.translatedContent?.firstMessage ?? currentCharacter.firstMessage)
            setGreetingPickerOpen(true)
          }
        })
        .catch((err) => {
          logError('ChatPage:loadSession', err)
        })
      // B-05 修复：切换角色时替换（非合并）预设为新角色的绑定
      const chatStore = useChatStore.getState()
      // 预设：有绑定则激活，无绑定则重置为 null
      const targetPreset = currentCharacter.boundPresetId ?? null
      if (targetPreset !== chatStore.activePresetId) {
        chatStore.setActivePreset(targetPreset)
      }
      // 世界书：由 loadMessages → syncLorebooksFromCurrentSession 处理，不在此处手动同步
    } else {
      clearMessages()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCharacter?.id])

  // 加载 persona 列表
  useEffect(() => { loadPersonas() }, [loadPersonas])

  // 会话切换重置粘性跟随：滚动记忆恢复历史位置优先，避免把上一会话的跟随状态带进来
  useEffect(() => {
    followOutputRef.current = false
  }, [currentSessionId])

  // 自动滚动到底部（粘性跟随）：
  // - 流式期间每次内容更新都锁定底部；
  // - 流式结束后持续跟随，直到用户主动上滚。收尾正文、操作栏、续写按钮、方向卡片
  //   都在 isStreaming=false 之后陆续渲染增高，followOutput 只响应新增条目，
  //   覆盖不到这些增高，必须显式补滚，否则回复尾部会被顶出视口。
  useEffect(() => {
    if (!settings.autoScroll) return
    if (isStreaming) followOutputRef.current = true
    if (!followOutputRef.current || messages.length === 0) return
    if (isRestoring()) return
    // 用 setTimeout 而非 rAF：窗口在后台/被遮挡时 rAF 会被 Chromium 节流不触发，
    // 导致流式期间与收尾都不补滚。setTimeout 在前后台都会执行。
    // 直接读原生 scrollHeight（强制布局，含最新气泡与底栏预留）并滚到真实底部，
    // 不依赖 Virtuoso 内部尺寸树（后台时 ResizeObserver 可能尚未测量新条目）。
    const id = setTimeout(() => {
      const el = scrollerElRef.current
      if (el) el.scrollTop = el.scrollHeight
    }, 40)
    return () => clearTimeout(id)
  }, [messages, isStreaming, settings.autoScroll, composerHeight, isRestoring])

  // 全局键盘快捷键事件监听
  useEffect(() => {
    const handleExportChat = async () => {
      await handleExport()
    }
    const handleCopyLastAi = async () => {
      const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant')
      if (lastAssistant) {
        await navigator.clipboard.writeText(lastAssistant.content)
      }
    }
    window.addEventListener('shortcut:export-chat', handleExportChat)
    window.addEventListener('shortcut:copy-last-ai', handleCopyLastAi)
    return () => {
      window.removeEventListener('shortcut:export-chat', handleExportChat)
      window.removeEventListener('shortcut:copy-last-ai', handleCopyLastAi)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, currentCharacter, currentSessionId])

  // 新建会话统一入口（从 ChatHeader 触发）：检查绑定世界书 → 弹窗确认 → 创建会话
  const handleCreateSession = () => {
    checkBoundLorebooks(async () => {
      if (!currentCharacter) return
      const store = useChatStore.getState()
      await store.createSession(currentCharacter.id)
      // 如果有开场白，弹出选择器
      const hasGreetings = currentCharacter.firstMessage || (currentCharacter.alternateGreetings && currentCharacter.alternateGreetings.length > 0)
      if (hasGreetings) {
        setGreetingPickerOpen(true)
      }
    })
  }

  // 全局快捷键 Ctrl+N / 命令面板“新建对话”：监听 App 派发的事件
  useEffect(() => {
    const handleNewChat = () => handleCreateSession()
    window.addEventListener('shortcut:new-chat', handleNewChat)
    return () => window.removeEventListener('shortcut:new-chat', handleNewChat)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCharacter])

  // 字符统计：增量缓存——每条消息的 countChars 结果按 id 缓存，
  // 流式时只有正在生成的消息变化，其余消息不再重复正则统计（P1 修复）
  const charCountCacheRef = useRef(new Map<string, number>())
  const totalChars = useMemo(() => {
    const cache = charCountCacheRef.current
    // 清理已删除消息的缓存条目（防长会话内存膨胀）
    if (cache.size > messages.length + 50) {
      const alive = new Set(messages.map((m) => m.id))
      for (const id of [...cache.keys()]) {
        if (!alive.has(id)) cache.delete(id)
      }
    }
    let sum = 0
    for (const m of messages) {
      const cached = cache.get(m.id)
      if (cached !== undefined) {
        sum += cached
      } else {
        const c = countChars(m.content).total
        cache.set(m.id, c)
        sum += c
      }
    }
    return sum
  }, [messages])

  // 检查角色是否有绑定的世界书，如果有则弹窗确认
  const checkBoundLorebooks = (callback: () => void | Promise<void>) => {
    const run = () => {
      void (async () => { await callback() })().catch(cause => {
        useChatStore.setState({ error: cause instanceof Error ? cause.message : String(cause) })
      })
    }
    if (!currentCharacter) {
      run()
      return
    }
    const boundIds = getEffectiveLorebookIds(currentCharacter)
    if (boundIds.length === 0) {
      run()
      return
    }
    // 检查是否已经激活了这些世界书
    const currentSet = new Set(activeLorebookIds)
    const allActive = boundIds.every(id => currentSet.has(id))
    if (allActive) {
      run()
      return
    }
    // 弹窗确认，存储回调
    pendingSessionCallbackRef.current = run
    setPendingLorebookIds(boundIds)
    setShowLorebookConfirm(true)
  }

  // 确认使用绑定的世界书
  const handleLorebookConfirm = async (useLorebooks: boolean) => {
    setShowLorebookConfirm(false)
    if (useLorebooks && pendingLorebookIds.length > 0) {
      setActiveLorebooks(pendingLorebookIds, currentCharacter?.id)
    }
    setPendingLorebookIds([])
    // 执行待处理的会话创建回调
    if (pendingSessionCallbackRef.current) {
      pendingSessionCallbackRef.current()
      pendingSessionCallbackRef.current = null
    }
  }

  // 导出对话
  const handleExport = async () => {
    if (!currentCharacter || !currentSessionId) return
    const content = await window.api.chat.exportChat(currentCharacter.id, currentSessionId, 'md')
    downloadFile(content, `${currentCharacter.name}-对话.md`)
  }

  // 使用选中开场白开始对话（P-7：复用 store 统一入口，消除重复的建会话/同步 persona/插消息逻辑）
  const handleStartWithGreeting = async () => {
    if (!currentCharacter || !selectedGreeting) return
    setGreetingPickerOpen(false)

    // 检查绑定的世界书
    checkBoundLorebooks(async () => {
      const store = useChatStore.getState()
      const sid = store.currentSessionId
      if (!sid) {
        // 没有会话：创建新会话（含默认记忆/persona 同步）+ 插入开场白
        await store.createSessionWithGreeting(currentCharacter, selectedGreeting)
      } else {
        // 已有（空）会话：直接插入开场白
        await store.insertGreetingMessage(currentCharacter, selectedGreeting)
      }
    })
  }

  // 背景图片拖拽
  const handleBgMouseDown = (e: React.MouseEvent) => {
    const params = currentCharacter?.chatBackgroundParams
    if (!params) return
    bgDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startPosX: params.posX ?? 50,
      startPosY: params.posY ?? 50,
    }
    setIsDraggingBg(true)
    e.preventDefault()
  }

  useEffect(() => {
    if (!isDraggingBg) return

    const handleMouseMove = (e: MouseEvent) => {
      const { startX, startY, startPosX, startPosY } = bgDragRef.current
      const scale = 0.4 // 1px 鼠标移动 ≈ 0.4% 位置变化
      const newPosX = Math.max(0, Math.min(100, startPosX + (e.clientX - startX) * scale))
      const newPosY = Math.max(0, Math.min(100, startPosY + (e.clientY - startY) * scale))
      if (bgImgRef.current) {
        bgImgRef.current.style.objectPosition = `${newPosX}% ${newPosY}%`
      }
    }

    const handleMouseUp = async (e: MouseEvent) => {
      const { startX, startY, startPosX, startPosY } = bgDragRef.current
      const scale = 0.4
      const newPosX = Math.max(0, Math.min(100, startPosX + (e.clientX - startX) * scale))
      const newPosY = Math.max(0, Math.min(100, startPosY + (e.clientY - startY) * scale))
      setIsDraggingBg(false)

      const store = useCharacterStore.getState()
      if (store.currentCharacter) {
        const updated = {
          ...store.currentCharacter,
          chatBackgroundParams: {
            ...store.currentCharacter.chatBackgroundParams!,
            posX: Math.round(newPosX),
            posY: Math.round(newPosY),
          },
        }
        await store.saveCharacter(updated)
      }
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDraggingBg])

  // 聊天背景：优先使用 chatBackgroundParams.useCover（角色封面）或手动设置的背景图/渐变
  // P-6 修复：引用回复查找 O(n)→O(1)——构建 id→message 索引，仅在 messages 变化时重建
  const messageMap = useMemo(() => {
    const map = new Map<string, Message>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])
  const regeneratableDirectionMessageId = useMemo(
    () => findLatestActionableSingleDirectionMessageId(messages),
    [messages],
  )
  /** 最新一条可操作回复：即便方向没生成出来，也给用户一个手动补生成的入口 */
  const actionableDirectionReplyId = useMemo(
    () => findLatestActionableSingleReplyId(messages),
    [messages],
  )
  // 切换角色或首次进入对话时刷新正则缓存，确保刚导入角色卡的展示层正则即时生效
  useEffect(() => {
    void refreshRegexRules()
  }, [currentCharacter?.id, refreshRegexRules])
  const displayRegexRules = useMemo(
    () => resolveDisplayRegexRules(regexRules, currentCharacter),
    [regexRules, currentCharacter],
  )
  const widgetWindow = useMemo(
    () => computeMessageWidgetWindow(
      messages,
      resolveFrontendCardSettings(settings.frontendCards).maxActiveSandboxes,
      { displayRegexRules },
    ),
    [messages, settings.frontendCards, displayRegexRules],
  )
  const branchesByMessageId = useMemo(
    () => buildBranchesByMessageId(sessions, currentSessionId, messages),
    [sessions, currentSessionId, messages],
  )

  // 快捷键 Ctrl+Shift+B 快速打开/关闭可视化分支树
  useEffect(() => {
    if (!currentCharacter) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setBranchTreeFocusSessionId(null)
        setShowBranchTree((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [currentCharacter])

  // 从分支树点击存档点/分叉点跳转后，平滑定位到对应楼层并柔和闪烁高亮
  useEffect(() => {
    if (!pendingScrollMessageId || messages.length === 0) return
    const targetIdx = messages.findIndex((m) => m.id === pendingScrollMessageId)
    if (targetIdx < 0) return
    const msgId = pendingScrollMessageId
    clearPendingScroll()
    const scrollTimer = window.setTimeout(() => {
      virtuosoRef.current?.scrollToIndex({
        index: targetIdx,
        align: 'center',
        behavior: 'smooth',
      })
      setHighlightedMessage(msgId)
    }, 60)
    const clearTimer = window.setTimeout(() => {
      setHighlightedMessage(null)
    }, 2400)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [pendingScrollMessageId, messages, clearPendingScroll, setHighlightedMessage])

  const effectiveBg = useMemo(() => {
    const params = currentCharacter?.chatBackgroundParams
    if (params?.useCover && currentCharacter) {
      return {
        src: charAssetUrl(currentCharacter.id, 'cover', currentCharacter.updatedAt),
        type: 'image' as const,
        opacity: params.opacity ?? 12,
        blur: params.blur ?? 0,
        posX: params.posX ?? 50,
        posY: params.posY ?? 50,
        scale: params.scale ?? 100,
      }
    }
    if (currentCharacter?.chatBackground) {
      return {
        src: currentCharacter.chatBackground,
        type: params?.type ?? 'image',
        opacity: params?.opacity ?? 12,
        blur: params?.blur ?? 2,
        posX: params?.posX ?? 50,
        posY: params?.posY ?? 50,
        scale: params?.scale ?? 100,
        gradient: params?.gradient,
      }
    }
    return null
  }, [currentCharacter])

  // 首次使用引导（抽取至 ChatWelcomeGuide）
  // 未选择角色时才显示首次配置引导。角色已选中后必须允许进入聊天界面；
  // 模型连接问题由发送链路给出具体错误，不能在这里吞掉角色选择结果。
  if (loaded && !isConnected && !currentCharacter) {
    return <ChatWelcomeGuide />
  }


  if (!currentCharacter) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <EmptyState
          icon={<Users className="w-8 h-8" />}
          title="选择一个角色开始对话"
          description="从左侧角色库中选择，或创建新角色"
          action={
            <button className="btn-primary" onClick={() => navigate('/characters')}>
              <Users className="w-4 h-4" />
              前往角色管理
            </button>
          }
        />
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative">
      {/* 背景图层 */}
      {effectiveBg && (
        <div
          className={cn(
            'absolute inset-0 z-0 select-none overflow-hidden',
            effectiveBg.type === 'image' ? 'pointer-events-auto' : 'pointer-events-none'
          )}
        >
          {effectiveBg.type === 'gradient' && effectiveBg.gradient ? (
            <div
              className="w-full h-full scale-105"
              style={{
                background: PRESET_GRADIENTS.find(g => g.key === effectiveBg.gradient)?.css,
                opacity: effectiveBg.opacity / 100,
                filter: `blur(${effectiveBg.blur}px)`,
              }}
            />
          ) : (
            <img
              ref={bgImgRef}
              src={effectiveBg.src}
              className="w-full h-full object-cover"
              style={{
                opacity: effectiveBg.opacity / 100,
                filter: effectiveBg.blur > 0 ? `blur(${effectiveBg.blur}px)` : undefined,
                objectPosition: `${effectiveBg.posX}% ${effectiveBg.posY}%`,
                transform: `scale(${effectiveBg.scale / 100})`,
                imageRendering: 'auto',
                cursor: isDraggingBg ? 'grabbing' : 'grab',
              }}
              onMouseDown={handleBgMouseDown}
              alt=""
              draggable={false}
            />
          )}
        </div>
      )}

      {/* 顶栏：绝对定位悬浮层，两侧透明，不遮挡对话内容（内容可从下方滚过） */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
        <ChatHeader
          currentCharacter={currentCharacter}
          isStreaming={isStreaming}
          totalChars={totalChars}
          showQuickSettings={showQuickSettings}
          onShowQuickSettings={() => setShowQuickSettings(!showQuickSettings)}
          onCreateSession={handleCreateSession}
          showSpatialBoard={showSpatialBoard}
          onShowSpatialBoard={() => {
            if (showSpatialBoard) requestSpatialCloseRef.current()
            else { setOpenSpatialAssistant(false); setShowSpatialBoard(true) }
          }}
          onOpenBranchTree={() => {
            setBranchTreeFocusSessionId(null)
            setShowBranchTree(true)
          }}
        />
      </div>

      {showSpatialBoard && currentSessionId ? (
        <SpatialBoardPane
          key={`${currentCharacter.id}:${currentSessionId}`}
          characterId={currentCharacter.id}
          sessionId={currentSessionId}
          openAssistant={openSpatialAssistant}
          onClose={() => setShowSpatialBoard(false)}
          registerClose={(handler) => { requestSpatialCloseRef.current = handler }}
        />
      ) : <>
      {/* 顶部状态栏 / 提示条：并入悬浮层，压在顶栏下方；仅各自内部控件恢复交互，两侧保持穿透 */}
      <div className="pointer-events-none absolute inset-x-0 top-[68px] z-20 flex flex-col">
      {/* 状态栏 — 仅当回复里解析出状态项时显示（居中悬浮毛玻璃胶囊，与顶栏设计语言统一） */}
      <StatusBar messages={messages} displayRegexRules={displayRegexRules} />

      {/* 长对话摘要引导提示条 */}
      {showMemoryHint && (
        <div className="pointer-events-auto relative z-10 flex items-center gap-2 px-4 py-1.5 text-xs bg-tavern-accent-soft border-b border-tavern-border-soft animate-fade-in">
          <Sparkles className="w-3.5 h-3.5 text-tavern-accent shrink-0" />
          <span className="flex-1 text-tavern-text-soft truncate">对话较长，开启自动摘要可节省开销并保持主题连贯</span>
          <button
            onClick={handleEnableAutoMemory}
            className="px-2 py-0.5 rounded font-medium text-tavern-accent hover:bg-tavern-accent/10 transition-colors shrink-0"
          >
            开启
          </button>
          <button
            onClick={() => setMemoryHintDismissed(currentSessionId)}
            className="text-tavern-text-muted hover:text-tavern-text transition-colors shrink-0"
            title="本次会话不再提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 上下文上限预警（P1-3）：用量 ≥85% 显示 */}
      {contextUsage && contextUsage.ratio >= 0.85 && (
        <div className={cn(
          'pointer-events-auto relative z-10 flex items-center gap-2 px-4 py-1.5 text-xs border-b animate-fade-in',
          contextUsage.ratio >= 1 ? 'bg-tavern-danger/10 border-tavern-danger/20' : 'bg-tavern-warning/10 border-tavern-warning/20'
        )}>
          <AlertTriangle className={cn('w-3.5 h-3.5 shrink-0', contextUsage.ratio >= 1 ? 'text-tavern-danger' : 'text-tavern-warning')} />
          <span className="flex-1 text-tavern-text-soft truncate">
            上下文已使用 {contextUsage.pct}%
            {contextUsage.ratio >= 1 ? '，将裁剪早期历史' : '，接近上限将裁剪早期历史'}
          </span>
          <button
            onClick={handleSummarizeFromWarning}
            disabled={isMemorySummarizing}
            aria-busy={isMemorySummarizing || undefined}
            className="px-2 py-0.5 rounded font-medium text-tavern-accent hover:bg-tavern-accent/10 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isMemorySummarizing ? '正在总结…' : '立即总结'}
          </button>
          <button
            onClick={() => setShowCleanupHistoryConfirm(true)}
            className="px-2 py-0.5 rounded font-medium text-tavern-text-muted hover:text-tavern-danger hover:bg-tavern-danger/10 transition-colors shrink-0"
          >
            清理历史
          </button>
        </div>
      )}
      </div>

      {/* 消息列表：滚动视口占满整个消息区，滚动条固定在消息区右侧（不随侧栏宽度变化而左右移动）；
          气泡列仍由 MessageBubble 内部按 messageWidth 居中对齐，视觉宽度/位置不变。 */}
      <div
        className={cn(
          'flex-1 overflow-hidden relative z-0 flex justify-center',
          `bubble-${settings.bubbleStyle}`
        )}
      >
        <div
          data-testid="chat-message-scroll-column"
          className="w-full h-full flex flex-col"
        >
        {messagesLoading ? (
          // UEX-P1-34：加载中渲染轻量加载态，避免清空-加载空窗期闪现「开始新的对话」假空态
          <div
            role="status"
            aria-live="polite"
            className="h-full flex flex-col items-center justify-center gap-3 text-tavern-text-muted animate-fade-in"
          >
            <Loader2 data-testid="chat-messages-loading" className="w-7 h-7 animate-spin text-tavern-accent/70" aria-hidden />
            <p className="text-sm">正在加载对话…</p>
          </div>
        ) : messages.length === 0 && !currentImageGeneration ? (
          <EmptyState
            className="h-full"
            icon={<MessageSquare className="w-8 h-8" />}
            title="开始新的对话"
            description={`与 ${getDisplayName(currentCharacter)} 开始你的故事`}
          />
        ) : (
          <Virtuoso
            key={currentSessionId || 'empty'}
            ref={virtuosoRef}
            data={messages}
            className="h-full"
            // UEX-P2-12：有滚动记忆时恢复顶位索引；新会话（无记录）保持现状（999999 = 默认到底）
            initialTopMostItemIndex={scrollMemory.initialTopMostItemIndex}
            // UEX-P2-12：恢复窗口内临时关闭自动到底（仅恢复历史位置）；
            // 粘性跟随激活时（流式中/刚结束且用户未上滚）新增条目同样跟随到底
            followOutput={(isAtBottom) => {
              if (scrollMemory.isRestoring() || !settings.autoScroll) return false
              if (followOutputRef.current) return 'auto'
              return isAtBottom ? 'smooth' : false
            }}
            // 粘性跟随开关：回到底部 → 开启；主动上滚（scrollTop 减小）→ 关闭。
            // 内容增高顶离底部时 scrollTop 不变，不取消跟随；流式中保持强制锁定底部。
            atBottomStateChange={(atBottom) => {
              const scrollTop = scrollerElRef.current?.scrollTop ?? 0
              if (!scrollMemory.isRestoring()) {
                if (atBottom) {
                  followOutputRef.current = true
                } else if (!isStreaming && scrollTop < lastScrollTopRef.current - 1) {
                  followOutputRef.current = false
                }
              }
              lastScrollTopRef.current = scrollTop
            }}
            scrollerRef={(el) => {
              scrollerElRef.current = (el as HTMLElement | null) ?? null
              lastScrollTopRef.current = 0
              scrollMemory.scrollerRef(el)
            }}
            rangeChanged={scrollMemory.onRangeChanged}
            computeItemKey={(_, msg) => msg.id}
            itemContent={(index, msg) => {
              const replied = msg.replyToId ? (messageMap.get(msg.replyToId) ?? null) : null
              return (
                <MessageBubble
                  message={msg}
                  character={currentCharacter}
                  isLast={index === messages.length - 1}
                  canRegenerateDirections={msg.id === regeneratableDirectionMessageId}
                  canGenerateDirections={msg.id === actionableDirectionReplyId}
                  repliedMessage={replied}
                  onReply={() => setReplyToMessage(msg)}
                  allowAutoMountSandbox={widgetWindow.activeSandboxMessageIds.has(msg.id)}
                  prevStatusCard={widgetWindow.prevStatusCardByMessageId.get(msg.id) ?? null}
                  displayRegexRules={displayRegexRules}
                  messageDepth={messages.length - 1 - index}
                  linkedBranches={branchesByMessageId.get(msg.id)}
                  isHighlighted={highlightedMessageId === msg.id}
                  onSwitchBranch={(sid) => {
                    if (currentCharacter) void switchSession(sid, currentCharacter)
                  }}
                  onOpenBranchTree={(focusSid) => {
                    setBranchTreeFocusSessionId(focusSid ?? null)
                    setShowBranchTree(true)
                  }}
                />
              )
            }}
            components={{
              // 顶部预留胶囊高度：无状态胶囊 72px，有状态胶囊 116px，避免首条气泡头像与首行被状态胶囊遮挡
              Header: () => (
                <div
                  aria-hidden="true"
                  className={widgetWindow.hasStatusCard ? 'h-[116px] shrink-0' : 'h-[72px] shrink-0'}
                />
              ),
              Footer: () => (
                <>
                  {currentImageGeneration && <ImageGenerationPlaceholder stage={currentImageGeneration.stage} />}
                  <div ref={messagesEndRef} className="h-4" />
                  {/* 底部预留输入区高度：保证最后一条消息能滚到悬浮输入框上方 */}
                  <div aria-hidden="true" style={{ height: composerHeight }} />
                </>
              ),
            }}
          />
        )}
        </div>
      </div>

      {/* 输入区：绝对定位悬浮层，两侧透明，不遮挡对话内容 */}
      <div ref={setComposerEl} className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
        <ChatInput
          character={currentCharacter}
          replyTo={replyToMessage}
          onCancelReply={() => setReplyToMessage(null)}
          onOpenSpatialSuggestions={() => { setOpenSpatialAssistant(true); setShowSpatialBoard(true) }}
        />
      </div>
      </>}

      {/* 清空确认 */}
      <ConfirmDialog
        open={showCleanupHistoryConfirm}
        onClose={() => setShowCleanupHistoryConfirm(false)}
        onConfirm={() => {
          if (currentCharacter) useChatStore.getState().clearChat(currentCharacter.id)
        }}
        title="清理历史"
        message="将删除本会话全部消息，并清除自动摘要与记忆事实。此操作不可撤销。"
        confirmText="清理"
        danger
      />
      <ConfirmDialog
        open={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        onConfirm={async () => {
          await clearChat(currentCharacter.id)
          // 清空后自动插入开场白或弹出选择器（P-7：复用 insertGreetingMessage）
          const hasAltGreetings = currentCharacter.alternateGreetings && currentCharacter.alternateGreetings.length > 0
          if (hasAltGreetings) {
            setSelectedGreeting(currentCharacter.translatedContent?.firstMessage ?? currentCharacter.firstMessage)
            setGreetingPickerOpen(true)
          } else if (currentCharacter.firstMessage) {
            await useChatStore.getState().insertGreetingMessage(currentCharacter, currentCharacter.firstMessage)
          }
        }}
        title="清空对话"
        // UEX-P1-04：确认文案写明清除范围（对齐「清理历史」模板）——含自动摘要与记忆事实
        message={`确定要清空与 ${getDisplayName(currentCharacter)} 的所有对话记录吗？将删除本会话全部消息，并清除自动摘要与记忆事实。此操作不可撤销。`}
        confirmText="清空"
        danger
      />

      {/* 世界书绑定确认 */}
      <ConfirmDialog
        open={showLorebookConfirm}
        onClose={() => {
          setShowLorebookConfirm(false)
          setPendingLorebookIds([])
          // S10：取消/Esc/X 等同「不使用」，必须续跑待办，避免点了没反应
          void handleLorebookConfirm(false)
        }}
        onConfirm={() => handleLorebookConfirm(true)}
        cancelText="不使用"
        title="使用绑定的世界书"
        message={`当前角色绑定了 ${pendingLorebookIds.length} 个世界书，是否在本次对话中使用？`}
        confirmText="使用"
      />

      {/* 快捷设置面板 */}
      <QuickSettingsPanel
        open={showQuickSettings}
        onClose={() => setShowQuickSettings(false)}
        messages={messages}
        onShowContextViewer={() => setShowContextViewer(true)}
        onShowBgPanel={() => setShowBgPanel(true)}
        onExport={handleExport}
        onClearConfirm={() => setShowClearConfirm(true)}
        onOpenBranchTree={() => {
          setBranchTreeFocusSessionId(null)
          setShowBranchTree(true)
        }}
        dialogueDirectionsEnabled={resolveDialogueDirectionsEnabled(currentChatSession)}
        onSetDialogueDirections={(enabled) => {
          if (!currentCharacter || !currentSessionId) return
          return updateSessionField(currentCharacter.id, currentSessionId, 'dialogueDirectionsEnabled', enabled)
        }}
      />
      <BackgroundPanel open={showBgPanel} onClose={() => setShowBgPanel(false)} />

      {/* 开场白选择面板（抽取至 ChatGreetingPickerModal） */}
      <ChatGreetingPickerModal
        open={greetingPickerOpen && !!currentCharacter}
        character={currentCharacter}
        selectedGreeting={selectedGreeting}
        userName={settings.userName}
        onSelectGreeting={setSelectedGreeting}
        onClose={() => { setGreetingPickerOpen(false); setSelectedGreeting('') }}
        onStart={handleStartWithGreeting}
      />

      {/* 上下文查看器 */}
      <ContextViewer
        open={showContextViewer}
        onClose={() => setShowContextViewer(false)}
        character={currentCharacter}
        preset={null}
      />

      {/* 可视化剧情分支树（K1 居中大画布浮层，按需懒加载 @xyflow/react） */}
      {showBranchTree && currentCharacter && (
        <Suspense fallback={null}>
          <BranchTreeModal
            open={showBranchTree}
            onClose={() => setShowBranchTree(false)}
            character={currentCharacter}
            initialFocusSessionId={branchTreeFocusSessionId}
            onCreateNewTimeline={handleCreateSession}
          />
        </Suspense>
      )}
    </div>
  )
}
