import { useEffect, useState, useRef, useMemo, lazy, Suspense } from 'react'
import type React from 'react'
import { nanoid } from 'nanoid'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { useCharacterStore } from '../store/useCharacterStore'
import { useGroupChatStore, stopRemainingSpeakers } from '../store/useGroupChatStore'
import { usePersonaStore } from '../store/usePersonaStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { useUIStore } from '../store/useUIStore'
import { pushToast } from '../store/useToastStore'
import { buildBranchesByMessageId } from '../../shared/chat-core/branchTree'

const GroupBranchTreeModal = lazy(() =>
  import('../components/chat/branch/BranchTreeModal').then((m) => ({ default: m.GroupBranchTreeModal })),
)
import { GroupChatMessage } from '../components/chat/GroupChatMessage'
import { SpatialBoardPane } from '../components/chat/SpatialBoardPane'
import { GroupChatInput } from '../components/chat/GroupChatInput'
import { SpatialSuggestionNotice } from '../components/chat/SpatialSuggestionNotice'
import { GroupMemberBar } from '../components/chat/GroupMemberBar'
import { EmptyState } from '../components/common/EmptyState'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { Modal } from '../components/common/Modal'
import { GreetingPickerModal } from './group/GreetingPickerModal'
import { GroupInitPreambleModal } from '../components/chat/GroupInitPreambleModal'
import { hasGroupGreeting } from '../features/group-chat/groupGreetings'
import { NewGroupModal } from './group/NewGroupModal'
import { SessionSwitcher } from '../components/common/SessionSwitcher'
import { GroupChatSettingsPanel } from '../components/chat/GroupChatSettingsPanel'
import { GroupPersonaSwitcher } from '../components/chat/GroupPersonaSwitcher'
import { GroupNarrativeModeSwitcher } from '../components/chat/GroupNarrativeModeSwitcher'
import { QuickSettingsPanel } from '../components/chat/QuickSettingsPanel'
import { MemoryPanel } from '../components/chat/MemoryPanel'
import { WorldStatePanel } from '../components/chat/WorldStatePanel'
import { TokenUsage } from '../components/chat/TokenUsage'
import { LorebookDebugPanel } from '../components/chat/LorebookDebugPanel'
import { cn } from '../lib/utils'
import { downloadFile } from '../utils/download'
// UEX-P2-12：会话滚动位置记忆（切走再回来恢复原滚动位置）
import { groupScrollKey, useSessionScrollMemory } from '../utils/scrollMemory'
import type { LorebookDiagnostics } from '../../shared/chat-core/lorebook'
import type { GroupChat, GroupMessage, Lorebook, NarrativeMode, Preset } from '../../shared/types'
import { getNarrativeModeLabel, resolveNarrativeMode } from '../../shared/narrativeMode'
import { resolveDialogueDirectionsEnabled } from '../../shared/dialogueDirections'
import { computeMessageWidgetWindow } from '../../shared/chat-core/widgetExtractor'
import { resolveDisplayRegexRules } from '../../shared/chat-core/regex'
import { resolveFrontendCardSettings } from '../../shared/defaults'
import { useRegexStore } from '../store/useRegexStore'
import { findLatestActionableGroupDirectionMessageId, findLatestActionableGroupReplyId } from '../components/chat/dialogueDirectionView'
import {
  Plus,
  Trash2,
  Users,
  MessageSquare,
  Edit2,
  Check,
  Eye,
  PanelLeftClose,
  PanelLeftOpen,
  Sliders,
  BookOpen,
  Globe2,
  UserRound,
  Compass,
  Sparkles,
} from 'lucide-react'

/** 群聊初始化弹窗的入口来源；null 表示弹窗关闭（页面级单例，同一时刻只开一个弹窗）。 */
type GroupInitEntry = 'empty' | 'greeting' | 'settings' | 'opening'

