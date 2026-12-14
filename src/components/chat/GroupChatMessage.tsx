import { useGroupChatStore } from '../../store/useGroupChatStore'
import { resolveGroupUserContext } from '../../features/group-chat/groupUserContext'
import { matchesFeatureSource, groupFeatureScope } from '../../../shared/featureSource'
import React, { useState, useMemo, useRef, useEffect } from 'react'
import { charAssetUrl } from '../../utils/asset'
import { useCharacterStore } from '../../store/useCharacterStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { usePersonaStore } from '../../store/usePersonaStore'
import { cn } from '../../lib/utils'
import { formatTime } from '../../utils/format'
import { getDisplayName, replaceVariables } from '../../../shared/chat-core/variables'
import { extractThought, stripThought } from '../../../shared/chat-core/messagePostProcess'
import { X, Edit2, RefreshCw, Languages, Check, Reply, Loader2, Globe2, Sparkles, GitBranch, AlertTriangle, Info } from 'lucide-react'
import type { GroupMessage, RegexRule } from '../../../shared/types'
import type { LinkedMessageBranch } from '../../../shared/chat-core/branchTree'
import { resolveMessageSpeakerKind } from '../../../shared/messageIdentity'
import { shouldDisplayGenerationNotice } from '../../../shared/generationNotice'
import { DialogueDirectionCard } from './DialogueDirectionCard'
import { RoleplayContentRenderer } from './RoleplayContentRenderer'
import { ThoughtBlock, MessageEmptyFallback } from './ThoughtBlock'
import type { StructuredStatusCard } from '../../../shared/chat-core/statusWidget'

interface GroupChatMessageProps {
  message: GroupMessage
  memberIndex?: number
  isStreamingMessage?: boolean
  repliedMessage?: GroupMessage
  bubbleOpacity?: number
  onDelete?: () => void
  onEdit?: (content: string) => void
  onRegenerate?: () => void
  onTranslate?: () => void
  onReply?: () => void
  onFork?: () => void
  /** 从该楼层分叉出去或同分叉点的关联分支列表 */
  linkedBranches?: LinkedMessageBranch[]
  onSwitchBranch?: (sessionId: string) => void
  onOpenBranchTree?: () => void
  /** 刚通过分支树跳转定位的高亮状态 */
  isHighlighted?: boolean
  isLast?: boolean
  /** 当前消息是否是最新可操作的方向消息；未传时兼容旧调用，沿用 isLast。 */
  canRegenerateDirections?: boolean
  /** 当前消息是否是最新可操作回复且没有方向：自动生成失败后允许手动补生成（默认不渲染入口）。 */
  canGenerateDirections?: boolean
  dialogueDirectionsEnabled?: boolean
  onRegenerateDirections?: () => void | Promise<void>
  directionsError?: string | null
  /** K4：当前消息是否允许自动挂载 live 沙箱 iframe */
  allowAutoMountSandbox?: boolean
  /** 上一轮状态卡（用于计算数值变化 delta） */
  prevStatusCard?: StructuredStatusCard | null
  /** 展示层非破坏性正则（发言角色级 + 全局） */
  displayRegexRules?: ReadonlyArray<RegexRule>
  /** 消息距对话末尾深度（0 = 最新） */
  messageDepth?: number
}

