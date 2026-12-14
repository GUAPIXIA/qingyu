import { matchesFeatureSource } from '../../../shared/featureSource'
import React, { useState, useRef, useEffect, useMemo } from 'react'
import { charAssetUrl } from '../../utils/asset'
import { Check, X, User, Bot, ChevronLeft, ChevronRight, Image as ImageIcon, ChevronsDown, RefreshCw, Reply, Loader2, Languages, Globe2, FileText, Trash2, Sparkles, GitBranch, AlertTriangle, Info } from 'lucide-react'
import type { Message, Character, RegexRule } from '../../../shared/types'
import type { LinkedMessageBranch } from '../../../shared/chat-core/branchTree'
import { useChatStore } from '../../store/useChatStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { usePersonaStore } from '../../store/usePersonaStore'
import { cn } from '../../lib/utils'
import { useOverlayRegistration } from '../../lib/overlayRegistry'
import { ErrorBoundary } from '../common/ErrorBoundary'
import { formatTime } from '../../utils/format'
import { countChars, formatCharCount } from '../../utils/charCounter'
import { extractThought, stripThought } from '../../../shared/chat-core/messagePostProcess'
import { getDisplayName } from '../../../shared/chat-core/variables'
import { resolveMessageSpeakerKind } from '../../../shared/messageIdentity'
import { RoleplayContentRenderer } from './RoleplayContentRenderer'
import { ThoughtBlock, MessageEmptyFallback } from './ThoughtBlock'
import type { StructuredStatusCard } from '../../../shared/chat-core/statusWidget'

interface MessageBubbleProps {
  message: Message
  character: Character | null
  isLast: boolean
  /** 当前消息是否是最新可操作的方向消息；未传时兼容旧调用，沿用 isLast。 */
  canRegenerateDirections?: boolean
  /** 当前消息是否是最新可操作回复且没有方向：自动生成失败后允许手动补生成（默认不渲染入口）。 */
  canGenerateDirections?: boolean
  /** 被引用消息（P1-5 引用回复） */
  repliedMessage?: Message | null
  /** 触发引用该消息 */
  onReply?: () => void
  /** K4：当前消息是否允许自动挂载 live 沙箱 iframe */
  allowAutoMountSandbox?: boolean
  /** 上一轮状态卡（用于计算数值变化 delta） */
  prevStatusCard?: StructuredStatusCard | null
  /** 展示层非破坏性正则（角色级 + 全局） */
  displayRegexRules?: ReadonlyArray<RegexRule>
  /** 消息距对话末尾深度（0 = 最新） */
  messageDepth?: number
  /** 从该楼层分叉出去（或同分叉点兄弟）的关联分支列表 */
  linkedBranches?: LinkedMessageBranch[]
  /** 刚从分支树跳转定位到的柔和闪烁高亮 */
  isHighlighted?: boolean
  /** 切换到指定分支 */
  onSwitchBranch?: (sessionId: string) => void
  /** 打开可视化分支树并可选聚焦指定分支 */
  onOpenBranchTree?: (focusSessionId?: string) => void
}

import { MessageActionBar } from './MessageActionBar'
import { DialogueDirectionCard } from './DialogueDirectionCard'
import { shouldShowDialogueDirections } from './dialogueDirectionView'
import { generateSingleDialogueDirections } from '../../store/dialogueDirectionRunner'
import { resolveDialogueDirectionsEnabled } from '../../../shared/dialogueDirections'
import { shouldDisplayGenerationNotice } from '../../../shared/generationNotice'
import { Modal } from '../common/Modal'

// B-05：已播放过入场动画的消息 ID，避免虚拟滚动时反复播放
// BUG-18 修复：限制 Set 上限，超出时淘汰最早标记的 ID，避免长时间使用内存无限增长
const ANIMATED_IDS_MAX = 500
const animatedIds = new Set<string>()
function markAnimated(id: string): void {
  if (animatedIds.size >= ANIMATED_IDS_MAX) {
    const oldest = animatedIds.values().next().value
    if (oldest !== undefined) animatedIds.delete(oldest)
  }
  animatedIds.add(id)
}