export function GroupChatPage() {
  const { characters } = useCharacterStore()
  // 优化：选择性订阅（此前全量订阅 store，群聊流式/轮询时整页重渲染）
  const groupChats = useGroupChatStore((s) => s.groupChats)
  const currentGroup = useGroupChatStore((s) => s.currentGroup)
  const sessions = useGroupChatStore((s) => s.sessions)
  const currentSessionId = useGroupChatStore((s) => s.currentSessionId)
  const messages = useGroupChatStore((s) => s.messages)
  const isStreaming = useGroupChatStore((s) => s.isStreaming)
  const currentStreamingCharId = useGroupChatStore((s) => s.currentStreamingCharId)
  const loadGroups = useGroupChatStore((s) => s.loadGroups)
  const selectGroup = useGroupChatStore((s) => s.selectGroup)
  const saveGroup = useGroupChatStore((s) => s.saveGroup)
  const deleteGroup = useGroupChatStore((s) => s.deleteGroup)
  const createSession = useGroupChatStore((s) => s.createSession)
  const forkSession = useGroupChatStore((s) => s.forkSession)
  const switchSession = useGroupChatStore((s) => s.switchSession)
  const deleteSession = useGroupChatStore((s) => s.deleteSession)
  const renameSession = useGroupChatStore((s) => s.renameSession)
  const pendingScrollMessageId = useGroupChatStore((s) => s.pendingScrollMessageId)
  const highlightedMessageId = useGroupChatStore((s) => s.highlightedMessageId)
  const clearPendingScroll = useGroupChatStore((s) => s.clearPendingScroll)
  const setHighlightedMessage = useGroupChatStore((s) => s.setHighlightedMessage)
  const clearChat = useGroupChatStore((s) => s.clearChat)
  const deleteMessage = useGroupChatStore((s) => s.deleteMessage)
  const editMessage = useGroupChatStore((s) => s.editMessage)
  const regenerateMessage = useGroupChatStore((s) => s.regenerateMessage)
  const translateMessage = useGroupChatStore((s) => s.translateMessage)
  const toggleMemory = useGroupChatStore((s) => s.toggleMemory)
  const setMemoryMode = useGroupChatStore((s) => s.setMemoryMode)
  const updateMemoryFacts = useGroupChatStore((s) => s.updateMemoryFacts)
  const triggerMemorySummary = useGroupChatStore((s) => s.triggerMemorySummary)
  const summarizingMemoryKey = useGroupChatStore((s) => s.summarizingMemoryKey)
  const memorySummaryError = useGroupChatStore((s) => s.memorySummaryError)
  const updateNarrativeSession = useGroupChatStore((s) => s.updateNarrativeSession)
  const setDialogueDirections = useGroupChatStore((s) => s.setDialogueDirections)
  const liveLorebookDiagnostics = useGroupChatStore((s) => s.lastLorebookDiagnostics)
  const liveDiagnosticsSessionId = useGroupChatStore((s) => s.lastLorebookDiagnosticsSessionId)
  const loadPersonas = usePersonaStore((s) => s.loadPersonas)
  const settings = useSettingsStore((s) => s.settings)
  const regexRules = useRegexStore((s) => s.rules)
  const refreshRegexRules = useRegexStore((s) => s.refreshRules)

  // P-6 修复：引用回复查找 O(n)→O(1)——构建 id→message 索引，仅在 messages 变化时重建
  const messageMap = useMemo(() => {
    const map = new Map<string, GroupMessage>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])
  const regeneratableDirectionMessageId = useMemo(
    () => findLatestActionableGroupDirectionMessageId(messages),
    [messages],
  )
  /** 最新一条可操作角色回复：即便方向没生成出来，也给用户一个手动补生成的入口 */
  const actionableDirectionReplyId = useMemo(
    () => findLatestActionableGroupReplyId(messages),
    [messages],
  )
  useEffect(() => {
    void refreshRegexRules()
  }, [currentGroup?.id, refreshRegexRules])
  const globalDisplayRegexRules = useMemo(
    () => resolveDisplayRegexRules(regexRules, null),
    [regexRules],
  )
  const displayRegexByCharacterId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveDisplayRegexRules>>()
    for (const c of characters) {
      map.set(c.id, resolveDisplayRegexRules(regexRules, c))
    }
    return map
  }, [regexRules, characters])
  const widgetWindow = useMemo(
    () => computeMessageWidgetWindow(
      messages,
      resolveFrontendCardSettings(settings.frontendCards).maxActiveSandboxes,
      {
        getDisplayRegexRules: (msg) =>
          (msg.characterId ? displayRegexByCharacterId.get(msg.characterId) : undefined)
          ?? globalDisplayRegexRules,
      },
    ),
    [messages, settings.frontendCards, displayRegexByCharacterId, globalDisplayRegexRules],
  )

  // P-8 修复：成员索引查找 O(n)→O(1)——itemContent 每条可见消息渲染都查 indexOf
  const memberIndexMap = useMemo(() => {
    const map = new Map<string, number>()
    currentGroup?.memberIds.forEach((id, i) => map.set(id, i))
    return map
  }, [currentGroup?.memberIds])

  const [showSpatialBoard, setShowSpatialBoard] = useState(false)
  const [openSpatialAssistant, setOpenSpatialAssistant] = useState(false)
  // 群聊初始化（AI 前置设定）弹窗入口来源：空状态 CTA / 开场白弹窗 / 设置面板 / 系统开场
  const [initEntry, setInitEntry] = useState<GroupInitEntry | null>(null)
  const requestSpatialCloseRef = useRef<() => void>(() => {})
  useEffect(() => {
    setShowSpatialBoard(false)
    setOpenSpatialAssistant(false)
    // 切换群聊/会话时关闭初始化弹窗，避免弹窗残留旧群数据
    setInitEntry(null)
  }, [currentGroup?.id, currentSessionId])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [showQuickSettings, setShowQuickSettings] = useState(false)
  const [showBranchTree, setShowBranchTree] = useState(false)
  const [branchTreeFocusSessionId, setBranchTreeFocusSessionId] = useState<string | null>(null)
  const [lorebooks, setLorebooks] = useState<Lorebook[]>([])
  const [presets, setPresets] = useState<Preset[]>([])
  const virtuosoRef = useRef<VirtuosoHandle>(null)
  // 悬浮顶栏/输入区：把输入区与调度条高度补进消息列表底部余量，避免最后一条消息被覆盖
  const [composerEl, setComposerEl] = useState<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(0)
  const [memberBarEl, setMemberBarEl] = useState<HTMLDivElement | null>(null)
  const [memberBarHeight, setMemberBarHeight] = useState(0)
  useEffect(() => {
    if (!composerEl) return
    const update = () => setComposerHeight(Math.ceil(composerEl.getBoundingClientRect().height))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(composerEl)
    return () => observer.disconnect()
  }, [composerEl])
  useEffect(() => {
    if (!memberBarEl) return
    const update = () => setMemberBarHeight(Math.ceil(memberBarEl.getBoundingClientRect().height))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(memberBarEl)
    return () => observer.disconnect()
  }, [memberBarEl])
  const [showContextViewer, setShowContextViewer] = useState(false)
  const [contextContent, setContextContent] = useState<{ role: string; content: string }[]>([])
  const [contextLorebookDiagnostics, setContextLorebookDiagnostics] = useState<LorebookDiagnostics | null>(null)
  const [contextNarrativeMode, setContextNarrativeMode] = useState<NarrativeMode>('immersive')
  const [contextViewerTab, setContextViewerTab] = useState<'messages' | 'lorebook'>('messages')
  const [showGreetingPicker, setShowGreetingPicker] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  // UEX-P1-03：群聊删除消息前先确认（对齐单聊 MessageActionBar 的删除确认）
  const [pendingDeleteMsgId, setPendingDeleteMsgId] = useState<string | null>(null)
  const [replyToMessage, setReplyToMessage] = useState<GroupMessage | null>(null)
  // M6：切会话清引用，避免串会话
  useEffect(() => { setReplyToMessage(null) }, [currentSessionId, currentGroup?.id])
  const [showMemoryPanel, setShowMemoryPanel] = useState(false)
  const [showWorldStatePanel, setShowWorldStatePanel] = useState(false)
  const [memoryInterval, setMemoryInterval] = useState(10)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [memberSearch, setMemberSearch] = useState('')
  // 群聊列表收起状态持久化（切页/重启后保持上次选择）
  const sidebarCollapsed = useUIStore((state) => state.groupListCollapsed)
  const setSidebarCollapsed = useUIStore((state) => state.setGroupListCollapsed)
  const currentSession = sessions.find((session) => session.id === currentSessionId)
  const dialogueDirectionsEnabled = resolveDialogueDirectionsEnabled(currentSession)

  // 气泡内分支指示索引（O(1) 查找，与单聊 ChatPage 完全一致）
  const branchesByMessageId = useMemo(
    () => buildBranchesByMessageId(sessions, currentSessionId, messages),
    [sessions, currentSessionId, messages],
  )

  // 全局快捷键 Ctrl+Shift+B 打开/关闭群聊剧情分支树
  useEffect(() => {
    if (!currentGroup) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setBranchTreeFocusSessionId(null)
        setShowBranchTree((v) => !v)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentGroup])

  // 消费分支树跨分支/存档点跳转指令：滚动定位至目标楼层并柔和闪烁高亮 2.4 秒
  useEffect(() => {
    if (!pendingScrollMessageId || messages.length === 0) return
    const idx = messages.findIndex((m) => m.id === pendingScrollMessageId)
    if (idx < 0) return
    clearPendingScroll()
    const targetId = pendingScrollMessageId
    const scrollTimer = window.setTimeout(() => {
      virtuosoRef.current?.scrollToIndex({ index: idx, align: 'center', behavior: 'smooth' })
      setHighlightedMessage(targetId)
    }, 60)
    const clearTimer = window.setTimeout(() => {
      setHighlightedMessage(null)
    }, 2400)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [pendingScrollMessageId, messages, clearPendingScroll, setHighlightedMessage])

  const handleForkMessage = async (msg: GroupMessage) => {
    if (!currentGroup || !currentSessionId) return
    try {
      await forkSession(currentGroup.id, currentSessionId, msg.id)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      useGroupChatStore.setState({ error: `创建分支失败: ${reason}` })
      pushToast({ variant: 'error', title: '创建分支失败', description: reason, durationMs: 4500 })
    }
  }
  // UEX-P2-12：按 sessionId 记忆滚动位置——滚动即记录，回来且消息加载完成后恢复
  const scrollMemory = useSessionScrollMemory({
    key: currentGroup && currentSessionId ? groupScrollKey(currentGroup.id, currentSessionId) : null,
    ready: messages.length > 0,
  })
  /** 方向生成失败的可见反馈，按消息 ID 记录（仅本地，不持久化）。 */
  const [directionsError, setDirectionsError] = useState<Record<string, string | null>>({})

  /** “换一批”：为指定消息重新生成方向，失败时在该消息下给出提示。 */
  const handleRegenerateDirections = async (message: GroupMessage) => {
    const character = characters.find((item) => item.id === message.characterId)
    if (!character) return
    setDirectionsError((prev) => ({ ...prev, [message.id]: null }))
    const { generateGroupDialogueDirections } = await import('../store/dialogueDirectionRunner')
    const result = await generateGroupDialogueDirections(
      useGroupChatStore.setState,
      useGroupChatStore.getState,
      {
        messageId: message.id,
        character,
        userName: settings.userName || '用户',
      },
    )
    if (result.length === 0) {
      setDirectionsError((prev) => ({ ...prev, [message.id]: '方向生成失败，请稍后重试' }))
    }
  }
  const narrativeMode = resolveNarrativeMode(currentSession?.narrativeMode)
  // UEX-P1-12：原最小文案的 streamingSpeakerName/streamingSpeakerOrder 派生口径
  // （x = 当前说话者成员序号，N = 成员总数）已迁入 GroupMemberBar，由调度条统一展示。
  const totalChars = useMemo(
    () => messages.reduce((sum, message) => sum + (message.charUsage?.totalChars ?? 0), 0),
    [messages],
  )

  // 初始加载
  useEffect(() => {
    loadPersonas().catch(() => undefined).then(loadGroups)
  }, [loadGroups, loadPersonas])

  // S3 I-06：进入时恢复上次选中，无则选第一个；避免空状态多一步操作
  useEffect(() => {
    if (groupChats.length === 0 || currentGroup || selectedId) return
    const last = (() => { try { return localStorage.getItem('group-last-selected') } catch { return null } })()
    const target = (last && groupChats.find(g => g.id === last)) || groupChats[0]
    if (target) {
      setSelectedId(target.id)
      selectGroup(target.id)
    }
  }, [groupChats, currentGroup, selectedId, selectGroup])

  // 如果当前群聊有成员且无消息，自动弹出开场白选择器
  useEffect(() => {
    if (currentGroup && messages.length === 0 && !isStreaming && currentGroup.memberIds.length > 0) {
      const hasGreetings = currentGroup.memberIds.some(id => {
        const char = characters.find(c => c.id === id)
        return hasGroupGreeting(char)
      })
      if (hasGreetings) {
        setShowGreetingPicker(true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGroup?.id, currentSessionId, messages.length])

  /**
   * 打开页面级初始化弹窗（AI 前置设定）。
   * 互斥：先关闭开场白选择器与设置面板，保证同一时刻只开一个弹窗。
   */
  const openInitPreamble = (entry: GroupInitEntry) => {
    setShowGreetingPicker(false)
    setShowSettings(false)
    setInitEntry(entry)
  }

  const handleSelect = async (group: GroupChat) => {
    await selectGroup(group.id)
    if (useGroupChatStore.getState().currentGroup?.id !== group.id) return
    setSelectedId(group.id)
    try { localStorage.setItem('group-last-selected', group.id) } catch { /* ignore */ }
  }

  const handleCreate = () => {
    setSelectedMemberIds([])
    setMemberSearch('')
    setShowCreateModal(true)
  }

  /** 切换角色选中状态 */
  const toggleMemberSelect = (charId: string) => {
    setSelectedMemberIds(prev =>
      prev.includes(charId) ? prev.filter(id => id !== charId) : [...prev, charId]
    )
  }

  /** 确认创建群聊：群聊名称按角色名逐个拼接 */
  const confirmCreate = async () => {
    if (selectedMemberIds.length === 0) return
    const memberNames = selectedMemberIds
      .map(id => characters.find(c => c.id === id)?.name ?? '未知')
      .join('、')
    const newGroup: GroupChat = {
      id: nanoid(),
      name: memberNames,
      memberIds: [...selectedMemberIds],
      currentSpeakerIndex: 0,
      autoMode: false,
      chatMode: 'polling',
      maxRounds: 1,
      speakerInterval: 2000,
      lorebookIds: [],
      presetId: 'builtin-default',
      systemPrompt: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    await saveGroup(newGroup)
    setSelectedId(newGroup.id)
    selectGroup(newGroup.id)
    setShowCreateModal(false)
    setSelectedMemberIds([])
  }

  const handleDelete = async () => {
    if (!deletingId) return
    await deleteGroup(deletingId)
    setShowDeleteConfirm(false)
    setDeletingId(null)
    setSelectedId(null)
  }

  const confirmDelete = (id: string) => {
    setDeletingId(id)
    setShowDeleteConfirm(true)
  }

  const handleRename = async () => {
    if (!currentGroup || !nameDraft.trim()) return
    await saveGroup({ ...currentGroup, name: nameDraft.trim() })
    setEditingName(false)
  }

  const startEditName = () => {
    if (!currentGroup) return
    setNameDraft(currentGroup.name)
    setEditingName(true)
  }

  const handleAddMember = async (charId: string) => {
    if (!currentGroup) return
    if (currentGroup.memberIds.includes(charId)) return
    await saveGroup({
      ...currentGroup,
      memberIds: [...currentGroup.memberIds, charId],
    })
  }

  const handleRemoveMember = async (charId: string) => {
    if (!currentGroup) return
    await saveGroup({
      ...currentGroup,
      memberIds: currentGroup.memberIds.filter(id => id !== charId),
      // L-02 修复：确保 currentSpeakerIndex 不为负数
      currentSpeakerIndex: Math.max(0, Math.min(currentGroup.currentSpeakerIndex, currentGroup.memberIds.length - 2)),
    })
  }

  const handleMoveMember = async (index: number, dir: number) => {
    if (!currentGroup) return
    const newIds = [...currentGroup.memberIds]
    const target = index + dir
    if (target < 0 || target >= newIds.length) return
    ;[newIds[index], newIds[target]] = [newIds[target], newIds[index]]
    await saveGroup({ ...currentGroup, memberIds: newIds })
  }

  // 会话操作
  const openSettings = async () => {
    setShowQuickSettings(false)
    setShowSettings(true)
    try {
      const [lbs, prs] = await Promise.all([
        window.api.lorebook.list(),
        window.api.preset.list(),
      ])
      setLorebooks(lbs)
      setPresets(prs)
    } catch { /* ignore */ }
  }

  const toggleLorebook = async (id: string) => {
    if (!currentGroup) return
    const ids = currentGroup.lorebookIds.includes(id)
      ? currentGroup.lorebookIds.filter(lid => lid !== id)
      : [...currentGroup.lorebookIds, id]
    await saveGroup({ ...currentGroup, lorebookIds: ids })
  }

  // 导出
  const handleExport = async () => {
    if (!currentGroup || !currentSessionId) return
    try {
      const content = await window.api.group.exportChat(currentGroup.id, currentSessionId, 'md')
      downloadFile(content, `${currentGroup.name}-群聊.md`)
    } catch { /* ignore */ }
  }

  // 角色搜索过滤
  const filteredCharacters = memberSearch.trim()
    ? characters.filter(c =>
        c.name.toLowerCase().includes(memberSearch.toLowerCase()) ||
        (c.description && c.description.toLowerCase().includes(memberSearch.toLowerCase())) ||
        (Array.isArray(c.tags) && c.tags.some(t => t.toLowerCase().includes(memberSearch.toLowerCase())))
      )
    : characters

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* ============ 左栏：群聊列表（可收起） ============ */}
      <aside className={cn(
        'border-r border-tavern-border-soft bg-tavern-bg-soft flex flex-col shrink-0 transition-all duration-200',
        sidebarCollapsed ? 'w-0 overflow-hidden' : 'w-64'
      )}>
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-tavern-border-soft">
          <span className="text-[0.8125rem] font-medium text-tavern-text-muted">群聊列表</span>
          <div className="flex items-center gap-0.5">
            <button
              onClick={handleCreate}
              aria-label="新建群聊"
              className="btn-ghost p-1 rounded-lg hover:bg-tavern-accent-soft hover:text-tavern-accent focus-visible:ring-2 focus-visible:ring-tavern-accent focus-visible:outline-none"
              title="新建群聊"
            >
              <Plus className="w-4 h-4" aria-hidden />
            </button>
            <button
              onClick={() => setSidebarCollapsed(true)}
              aria-label="收起群聊列表"
              className="btn-ghost p-1 rounded-lg hover:bg-tavern-bg-hover text-tavern-text-muted focus-visible:ring-2 focus-visible:ring-tavern-accent focus-visible:outline-none"
              title="收起列表"
            >
              <PanelLeftClose className="w-4 h-4" aria-hidden />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-1">
          {groupChats.length === 0 ? (
            <div className="px-4 py-8 text-center text-[0.8125rem] text-tavern-text-muted">
              暂无群聊，点击 + 创建
            </div>
          ) : (
            groupChats.map(g => (
              <div
                key={g.id}
                onClick={() => handleSelect(g)}
                role="button"
                tabIndex={0}
                onKeyDown={e => e.key === 'Enter' && handleSelect(g)}
                className={cn(
                  'w-full flex items-center justify-between px-3 py-2.5 text-left hover:bg-tavern-bg-hover transition-colors group cursor-pointer',
                  selectedId === g.id && 'bg-tavern-accent-soft border-r-2'
                )}
                style={selectedId === g.id && g.themeColor ? { borderRightColor: g.themeColor } : undefined}
              >
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-tavern-text truncate flex items-center gap-1.5">
                    {g.themeColor && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0 inline-block"
                        style={{ backgroundColor: g.themeColor }}
                      />
                    )}
                    {g.name}
                  </div>
                  <div className="text-[0.8125rem] text-tavern-text-muted">
                    {g.memberIds.length} 位成员
                    {g.autoMode && ' · 自动'}
                  </div>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); confirmDelete(g.id) }}
                  className="p-1.5 rounded hover:bg-tavern-danger/20 text-tavern-text-muted hover:text-tavern-danger transition-all"
                  title="删除群聊"
                  aria-label="删除群聊"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* ============ 右栏：群聊对话或配置 ============ */}
      <main
        className="flex-1 flex flex-col overflow-hidden bg-tavern-bg relative"
        style={currentGroup?.themeColor ? { '--gc-theme': currentGroup.themeColor } as React.CSSProperties : undefined}
      >
        {/* 收起状态下的展开按钮（始终可见，放在 main 顶部不遮挡内容） */}
        {sidebarCollapsed && !currentGroup && (
          <button
            onClick={() => setSidebarCollapsed(false)}
            className="absolute top-2 left-2 z-30 p-1.5 rounded-lg bg-tavern-bg-soft border border-tavern-border-soft text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors shadow-sm"
            title="展开群聊列表"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
        {/* 聊天背景 */}
        {currentGroup?.chatBackgroundParams && (
          <div
            className="absolute inset-0 z-0 pointer-events-none"
            style={{
              opacity: currentGroup.chatBackgroundParams.opacity ?? 0,
              filter: `blur(${currentGroup.chatBackgroundParams.blur ?? 0}px)`,
              background: currentGroup.chatBackgroundParams.type === 'gradient'
                ? (currentGroup.chatBackgroundParams.gradient || undefined)
                : currentGroup.chatBackground
                  ? `url(${currentGroup.chatBackground}) center/cover no-repeat`
                  : undefined,
            }}
          />
        )}
        {!currentGroup ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState
              icon={<Users className="w-8 h-8" />}
              title="选择一个群聊"
              description="从左侧选择已有群聊，或创建新的群聊"
              action={
                <button onClick={handleCreate} className="btn-primary">
                  <Plus className="w-4 h-4" />
                  新建群聊
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* ---- 顶栏：绝对定位悬浮层，两侧透明，不遮挡对话内容 ---- */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
            <header
              data-testid="group-chat-header"
              className="group-chat-header relative z-30 flex h-[72px] shrink-0 items-center justify-center bg-transparent px-3"
            >
              {/* 新样式：与单聊一致，会话控件收进居中悬浮圆角工具条 */}
              <div
                className="session-toolbar relative flex min-w-0 max-w-full items-center gap-2 rounded-[14px] border border-tavern-border px-2 py-1.5"
                style={currentGroup?.themeColor
                  ? { borderColor: `color-mix(in srgb, ${currentGroup.themeColor} 45%, var(--tavern-border))` }
                  : undefined}
              >
                <span className="session-toolbar__backdrop" aria-hidden="true" />
                <div className="group-chat-header__left relative flex min-w-0 items-center gap-3">
                {sidebarCollapsed && (
                  <button
                    onClick={() => setSidebarCollapsed(false)}
                    className="session-control session-control--icon shrink-0"
                    title="展开群聊列表"
                  >
                    <PanelLeftOpen className="w-4 h-4" />
                  </button>
                )}
                {editingName ? (
                  <div className="flex min-w-0 items-center gap-1 px-2 py-1">
                    <input
                      value={nameDraft}
                      onChange={e => setNameDraft(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleRename()}
                      className="w-40 rounded-lg border border-tavern-border bg-tavern-bg px-2 py-1 text-sm text-tavern-text outline-none focus:border-tavern-accent"
                      autoFocus
                      onBlur={handleRename}
                    />
                    <button onClick={handleRename} className="rounded-lg p-1.5 text-tavern-accent hover:bg-tavern-accent-soft" title="保存群聊名称">
                      <Check className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="session-control session-control--identity group/title min-w-0 transition-colors">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-tavern-assistant/20 text-tavern-assistant">
                      <Users className="h-4 w-4" />
                    </span>
                    <div className="group-chat-header__identity-copy min-w-0 text-left">
                      <h2 className="group-chat-header__title max-w-32 truncate text-sm font-medium text-tavern-text" title={currentGroup.name}>{currentGroup.name}</h2>
                      <p className="group-chat-header__member-count whitespace-nowrap text-[0.8125rem] text-tavern-text-muted">
                        {isStreaming
                          // UEX-P1-12：调度详情（当前说话者 + x/N + 停剩余）由消息区下方的 GroupMemberBar 承载，页头不再重复
                          ? '生成中...'
                          : `${currentGroup.memberIds.length} 位成员`}
                      </p>
                    </div>
                    <button
                      onClick={startEditName}
                      className="group-chat-header__identity-copy group-chat-header__rename session-control session-control--icon"
                      aria-label="重命名群聊"
                      title="重命名群聊"
                    >
                      <Edit2 className="h-3 w-3" />
                    </button>
                  </div>
                )}

                <span className="group-chat-header__divider select-none text-tavern-border-soft" aria-hidden>|</span>
                {/* CH-06：窄顶栏（≤650px 容器）时优先隐藏这组中优先级控件，保证群名/重命名/上下文/清空等核心入口可见 */}
                <div className="group-chat-header__middle-controls flex min-w-0 items-center gap-2">
                  <GroupPersonaSwitcher />
                  <GroupNarrativeModeSwitcher isStreaming={isStreaming} />
                  {narrativeMode === 'omniscient' && (
                    <WorldStatePanel
                      open={showWorldStatePanel}
                      onToggle={() => {
                        setShowMemoryPanel(false)
                        setShowWorldStatePanel((value) => !value)
                      }}
                      session={currentSession}
                      onSaveWorldState={(value) => updateNarrativeSession({ memoryCurrentState: value })}
                      isStreaming={isStreaming}
                    />
                  )}
                </div>

                {/* ---- 会话管理 ---- */}
                <SessionSwitcher
                  sessions={sessions}
                  currentSessionId={currentSessionId}
                  onSwitch={(id) => switchSession(currentGroup.id, id)}
                  onRename={(id, title) => renameSession(currentGroup.id, id, title)}
                  onDelete={(id) => deleteSession(currentGroup.id, id)}
                  onCreate={() => createSession(currentGroup.id)}
                  onOpenBranchTree={() => {
                    setBranchTreeFocusSessionId(null)
                    setShowBranchTree(true)
                  }}
                  extra={<div className="group-chat-header__session-extra flex items-center gap-1">
                    <button
                      onClick={() => createSession(currentGroup.id)}
                      className="session-control session-control--icon"
                      title="新建会话"
                      aria-label="新建会话"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {currentSessionId && (
                      <MemoryPanel
                        open={showMemoryPanel}
                        onToggle={() => {
                          setShowWorldStatePanel(false)
                          if (!showMemoryPanel) {
                            setMemoryInterval(currentSession?.autoMemoryInterval ?? 10)
                          }
                          setShowMemoryPanel(!showMemoryPanel)
                        }}
                        sessions={sessions}
                        currentSessionId={currentSessionId}
                        currentCharacterId={currentGroup.id}
                        memoryInterval={memoryInterval}
                        onMemoryIntervalChange={setMemoryInterval}
                        onToggleMemory={(enabled) => toggleMemory(currentGroup.id, currentSessionId, enabled)}
                        onSetMemoryMode={(mode, interval) => setMemoryMode(currentGroup.id, currentSessionId, mode, interval)}
                        onUpdateMemoryFacts={(facts) => updateMemoryFacts(currentGroup.id, currentSessionId, facts)}
                        onTriggerSummary={() => {
                          triggerMemorySummary()
                        }}
                        summaryError={memorySummaryError?.key === `${currentGroup.id}:${currentSessionId}`
                          ? memorySummaryError.message
                          : null}
                        isSummarizing={summarizingMemoryKey === `${currentGroup.id}:${currentSessionId}`}
                        isStreaming={isStreaming}
                        memoryStats={messages.length > 0 ? {
                          totalMessages: messages.length,
                          totalChars: messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0),
                          durationStr: messages.length > 1
                            ? (() => {
                                const ms = messages[messages.length - 1].timestamp - messages[0].timestamp
                                const hours = Math.floor(ms / 3600000)
                                const mins = Math.floor((ms % 3600000) / 60000)
                                return hours > 0 ? `${hours}小时${mins}分钟` : `${mins}分钟`
                              })()
                            : '不足1分钟',
                        } : null}
                      />
                    )}
                  </div>}
                />
              </div>

              <span className="relative mx-0.5 h-4 w-px shrink-0 bg-tavern-border" aria-hidden="true" />

              <div className="relative flex shrink-0 items-center gap-1">
                <span className="group-chat-header__token session-token mr-1 hidden items-center sm:flex"><TokenUsage chars={totalChars} /></span>

                <button type="button" disabled={!currentSessionId || isStreaming} aria-label="群聊空间画板" aria-pressed={showSpatialBoard}
                  onClick={() => { if (showSpatialBoard) requestSpatialCloseRef.current(); else { setOpenSpatialAssistant(false); setShowSpatialBoard(true) } }}
                  className={cn('session-control session-control--icon', currentSession?.spatialBoardEnabled === true && 'session-control--accent')}
                  title="空间画板"><Compass className="h-4 w-4" /></button>
                <button
                  onClick={() => {
                    const report = useGroupChatStore.getState().buildGroupContextReport()
                    setContextContent(report.messages)
                    setContextNarrativeMode(report.narrativeMode)
                    setContextLorebookDiagnostics(report.lorebookDiagnostics ?? null)
                    setContextViewerTab('messages')
                    setShowContextViewer(true)
                  }}
                  className="group-chat-header__secondary-action session-control session-control--icon"
                  title="查看上下文"
                  aria-label="查看上下文"
                >
                  <Eye className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setShowClearConfirm(true)}
                  className="group-chat-header__secondary-action session-control session-control--icon"
                  title="清空聊天"
                  aria-label="清空聊天"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="群聊快捷设置"
                  aria-expanded={showQuickSettings}
                  onClick={() => {
                    setShowSettings(false)
                    setShowQuickSettings((value) => !value)
                  }}
                  className={cn(
                    'session-control session-control--icon',
                    showQuickSettings && 'session-control--accent',
                  )}
                  title="快捷设置"
                >
                  <Sliders className="h-5 w-5" />
                </button>
              </div>
              </div>
            </header>
            </div>

            {showSpatialBoard && currentSessionId ? (
              <SpatialBoardPane groupId={currentGroup.id} sessionId={currentSessionId} openAssistant={openSpatialAssistant}
                onClose={() => setShowSpatialBoard(false)} registerClose={handler => { requestSpatialCloseRef.current = handler }} />
            ) : <>
            {/* ---- 消息区域 ---- */}
            <div className={cn('flex-1 overflow-hidden relative z-0', `bubble-${settings.bubbleStyle}`)}>
              {messages.length === 0 && !isStreaming ? (
                <div className="flex items-center justify-center h-full px-6 text-tavern-text-muted">
                  <div className="w-full max-w-md rounded-3xl border border-tavern-border-soft bg-tavern-bg-card p-6 text-center shadow-sm">
                    <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-tavern-accent-soft text-tavern-accent">
                      <MessageSquare className="w-5 h-5" />
                    </div>
                    <p className="font-display text-base font-semibold text-tavern-text">准备好开场了</p>
                    <p className="mx-auto mt-1.5 max-w-xs text-[0.8125rem] leading-relaxed">
                      选择发送后的回复规则，或直接点击一位角色，让 TA 根据当前对话接话。
                    </p>
                    <button
                      type="button"
                      onClick={() => openInitPreamble('empty')}
                      disabled={messages.length > 0 || isStreaming}
                      className="btn-primary mx-auto mt-4 inline-flex items-center gap-1.5 text-[0.8125rem]"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden />
                      统一初始环境（AI）
                    </button>
                    <div className="mt-4 grid grid-cols-3 gap-2 text-[0.8125rem]">
                      <span className="rounded-xl bg-tavern-bg-soft px-2 py-2"><b className="block text-tavern-text-soft">指定成员</b>由固定成员回复</span>
                      <span className="rounded-xl bg-tavern-bg-soft px-2 py-2"><b className="block text-tavern-text-soft">按顺序</b>成员依次接话</span>
                      <span className="rounded-xl bg-tavern-bg-soft px-2 py-2"><b className="block text-tavern-text-soft">AI 自选</b>选择合适成员</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="group-message-scroll-column"
                  className="h-full w-full"
                >
                  <Virtuoso
                    key={`${currentGroup?.id || 'default'}:${currentSessionId || 'no-session'}`}
                    ref={virtuosoRef}
                    data={messages}
                    className="h-full"
                    // UEX-P2-12：有滚动记忆时恢复顶位索引；新会话（无记录）保持现状（999999 = 默认到底）
                    initialTopMostItemIndex={scrollMemory.initialTopMostItemIndex}
                    // UEX-P2-12：恢复窗口内临时关闭自动到底（仅恢复历史位置）；之后新消息行为保持现状
                    followOutput={(isAtBottom) =>
                      scrollMemory.isRestoring() ? false : isAtBottom ? 'smooth' : false
                    }
                    scrollerRef={scrollMemory.scrollerRef}
                    rangeChanged={scrollMemory.onRangeChanged}
                    itemContent={(index, m) => {
                      const memberIdx = memberIndexMap.get(m.characterId) ?? -1
                      const isAiMsg = m.characterId !== '__user__'
                      const isStreamingMsg = isStreaming && index === messages.length - 1 && isAiMsg
                      // 查找被引用的消息（P-6：Map 索引 O(1)）
                      const repliedMessage = m.replyToId
                        ? messageMap.get(m.replyToId)
                        : undefined
                      return (
                        <GroupChatMessage
                          key={m.id}
                          message={m}
                          memberIndex={memberIdx}
                          isStreamingMessage={isStreamingMsg}
                          repliedMessage={repliedMessage}
                          bubbleOpacity={currentGroup.bubbleOpacity}
                          onReply={
                            !isStreaming ? () => setReplyToMessage(m) : undefined
                          }
                          onDelete={
                            !currentSessionId || isStreaming ? undefined : () => setPendingDeleteMsgId(m.id)
                          }
                          onEdit={
                            !currentSessionId || isStreaming ? undefined : (content: string) => editMessage(currentGroup.id, currentSessionId!, m.id, content)
                          }
                          onRegenerate={
                            isAiMsg && !isStreaming ? () => regenerateMessage(m.id) : undefined
                          }
                          onTranslate={
                            !isStreaming ? () => translateMessage(m.id) : undefined
                          }
                          onFork={
                            !currentSessionId || isStreaming ? undefined : () => void handleForkMessage(m)
                          }
                          linkedBranches={branchesByMessageId.get(m.id)}
                          onSwitchBranch={(sid) => void switchSession(currentGroup.id, sid)}
                          onOpenBranchTree={() => {
                            setBranchTreeFocusSessionId(currentSessionId)
                            setShowBranchTree(true)
                          }}
                          isHighlighted={highlightedMessageId === m.id}
                          isLast={index === messages.length - 1}
                          canRegenerateDirections={m.id === regeneratableDirectionMessageId}
                          canGenerateDirections={m.id === actionableDirectionReplyId}
                          dialogueDirectionsEnabled={dialogueDirectionsEnabled}
                          directionsError={directionsError[m.id] ?? null}
                          onRegenerateDirections={
                            isAiMsg && !isStreaming
                              ? () => handleRegenerateDirections(m)
                              : undefined
                          }
                          allowAutoMountSandbox={widgetWindow.activeSandboxMessageIds.has(m.id)}
                          prevStatusCard={widgetWindow.prevStatusCardByMessageId.get(m.id) ?? null}
                          displayRegexRules={
                            isAiMsg
                              ? (displayRegexByCharacterId.get(m.characterId) ?? globalDisplayRegexRules)
                              : undefined
                          }
                          messageDepth={messages.length - 1 - index}
                        />
                      )
                    }}
                    components={{
                      // 顶部预留胶囊高度 + 底部预留输入区/调度条高度：消息可从悬浮工具条下方穿过
                      Header: () => <div aria-hidden="true" className="h-[72px] shrink-0" />,
                      Footer: () => (
                        <div aria-hidden="true" style={{ height: 16 + composerHeight + memberBarHeight }} />
                      ),
                    }}
                  />
                </div>
              )}
            </div>

            {/* ---- UEX-P1-12：群调度条——生成中显示当前说话者 + 接力 x/N + 停剩余；
                改为悬浮覆盖在输入区上方，不占用对话布局（是否显示由组件按 isStreaming 收起） ---- */}
            <div
              ref={setMemberBarEl}
              className="absolute inset-x-0 z-10"
              style={{ bottom: composerHeight }}
            >
              <GroupMemberBar
                memberIds={currentGroup.memberIds}
                currentStreamingCharId={currentStreamingCharId}
                isStreaming={isStreaming}
                themeColor={currentGroup.themeColor}
                onStopRemaining={stopRemainingSpeakers}
              />
            </div>

            {/* ---- 输入区：绝对定位悬浮层，两侧透明，不遮挡对话内容 ---- */}
            <div ref={setComposerEl} className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
            <div className="pointer-events-auto">
            {currentSession?.spatialBoardEnabled === true && currentSessionId && <div className="px-4"><SpatialSuggestionNotice groupId={currentGroup.id} sessionId={currentSessionId}
              worldId={currentSession?.spatialWorldId} enabled={!!currentSession?.spatialAiSessionId}
              onOpen={() => { setOpenSpatialAssistant(true); setShowSpatialBoard(true) }} /></div>}
            <GroupChatInput
              group={currentGroup}
              replyTo={replyToMessage}
              onCancelReply={() => setReplyToMessage(null)}
            />
            </div>
            </div>
            </>}
          </>
        )}
      </main>

      {/* ============ 群聊设置弹窗 ============ */}
      {showSettings && currentGroup && (
        <GroupChatSettingsPanel
          group={currentGroup}
          characters={characters}
          lorebooks={lorebooks}
          presets={presets}
          onClose={() => setShowSettings(false)}
          onSave={saveGroup}
          onDelete={() => confirmDelete(currentGroup.id)}
          onAddMember={handleAddMember}
          onRemoveMember={handleRemoveMember}
          onMoveMember={handleMoveMember}
          onToggleLorebook={toggleLorebook}
          onExport={handleExport}
          onOpenInit={() => openInitPreamble('settings')}
          onOpenSystemOpening={messages.length === 0
            ? () => openInitPreamble('opening')
            : undefined}
        />
      )}

      {currentGroup && (
        <QuickSettingsPanel
          open={showQuickSettings}
          onClose={() => setShowQuickSettings(false)}
          messages={messages}
          group={currentGroup}
          onSaveGroup={saveGroup}
          onShowContextViewer={() => setShowContextViewer(true)}
          onShowBgPanel={() => { void openSettings() }}
          onExport={handleExport}
          onClearConfirm={() => setShowClearConfirm(true)}
          onOpenBranchTree={() => {
            setBranchTreeFocusSessionId(null)
            setShowBranchTree(true)
          }}
          dialogueDirectionsEnabled={dialogueDirectionsEnabled}
          onSetDialogueDirections={(enabled) => setDialogueDirections(enabled)}
          onPresetUpdated={(saved) => setPresets((prev) => (
            prev.some((p) => p.id === saved.id)
              ? prev.map((p) => (p.id === saved.id ? saved : p))
              : [...prev, saved]
          ))}
        />
      )}

      {/* ============ 删除群聊确认 ============ */}
      <ConfirmDialog
        open={showDeleteConfirm}
        title="删除群聊"
        message="确定要删除此群聊吗？所有群聊对话数据将被清除，此操作不可撤销。"
        onConfirm={handleDelete}
        onClose={() => { setShowDeleteConfirm(false); setDeletingId(null) }}
        danger
      />

      {/* ============ 删除消息确认 ============ */}
      <ConfirmDialog
        open={!!pendingDeleteMsgId}
        onClose={() => setPendingDeleteMsgId(null)}
        onConfirm={() => {
          if (currentGroup && currentSessionId && pendingDeleteMsgId) {
            void deleteMessage(currentGroup.id, currentSessionId, pendingDeleteMsgId)
          }
          setPendingDeleteMsgId(null)
        }}
        title="删除消息"
        message="确定删除这条消息吗？删除后上下文与长记忆检索将不再包含该内容。此操作不可撤销。"
        confirmText="删除"
        danger
      />

      {/* ============ 清空聊天确认 ============ */}
      <ConfirmDialog
        open={showClearConfirm}
        title="清空聊天"
        message="确定要清空当前会话的所有聊天记录吗？此操作不可撤销。"
        onConfirm={async () => {
          if (currentGroup) {
            await clearChat(currentGroup.id)
          }
          setShowClearConfirm(false)
        }}
        onClose={() => setShowClearConfirm(false)}
        danger
      />

      {/* ============ 上下文查看器 ============ */}
      <Modal
        open={showContextViewer}
        onClose={() => setShowContextViewer(false)}
        width="xl"
        headerClassName="px-4 py-3 bg-tavern-bg-soft"
        header={
          <div className="flex items-center gap-2 flex-1">
            <h3 className="text-sm font-semibold text-tavern-text">上下文查看器</h3>
            <span className="text-[0.8125rem] text-tavern-text-muted">{contextContent.length} 条消息</span>
          </div>
        }
        contentClassName="p-4"
      >
        <div className="space-y-3">
          <div className="flex gap-1 rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-1">
            <button type="button" onClick={() => setContextViewerTab('messages')} className={cn('flex items-center gap-2 rounded-[calc(0.5rem_-_1px)] px-3 py-2 text-[0.8125rem] font-medium transition-colors', contextViewerTab === 'messages' ? 'bg-tavern-bg text-tavern-accent shadow-sm' : 'text-tavern-text-muted hover:text-tavern-text')}>
              <MessageSquare className="h-3.5 w-3.5" />消息列表
            </button>
            <button type="button" onClick={() => setContextViewerTab('lorebook')} className={cn('flex items-center gap-2 rounded-[calc(0.5rem_-_1px)] px-3 py-2 text-[0.8125rem] font-medium transition-colors', contextViewerTab === 'lorebook' ? 'bg-tavern-bg text-tavern-accent shadow-sm' : 'text-tavern-text-muted hover:text-tavern-text')}>
              <BookOpen className="h-3.5 w-3.5" />世界书触发
            </button>
          </div>
          {contextViewerTab === 'messages' ? (
            <>
              <div className="flex items-center gap-3 rounded-xl border border-tavern-accent/20 bg-tavern-accent-soft/60 px-3 py-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-tavern-accent/20 bg-tavern-bg-card text-tavern-accent">
                  {contextNarrativeMode === 'omniscient'
                    ? <Globe2 className="h-4 w-4" />
                    : <UserRound className="h-4 w-4" />}
                </span>
                <div className="min-w-0">
                  <p className="text-[0.8125rem] font-medium uppercase tracking-wider text-tavern-text-muted">当前叙事模式</p>
                  <p className="text-sm font-semibold text-tavern-accent-hover dark:text-tavern-accent">{getNarrativeModeLabel(contextNarrativeMode)}</p>
                </div>
                <span className="ml-auto text-[0.8125rem] text-tavern-text-muted">已注入群聊上下文</span>
              </div>
              {contextContent.map((item, i) => (
              <div key={i} className="space-y-1">
                <span className={cn(
                  'text-[0.8125rem] font-medium px-1.5 py-0.5 rounded',
                  item.role === 'system' ? 'bg-purple-500/10 text-purple-600 dark:text-purple-300' :
                  item.role === 'user' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-300' :
                  'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                )}>
                  {item.role.toUpperCase()}
                </span>
                <pre className="text-[0.8125rem] text-tavern-text whitespace-pre-wrap font-mono bg-tavern-bg rounded-lg p-3 max-h-40 overflow-y-auto border border-tavern-border-soft/50">
                  {item.content}
                </pre>
              </div>
              ))}
            </>
          ) : (
              <LorebookDebugPanel
                live={liveDiagnosticsSessionId === currentSessionId ? liveLorebookDiagnostics : null}
                preview={contextLorebookDiagnostics}
              />
            )}
        </div>
      </Modal>

      {/* ============ 群聊开场白选择弹窗 ============ */}
      <GreetingPickerModal
        open={showGreetingPicker}
        group={currentGroup}
        messagesCount={messages.length}
        isStreaming={isStreaming}
        onClose={() => setShowGreetingPicker(false)}
        onOpenInit={() => openInitPreamble('greeting')}
      />

      {/* ============ 群聊初始化（AI 前置设定）弹窗 ============ */}
      {initEntry && currentGroup && (
        <GroupInitPreambleModal
          open
          group={currentGroup}
          entry={initEntry}
          onClose={() => setInitEntry(null)}
          onChooseDefaultOpening={() => {
            setInitEntry(null)
            setShowGreetingPicker(true)
          }}
        />
      )}

      {/* 空状态时不显示弹窗的自动触发提示：如果没有消息，自动弹出选择器 */}
      {currentGroup && messages.length === 0 && !isStreaming && !showGreetingPicker && !initEntry && (() => {
        const hasGreetings = currentGroup.memberIds.some(id => {
          const char = characters.find(c => c.id === id)
          return hasGroupGreeting(char)
        })
        if (!hasGreetings) return null
        return (
          <div className="absolute bottom-32 left-1/2 -translate-x-1/2 z-10">
            <button
              onClick={() => setShowGreetingPicker(true)}
              className="px-4 py-2 rounded-xl text-tavern-bg text-[0.8125rem] font-medium shadow-lg hover:shadow-xl transition-all bg-tavern-accent"
              style={currentGroup.themeColor ? { backgroundColor: currentGroup.themeColor } : undefined}
            >
              选择开场白
            </button>
          </div>
        )
      })()}

      {/* ============ 群聊剧情分支树弹窗 ============ */}
      {showBranchTree && currentGroup && (
        <Suspense fallback={null}>
          <GroupBranchTreeModal
            open={showBranchTree}
            onClose={() => setShowBranchTree(false)}
            group={currentGroup}
            initialFocusSessionId={branchTreeFocusSessionId}
            onCreateNewTimeline={() => void createSession(currentGroup.id)}
          />
        </Suspense>
      )}

      {/* ============ 新建群聊：角色选择弹窗 ============ */}
      <NewGroupModal
        open={showCreateModal}
        characters={characters}
        filteredCharacters={filteredCharacters}
        selectedMemberIds={selectedMemberIds}
        memberSearch={memberSearch}
        onMemberSearchChange={setMemberSearch}
        onToggleMember={toggleMemberSelect}
        onCreate={confirmCreate}
        onClose={() => setShowCreateModal(false)}
      />

    </div>
  )
}