export const GroupChatMessage = React.memo(function GroupChatMessage({
  message,
  isStreamingMessage,
  repliedMessage,
  bubbleOpacity,
  onDelete,
  onEdit,
  onRegenerate,
  onTranslate,
  onReply,
  onFork,
  linkedBranches,
  onSwitchBranch,
  onOpenBranchTree,
  isHighlighted = false,
  isLast,
  canRegenerateDirections,
  canGenerateDirections,
  dialogueDirectionsEnabled,
  onRegenerateDirections,
  directionsError,
  allowAutoMountSandbox = true,
  prevStatusCard = null,
  displayRegexRules,
  messageDepth,
}: GroupChatMessageProps) {
  // P-6 修复：字段级选择器订阅
  const characters = useCharacterStore((s) => s.characters)
  const settings = useSettingsStore((s) => s.settings)
  const getPersona = usePersonaStore((s) => s.getPersona)
  const persona = getPersona(settings.activePersonaId)
  const autoExpandThought = settings.autoExpandThought ?? false
  const [isEditing, setIsEditing] = useState(false)
  const [editDraft, setEditDraft] = useState('')
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set())
  const [generatingDirections, setGeneratingDirections] = useState(false)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const branchMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!branchMenuOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (branchMenuRef.current && !branchMenuRef.current.contains(e.target as Node)) {
        setBranchMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [branchMenuOpen])

  const directionsValid = useGroupChatStore(s => !message.dialogueDirectionsSource || matchesFeatureSource(message.dialogueDirectionsSource, s.messages, s.sessions.find(session => session.id === s.currentSessionId), s.currentGroup && groupFeatureScope(s.currentGroup)))
  const isUser = message.characterId === '__user__'
  const isFree = message.characterId === '__free__'
  const speakerKind = resolveMessageSpeakerKind(message)
  const isNarrator = speakerKind === 'narrator'
  const isPersona = speakerKind === 'persona'
  const isStreaming = isStreamingMessage ?? false

  const character = characters.find(c => c.id === message.characterId)

  // 提取角色 <thought> 内心块（useMemo 缓存，与单聊同口径）；
  // 只有 thought、没有正文时（isFallback）正文置空，避免回退文本绕过折叠状态永久显示。
  const { thought: thoughtContent, originalDisplay: bodyContent } = useMemo(() => {
    const { thought: t, content, isFallback } = extractThought(message.content || '')
    return { thought: t, originalDisplay: isFallback ? '' : content }
  }, [message.content])

  // 翻译显示状态从 store 同步，而非本地 state
  const showTranslation = !!message._showTranslation && (!message.translationSource || (matchesFeatureSource(message.translationSource, [message]) && message.translationLanguage === (settings.translationTargetLang || '中文')))
  // 译文展示与单聊同口径：先剥离残留 <thought>，清洗后为空时回退原文正文
  const displayContent = useMemo(() => {
    if (showTranslation && message.translation) {
      const cleaned = stripThought(message.translation)
      if (cleaned) return cleaned
    }
    return bodyContent || ''
  }, [showTranslation, message.translation, bodyContent])

  // 历史/旧数据兜底：消息正文不经过系统提示的宏展开，若落库时残留 {{user}}/{{char}}
  // （旧版群聊开场白、早期系统开场等），显示时按当前群聊用户上下文展开，避免用户看到占位符。
  const renderedContent = useMemo(() => {
    const text = displayContent ?? ''
    if (!text || !/\{\{(?:user|char|original)\}\}/i.test(text)) return text
    const groupState = useGroupChatStore.getState()
    const user = resolveGroupUserContext({
      settings: useSettingsStore.getState().settings,
      session: groupState.sessions.find((session) => session.id === groupState.currentSessionId),
      getPersona: usePersonaStore.getState().getPersona,
    })
    const groupMemberNames = groupState.currentGroup?.memberIds
      .map((id) => characters.find((character) => character.id === id)?.name)
      .filter((name): name is string => !!name) ?? []
    const charName = character?.name || groupMemberNames.join('、')
    return replaceVariables(text, user.userName, charName)
  }, [displayContent, character, characters])

  // @提及高亮：只提取需要高亮的角色名（与单聊共用 RoleplayContentRenderer）
  const mentionNames = useMemo(() => {
    if (!message.mentionedCharacterIds || message.mentionedCharacterIds.length === 0) return []
    return message.mentionedCharacterIds
      .map(charId => characters.find(c => c.id === charId)?.name)
      .filter((n): n is string => !!n)
  }, [message.mentionedCharacterIds, characters])

  // 与单聊 MessageActionBar 同一图标按钮语言：p-1.5 热区 + 3.5 图标 + hover 底色
  const iconBtn = 'p-1.5 rounded text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors'

  // S7：free 流式占位必须可见（半截正文用户能看见）；非流式 free 正文不展示（不单独归属成员）。
  // D10 已拍板：历史 `__free__` 段放开整段重生入口——正文仍隐藏，但保留操作行（重新生成整段/删除）。
  if (isFree && !isStreaming) {
    return (
      <div className="px-4 group" style={{ marginBottom: `${settings.messageSpacing}px` }}>
        <div className="mx-auto flex gap-4" style={{ maxWidth: `${settings.messageWidth ?? 768}px`, width: '100%' }}>
          <div className="flex-1 min-w-0">
            <div className="msg-bubble max-w-full rounded-lg border border-tavern-border-soft bg-tavern-bg-card px-5 py-3.5 text-[0.8125rem] text-tavern-text-muted">
              （历史自由发言段：正文不单独归属成员，已隐藏；可整段重新生成）
            </div>
            {(onRegenerate || onDelete) && (
              <div className="mt-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity">
                {onRegenerate && (
                  <button
                    onClick={onRegenerate}
                    className={iconBtn}
                    title="重新生成" aria-label="重新生成"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                )}
                {onDelete && (
                  <button
                    onClick={onDelete}
                    className="p-1.5 rounded text-tavern-text-muted hover:text-tavern-danger hover:bg-tavern-bg-hover transition-colors"
                    title="删除" aria-label="删除"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
          {/* 对侧占位：预留头像宽度，使左右气泡对齐在同一中间列 */}
          <div className="w-10 shrink-0" aria-hidden="true" />
        </div>
      </div>
    )
  }

  const startEdit = () => {
    setEditDraft(message.content)
    setIsEditing(true)
  }

  const saveEdit = () => {
    if (onEdit && editDraft.trim()) {
      onEdit(editDraft.trim())
    }
    setIsEditing(false)
  }

  const cancelEdit = () => {
    setIsEditing(false)
    setEditDraft('')
  }

  const hasActions = onDelete || onEdit || onRegenerate || onTranslate || onReply || onFork

  return (
    <div className="px-4 group" style={{ marginBottom: `${settings.messageSpacing}px` }}>
      <div className={cn('mx-auto flex gap-4', isUser && 'flex-row-reverse')} style={{ maxWidth: `${settings.messageWidth ?? 768}px`, width: '100%' }}>
        {/* 头像 */}
        <div className={cn(
          'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
          isNarrator
            ? 'bg-[color-mix(in_srgb,var(--tavern-narrator)_12%,transparent)] text-tavern-narrator ring-2 ring-[color-mix(in_srgb,var(--tavern-narrator)_20%,transparent)]'
            : isPersona
              ? 'bg-gradient-to-br from-tavern-user/30 to-tavern-user/10 text-tavern-user ring-2 ring-tavern-user/20'
              : 'bg-gradient-to-br from-tavern-assistant/30 to-tavern-assistant/10 text-tavern-assistant ring-2 ring-tavern-assistant/20'
        )}>
          {isNarrator ? (
            <Globe2 className="h-5 w-5" aria-label="旁白" />
          ) : isPersona ? (
            persona?.avatar ? (
              <img src={persona.avatar} className="w-full h-full rounded-full object-cover" alt={settings.userName || '你'} />
            ) : (
              <span className="text-[0.8125rem] font-bold">{settings.userName?.[0] || '你'}</span>
            )
          ) : character ? (
            <img src={charAssetUrl(character.id, 'avatar', character.updatedAt)} className="w-full h-full rounded-full object-cover" alt={getDisplayName(character) || '角色头像'} />
          ) : (
            <span className={cn('text-[0.8125rem] font-bold', isStreaming && 'animate-pulse')}>
              {'?'}
            </span>
          )}
        </div>

        {/* 消息内容 */}
        <div className={cn('relative flex-1 min-w-0', isUser && 'flex flex-col items-end')}>
          {/* 名字和时间：悬浮小底板，不占位（气泡顶与头像顶对齐）；默认自动隐藏，hover/键盘聚焦时浮现。
              注：评审 L4 曾建议群聊常显，按用户反馈恢复自动隐藏（静息态更干净）。 */}
          <div className={cn('absolute -top-8 z-10 inline-flex w-fit items-center gap-2 rounded-md bg-tavern-bg-card px-2 py-0.5 shadow-sm text-[0.8125rem] text-tavern-text-muted opacity-0 transition-opacity pointer-events-none group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 group-hover:pointer-events-auto group-focus-within:pointer-events-auto focus-within:pointer-events-auto', isUser ? 'right-0 flex-row-reverse' : 'left-0')}>
            <span className="font-medium text-tavern-text-soft">
              {isNarrator ? '旁白' : isPersona ? (settings.userName || '你') : getDisplayName(character) || '未知'}
            </span>
            {isNarrator && character && (
              <span className="rounded-full border border-[color-mix(in_srgb,var(--tavern-narrator)_20%,transparent)] bg-[color-mix(in_srgb,var(--tavern-narrator)_10%,transparent)] px-1.5 py-0.5 text-[0.8125rem] text-tavern-narrator">
                焦点 · {getDisplayName(character)}
              </span>
            )}
            {isStreaming && <span className="text-tavern-accent">生成中...</span>}
            <span>
              {formatTime(message.timestamp)}
            </span>
            {isUser && message.status === 'sending' && (
              <Loader2 className="w-4 h-4 animate-spin text-tavern-text-muted" />
            )}
            {isUser && (!message.status || message.status === 'sent') && (
              <Check className="w-4 h-4 text-tavern-text-muted" />
            )}
          </div>

          {/* 气泡本体 */}
          <div className={cn(
            'msg-bubble max-w-full px-5 py-3.5 transition-shadow duration-300',
            isHighlighted && 'ring-2 ring-tavern-accent/70 shadow-lg',
            isUser && 'w-fit',
            settings.bubbleStyle === 'round' && 'rounded-2xl',
            settings.bubbleStyle === 'standard' && 'rounded-lg',
            settings.bubbleStyle === 'sharp' && 'rounded-sm',
            isNarrator
              ? cn('border border-[var(--bubble-narrator-border)] bg-gradient-to-bl from-[var(--bubble-narrator-bg-from)] to-[var(--bubble-narrator-bg-to)] shadow-sm text-[var(--bubble-narrator-text)] bubble-narrator', isStreaming && 'border-dashed')
              : isPersona
                ? 'bg-gradient-to-bl from-[var(--bubble-user-bg-from)] to-[var(--bubble-user-bg-to)] border border-[var(--bubble-user-border)] shadow-md text-[var(--bubble-user-text)] bubble-user'
                : cn('bg-tavern-bg-card border border-tavern-border shadow-sm text-tavern-text',
                   isStreaming && 'border-dashed')
          )}
          style={!isUser && !isNarrator ? { backgroundColor: `color-mix(in srgb, var(--tavern-bg-card) ${(bubbleOpacity ?? 1) * 100}%, transparent)` } : undefined}
          >
          {/* 引用回复块 */}
          {repliedMessage && (
            <div className="reply-quote mb-1.5">
              <span className="reply-speaker">
                {repliedMessage.characterId === '__user__'
                  ? '用户'
                  : (characters.find(c => c.id === repliedMessage.characterId)?.name ?? '未知')}
              </span>
              <span className="ml-1">{repliedMessage.content.slice(0, 50)}{repliedMessage.content.length > 50 ? '...' : ''}</span>
            </div>
          )}
          {isEditing ? (
            <div className="space-y-2">
              <textarea
                value={editDraft}
                onChange={e => setEditDraft(e.target.value)}
                className="w-full min-h-[60px] bg-tavern-bg border border-tavern-border rounded-lg px-2.5 py-1.5 text-sm text-tavern-text outline-none focus:border-tavern-accent resize-none"
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    saveEdit()
                  }
                  if (e.key === 'Escape') cancelEdit()
                }}
              />
              <div className="flex items-center gap-1 justify-end">
                <button onClick={cancelEdit} className="px-2 py-0.5 text-[0.8125rem] text-tavern-text-muted hover:text-tavern-text rounded">
                  取消
                </button>
                <button onClick={saveEdit} className="px-2 py-0.5 text-[0.8125rem] bg-tavern-accent text-tavern-bg rounded hover:opacity-90">
                  <Check className="w-4 h-4 inline mr-0.5" />保存
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 心理描写折叠区块（与单聊共用 ThoughtBlock） */}
              {thoughtContent && (
                <ThoughtBlock thought={thoughtContent} defaultExpanded={autoExpandThought} />
              )}

              {/* 正文：单聊/群聊共用 RoleplayContentRenderer */}
              <RoleplayContentRenderer
                content={renderedContent || ''}
                contentRenderMode={message.contentRenderMode}
                isStreaming={isStreaming}
                emptyFallback={
                  <MessageEmptyFallback
                    isStreaming={isStreaming}
                    hasThought={!!thoughtContent}
                    hasImages={(message.images?.length ?? 0) > 0}
                  />
                }
                streamingClassName="typing-cursor"
                mentionNames={mentionNames}
                enableWidgets={!isUser && !isFree}
                characterId={isUser || isFree ? null : (character?.id ?? message.characterId)}
                draftScope="group"
                allowAutoMountSandbox={allowAutoMountSandbox}
                prevStatusCard={prevStatusCard}
                displayRegexRules={displayRegexRules}
                messageDepth={messageDepth}
              />

              {/* S3：生成失败/截断提示（对齐 MessageBubble；短波只展示不做重试） */}
              {!isStreaming && message.generationError && (
                <div className={cn('mt-2 text-[0.8125rem] flex items-center gap-1', isUser ? 'text-[var(--bubble-user-text)]' : 'text-tavern-danger')}>
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden /> 生成中断：{message.generationError}
                </div>
              )}
              {!isStreaming && !message.generationError && shouldDisplayGenerationNotice(message.generationNotice) && (
                <div className={cn('mt-2 text-[0.8125rem] flex items-center gap-1', isUser ? 'text-[var(--bubble-user-quote)]' : 'text-tavern-text-muted')}>
                  <Info className="w-3.5 h-3.5 shrink-0" aria-hidden /> {message.generationNotice}
                </div>
              )}

              {/* 翻译切换 */}
              {message.translation && message.translation !== '...' && (
                <button
                  onClick={() => onTranslate?.()}
                  className={cn('mt-1 text-[0.8125rem] hover:underline', isUser ? 'text-[var(--bubble-user-quote)]' : isNarrator ? 'text-[var(--bubble-narrator-text)]' : 'text-tavern-accent')}
                >
                  {showTranslation ? '显示原文' : '显示译文'}
                </button>
              )}

              {/* 翻译加载中 */}
              {message.translation === '...' && (
                <div className={cn('mt-1 text-[0.8125rem] italic', isUser ? 'text-[var(--bubble-user-quote)]' : isNarrator ? 'text-[var(--bubble-narrator-text)]' : 'text-tavern-text-muted')}>翻译中...</div>
              )}

              {/* 图片 */}
              {message.images && message.images.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {message.images.map((img, i) => (
                    imgErrors.has(i) ? (
                      <button
                        key={i}
                        onClick={() => setImgErrors(prev => { const next = new Set(prev); next.delete(i); return next })}
                        className="w-[100px] h-[100px] rounded-lg bg-tavern-bg-hover flex flex-col items-center justify-center text-tavern-text-muted text-[0.8125rem] gap-1 cursor-pointer hover:bg-tavern-bg-hover/80 transition-colors"
                        title="点击重新加载"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>加载失败</span>
                      </button>
                    ) : (
                      <img key={i} src={img} className="max-w-[200px] max-h-[200px] rounded-lg object-cover" alt={`生成图片 ${i + 1}`} onError={() => setImgErrors(prev => new Set(prev).add(i))} />
                    )
                  ))}
                </div>
              )}
            </>
          )}

          </div>

          {/* 操作栏 + 关联分支指示胶囊：气泡外下方，与单聊 MessageBubble 同排版 */}
          <div className={cn('flex items-center gap-2 flex-wrap', isUser && 'flex-row-reverse')}>
            {hasActions && !isEditing && !isStreaming && (
              <div className={cn('flex items-center gap-1 mt-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity', isUser && 'flex-row-reverse')}>
                {onReply && (
                  <button onClick={onReply} className={iconBtn} title="引用回复" aria-label="引用回复"><Reply className="w-3.5 h-3.5" /></button>
                )}
                {onTranslate && (
                  <button onClick={onTranslate} className={iconBtn} title="翻译" aria-label="翻译"><Languages className="w-3.5 h-3.5" /></button>
                )}
                {onEdit && (
                  <button onClick={startEdit} className={iconBtn} title="编辑" aria-label="编辑"><Edit2 className="w-3.5 h-3.5" /></button>
                )}
                {onRegenerate && (
                  <button onClick={onRegenerate} className={iconBtn} title="重新生成" aria-label="重新生成"><RefreshCw className="w-3.5 h-3.5" /></button>
                )}
                {onFork && (
                  <button onClick={onFork} className={iconBtn} title="从此处分支" aria-label="从此处分支"><GitBranch className="w-3.5 h-3.5" /></button>
                )}
                {onDelete && (
                  <button onClick={onDelete} className="p-1.5 rounded text-tavern-text-muted hover:text-tavern-danger hover:bg-tavern-bg-hover transition-colors" title="删除" aria-label="删除"><X className="w-3.5 h-3.5" /></button>
                )}
              </div>
            )}
            {linkedBranches && linkedBranches.length > 0 && !isStreaming && (
              <div className="relative mt-1" ref={branchMenuRef}>
                <button
                  type="button"
                  onClick={() => setBranchMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-tavern-border bg-tavern-bg-card/90 px-2.5 py-0.5 text-[0.8125rem] font-medium text-tavern-text-soft hover:border-tavern-accent/60 hover:text-tavern-accent transition-colors shadow-sm"
                  title="查看或切换该楼层的剧情分支"
                >
                  <GitBranch className="w-3 h-3 text-tavern-accent" />
                  <span>{linkedBranches.length} 个分支</span>
                </button>
                {branchMenuOpen && (
                  <div
                    className={cn(
                      'absolute z-40 mt-1.5 w-64 rounded-xl border border-tavern-border bg-tavern-bg-card p-1.5 shadow-lg',
                      isUser ? 'right-0' : 'left-0',
                    )}
                  >
                    <div className="px-2 py-1 text-[0.8125rem] font-medium text-tavern-text-muted">
                      此楼层关联分支
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {linkedBranches.map((item) => (
                        <button
                          key={item.session.id}
                          type="button"
                          onClick={() => {
                            setBranchMenuOpen(false)
                            onSwitchBranch?.(item.session.id)
                          }}
                          className="w-full text-left px-2 py-1.5 rounded-md hover:bg-tavern-bg-hover transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[0.8125rem] font-medium text-tavern-text truncate">{item.session.title}</span>
                            <span className="shrink-0 text-[0.8125rem] text-tavern-text-muted tabular-nums">{item.session.messageCount} 楼</span>
                          </div>
                        </button>
                      ))}
                    </div>
                    {onOpenBranchTree && (
                      <div className="mt-1 pt-1 border-t border-tavern-border-soft">
                        <button
                          type="button"
                          onClick={() => {
                            setBranchMenuOpen(false)
                            onOpenBranchTree()
                          }}
                          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[0.8125rem] font-medium text-tavern-accent hover:bg-tavern-accent-soft transition-colors"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>打开剧情分支树</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 下一步方向：自动生成失败后的手动补生成入口（不依赖卡片已存在） */}
          {canGenerateDirections
            && dialogueDirectionsEnabled
            && !isStreaming
            && !isUser
            && !isFree
            && (message.dialogueDirections?.length ?? 0) === 0
            && !!bodyContent.trim()
            && onRegenerateDirections && (
              <div className="mt-1.5 flex flex-col items-center">
                <button
                  type="button"
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.8125rem] font-medium transition-all',
                    generatingDirections
                      ? 'cursor-not-allowed border-tavern-border-soft bg-tavern-bg-card text-tavern-text-muted'
                      : 'border-tavern-accent/40 bg-tavern-accent/5 text-tavern-accent hover:border-tavern-accent/60 hover:bg-tavern-accent/10',
                  )}
                  disabled={generatingDirections}
                  title="为这条回复生成三个可选的下一步方向"
                  onClick={async () => {
                    if (generatingDirections) return
                    setGeneratingDirections(true)
                    try {
                      await onRegenerateDirections()
                    } finally {
                      setGeneratingDirections(false)
                    }
                  }}
                >
                  {generatingDirections
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <Sparkles className="h-3.5 w-3.5" />}
                  生成方向
                </button>
                {directionsError && <p className="mt-1 text-[0.8125rem] text-tavern-danger">{directionsError}</p>}
              </div>
          )}

          {/* 下一步方向：气泡外的独立交互，仅等待用户输入时展示 */}
          {dialogueDirectionsEnabled
            && directionsValid
            && !isStreaming
            && !isUser
            && !isFree
            && !!bodyContent
            && (message.dialogueDirections?.length ?? 0) > 0
            && message.dialogueDirections && (
              <DialogueDirectionCard
                directions={message.dialogueDirections}
                canRegenerate={(canRegenerateDirections ?? !!isLast) && !!onRegenerateDirections}
                onRegenerate={() => onRegenerateDirections?.()}
                error={directionsError}
                scope="group"
              />
            )}
        </div>

        {/* 对侧占位：预留头像宽度，使左右气泡对齐在同一中间列 */}
        <div className="w-10 shrink-0" aria-hidden="true" />
      </div>
    </div>
  )
})