export const MessageBubble = React.memo(function MessageBubble({ message, character, isLast, canRegenerateDirections, canGenerateDirections, repliedMessage, onReply, allowAutoMountSandbox = true, prevStatusCard = null, displayRegexRules, messageDepth, linkedBranches, isHighlighted = false, onSwitchBranch, onOpenBranchTree }: MessageBubbleProps) {
  const shouldAnimate = !animatedIds.has(message.id)
  // NEW-L7 修复：标记移入 effect，避免渲染阶段执行副作用（React 并发/严格模式下的不纯渲染）
  useEffect(() => {
    if (shouldAnimate) markAnimated(message.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.id])
  // 编辑态提升到 store：Virtuoso 滚动/数据更新可能重挂载子组件，本地 state 会丢失
  const editingMessageId = useChatStore(s => s.editingMessageId)
  const editing = editingMessageId === message.id
  const [editContent, setEditContent] = useState(message.content)
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set())
  const [avatarError, setAvatarError] = useState(false)
  const [zoomImage, setZoomImage] = useState<string | null>(null)
  const [imageContextMenu, setImageContextMenu] = useState<{ x: number; y: number; imageIndex: number } | null>(null)
  const [showImagePrompt, setShowImagePrompt] = useState(false)
  const [showBranchMenu, setShowBranchMenu] = useState(false)
  // 修复 M13：显式登记弹层（图片预览 / 图片右键菜单 / 分支菜单）
  useOverlayRegistration(zoomImage !== null)
  useOverlayRegistration(imageContextMenu !== null)
  useOverlayRegistration(showBranchMenu)
  const [regeneratingImageIndex, setRegeneratingImageIndex] = useState<number | null>(null)
  const [continuing, setContinuing] = useState(false)
  /** OpenAI/Edge TTS 音频播放器（渲染进程播放 mp3） */
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const editMessage = useChatStore(s => s.editMessage)
  const deleteMessage = useChatStore(s => s.deleteMessage)
  const updateMessageImages = useChatStore(s => s.updateMessageImages)
  const continueMessage = useChatStore(s => s.continueMessage)
  const swipeMessage = useChatStore(s => s.swipeMessage)
  const isStreaming = useChatStore(s => s.isStreaming)
  // 字段级订阅：翻译状态只关注本条消息，避免其他消息翻译触发全列表重渲染
  const directionsValid = useChatStore(s => !message.dialogueDirectionsSource || matchesFeatureSource(message.dialogueDirectionsSource, s.messages, s.sessions.find(session => session.id === message.sessionId)))
  const cachedTranslation = useChatStore(s => s.translatingMessages[message.id])
  const language = useSettingsStore(s => s.settings.translationTargetLang || '中文')
  const transState = cachedTranslation && (!cachedTranslation.source || (matchesFeatureSource(cachedTranslation.source, [message]) && cachedTranslation.language === language)) ? cachedTranslation : undefined
  const persistedTranslation = !message.translationSource || (matchesFeatureSource(message.translationSource, [message]) && message.translationLanguage === language) ? message.translation : null
  const showTranslation = useChatStore(s => s.showTranslationIds.has(message.id))
  // 字段级选择器订阅（此前无选择器，settings 任何变化都重渲染全部气泡）
  const autoExpandThought = useSettingsStore((s) => s.settings.autoExpandThought ?? false)
  const showTokenCount = useSettingsStore((s) => s.settings.showTokenCount ?? false)
  const bubbleStyle = useSettingsStore((s) => s.settings.bubbleStyle)
  const messageSpacing = useSettingsStore((s) => s.settings.messageSpacing)
  const messageWidth = useSettingsStore((s) => s.settings.messageWidth ?? 768)
  const userName = useSettingsStore((s) => s.settings.userName)
  const activePersonaId = useSettingsStore((s) => s.settings.activePersonaId)
  // 仅订阅本会话的 directions 开关（选择器返回布尔值，避免整个 sessions 数组导致全量重渲染）；
  // 旧会话仍带 gameMasterMode 兼容字段，必须与生成侧使用同一解析口径，否则会出现
  // “方向已经生成、但气泡侧永远不渲染”的错配。
  const dialogueDirectionsEnabled = useChatStore((s) => {
    const sid = message.sessionId || s.currentSessionId
    return resolveDialogueDirectionsEnabled(s.sessions.find((session) => session.id === sid))
  })
  const [directionError, setDirectionError] = useState<string | null>(null)
  const [generatingDirections, setGeneratingDirections] = useState(false)
  const getPersona = usePersonaStore((s) => s.getPersona)
  const persona = getPersona(activePersonaId)

  // 全局翻译状态（本条）
  const isTranslating = transState?.status === 'translating'

  // P-3 修复：用 useMemo 缓存 thought 解析，避免每次渲染都执行正则循环
  // 只有 thought 没有正文时（isFallback）正文置空，避免未展开/流式思考内容泄漏到正文区
  const { thought, originalDisplay } = useMemo(() => {
    const { thought: t, content, isFallback } = extractThought(message.content || '')
    return { thought: t, originalDisplay: isFallback ? '' : content }
  }, [message.content])

  const isUser = message.role === 'user'
  const isSystem = message.role === 'system'
  const speakerKind = resolveMessageSpeakerKind(message)
  const isNarrator = speakerKind === 'narrator'
  const isPersona = speakerKind === 'persona'
  const isDisplaySystem = speakerKind === 'system'
  const isStreamingThis = isStreaming && isLast && !isUser

  // 决定显示的文本
  const displayContent = useMemo(() => {
    if (showTranslation) {
      // 优先内存翻译结果，回退到持久化的 message.translation（重启/状态丢失后仍能显示译文）
      const translated = transState?.content || persistedTranslation || ''
      const cleaned = stripThought(translated)
      if (cleaned) return cleaned
    }
    return originalDisplay || ''
  }, [showTranslation, transState?.content, persistedTranslation, originalDisplay])

  // B-05：纯图片消息，气泡不应撑满整行
  const hasOnlyImages = message.images?.length > 0
    && (isSystem || (!displayContent && !thought))

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus()
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = textareaRef.current.scrollHeight + 'px'
    }
  }, [editing])

  // 修复 C3：图片上下文菜单键盘语义 —— 打开聚焦首个可用项，↑↓/Home/End 循环，Esc 关闭并归还焦点
  const imageMenuRef = useRef<HTMLDivElement>(null)
  const imageMenuReturnFocusRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!imageContextMenu) return
    imageMenuReturnFocusRef.current = (document.activeElement as HTMLElement) ?? null
    const first = imageMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
    first?.focus()
    const closeMenu = () => setImageContextMenu(null)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeMenu(); return }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        const items = Array.from(imageMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])
        if (items.length === 0) return
        event.preventDefault()
        const idx = items.indexOf(document.activeElement as HTMLElement)
        let next = 0
        if (event.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % items.length
        else if (event.key === 'ArrowUp') next = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length
        else if (event.key === 'End') next = items.length - 1
        items[next]?.focus()
      }
    }
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      window.removeEventListener('keydown', handleKeyDown)
      imageMenuReturnFocusRef.current?.focus()
      imageMenuReturnFocusRef.current = null
    }
  }, [imageContextMenu])

  // 图片预览：Esc 关闭（键盘可达）；打开时记住焦点，关闭后归还（修复 C3）
  useEffect(() => {
    if (!zoomImage) return
    const prevFocus = (document.activeElement as HTMLElement) ?? null
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoomImage(null) }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      prevFocus?.focus()
    }
  }, [zoomImage])

  const handleSaveEdit = async () => {
    if (!character) return
    // Visible feedback should not wait for background memory invalidation and persistence.
    useChatStore.setState({ editingMessageId: null })
    try {
      await editMessage(message.id, editContent, character)
    } catch (error) {
      // Reopen with the draft intact so the user can retry.
      useChatStore.setState({ editingMessageId: message.id })
      useChatStore.setState({ error: `保存编辑失败：${error instanceof Error ? error.message : String(error)}` })
    }
  }

  const openGeneratedImageContextMenu = (clientX: number, clientY: number, imageIndex: number) => {
    const menuWidth = 208
    const menuHeight = 136
    const edgeGap = 8
    setImageContextMenu({
      x: Math.max(edgeGap, Math.min(clientX, window.innerWidth - menuWidth - edgeGap)),
      y: Math.max(edgeGap, Math.min(clientY, window.innerHeight - menuHeight - edgeGap)),
      imageIndex,
    })
  }

  const handleGeneratedImageContextMenu = (event: React.MouseEvent, imageIndex: number) => {
    event.preventDefault()
    event.stopPropagation()
    openGeneratedImageContextMenu(event.clientX, event.clientY, imageIndex)
  }

  const handleDeleteGeneratedImage = async (imageIndex: number) => {
    setImageContextMenu(null)
    if (!character) return
    if (message.images.length <= 1) {
      await deleteMessage(message.id, character)
      return
    }
    await updateMessageImages(message.id, message.images.filter((_, index) => index !== imageIndex))
  }

  const handleRegenerateGeneratedImage = async (imageIndex: number) => {
    setImageContextMenu(null)
    if (regeneratingImageIndex !== null) return
    const prompt = message.content.trim()
    if (!prompt) {
      useChatStore.setState({ error: '无法重新生图：这张图片没有保存生图提示词' })
      return
    }

    setRegeneratingImageIndex(imageIndex)
    try {
      const result = await window.api.imageGen.generate(prompt)
      if (!result.success || !result.images?.length) {
        useChatStore.setState({ error: `重新生图失败: ${result.error || '未知错误'}` })
        return
      }
      const regeneratedImage = result.images[0]
      await updateMessageImages(
        message.id,
        message.images.map((image, index) => index === imageIndex ? regeneratedImage : image),
      )
    } catch (error) {
      useChatStore.setState({ error: `重新生图失败: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setRegeneratingImageIndex(null)
    }
  }

  if (editing) {
    return (
      <div className="px-4 py-2 animate-fade-in">
        <div className="mx-auto" style={{ maxWidth: `${messageWidth}px` }}>
          <textarea
            ref={textareaRef}
            value={editContent}
            onChange={(e) => {
              setEditContent(e.target.value)
              e.target.style.height = 'auto'
              e.target.style.height = e.target.scrollHeight + 'px'
            }}
            className="textarea w-full min-h-[80px] font-mono text-sm"
          />
          <div className="flex justify-end gap-2 mt-2">
            <button className="btn-ghost" onClick={() => { useChatStore.setState({ editingMessageId: null }); setEditContent(message.content) }}>
              <X className="w-4 h-4" /> 取消
            </button>
            <button className="btn-primary" onClick={handleSaveEdit}>
              <Check className="w-4 h-4" /> 保存
            </button>
          </div>
        </div>
      </div>
    )
  }

  // B-05：纯图片系统消息（生图结果）用独立居中布局，不需要头像和气泡
  if (isSystem && hasOnlyImages) {
    return (
      <>
        <div
          data-image-only="true"
          className={cn('px-4', shouldAnimate && 'animate-fade-in-up')}
          style={{ marginBottom: `${messageSpacing}px` }}
        >
          <div className="flex justify-center">
            <div className="flex flex-wrap gap-2 justify-center">
              {message.images.map((img, i) => (
                imgErrors.has(i) ? (
                  <button
                    key={i}
                    onClick={() => setImgErrors(prev => { const next = new Set(prev); next.delete(i); return next })}
                    className="w-24 h-24 rounded-lg bg-tavern-bg-hover flex flex-col items-center justify-center text-tavern-text-muted text-xs gap-1 cursor-pointer hover:bg-tavern-bg-hover/80 transition-colors"
                    title="点击重新加载"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>加载失败</span>
                  </button>
                ) : (
                  /* 修复 C3：图片包进 button —— Enter/Space 放大，Shift+F10/ContextMenu 键打开操作菜单 */
                  <button
                    key={i}
                    type="button"
                    aria-label={`放大查看生成图片 ${i + 1}，Shift+F10 打开操作菜单`}
                    className="relative overflow-hidden rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent"
                    onClick={() => regeneratingImageIndex === null && setZoomImage(img)}
                    onContextMenu={(event) => handleGeneratedImageContextMenu(event, i)}
                    onKeyDown={(event) => {
                      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                        event.preventDefault()
                        event.stopPropagation()
                        const rect = event.currentTarget.getBoundingClientRect()
                        openGeneratedImageContextMenu(rect.left, rect.bottom, i)
                      }
                    }}
                  >
                    <img
                      src={img}
                      alt=""
                      className={cn(
                        'max-w-48 max-h-48 rounded-lg object-cover hover:opacity-80 transition-opacity',
                        regeneratingImageIndex === i && 'opacity-50',
                      )}
                      onError={() => setImgErrors((prev) => new Set(prev).add(i))}
                    />
                    {regeneratingImageIndex === i && (
                      <div
                        role="status"
                        aria-label={`正在重新生成图片 ${i + 1}`}
                        className="absolute inset-0 flex items-center justify-center bg-black/25 backdrop-blur-[1px]"
                      >
                        <Loader2 className="h-6 w-6 animate-spin text-white drop-shadow" />
                      </div>
                    )}
                  </button>
                )
              ))}
            </div>
          </div>
        </div>
        {/* 图片查看器 */}
        {zoomImage && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm cursor-zoom-out animate-fade-in" role="dialog" aria-modal="true" aria-label="图片预览" onClick={() => setZoomImage(null)}>
            <img src={zoomImage} alt="" className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl" />
            <button autoFocus className="absolute top-4 right-4 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors" aria-label="关闭预览" onClick={(e) => { e.stopPropagation(); setZoomImage(null) }}><X className="w-6 h-6" /></button>
          </div>
        )}
        {imageContextMenu && (
          <>
            <div className="fixed inset-0 z-[109]" aria-hidden onClick={() => setImageContextMenu(null)} />
            <div
              ref={imageMenuRef}
              role="menu"
              aria-label="生成图片操作"
              className="fixed z-[110] w-52 overflow-hidden rounded-xl border border-tavern-border bg-tavern-bg-card p-1.5 shadow-2xl animate-fade-in"
              style={{ left: imageContextMenu.x, top: imageContextMenu.y }}
            >
              <button
                role="menuitem"
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-tavern-text transition-colors hover:bg-tavern-bg-hover focus-visible:bg-tavern-bg-hover focus-visible:outline-none"
                onClick={() => {
                  setImageContextMenu(null)
                  setShowImagePrompt(true)
                }}
              >
                <FileText className="h-4 w-4 text-tavern-accent" />
                查看生图提示词
              </button>
              <button
                role="menuitem"
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-tavern-text transition-colors hover:bg-tavern-bg-hover focus-visible:bg-tavern-bg-hover focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => handleRegenerateGeneratedImage(imageContextMenu.imageIndex)}
                disabled={regeneratingImageIndex !== null || !message.content.trim()}
                title={!message.content.trim() ? '这张图片没有保存生图提示词' : undefined}
              >
                <RefreshCw className="h-4 w-4 text-tavern-accent" />
                重新生成图片
              </button>
              <div className="mx-2 border-t border-tavern-border-soft" />
              <button
                role="menuitem"
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-tavern-danger transition-colors hover:bg-[color-mix(in_srgb,var(--tavern-danger)_10%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--tavern-danger)_10%,transparent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => handleDeleteGeneratedImage(imageContextMenu.imageIndex)}
                disabled={!character}
              >
                <Trash2 className="h-4 w-4" />
                删除图片
              </button>
            </div>
          </>
        )}
        <Modal open={showImagePrompt} onClose={() => setShowImagePrompt(false)} title="生图提示词" width="lg">
          <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft px-4 py-3">
            <p className="select-text whitespace-pre-wrap break-words font-mono text-sm leading-6 text-tavern-text">
              {message.content.trim() || '此图片未保存生图提示词'}
            </p>
          </div>
        </Modal>
        {/* 操作栏 */}
        <MessageActionBar bare message={message} character={character} isUser={isUser} isSystem={isSystem} isStreaming={isStreaming} onReply={onReply} onEdit={() => { setEditContent(message.content); useChatStore.setState({ editingMessageId: message.id }) }} />
      </>
    )
  }

  return (
    <>
    <div className={cn('px-4 group', shouldAnimate && 'animate-fade-in-up')} style={{ marginBottom: `${messageSpacing}px` }}>
      <div className={cn('mx-auto flex gap-4', isUser && 'flex-row-reverse')} style={hasOnlyImages ? { maxWidth: `${messageWidth}px` } : { maxWidth: `${messageWidth}px`, width: '100%' }}>
        {/* 头像 */}
        <div
          className={cn(
            'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
            isNarrator
              ? 'bg-[color-mix(in_srgb,var(--tavern-narrator)_12%,transparent)] text-tavern-narrator ring-2 ring-[color-mix(in_srgb,var(--tavern-narrator)_20%,transparent)]'
              : isPersona
                ? 'bg-gradient-to-br from-[color-mix(in_srgb,var(--tavern-user)_30%,transparent)] to-[color-mix(in_srgb,var(--tavern-user)_10%,transparent)] text-tavern-user ring-2 ring-[color-mix(in_srgb,var(--tavern-user)_20%,transparent)]'
                : isDisplaySystem
                ? 'bg-gradient-to-br from-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] to-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-tavern-accent ring-2 ring-[color-mix(in_srgb,var(--color-accent)_20%,transparent)]'
                : 'bg-gradient-to-br from-[color-mix(in_srgb,var(--tavern-assistant)_30%,transparent)] to-[color-mix(in_srgb,var(--tavern-assistant)_10%,transparent)] text-tavern-assistant ring-2 ring-[color-mix(in_srgb,var(--tavern-assistant)_20%,transparent)]'
          )}
        >
          {isNarrator ? (
            <Globe2 className="w-5 h-5" aria-label="旁白" />
          ) : isPersona ? (
            persona?.avatar && !avatarError ? (
              <img src={persona.avatar} alt="" className="w-full h-full rounded-full object-cover" onError={() => setAvatarError(true)} />
            ) : (
              <User className="w-5 h-5" />
            )
          ) : isDisplaySystem ? (
            <ImageIcon className="w-5 h-5" />
          ) : !avatarError && character ? (
            <img src={character.avatar || charAssetUrl(character.id, 'avatar', character.updatedAt)} alt="" className="w-full h-full rounded-full object-cover" onError={() => setAvatarError(true)} />
          ) : (
            <Bot className="w-5 h-5" />
          )}
        </div>

        {/* 消息内容 */}
        <div className={cn('relative', isUser && 'flex flex-col items-end', hasOnlyImages ? 'w-fit' : 'flex-1 min-w-0')}>
          {/* 名字和时间：悬浮小底板，不占位（气泡顶与头像顶对齐）；默认自动隐藏，hover/键盘聚焦时浮现。
              注：评审 L4 曾建议旁白常显，按用户反馈统一恢复自动隐藏。 */}
          <div className={cn('absolute -top-8 z-10 inline-flex w-fit items-center gap-2 rounded-md bg-tavern-bg-card px-2 py-0.5 shadow-sm text-[0.8125rem] text-tavern-text-muted opacity-0 transition-opacity pointer-events-none group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 group-hover:pointer-events-auto group-focus-within:pointer-events-auto focus-within:pointer-events-auto', isUser ? 'right-0 flex-row-reverse' : 'left-0')}>
            <span className="font-medium text-tavern-text-soft">
              {isNarrator ? '旁白' : isPersona ? userName : isDisplaySystem ? '系统' : getDisplayName(character) || 'AI'}
            </span>
            {isNarrator && character && (
              <span className="rounded-full border border-[color-mix(in_srgb,var(--tavern-narrator)_20%,transparent)] bg-[color-mix(in_srgb,var(--tavern-narrator)_10%,transparent)] px-1.5 py-0.5 text-[0.8125rem] text-tavern-narrator">
                推动焦点 · {getDisplayName(character)}
              </span>
            )}
            <span>{formatTime(message.timestamp)}</span>
            {showTokenCount && message.content && (
              <span className="px-1.5 py-0.5 rounded bg-tavern-bg-soft text-tavern-text-muted text-[0.8125rem]" title={message.charUsage ? `输入: ${message.charUsage.inputChars} 字符 · 输出: ${message.charUsage.outputChars} 字符` : ''}>
                {message.charUsage ? formatCharCount(message.charUsage.totalChars) : formatCharCount(countChars(message.content).total)}
              </span>
            )}
            {/* Swipe 多候选切换指示器 */}
            {!isUser && !isSystem && message.swipes && message.swipes.length > 1 && (
              <div className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-tavern-bg-soft">
                <button
                  className="p-1.5 rounded hover:text-tavern-text hover:bg-tavern-bg disabled:opacity-30"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (character) swipeMessage(message.id, -1, character)
                  }}
                  disabled={isStreaming}
                  title="上一个候选"
                  aria-label="上一个候选"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="tabular-nums text-[0.8125rem] min-w-[28px] text-center">
                  {(message.swipeIndex ?? 0) + 1}/{message.swipes.length}
                </span>
                <button
                  className="p-1.5 rounded hover:text-tavern-text hover:bg-tavern-bg disabled:opacity-30"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (character) swipeMessage(message.id, 1, character)
                  }}
                  disabled={isStreaming}
                  title="下一个候选"
                  aria-label="下一个候选"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
          {/* 气泡 */}
          <div
            className={cn(
              'msg-bubble max-w-full transition-shadow duration-300',
              isHighlighted && 'ring-2 ring-[color-mix(in_srgb,var(--tavern-accent)_70%,transparent)] shadow-lg',
              hasOnlyImages ? 'p-2' : 'px-5 py-3.5',
              isUser && !hasOnlyImages && 'w-fit',
              bubbleStyle === 'round' && 'rounded-2xl',
              bubbleStyle === 'standard' && 'rounded-lg',
              bubbleStyle === 'sharp' && 'rounded-sm',
              isNarrator
                ? 'border border-[var(--bubble-narrator-border)] bg-gradient-to-bl from-[var(--bubble-narrator-bg-from)] to-[var(--bubble-narrator-bg-to)] shadow-sm text-[var(--bubble-narrator-text)] bubble-narrator'
                : isPersona
                  ? 'bg-gradient-to-bl from-[var(--bubble-user-bg-from)] to-[var(--bubble-user-bg-to)] border border-[var(--bubble-user-border)] shadow-md text-[var(--bubble-user-text)] bubble-user'
                  : 'bg-tavern-bg-card border border-tavern-border shadow-sm text-tavern-text'
            )}
          >
            {/* 引用回复：被引用消息摘要（P1-5） */}
            {repliedMessage && (
              <button
                type="button"
                onClick={onReply ? () => onReply() : undefined}
                className="w-full flex items-start gap-1.5 mb-2 px-2.5 py-1.5 rounded-lg bg-tavern-bg-soft/80 border border-tavern-border-soft text-left hover:bg-tavern-bg-hover transition-colors"
                title="点击引用这条消息"
              >
                <Reply className="w-3 h-3 text-tavern-accent shrink-0 mt-0.5" />
                <span className="min-w-0 flex-1 text-xs">
                  <span className="text-tavern-accent font-medium">
                    {repliedMessage.role === 'user' ? (userName || '用户') : repliedMessage.role === 'system' ? '系统' : (character?.name ?? '角色')}:
                  </span>
                  <span className="text-tavern-text-muted ml-1 line-clamp-2">
                    {(repliedMessage.content || '').slice(0, 80)}
                    {(repliedMessage.content || '').length > 80 ? '...' : ''}
                  </span>
                </span>
              </button>
            )}
            {message.images?.length > 0 && (
              <ErrorBoundary fallback={<div className="text-xs text-tavern-danger flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" aria-hidden /> 图片加载异常</div>}>
              <div className={cn('flex flex-wrap gap-2', (displayContent || thought) && 'mb-2')}>
                {message.images.map((img, i) => (
                  imgErrors.has(i) ? (
                    <button
                      key={i}
                      onClick={() => setImgErrors(prev => { const next = new Set(prev); next.delete(i); return next })}
                      className="w-24 h-24 rounded-lg bg-tavern-bg-hover flex flex-col items-center justify-center text-tavern-text-muted text-xs gap-1 cursor-pointer hover:opacity-80 transition-opacity"
                      title="点击重新加载"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>加载失败</span>
                    </button>
                  ) : (
                    /* 修复 C3：内联图片同样包进 button，键盘可聚焦放大 */
                    <button
                      key={i}
                      type="button"
                      aria-label={`放大查看生成图片 ${i + 1}`}
                      className="rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent"
                      onClick={() => setZoomImage(img)}
                    >
                      <img
                        src={img}
                        alt=""
                        className="max-w-48 max-h-48 rounded-lg object-cover hover:opacity-80 transition-opacity"
                        onError={() => setImgErrors((prev) => new Set(prev).add(i))}
                      />
                    </button>
                  )
                ))}
              </div>
              </ErrorBoundary>
            )}
            {/* 心理描写折叠区块（与群聊共用 ThoughtBlock） */}
            {thought && !isSystem && (
              <ThoughtBlock thought={thought} defaultExpanded={autoExpandThought} />
            )}
            {/* system 消息只显示图片，不渲染对话文本 */}
            {!isSystem && (
              <ErrorBoundary fallback={<pre className="text-xs text-tavern-danger whitespace-pre-wrap break-all flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" aria-hidden /> 消息渲染异常</pre>}>
                <RoleplayContentRenderer
                  content={displayContent}
                  contentRenderMode={message.contentRenderMode}
                  isStreaming={isStreamingThis}
                  emptyFallback={
                    <MessageEmptyFallback
                      isStreaming={isStreamingThis}
                      hasThought={!!thought}
                      hasImages={(message.images?.length ?? 0) > 0}
                    />
                  }
                  onImageClick={setZoomImage}
                  streamingClassName="typing-cursor"
                  enableWidgets={!isUser && !isSystem}
                  characterId={message.characterId || character?.id || null}
                  draftScope="single"
                  allowAutoMountSandbox={allowAutoMountSandbox}
                  prevStatusCard={prevStatusCard}
                  displayRegexRules={displayRegexRules}
                  messageDepth={messageDepth}
                />
              </ErrorBoundary>
            )}
            {/* 生成失败/截断提示：错误原因随消息持久化，正文保留不污染 */}
            {!isStreamingThis && message.generationError && (
              <div className="mt-2 text-xs text-tavern-danger flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden /> 生成中断：{message.generationError}
              </div>
            )}
            {/* 仅展示需要用户知晓的收尾状态；普通句界收束属于内部细节。 */}
            {!isStreamingThis && !message.generationError && shouldDisplayGenerationNotice(message.generationNotice) && (
              <div className="mt-2 text-xs text-tavern-text-muted flex items-center gap-1">
                <Info className="w-3.5 h-3.5 shrink-0" aria-hidden /> {message.generationNotice}
              </div>
            )}
            {/* 翻译状态指示 */}
            {isTranslating && !transState?.content && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-tavern-accent">
                <Loader2 className="w-3 h-3 animate-spin" />
                翻译中...
              </div>
            )}
            {transState?.status === 'error' && (
              <div className="mt-2 text-xs text-tavern-danger">
                翻译失败: {transState.errorMsg || '未知错误'}
              </div>
            )}
            {showTranslation && transState?.content && (
              <div className="mt-1 pt-1 border-t border-tavern-border-soft/50 flex items-center gap-1 text-xs text-tavern-accent">
                <Languages className="w-3 h-3" />
                已翻译 (点击翻译按钮可切回原文)
              </div>
            )}
          </div>

          {/* 操作栏 + 关联分支指示胶囊 */}
          <div className={cn('flex items-center gap-2 flex-wrap', isUser && 'flex-row-reverse')}>
            <MessageActionBar message={message} character={character} isUser={isUser} isSystem={isSystem} isStreaming={isStreaming} onReply={onReply} onEdit={() => { setEditContent(message.content); useChatStore.setState({ editingMessageId: message.id }) }} translatedText={transState?.content || persistedTranslation || null} />
            {linkedBranches && linkedBranches.length > 0 && (
              <div className="relative mt-1">
                <button
                  type="button"
                  onClick={() => setShowBranchMenu((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-tavern-border bg-tavern-bg-card/90 px-2.5 py-0.5 text-[0.6875rem] font-medium text-tavern-text-soft hover:border-tavern-accent/60 hover:text-tavern-accent transition-colors shadow-sm"
                  title="查看从此处分出的剧情分支"
                >
                  <GitBranch className="w-3 h-3 text-tavern-accent" />
                  <span>{linkedBranches.length} 个分支</span>
                </button>
                {showBranchMenu && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowBranchMenu(false)} />
                    <div
                      className={cn(
                        'absolute z-40 mt-1.5 w-64 rounded-xl border border-tavern-border bg-tavern-bg-card p-1.5 shadow-lg',
                        isUser ? 'right-0' : 'left-0',
                      )}
                    >
                      <div className="px-2 py-1 text-[0.625rem] font-medium text-tavern-text-muted">
                        从此楼层延伸的分支
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-0.5">
                        {linkedBranches.map(({ session: branchSession, relation }) => (
                          <button
                            key={branchSession.id}
                            type="button"
                            onClick={() => {
                              setShowBranchMenu(false)
                              onSwitchBranch?.(branchSession.id)
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-md hover:bg-tavern-bg-hover transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-tavern-text truncate">
                                {branchSession.title}
                              </span>
                              <span className="text-[0.625rem] text-tavern-text-muted shrink-0">
                                {relation === 'sibling' ? '同点兄弟 · ' : ''}
                                {branchSession.messageCount} 楼
                              </span>
                            </div>
                            {branchSession.branchNote && (
                              <div className="text-[0.625rem] text-tavern-accent truncate mt-0.5">
                                {branchSession.branchNote}
                              </div>
                            )}
                          </button>
                        ))}
                      </div>
                      {onOpenBranchTree && (
                        <div className="mt-1 pt-1 border-t border-tavern-border-soft">
                          <button
                            type="button"
                            onClick={() => {
                              setShowBranchMenu(false)
                              onOpenBranchTree(message.sessionId)
                            }}
                            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium text-tavern-accent hover:bg-tavern-accent-soft transition-colors"
                          >
                            <GitBranch className="w-3.5 h-3.5" />
                            <span>在可视化分支树中查看</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 下一步方向：气泡外的独立交互，仅最新一条 AI 回复且等待用户时展示 */}
          {shouldShowDialogueDirections({
            message,
            character,
            isStreaming,
            isSystem,
            enabled: dialogueDirectionsEnabled,
          }) && directionsValid && message.dialogueDirections && (
            <DialogueDirectionCard
              directions={message.dialogueDirections}
              canRegenerate={(canRegenerateDirections ?? isLast) && !isStreaming}
              error={directionError}
              onRegenerate={async () => {
                if (!character) return
                setDirectionError(null)
                const result = await generateSingleDialogueDirections(
                  useChatStore.setState,
                  useChatStore.getState,
                  { messageId: message.id, character },
                )
                if (result.length === 0) setDirectionError('方向生成失败，请稍后重试')
              }}
            />
          )}

          {/* 下一步方向：自动生成失败后的手动补生成入口（不依赖卡片已存在） */}
          {canGenerateDirections
            && dialogueDirectionsEnabled
            && !isStreaming
            && !isSystem
            && !isUser
            && (message.dialogueDirections?.length ?? 0) === 0
            && !!stripThought(message.content || '').trim()
            && character && (
              <div className="flex flex-col items-center mt-1.5">
                <button
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all flex items-center gap-1.5',
                    generatingDirections
                      ? 'border-tavern-border-soft bg-tavern-bg-card text-tavern-text-muted cursor-not-allowed'
                      : 'border-tavern-accent/40 bg-tavern-accent/5 text-tavern-accent hover:bg-tavern-accent/10 hover:border-tavern-accent/60 hover:shadow-sm',
                  )}
                  onClick={async () => {
                    if (!character || generatingDirections) return
                    setGeneratingDirections(true)
                    setDirectionError(null)
                    try {
                      const result = await generateSingleDialogueDirections(
                        useChatStore.setState,
                        useChatStore.getState,
                        { messageId: message.id, character },
                      )
                      if (result.length === 0) setDirectionError('方向生成失败，请稍后重试')
                    } finally {
                      setGeneratingDirections(false)
                    }
                  }}
                  disabled={generatingDirections}
                  title="为这条回复生成三个可选的下一步方向"
                >
                  {generatingDirections
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <Sparkles className="w-3.5 h-3.5" />}
                  生成方向
                </button>
                {directionError && <p className="mt-1 text-[0.625rem] text-tavern-danger">{directionError}</p>}
              </div>
          )}

          {/* 继续续写按钮 — 始终可见，仅最后一条 assistant 消息 */}
          {isLast && !isUser && !isSystem && !isStreaming && character && (
            <div className="flex justify-center mt-1.5">
              <button
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all flex items-center gap-1.5',
                  continuing
                    ? 'border-tavern-border-soft bg-tavern-bg-card text-tavern-text-muted cursor-not-allowed'
                    : 'border-tavern-accent/40 bg-tavern-accent/5 text-tavern-accent hover:bg-tavern-accent/10 hover:border-tavern-accent/60 hover:shadow-sm',
                )}
                onClick={async () => {
                  setContinuing(true)
                  try {
                    const chatStore = useChatStore.getState()
                    const { preset, lorebooks } = await chatStore.getActiveChatConfig()
                    await continueMessage(message.id, character, preset, lorebooks)
                  } catch (e) {
                    // 提示错误，避免静默失败
                    useChatStore.setState({ error: `续写失败: ${e instanceof Error ? e.message : String(e)}` })
                  }
                  setContinuing(false)
                }}
                disabled={continuing}
                title="让 AI 从上一次回复的结尾继续生成"
              >
                {continuing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ChevronsDown className="w-3.5 h-3.5" />
                )}
                继续续写
              </button>
            </div>
          )}
        </div>

        {/* 对侧占位：预留头像宽度，使左右气泡对齐在同一中间列 */}
        <div className="w-10 shrink-0" aria-hidden="true" />
      </div>
    </div>

    {/* 图片放大查看器 */}
    {zoomImage && (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm cursor-zoom-out animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-label="图片预览"
        onClick={() => setZoomImage(null)}
      >
        <img
          src={zoomImage}
          alt=""
          className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
        />
        <button
          autoFocus
          className="absolute top-4 right-4 p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition-colors"
          aria-label="关闭预览"
          onClick={(e) => { e.stopPropagation(); setZoomImage(null) }}
        >
          <X className="w-6 h-6" />
        </button>
      </div>
    )}
    </>
  )
})
