import { useEffect, useRef, useState } from 'react'
import { useCharacterStore } from '../../store/useCharacterStore'
import { useGroupChatStore } from '../../store/useGroupChatStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { cn } from '../../lib/utils'
import { charAssetUrl } from '../../utils/asset'
import { ChevronDown, Image as ImageIcon, LoaderCircle, Play, Reply, Send, Square, X as XIcon } from 'lucide-react'
import { registerDraftBridge } from './draftBridge'
import type { GroupChat, GroupMessage } from '../../../shared/types'
// D2 已拍板：每次接力（burst）的 AI 轮次计数与调度共用同一口径（跨端共享纯逻辑）
import { countGroupBurstRounds } from '../../../shared/chat-core/groupScheduling'

interface GroupChatInputProps {
  group: GroupChat
  replyTo?: GroupMessage | null
  onCancelReply?: () => void
}

const MODE_LABELS: Record<GroupChat['chatMode'], string> = {
  mention: '指定成员',
  polling: '按顺序',
  free: 'AI 自选',
}

export function GroupChatInput({ group, replyTo, onCancelReply }: GroupChatInputProps) {
  const [content, setContentState] = useState('')
  const [showMention, setShowMention] = useState(false)
  const [targetCharId, setTargetCharId] = useState<string | null>(null)
  const [mentionOverrideId, setMentionOverrideId] = useState<string | null>(null)
  const [mentionFilter, setMentionFilter] = useState('')
  const [selectedImages, setSelectedImages] = useState<string[]>([])
  const [triggeringCharId, setTriggeringCharId] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // 方向卡片读取最新草稿：用 ref 镜像避免桥持有过期的闭包值
  const contentRef = useRef(content)
  useEffect(() => { contentRef.current = content }, [content])

  const characters = useCharacterStore((state) => state.characters)
  const sendMessage = useGroupChatStore((state) => state.sendMessage)
  const triggerCharacterReply = useGroupChatStore((state) => state.triggerCharacterReply)
  const isStreaming = useGroupChatStore((state) => state.isStreaming)
  const stopStreaming = useGroupChatStore((state) => state.stopStreaming)
  const currentSessionId = useGroupChatStore((state) => state.currentSessionId)
  // 输入区与消息列同宽（与 GroupChatMessage 使用同一 messageWidth），居中对齐
  const messageWidth = useSettingsStore((state) => state.settings.messageWidth ?? 768)
  // D2 已拍板：只订阅派生计数（每次接力段内已用 AI 轮次），流式 flush 不触发输入区重渲染
  const usedRounds = useGroupChatStore((state) => countGroupBurstRounds(state.messages))

  // UEX-P1-13：草稿按 群+会话 隔离持久化（对齐单聊 useChatInputState 的 draftKey 模式，轻量版）
  const draftKey = `group-draft:${group.id}:${currentSessionId || 'default'}`
  // 写入入口可能被草稿桥长期持有：经 ref 读当前 key，避免会话切换后写到旧会话草稿
  const draftKeyRef = useRef(draftKey)
  useEffect(() => { draftKeyRef.current = draftKey }, [draftKey])

  /** UEX-P1-13：写入草稿的统一入口——即时落盘，空值即清除 */
  const setContent = (value: string) => {
    setContentState(value)
    try {
      if (value) localStorage.setItem(draftKeyRef.current, value)
      else localStorage.removeItem(draftKeyRef.current)
    } catch { /* ignore */ }
  }

  const members = group.memberIds
    .map((id) => characters.find((character) => character.id === id))
    .filter(Boolean) as NonNullable<typeof characters[number]>[]
  const memberKey = group.memberIds.join(',')
  const firstMemberId = members[0]?.id ?? null
  const targetStillPresent = !!targetCharId && members.some((member) => member.id === targetCharId)
  const selectedTarget = members.find((member) => member.id === targetCharId) ?? members[0] ?? null
  const mentionOverride = members.find((member) => member.id === mentionOverrideId) ?? null
  const effectiveTarget = mentionOverride ?? selectedTarget
  const nextSpeaker = members[group.currentSpeakerIndex % Math.max(members.length, 1)] ?? null

  useEffect(() => {
    if (targetStillPresent) return
    setTargetCharId(firstMemberId)
  }, [firstMemberId, memberKey, targetStillPresent])

  // UEX-P1-13：切换群/会话时恢复该会话草稿，并清掉 targetCharId/mentionOverrideId 跨会话残留
  // （清空后由上方 effect 按成员表回落默认回复目标，不带入上一会话的选择）
  useEffect(() => {
    try {
      setContentState(localStorage.getItem(draftKey) ?? '')
    } catch {
      setContentState('')
    }
    setTargetCharId(null)
    setMentionOverrideId(null)
    setShowMention(false)
    // 恢复的长草稿同步输入框高度（与 onInput 的自适应一致）
    requestAnimationFrame(() => {
      const element = textareaRef.current
      if (!element) return
      element.style.height = 'auto'
      element.style.height = `${Math.min(element.scrollHeight, 120)}px`
    })
  }, [draftKey])

  // 方向卡片 → 输入框草稿桥（与单聊各自独立作用域）
  useEffect(() => {
    registerDraftBridge('group', {
      getText: () => contentRef.current,
      setDraft: (value) => {
        setContent(value)
        requestAnimationFrame(() => {
          const el = textareaRef.current
          if (!el) return
          el.style.height = 'auto'
          el.style.height = Math.min(el.scrollHeight, 200) + 'px'
        })
      },
    })
    return () => registerDraftBridge('group', null)
  }, [])

  useEffect(() => {
    if (group.chatMode !== 'mention') {
      setShowMention(false)
      setMentionOverrideId(null)
      return
    }
    const lastAt = content.lastIndexOf('@')
    if (lastAt < 0) {
      setShowMention(false)
      return
    }
    const afterAt = content.slice(lastAt + 1)
    if (afterAt.length === 0 && !showMention) return
    setMentionFilter(afterAt)
    setShowMention(true)
  }, [content, group.chatMode, showMention])

  const filteredMembers = members.filter((member) => member.name.toLowerCase().includes(mentionFilter.toLowerCase()))

  const resetTextareaHeight = () => {
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }

  const selectMention = (charId: string) => {
    setMentionOverrideId(charId)
    const lastAt = content.lastIndexOf('@')
    if (lastAt >= 0) setContent(content.slice(0, lastAt).trimEnd())
    setShowMention(false)
  }

  const handleSend = async () => {
    if (!content.trim() || isStreaming) return
    if (group.chatMode === 'mention' && !effectiveTarget) return

    const trimmed = content.trim()
    const images = [...selectedImages]
    const responderId = group.chatMode === 'mention' ? effectiveTarget?.id : undefined
    setContent('')
    setSelectedImages([])
    setMentionOverrideId(null)
    resetTextareaHeight()
    onCancelReply?.()
    await sendMessage(trimmed, images, responderId, replyTo?.id ?? null)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void handleSend()
    }
  }

  const handleSelectImage = async () => {
    const path = await window.api.file.selectImage()
    if (!path) return
    const base64 = await window.api.file.readImageAsBase64(path)
    if (base64) setSelectedImages((images) => [...images, base64])
  }

  const changeMode = async (mode: GroupChat['chatMode']) => {
    if (mode === group.chatMode) return
    setMentionOverrideId(null)
    await useGroupChatStore.getState().saveGroup({ ...group, chatMode: mode })
  }

  const handleImmediateReply = async (charId: string) => {
    if (isStreaming || triggeringCharId) return
    setTriggeringCharId(charId)
    try {
      await triggerCharacterReply(charId)
    } finally {
      setTriggeringCharId(null)
    }
  }

  return (
    // 新样式：输入区不再铺整条矩形底色/分隔线，控件直接悬浮在对话背景之上
    <div className="bg-transparent px-4 pb-3 pt-2">
      <div className="mx-auto w-full" style={{ maxWidth: `${messageWidth}px` }}>
      <div className="mb-2 flex min-h-8 items-center gap-2 overflow-x-auto whitespace-nowrap rounded-xl border border-tavern-border-soft bg-tavern-bg-card px-2 py-1.5 shadow-sm">
        <span className="shrink-0 text-[0.8125rem] font-medium text-tavern-text-muted">发送后</span>
        <label className="relative shrink-0">
          <select
            aria-label="发送后回复规则"
            value={group.chatMode}
            disabled={isStreaming}
            onChange={(event) => void changeMode(event.target.value as GroupChat['chatMode'])}
            className="h-7 appearance-none rounded-lg border border-tavern-border-soft bg-tavern-bg px-2.5 pr-7 text-[0.8125rem] font-medium text-tavern-text-soft outline-none transition-colors hover:border-tavern-border focus:border-tavern-accent disabled:opacity-50"
          >
            {(Object.entries(MODE_LABELS) as [GroupChat['chatMode'], string][]).map(([mode, label]) => (
              <option key={mode} value={mode}>{label}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-tavern-text-muted" />
        </label>

        {group.chatMode === 'mention' && (
          <label className="relative shrink-0">
            <select
              aria-label="指定回复成员"
              value={selectedTarget?.id ?? ''}
              disabled={isStreaming || members.length === 0}
              onChange={(event) => setTargetCharId(event.target.value || null)}
              className="h-7 max-w-40 appearance-none rounded-lg border border-tavern-accent/25 bg-tavern-bg px-2.5 pr-7 text-[0.8125rem] font-medium text-tavern-accent outline-none disabled:opacity-50"
            >
              {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-tavern-accent" />
          </label>
        )}

        {group.chatMode === 'polling' && (
          <span className="shrink-0 text-[0.8125rem] text-tavern-text-muted">
            下一位 <b className="font-medium text-tavern-text-soft">{nextSpeaker?.name ?? '等待成员'}</b>
          </span>
        )}
        {group.chatMode === 'polling' && group.autoMode && (
          // D2 已拍板：「连续 N 轮」按每次接力（burst）计算——新用户消息开启新段、计数重置；
          // x = 本段已用 AI 轮次，与 groupScheduling 的 per-burst 计数同口径
          <span className="shrink-0 rounded-full bg-tavern-success/10 px-2 py-0.5 text-[0.8125rem] font-medium text-tavern-success">每次接力最多 {group.maxRounds} 轮 · 本段已用 {usedRounds}/{group.maxRounds}</span>
        )}
        {group.chatMode === 'free' && <span className="shrink-0 text-[0.8125rem] text-tavern-text-muted">可由多人回应</span>}

        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-tavern-border-soft" />
        <span className="shrink-0 text-[0.8125rem] font-medium text-tavern-text-muted">立即接话</span>
        {members.map((member) => {
          const isTriggering = triggeringCharId === member.id
          const avatar = member.avatar || charAssetUrl(member.id, 'avatar', member.updatedAt)
          return (
            <button
              key={member.id}
              type="button"
              disabled={isStreaming || triggeringCharId !== null}
              aria-label={`让 ${member.name}立即接话`}
              title={`让 ${member.name}根据当前对话立即接话`}
              onClick={() => void handleImmediateReply(member.id)}
              className={cn(
                'group flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-full border px-1.5 pr-2 text-[0.8125rem] transition-all',
                isTriggering
                  ? 'border-tavern-accent/40 bg-tavern-accent-soft text-tavern-accent-hover dark:text-tavern-accent'
                  : 'border-tavern-border-soft bg-tavern-bg text-tavern-text-soft hover:border-tavern-accent/35 hover:text-tavern-accent',
                (isStreaming || triggeringCharId !== null) && !isTriggering && 'opacity-45',
              )}
            >
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center overflow-hidden rounded-full bg-tavern-bg-hover text-[0.8125rem] font-bold">
                {avatar ? <img src={avatar} alt={member.name} className="h-full w-full object-cover" /> : member.name[0]}
              </span>
              <span className="truncate">{isTriggering ? '生成中' : member.name}</span>
              {isTriggering
                ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" />
                : <Play className="h-2.5 w-2.5 shrink-0 opacity-45 transition-opacity group-hover:opacity-100" aria-hidden />}
            </button>
          )
        })}
      </div>

      {mentionOverride && (
        <div className="mb-2 flex items-center gap-1.5 text-[0.8125rem] text-tavern-text-muted">
          <span>仅本轮由</span>
          <span className="rounded-full bg-tavern-accent-soft px-2 py-0.5 font-medium text-tavern-accent-hover dark:text-tavern-accent">{mentionOverride.name}</span>
          <button type="button" onClick={() => setMentionOverrideId(null)} className="rounded p-1.5 hover:text-tavern-danger" aria-label="取消本轮回复者">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {showMention && filteredMembers.length > 0 && (
        <div className="mb-2 max-h-32 overflow-y-auto rounded-lg border border-tavern-border bg-tavern-bg-card shadow-lg">
          {filteredMembers.map((member) => {
            const avatar = member.avatar || charAssetUrl(member.id, 'avatar', member.updatedAt)
            return (
              <button key={member.id} type="button" onClick={() => selectMention(member.id)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-tavern-bg-hover">
                {avatar
                  ? <img src={avatar} className="h-5 w-5 rounded-full object-cover" alt={member.name} />
                  : <span className="grid h-5 w-5 place-items-center rounded-full bg-tavern-bg-hover text-[0.8125rem] font-bold">{member.name[0]}</span>}
                <span>{member.name}</span>
              </button>
            )
          })}
        </div>
      )}

      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-tavern-border-soft bg-tavern-bg-soft px-3 py-1.5">
          <Reply className="h-3.5 w-3.5 shrink-0 text-tavern-accent" />
          <div className="min-w-0 flex-1 text-[0.8125rem]">
            <span className="font-medium text-tavern-accent-hover dark:text-tavern-accent">
              {replyTo.characterId === '__user__' ? '用户' : (characters.find((character) => character.id === replyTo.characterId)?.name ?? '未知')}:
            </span>
            <span className="ml-1 truncate text-tavern-text-muted">{replyTo.content.slice(0, 60)}{replyTo.content.length > 60 ? '...' : ''}</span>
          </div>
          <button type="button" onClick={onCancelReply} className="shrink-0 rounded p-1.5 text-tavern-text-muted transition-colors hover:text-tavern-danger" title="取消引用" aria-label="取消引用">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {selectedImages.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {selectedImages.map((image, index) => (
            <div key={index} className="group relative">
              <img src={image} alt={`待发送图片 ${index + 1}`} className="h-12 w-12 rounded-lg border border-tavern-border-soft object-cover" />
              <button type="button" onClick={() => setSelectedImages((images) => images.filter((_, imageIndex) => imageIndex !== index))} className="absolute -right-1 -top-1 flex h-7 w-7 items-center justify-center rounded-full bg-tavern-danger text-[0.8125rem] text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100" aria-label={`移除待发送图片 ${index + 1}`}>×</button>
            </div>
          ))}
        </div>
      )}

      {/* 输入区：输入框与发送按钮同为 42px（= textarea 最小高度）并底部对齐——
          单行时上下边齐平、图标同处一条水平中线；多行增高时按钮仍贴底。 */}
      <div className="flex items-end gap-2">
        <div className="relative min-w-0 flex-1">
          {/* block：消除 inline-block 行盒的基线留白，否则包裹层比输入框高约 5px，上传按钮会整体下沉 */}
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="输入消息…"
            rows={1}
            className="block w-full resize-none rounded-xl border border-tavern-border-soft bg-tavern-bg px-3 py-2.5 pr-12 text-sm text-tavern-text transition-colors placeholder:text-tavern-text-muted focus:border-tavern-accent focus:outline-none focus:ring-1 focus:ring-tavern-accent/30"
            style={{ minHeight: '42px', maxHeight: '120px' }}
            onInput={(event) => {
              const element = event.currentTarget
              requestAnimationFrame(() => {
                element.style.height = 'auto'
                element.style.height = `${Math.min(element.scrollHeight, 120)}px`
              })
            }}
          />
          {/* 32px 点击区；bottom=(42-32)/2，单行时上传图标与发送图标严格同一水平中线 */}
          <button type="button" onClick={handleSelectImage} className="absolute bottom-[5px] right-2 flex h-8 w-8 items-center justify-center rounded-lg text-tavern-text-muted transition-colors hover:bg-tavern-bg-hover hover:text-tavern-text" title="上传图片" aria-label="上传图片">
            <ImageIcon className="h-4 w-4" />
          </button>
        </div>

        {isStreaming ? (
          <button type="button" onClick={stopStreaming} className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-tavern-danger/20 text-tavern-danger transition-colors hover:bg-tavern-danger/30" aria-label="停止生成">
            <Square className="h-4 w-4" />
          </button>
        ) : (
          <button type="button" onClick={() => void handleSend()} disabled={!content.trim()} aria-label="发送消息" className={cn(
            'flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl transition-colors',
            content.trim() ? 'bg-tavern-accent text-tavern-bg hover:opacity-90' : 'cursor-not-allowed bg-tavern-bg-hover text-tavern-text-muted',
          )}>
            <Send className="h-4 w-4" />
          </button>
        )}
      </div>
      </div>
    </div>
  )
}
