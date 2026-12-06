import { useState, useRef, useEffect, useCallback } from 'react'
import type { KeyboardEvent } from 'react'
import { useChatStore } from '../../store/useChatStore'
import { useToastStore } from '../../store/useToastStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { logError } from '../../lib/logger'
import { isConnectionConfigured } from '../../utils/defaults'
import { getDisplayName } from '../../../shared/chat-core/variables'
import { expandMacros, buildMacroContext } from '../../../shared/chat-core/macros'
import { getEffectiveQuickReplies } from '../../utils/quickReply'
import type { Character, Preset, Lorebook, QuickReply, QuickReplyStore, Message, ChatParams, MessageGenerationKind } from '../../../shared/types'
import { findCommand, listCommands, type CommandContext } from '../../commands/registry'
import { parseCommand } from '../../commands/parser'
import { registerBuiltinCommands } from '../../commands/builtin'
import {
  parseContinueResult,
  buildContinueContext,
  evaluateContinueLength,
  isAcceptableAfterLengthRepair,
  buildLengthRepairInstruction,
  classifyContinueFailure,
  isCompleteSentence,
  detectCharacterVoiceViolation,
  buildVoiceRepairInstruction,
  stripCharacterVoiceSentences,
} from '../../../shared/chat-core/aiInputHelper'
import { createCommandContext } from './commandContext'
import { registerDraftBridge } from './draftBridge'
import { trimContinuationSeam } from '../../../shared/chat-core/messagePostProcess'
import { countVisibleCharacters, trimToSentenceBoundary, closeDanglingMarks } from '../../../shared/textMetrics'
import { resolveNarrativeMode } from '../../../shared/narrativeMode'
import {
  resolveContinueIntensity,
  resolveContinueLength,
  CONTINUE_INTENSITY_PARAMS,
  CONTINUE_LENGTH_PARAMS,
} from '../../../shared/continueIntensity'
import type { GenerationTask } from '../../../shared/generationTaskBudget'
import { resolveRendererGenerationTaskBudget } from '../../store/generationTaskBudget'
import { EditorAssistant, type EditorTicket } from '../../store/editorAssistant'

// 初始化内置命令（只执行一次）
let commandsInitialized = false
function ensureCommandsInitialized() {
  if (!commandsInitialized) {
    registerBuiltinCommands()
    commandsInitialized = true
  }
}

/** 草稿存储 key（按角色 ID + 会话 ID 隔离） */
function draftKey(characterId: string, sessionId?: string | null) {
  return `chat-draft:${characterId}:${sessionId || 'default'}`
}

export interface ChatInputState {
  oldSuggestions: EditorAssistant['suggestions']
  text: string
  setText: (v: string) => void
  images: string[]
  setImages: (v: string[]) => void
  isAiProcessing: boolean
  originalText: string | null
  setOriginalText: (v: string | null) => void
  commandSuggestions: { name: string; description: string; usage: string }[]
  setCommandSuggestions: (v: { name: string; description: string; usage: string }[]) => void
  selectedSuggestionIdx: number
  setSelectedSuggestionIdx: (v: number) => void
  imageMenuOpen: boolean
  setImageMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  effectiveReplies: QuickReply[]
  isConnected: boolean
  isStreaming: boolean
  stopStreaming: () => void
  runQuickReply: (qr: QuickReply) => Promise<void>
  showNotification: (msg: string) => void
  buildCommandContext: () => CommandContext
  handleSend: () => Promise<void>
  handleSendAfter: (prepare: () => Promise<void>) => Promise<void>
  isSpatialPreparing: boolean
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  handleImageSelect: () => Promise<void>
  removeImage: (index: number) => void
  handleAiContinue: () => Promise<void>
  handleAiPolish: () => Promise<void>
  settings: ReturnType<typeof useSettingsStore.getState>['settings']
}

/**
 * ChatInput 的全部状态与逻辑（输入 / 草稿 / 命令 / 快捷回复 / AI 辅助）。
 * 拆出后组件层只负责渲染，逻辑可独立测试。
 */
export function useChatInputState(
  character: Character,
  replyTo?: Message | null,
  onCancelReply?: () => void,
): ChatInputState {
  // 初始化内置命令
  ensureCommandsInitialized()

  // P-6 修复：字段级选择器订阅——此前无选择器订阅整个 store，
  // 流式 flush（50ms 一次）时输入框整体重渲染
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const editorRef = useRef<EditorAssistant | null>(null)
  if (!editorRef.current) editorRef.current = new EditorAssistant('chat-draft', draftKey(character.id, currentSessionId))
  const editor = editorRef.current
  editor.syncObject(draftKey(character.id, currentSessionId))
  const sameScope = () => {
    const live = useChatStore.getState()
    const session = live.sessions.find(item => item.id === live.currentSessionId)
    return live.currentSessionId === currentSessionId && (!session || session.characterId === character.id)
  }
  const spatialPreparingRef = useRef(false)
  const [isSpatialPreparing, setSpatialPreparing] = useState(false)
  const [text, setTextState] = useState(() => {
    // 启动时恢复草稿
    try {
      return localStorage.getItem(draftKey(character.id, currentSessionId)) ?? ''
    } catch {
      return ''
    }
  })
  const draftGenerationKindRef = useRef<MessageGenerationKind>('manual')
  // 草稿桥/失败回填读取最新文本：ref 同步镜像（setText 写入时同步更新，避免异步闭包读到旧值）
  const textRef = useRef(text)
  useEffect(() => { textRef.current = text }, [text])
  /** 用户键入或外部填充都重新视为手动草稿。 */
  const setText = useCallback((value: string) => {
    editor.touch()
    draftGenerationKindRef.current = 'manual'
    textRef.current = value
    setTextState(value)
  }, [editor])
  /** AI 输入续写保留来源，直到用户再次编辑或发送。 */
  const setContinuedText = useCallback((value: string) => {
    editor.touch()
    draftGenerationKindRef.current = 'input_continue'
    textRef.current = value
    setTextState(value)
  }, [editor])
  const [images, setImages] = useState<string[]>([])
  const [isAiProcessing, setIsAiProcessing] = useState(false)
  const [originalText, setOriginalText] = useState<string | null>(null)
  // 命令补全建议
  const [commandSuggestions, setCommandSuggestions] = useState<Array<{ name: string; description: string; usage: string }>>([])
  const [selectedSuggestionIdx, setSelectedSuggestionIdx] = useState(0)
  const [imageMenuOpen, setImageMenuOpen] = useState(false)
  // 短暂通知（命令执行反馈）
  // 快捷回复
  const [qrStore, setQrStore] = useState<QuickReplyStore>({ global: [], byCharacter: {} })
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // H-09 修复：追踪活跃的 AI 辅助请求，组件卸载时取消
  const activeRequestIdsRef = useRef<Set<string>>(new Set())
  const sendMessage = useChatStore((s) => s.sendMessage)
  const isStreaming = useChatStore((s) => s.isStreaming)
  const stopStreaming = useChatStore((s) => s.stopStreaming)
  const settings = useSettingsStore((s) => s.settings)
  const getActiveProfile = useSettingsStore((s) => s.getActiveProfile)

  const activeProfile = getActiveProfile()
  const isConnected = isConnectionConfigured(activeProfile)

  // 发送后 textarea 会因 isStreaming 被 disabled 而失焦；回复结束重新启用时把焦点还回去，
  // 避免用户必须再点一次输入框才能继续输入/发送。仅当焦点不在其它输入控件/弹窗时才归还，
  // 不打断用户正在别处输入或操作弹窗。
  const prevStreamingRef = useRef(isStreaming)
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current
    prevStreamingRef.current = isStreaming
    if (!(wasStreaming && !isStreaming)) return
    const el = textareaRef.current
    if (!el || el.disabled) return
    const active = document.activeElement as HTMLElement | null
    const inOtherEntry = !!active && active !== el && active !== document.body &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
    const inDialog = !!active && active !== document.body && !!active.closest('[role="dialog"]')
    if (inOtherEntry || inDialog) return
    el.focus()
  }, [isStreaming])

  // 草稿桥读取最新文本：镜像已在上方声明（setText 同步写入 + effect 兜底）

  // 快捷回复按钮：角色/会话切换时刷新
  useEffect(() => {
    let canceled = false
    window.api.quickReply.listAll().then((s) => {
      if (!canceled) setQrStore(s)
    }).catch(() => { /* 忽略 */ })
    return () => { canceled = true }
  }, [character.id, currentSessionId])

  const effectiveReplies = getEffectiveQuickReplies(qrStore, character.id)

  // 全局命令面板选择斜杠命令后，将用法模板带入聊天输入框并聚焦。
  useEffect(() => {
    const handleInsertCommand = (event: Event) => {
      const value = (event as CustomEvent<{ value?: string }>).detail?.value
      if (!value?.startsWith('/')) return
      setText(value)
      requestAnimationFrame(() => {
        const input = textareaRef.current
        input?.focus()
        input?.setSelectionRange(value.length, value.length)
      })
    }
    window.addEventListener('shortcut:insert-command', handleInsertCommand)
    return () => window.removeEventListener('shortcut:insert-command', handleInsertCommand)
  }, [setText])

  // 显示通知（S1：全局 Toast，不再用输入区局部 notification，避免双显）
  const showNotification = (msg: string) => {
    useToastStore.getState().push({ variant: 'info', title: msg, requestId: msg })
  }

  /** 加载当前选中的预设和所有激活的世界书（P-7：委托给 store 的 getActiveChatConfig，同时更新缓存） */
  const loadActivePresetLorebook = async (): Promise<[Preset | null, Lorebook[]]> => {
    const { preset, lorebooks } = await useChatStore.getState().getActiveChatConfig()
    return [preset, lorebooks]
  }

  /** 执行一条快捷回复（宏展开 + 动作分发） */
  const runQuickReply = async (qr: QuickReply) => {
    if (spatialPreparingRef.current) return
    try {
      // 消费当前引用（快捷回复发送时清除引用条）
      if (replyTo) onCancelReply?.()
      if (qr.action === 'preset' && qr.presetId) {
        useChatStore.getState().setActivePreset(qr.presetId, character.id)
        showNotification('已切换预设')
        return
      }
      if (qr.action === 'command' && qr.command?.trim().startsWith('/')) {
        const parsed = parseCommand(qr.command.trim())
        const cmd = parsed && findCommand(parsed.name)
        if (cmd) {
          await cmd.execute(parsed.args, buildCommandContext())
          return
        }
      }
      // text：宏展开后发送
      const chatStore = useChatStore.getState()
      const macroCtx = buildMacroContext(chatStore.messages, {
        userName: settings.userName || '用户',
        // M-26 修复：charName 应为译名优先、originalCharName 为原名（与全库约定一致），此前传反
        charName: character.translatedContent?.name || character.name,
        originalCharName: character.name,
      })
      const content = expandMacros(qr.content, macroCtx).trim()
      if (!content) return
      if (qr.sendWithAI) {
        const [preset, lorebooks] = await loadActivePresetLorebook()
        await chatStore.sendMessage(content, [], character, preset, lorebooks)
      } else {
        await chatStore.addStandaloneMessage(content, [], character, 'user')
      }
    } catch (e) {
      showNotification(`快捷回复执行失败: ${(e as Error).message}`)
    }
  }

  // 构建命令上下文（逻辑抽取至 commandContext.ts）
  const buildCommandContext = (): CommandContext => createCommandContext({
    character,
    loadActivePresetLorebook,
    showNotification,
    callAiHelper,
  })

  // 命令补全：检测 / 开头时显示建议
  useEffect(() => {
    if (!text.startsWith('/')) {
      setCommandSuggestions([])
      setSelectedSuggestionIdx(0)
      return
    }
    const parsed = parseCommand(text)
    if (!parsed) return
    // 命令名补全（输入 /cl 时提示 /clear）
    if (!text.includes(' ')) {
      const matches = listCommands()
        .filter(c => c.name.startsWith(parsed.name))
        .map(c => ({ name: c.name, description: c.description, usage: c.usage }))
      setCommandSuggestions(matches)
      setSelectedSuggestionIdx(0)
      return
    }
    // 参数补全（命令已确定）
    const cmd = findCommand(parsed.name)
    if (cmd?.args?.[0]?.complete) {
      const ctx = buildCommandContext()
      const lastArg = parsed.args[parsed.args.length - 1] ?? ''
      Promise.resolve(cmd.args[0].complete(lastArg, ctx)).then(options => {
        setCommandSuggestions(options.map(o => ({ name: o, description: '', usage: '' })))
        setSelectedSuggestionIdx(0)
      })
    } else {
      setCommandSuggestions([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  // 切换角色/会话时重新加载草稿
  useEffect(() => {
    try {
      setText(localStorage.getItem(draftKey(character.id, currentSessionId)) ?? '')
    } catch {
      setText('')
    }
    setImages([])
    setOriginalText(null)
    setIsAiProcessing(false)
  }, [character.id, currentSessionId, setText])

  // 自动保存草稿（防抖）
  useEffect(() => {
    if (!text) {
      try { localStorage.removeItem(draftKey(character.id, currentSessionId)) } catch { /* ignore */ }
      return
    }
    const timer = setTimeout(() => {
      try { localStorage.setItem(draftKey(character.id, currentSessionId), text) } catch { /* ignore */ }
    }, 300)
    return () => {
      clearTimeout(timer)
      // S9：切换/卸载前同步 flush 未落盘草稿（300ms 防抖内输入）
      try {
        if (text) localStorage.setItem(draftKey(character.id, currentSessionId), text)
      } catch { /* ignore */ }
    }
  }, [text, character.id, currentSessionId])

  // P-10 修复：用 requestAnimationFrame 避免同步 reflow
  useEffect(() => {
    if (textareaRef.current) {
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto'
          textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + 'px'
        }
      })
    }
  }, [text])

  // 方向卡片 → 输入框草稿桥：卡片在消息列表内渲染，通过模块级注册表写入草稿
  useEffect(() => {
    registerDraftBridge('single', {
      getText: () => textRef.current,
      setDraft: (value) => setText(value),
    })
    return () => registerDraftBridge('single', null)
    // 同步 ref 镜像与稳定的草稿 setter。
  }, [setText])

  // H-09 修复：组件卸载时取消所有活跃的 AI 辅助请求并清理 IPC 监听器
  useEffect(() => {
    const ref = activeRequestIdsRef
    editor.activate()
    return () => {
      editor.dispose()
      const ids = Array.from(ref.current)
      for (const id of ids) {
        window.api.ai.cancelChat(id).catch((e) => logError('ChatInput:cancelChat', e))
      }
      ref.current.clear()
    }
  }, [editor])

  const sendDraft = async (prepared = false) => {
    if (!text.trim() || isStreaming || (spatialPreparingRef.current && !prepared)) return

    // 命令解析：以 / 开头优先尝试作为命令执行
    if (text.startsWith('/')) {
      const parsed = parseCommand(text)
      if (parsed) {
        const cmd = findCommand(parsed.name)
        if (cmd) {
          const cmdText = text
          setText('')
          setImages([])
          setOriginalText(null)
          setCommandSuggestions([])
          try { localStorage.removeItem(draftKey(character.id, currentSessionId)) } catch { /* ignore */ }
          try {
            await cmd.execute(parsed.args, buildCommandContext())
          } catch (err) {
            // 修复5（命令失败回填）：失败时把命令原文回填输入框（用户未再输入时），便于直接重试
            if (!textRef.current) setText(cmdText)
            showNotification(`命令执行失败: ${(err as Error).message}`)
          }
          return
        }
        // 未知命令：作为普通消息发送（让 AI 看到 /xxx）
      }
    }

    // 普通消息发送（S9：成功再清草稿，失败回填）
    const content = text.trim()
    const imgs = [...images]
    const generationKind = draftGenerationKindRef.current
    setOriginalText(null)
    const [preset, lorebooks] = await loadActivePresetLorebook()
    const replyId = replyTo?.id ?? undefined
    const sameScope = () => {
      const live = useChatStore.getState()
      return live.currentSessionId === currentSessionId && live.sessions.find(session => session.id === currentSessionId)?.characterId === character.id
    }
    if (prepared && (!sameScope() || useChatStore.getState().isStreaming || textRef.current !== text)) throw new Error('位置已应用；会话、输入稿或生成状态已变化，未发送输入稿')
    try {
      const ok = await sendMessage(content, imgs, character, preset, lorebooks, replyId, generationKind)
      if (ok === false) {
        if (!prepared || sameScope()) { setText(content); setImages(imgs) }
        return
      }
      if (prepared && !sameScope()) return
      setText('')
      setImages([])
      try { localStorage.removeItem(draftKey(character.id, currentSessionId)) } catch { /* ignore */ }
      onCancelReply?.()
    } catch (e) {
      if (!prepared || sameScope()) { setText(content); setImages(imgs) }
      showNotification(`发送失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const handleSend = () => sendDraft()
  const handleSendAfter = async (prepare: () => Promise<void>) => {
    if (!text.trim() || isStreaming || spatialPreparingRef.current) return
    if (text.startsWith('/')) throw new Error('指令请使用普通发送；位置建议可在画板中单独确认')
    spatialPreparingRef.current = true; setSpatialPreparing(true)
    try {
      await prepare()
      const live = useChatStore.getState()
      if (live.currentSessionId !== currentSessionId || live.sessions.find(session => session.id === currentSessionId)?.characterId !== character.id) throw new Error('位置已应用到原会话；当前会话已切换，未发送输入稿')
      if (live.isStreaming || textRef.current !== text) throw new Error('位置已应用；输入稿或生成状态已变化，请核对后发送')
      await sendDraft(true)
    } finally { spatialPreparingRef.current = false; setSpatialPreparing(false) }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 命令补全：Tab 补全第一个建议
    if (e.key === 'Tab' && commandSuggestions.length > 0) {
      e.preventDefault()
      const suggestion = commandSuggestions[selectedSuggestionIdx]
      if (suggestion) {
        // 命令名补全：替换整个命令名
        if (!text.includes(' ')) {
          setText('/' + suggestion.name + ' ')
        } else {
          // 参数补全：替换最后一个参数
          const parts = text.split(' ')
          parts[parts.length - 1] = suggestion.name
          setText(parts.join(' ') + ' ')
        }
        setCommandSuggestions([])
      }
      return
    }
    // 上下方向键选择建议
    if (commandSuggestions.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const delta = e.key === 'ArrowDown' ? 1 : -1
      setSelectedSuggestionIdx(prev =>
        (prev + delta + commandSuggestions.length) % commandSuggestions.length
      )
      return
    }
    // Esc 关闭建议
    if (e.key === 'Escape' && commandSuggestions.length > 0) {
      e.preventDefault()
      setCommandSuggestions([])
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      handleSend()
    }
    // 快捷回复快捷键：Ctrl+1..9
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && effectiveReplies.length > 0) {
      e.preventDefault()
      const hotkey = Number(e.key)
      const qr = effectiveReplies.find((q) => q.hotkey === hotkey)
      if (qr && !isStreaming) {
        runQuickReply(qr)
      }
    }
  }

  const handleImageSelect = async () => {
    try {
      const path = await window.api.file.selectImage()
      if (path) {
        const base64 = await window.api.file.readImageAsBase64(path)
        setImages((prev) => [...prev, base64])
      }
    } catch (err) {
      logError('ChatInput:selectImage', err)
    }
  }

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index))
  }

  /**
   * 公共 AI 辅助调用（实现抽取至 aiInputHelper.ts；此处注入 profile/preset/请求集合）
   * @returns AI 生成的完整文本
   */
  const callAiHelper = async (opts: {
    messages: ChatParams['messages']
    temperature?: number
    task?: GenerationTask
    inputChars?: number
    expectedBodyChars?: number
    onChunk?: (delta: string, full: string) => void
    editorTicket?: EditorTicket
    frozenProfile?: ReturnType<typeof getActiveProfile>
  }): Promise<string> => {
    const p = opts.frozenProfile !== undefined ? opts.frozenProfile : getActiveProfile()
    if (!p) throw new Error('未配置 API 连接')
    const ticket = opts.editorTicket ?? editor.begin(opts.task ?? 'generic', opts.messages)
    if (!editor.owns(ticket)) throw new Error('编辑任务已取消')
    try {
      const [preset] = await loadActivePresetLorebook()
      const activeModel = p.model
      const plan = await resolveRendererGenerationTaskBudget({
        profile: p,
        model: activeModel,
        task: opts.task ?? 'generic',
        inputChars: opts.inputChars,
        expectedBodyChars: opts.expectedBodyChars,
        userHardCap: preset?.maxTokens,
        usageTaskType: opts.task ?? 'generic',
      })
      let previousText = ''
      return await editor.request(ticket, {
        requestId: `${ticket.task.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        messages: opts.messages,
        provider: p.provider, apiKey: p.apiKey, baseUrl: p.baseUrl, model: activeModel,
        temperature: opts.temperature ?? 0.7,
        topP: preset?.topP ?? 0.95, frequencyPenalty: 0, presencePenalty: 0, stream: true,
        maxTokens: plan.requestMaxTokens,
        reasoningGate: plan.reasoningGate,
        adaptiveOutputBudget: plan.adaptiveOutputBudget,
        observability: {
          source: 'aux',
          taskType: opts.task ?? 'generic',
          plannedBodyTokens: plan.bodyReserve,
          plannedReasoningTokens: plan.reasoningReserve,
          gateLevel: plan.reasoningGate.level,
          gateKnob: plan.reasoningGate.knob,
        },
      }, full => { const delta = full.slice(previousText.length); previousText = full; opts.onChunk?.(delta, full) })
    } finally { if (!opts.editorTicket) editor.finish(ticket) }
  }

  /**
   * 解析失败时的用户提示。
   * 实测常见成因是推理内容吃光输出预算（聚合端点忽略“关闭思考”），
   * 因此“没有正文”多与模型/端点有关，而不是档位设置——建议重试或换模型。
   */
  const continueFailureMessage = (raw: string): string => {
    switch (classifyContinueFailure(raw)) {
      case 'empty':
        return '模型本次没有返回正文（推理可能占满了输出），请重试或更换模型'
      case 'truncated':
        return '续写没有写完，请重试或更换模型'
      default:
        return '续写未返回有效的中文正文，请重试或更换模型'
    }
  }

  /** AI 续写 */
  const handleAiContinue = async () => {
    if (isAiProcessing) return
    setIsAiProcessing(true)
    const originalInput = text
    const ticket = editor.begin('continuation', [originalInput, character.id, currentSessionId])
    const active = getActiveProfile()
    const frozenProfile = active ? { ...active } : null
    try {
      const store = useChatStore.getState()
      const recentMessages = store.messages.slice(-6)
      const hasInput = originalInput.trim().length > 0
      const userName = settings.userName || '用户'
      const charName = getDisplayName(character)
      const narrativeMode = resolveNarrativeMode(
        store.sessions.find((session) => session.id === store.currentSessionId)?.narrativeMode,
      )
      // 剧情变化与续写长度是两个独立的全局设置。
      const intensity = resolveContinueIntensity(settings.continueIntensity)
      const length = resolveContinueLength(settings.continueLength)
      const intensityParams = CONTINUE_INTENSITY_PARAMS[intensity]

      // 续写上下文与后处理逻辑抽取至 aiInputHelper.ts
      const contextMessages = buildContinueContext({
        character, userName, charName, recentMessages, originalInput, hasInput, narrativeMode, intensity, length,
      })

      const requestContinuation = (messages: ChatParams['messages'], temperature: number) => callAiHelper({
        messages,
        temperature,
        task: 'continuation',
        expectedBodyChars: CONTINUE_LENGTH_PARAMS[length].maxChars,
        editorTicket: ticket, frozenProfile,
      })

      /** 在 system 提示词后追加一段指令并重发（格式重试与长度修复共用）。 */
      const requestWithSystemNote = (note: string, temperature: number) => requestContinuation(
        contextMessages.map((message, index) => index === 0
          ? { ...message, content: `${message.content}\n\n${note}` }
          : message),
        temperature,
      )

      let rawResult = await requestContinuation(contextMessages, intensityParams.temperature)
      let cleaned = parseContinueResult(rawResult, userName, charName, narrativeMode)
      if (!cleaned) {
        // 格式无效重试：与长度修复分开计数，避免两类重试串成多次请求
        rawResult = await requestWithSystemNote(
          '上一次输出格式无效。不要分析、解释或复述规则；只返回一组包含简体中文正文的 <continuation>...</continuation>。',
          Math.min(intensityParams.temperature, 0.3),
        )
        cleaned = parseContinueResult(rawResult, userName, charName, narrativeMode)
      }

      // 视角修复：沉浸式下续写应只写用户侧内容；若模型替角色行动/说话，最多重写两次，
      // 仍越权则按句删除角色侧叙述（兜底保证用户消息不含角色行为）。
      if (cleaned && narrativeMode === 'immersive' && detectCharacterVoiceViolation(cleaned, charName)) {
        for (let round = 0; round < 2; round++) {
          const guarded = parseContinueResult(
            await requestWithSystemNote(buildVoiceRepairInstruction(charName), Math.min(intensityParams.temperature, 0.35)),
            userName, charName, narrativeMode,
          )
          if (!guarded) break
          cleaned = guarded
          if (!detectCharacterVoiceViolation(cleaned, charName)) break
        }
        if (detectCharacterVoiceViolation(cleaned, charName)) {
          cleaned = stripCharacterVoiceSentences(cleaned, charName)
        }
      }

      if (cleaned) {
        const minChars = CONTINUE_LENGTH_PARAMS[length].minChars
        const maxChars = CONTINUE_LENGTH_PARAMS[length].maxChars
        const verdict = evaluateContinueLength(cleaned, length)
        if (verdict.action === 'trim' && verdict.trimmedText) {
          cleaned = verdict.trimmedText
        } else if (verdict.action === 'supplement' || verdict.action === 'compress') {
          // 越界或疑似截断：最多修复一次；修复失败时，若原文完整则保留原文交给后续补足
          const baseBeforeRepair = cleaned
          const repairNote = buildLengthRepairInstruction(verdict.action, length, {
            chars: verdict.chars,
            truncated: verdict.truncated,
          })
          const repaired = parseContinueResult(
            await requestWithSystemNote(repairNote, intensityParams.temperature),
            userName, charName, narrativeMode,
          )
          if (repaired && isAcceptableAfterLengthRepair(repaired, length)) {
            cleaned = repaired
          } else if (verdict.action === 'supplement') {
            // 修复失败但原文可用：保留原文，交给后续“近下限补足”（必要时把未写完的句子接完）
            cleaned = baseBeforeRepair
          } else {
            // 压缩失败：尝试按句边界收束原文；仍不合格则保留用户原输入
            const trimmed = trimToSentenceBoundary(baseBeforeRepair, { minChars, maxChars })
            if (trimmed) {
              cleaned = trimmed
            } else {
              showNotification('续写长度未落在目标区间，已保留原输入；可更换档位或模型重试')
              return
            }
          }
        }
        // 修复后仍略超上限：优先按句边界收束；无句边界可收束时再压缩一次
        if (countVisibleCharacters(cleaned) > maxChars) {
          const trimmed = trimToSentenceBoundary(cleaned, { minChars, maxChars })
          if (trimmed) {
            cleaned = trimmed
          } else {
            const compressNote = buildLengthRepairInstruction('compress', length, {
              chars: countVisibleCharacters(cleaned),
              truncated: false,
            })
            const compressed = parseContinueResult(
              await requestWithSystemNote(compressNote, intensityParams.temperature),
              userName, charName, narrativeMode,
            )
            if (compressed && isCompleteSentence(compressed)) {
              const candidate = trimToSentenceBoundary(compressed, { minChars, maxChars }) ?? compressed
              const candidateChars = countVisibleCharacters(candidate)
              if (candidateChars >= minChars && candidateChars <= maxChars) cleaned = candidate
            }
          }
        }
        // 提示词已禁止复读末尾，但模型仍会溢出；用确定性去重兜底（R5/S4）。
        // 统一走续写接缝策略：4 字直接去重，3 字仅在边界/完整短语重复时去重。
        // 先做接缝去重再补足，避免补足后的长度又被接缝裁剪到下限以下。
        if (hasInput) cleaned = trimContinuationSeam(originalInput, cleaned)
        // 近下限补足：完整但略低于下限时，最多再“接着写”三次，把新增内容推入目标区间。
        // 用 assistant 预填 + 继续指令，比整段重写更容易稳定补足；仍不达标则保留当前结果。
        for (let round = 0; round < 3; round++) {
          const charsNow = countVisibleCharacters(cleaned)
          if (charsNow >= minChars) break
          const deficit = Math.max(1, minChars - charsNow)
          const extensionTarget = Math.max(deficit, 12)
          const extensionMessages: ChatParams['messages'] = [
            ...contextMessages,
            { role: 'assistant', content: cleaned },
            {
              role: 'user',
              content: `请紧接上面这段续写的最后一句继续写，只输出新增内容，不要重复已有文字，不要总结。至少再写 ${extensionTarget} 个可见中文字符，保持同一场景与用户视角，只写用户自己的动作、对白、观察和感受，不要叙述角色的动作或对白，以完整句收尾。`,
            },
          ]
          const candidate = parseContinueResult(
            await requestContinuation(extensionMessages, intensityParams.temperature),
            userName, charName, narrativeMode,
          )
          if (!candidate || !isCompleteSentence(candidate)) break
          let joined = cleaned + trimContinuationSeam(cleaned, candidate)
          if (!isCompleteSentence(joined)) break
          let joinedChars = countVisibleCharacters(joined)
          if (joinedChars > maxChars) {
            const trimmed = trimToSentenceBoundary(joined, { minChars, maxChars })
            if (!trimmed) break
            joined = trimmed
            joinedChars = countVisibleCharacters(joined)
          }
          if (joinedChars <= charsNow) break
          cleaned = joined
        }
        // 补足后仍不是完整句：视为没写完，保留原输入并提示（与既有失败提示一致）
        if (!isCompleteSentence(cleaned)) {
          showNotification('续写没有写完，请重试或更换模型')
          return
        }
        // 结构闭合兜底：模型常在台词中途停笔留下未闭合的引号/括号/星号，
        // isCompleteSentence 只判句末标点，这里确定性补齐，保证写回输入框的消息结构完整。
        cleaned = closeDanglingMarks(cleaned)
        const suggestion = hasInput ? originalInput + cleaned : cleaned
        if (sameScope() && editor.current(ticket)) setContinuedText(suggestion)
        else if (sameScope()) editor.keep(ticket, suggestion, '续写')
      } else {
        if (editor.owns(ticket)) showNotification(continueFailureMessage(rawResult))
      }
    } catch (err) {
      logError('ChatInput:continue', err)
      if (editor.owns(ticket)) showNotification(`续写失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (editor.owns(ticket)) setIsAiProcessing(false)
      editor.finish(ticket)
    }
  }

  /** 润色 */
  const handleAiPolish = async () => {
    if (isAiProcessing || !text.trim()) return
    // UEX-P1-06 尾巴：本地捕获原文，异步回退不能依赖会过期的 originalText 状态闭包
    const originalInput = text
    const ticket = editor.begin('polish', originalInput)
    const active = getActiveProfile()
    const frozenProfile = active ? { ...active } : null
    setIsAiProcessing(true)

    try {
      const result = await callAiHelper({
        messages: [
          { role: 'system', content: '你是一个文字润色助手。请润色以下文本，修正语法、改善表达、使其更加流畅自然，但保持原意和语气不变。只输出润色后的文本，不要添加任何解释或额外内容。' },
          { role: 'user', content: originalInput },
        ],
        temperature: 0.3,
        task: 'polish',
        inputChars: originalInput.length,
        editorTicket: ticket, frozenProfile,
      })
      if (result) {
        if (sameScope() && editor.current(ticket)) { setText(result); setOriginalText(originalInput) }
        else if (sameScope()) editor.keep(ticket, result, '润色')
      } else {
        // UEX-P1-06 尾巴：空结果回退原文时同步提示（对齐续写失败文案模式），不再静默
        if (editor.owns(ticket)) showNotification('润色未返回结果，已保留原输入，请重试或更换模型')
      }
    } catch (err) {
      logError('ChatInput:polish', err)
      if (editor.owns(ticket)) showNotification(`润色失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (editor.owns(ticket)) setIsAiProcessing(false)
      editor.finish(ticket)
    }
  }

  return {
    oldSuggestions: editor.suggestions,
    text, setText, images, setImages, isAiProcessing, originalText, setOriginalText,
    commandSuggestions, setCommandSuggestions, selectedSuggestionIdx, setSelectedSuggestionIdx,
    imageMenuOpen, setImageMenuOpen, textareaRef, effectiveReplies,
    isConnected, isStreaming, stopStreaming,
    runQuickReply, showNotification, buildCommandContext, handleSend, handleSendAfter, isSpatialPreparing, handleKeyDown,
    handleImageSelect, removeImage, handleAiContinue, handleAiPolish,
    settings,
  }
}
