import React, { useCallback, useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '../../lib/utils'
import { MarkdownImage } from '../common/MarkdownImage'
import { MarkdownLink } from '../common/MarkdownLink'
import { remarkRoleplay, remarkMentionHighlight } from '../../utils/remark-roleplay'
import { remarkAudio } from '../../utils/remark-audio'
import {
  parseRoleplayBlocks,
  stripOuterQuotes,
  splitQuoteSegments,
  type RoleplayParsePhase,
} from '../../utils/roleplayBlocks'
import { splitMentionSegments } from '../../utils/mentionHighlight'
import {
  attachStatusMeterDeltas,
  type StructuredStatusCard,
} from '../../../shared/chat-core/statusWidget'
import { extractMessageWidgets } from '../../../shared/chat-core/widgetExtractor'
import { applyDisplayRegexRules } from '../../../shared/chat-core/regex'
import type { RegexRule } from '../../../shared/types'
import { resolveFrontendCardSettings } from '../../../shared/defaults'
import { useSettingsStore } from '../../store/useSettingsStore'
import { NativeStatusCard, PendingWidgetPill } from './NativeStatusCard'
import { SandboxWidgetFrame } from './SandboxWidgetFrame'
import type { DraftScope } from './draftBridge'

/** 消息内嵌 <audio> 播放器（白名单 http/https） */
function MarkdownAudio({ src }: { src?: string }) {
  if (!src) return null
  return (
    <audio
      controls
      loop
      preload="none"
      src={src}
      style={{ width: '100%', maxWidth: 320, height: 44, margin: '4px 0' }}
    />
  )
}

const markdownComponents = { img: MarkdownImage, a: MarkdownLink, audio: MarkdownAudio }

/* 修复 C3：提供点击放大时，Markdown 图片可键盘聚焦并 Enter/Space 触发 */
const activatableMarkdownComponents = {
  ...markdownComponents,
  img: (props: { src?: string; alt?: string }) => <MarkdownImage {...props} activatable />,
}

/** 行内 Markdown 子集：粗体/斜体/删除线/行内代码/链接/换行（无原始 HTML） */
function InlineMarkdown({ text, mentionNames }: { text: string; mentionNames?: string[] }) {
  if (!text) return null
  const plugins: NonNullable<import('react-markdown').Options['remarkPlugins']> = [remarkGfm]
  if (mentionNames && mentionNames.length > 0) {
    plugins.push([remarkMentionHighlight, mentionNames])
  }
  return (
    <ReactMarkdown
      remarkPlugins={plugins}
      components={{
        // 行内场景避免 p 嵌套 p
        p: ({ children }) => <>{children}</>,
        li: ({ children }) => <>{children}</>,
        a: MarkdownLink,
      }}
    >
      {text}
    </ReactMarkdown>
  )
}

function withMentions(
  text: string,
  mentionNames: string[] | undefined,
  keyPrefix: string,
): React.ReactNode {
  if (!mentionNames?.length || !text) return text
  const segments = splitMentionSegments(text, mentionNames)
  if (!segments.some((s) => s.mention)) return text
  return segments.map((segment, index) =>
    segment.mention ? (
      <span key={`${keyPrefix}-${index}`} className="mention-highlight">
        {segment.text}
      </span>
    ) : (
      <React.Fragment key={`${keyPrefix}-${index}`}>{segment.text}</React.Fragment>
    ),
  )
}

export interface RoleplayContentRendererProps {
  content: string
  /** blocks 走语义分块；markdown / 缺省走兼容 Markdown 管线 */
  contentRenderMode?: 'markdown' | 'blocks' | undefined
  /** 当前是否处于流式（影响 complete 标记与 class） */
  isStreaming?: boolean
  /** 需要高亮的 @角色名 */
  mentionNames?: string[]
  /** 空内容占位 */
  emptyFallback?: React.ReactNode
  className?: string
  /** 图片点击放大 */
  onImageClick?: (src: string) => void
  /** 流式打字光标 class */
  streamingClassName?: string
  /** Markdown 路径是否启用 remark-roleplay 语义增强 */
  enableRoleplayRemark?: boolean
  /** 是否启用双轨小组件渲染（轨 A 原生动态状态面板 + 轨 B 沙箱前端美化卡）；用户消息传 false */
  enableWidgets?: boolean
  /** 发言角色 ID（供 K1 本地角色级脚本信任门控） */
  characterId?: string | null
  /** 快捷互动填入输入框的作用域 */
  draftScope?: DraftScope
  /** K4：当前消息是否允许自动挂载 live 沙箱 iframe */
  allowAutoMountSandbox?: boolean
  /** 上一轮状态卡（供轨 A 计算同名指标数值变化 delta） */
  prevStatusCard?: StructuredStatusCard | null
  /** 展示层非破坏性 `stage === 'markdown'` 正则（角色级 + 全局），在渲染与提取小组件前实时应用 */
  displayRegexRules?: ReadonlyArray<RegexRule>
  /** 消息距对话末尾的深度（0 = 最新消息），供 ST minDepth/maxDepth 正则约束使用 */
  messageDepth?: number
}

/**
 * 统一正文渲染：单聊 / 群聊共用。
 * - 先经由纯函数 extractMessageWidgets 剥离轨 A 原生状态面板与轨 B 沙箱前端卡；
 * - contentRenderMode === 'blocks' → parseRoleplayBlocks 语义块；
 * - 否则（历史消息/开场白）→ ReactMarkdown 兼容路径（绝不启用 rehype-raw）；
 * - 最后渲染状态卡、隔离沙箱前端卡与流式占位条。
 */
export function RoleplayContentRenderer({
  content,
  contentRenderMode,
  isStreaming = false,
  mentionNames,
  emptyFallback = null,
  className,
  onImageClick,
  streamingClassName,
  enableRoleplayRemark = true,
  enableWidgets = true,
  characterId = null,
  draftScope = 'single',
  allowAutoMountSandbox = true,
  prevStatusCard = null,
  displayRegexRules,
  messageDepth,
}: RoleplayContentRendererProps) {
  const useBlocks = contentRenderMode === 'blocks'
  const phase: RoleplayParsePhase = isStreaming ? 'streaming' : 'final'

  // 字段级订阅，避免无关设置变化触发消息列表重渲染
  const frontendCardsRaw = useSettingsStore((s) => s.settings.frontendCards)
  const trustedWidgetCharacterIds = useSettingsStore((s) => s.settings.trustedWidgetCharacterIds)
  const updateSettings = useSettingsStore((s) => s.updateSettings)

  const frontendCards = useMemo(
    () => resolveFrontendCardSettings(frontendCardsRaw),
    [frontendCardsRaw],
  )

  // 展示层非破坏性正则（stage === 'markdown'）：在提取小组件之前运行，绝不修改存盘 Message.content
  const regexRenderedContent = useMemo(() => {
    if (!content) return ''
    if (!enableWidgets || !displayRegexRules || displayRegexRules.length === 0) return content
    return applyDisplayRegexRules(content, displayRegexRules, { depth: messageDepth })
  }, [content, enableWidgets, displayRegexRules, messageDepth])

  const extracted = useMemo(() => {
    if (!enableWidgets || !regexRenderedContent) {
      return {
        narrativeText: regexRenderedContent || '',
        statusCards: [],
        htmlWidgets: [],
        pendingWidgets: [],
      }
    }
    return extractMessageWidgets(regexRenderedContent, {
      phase,
      enableNativeStatus: frontendCards.nativeStatusCardEnabled,
      enableHtmlCards: frontendCards.htmlCardEnabled,
    })
  }, [
    enableWidgets,
    regexRenderedContent,
    phase,
    frontendCards.nativeStatusCardEnabled,
    frontendCards.htmlCardEnabled,
  ])

  const narrativeText = extracted.narrativeText
  const hasWidgets =
    extracted.statusCards.length > 0 ||
    extracted.htmlWidgets.length > 0 ||
    extracted.pendingWidgets.length > 0

  const isCharacterTrusted = Boolean(
    characterId && trustedWidgetCharacterIds?.includes(characterId),
  )

  const handleTrustCharacter = useCallback(
    (charId: string) => {
      const current = useSettingsStore.getState().settings.trustedWidgetCharacterIds ?? []
      if (current.includes(charId)) return
      void updateSettings({ trustedWidgetCharacterIds: [...current, charId] })
    },
    [updateSettings],
  )

  const semanticBlocks = useMemo(
    () => (useBlocks ? parseRoleplayBlocks(narrativeText || '', { phase }) : null),
    [useBlocks, narrativeText, phase],
  )

  const mentionHighlightPlugins = useMemo(() => {
    if (useBlocks || !mentionNames || mentionNames.length === 0) return []
    return [[remarkMentionHighlight, mentionNames]] as NonNullable<
      import('react-markdown').Options['remarkPlugins']
    >
  }, [useBlocks, mentionNames])

  const widgetElements = hasWidgets ? (
    <div className="mt-2 space-y-2">
      {extracted.statusCards.map((card, idx) => (
        <NativeStatusCard
          key={card.id}
          card={idx === 0 ? attachStatusMeterDeltas(card, prevStatusCard) : card}
          draftScope={draftScope}
        />
      ))}
      {extracted.htmlWidgets.map((widget) =>
        isStreaming ? (
          <PendingWidgetPill key={widget.id} kind="html" chars={widget.html.length} />
        ) : (
          <SandboxWidgetFrame
            key={widget.id}
            widget={widget}
            characterId={characterId}
            draftScope={draftScope}
            autoMount={allowAutoMountSandbox}
            allowSandboxedScripts={frontendCards.allowSandboxedScripts}
            allowRemoteImages={frontendCards.allowRemoteImages}
            isCharacterTrusted={isCharacterTrusted}
            onTrustCharacter={handleTrustCharacter}
          />
        ),
      )}
      {extracted.pendingWidgets.map((pending, idx) => (
        <PendingWidgetPill key={`${pending.kind}-${idx}`} kind={pending.kind} chars={pending.chars} />
      ))}
    </div>
  ) : null

  if (useBlocks) {
    if ((!semanticBlocks || semanticBlocks.length === 0) && !hasWidgets) {
      return <div className={cn('markdown-body', className)}>{emptyFallback}</div>
    }
    return (
      <div className={cn('markdown-body roleplay-blocks', className)} data-roleplay-blocks="true">
        {semanticBlocks && semanticBlocks.length > 0 && (
          <div className="space-y-2">
            {semanticBlocks.map((block, index) => {
              const incomplete = block.kind === 'dialogue' && block.complete === false
              const blockClass = cn(
                'whitespace-pre-wrap select-text',
                block.kind === 'dialogue' && 'dialogue-block',
                block.kind === 'narration' && 'action-block',
                incomplete && 'is-incomplete is-streaming',
              )
              return (
                <p key={index} className={blockClass} data-block-kind={block.kind}>
                  {block.kind === 'dialogue' && (
                    <>
                      {block.speaker && (
                        <span className="dialogue-speaker">
                          {withMentions(block.speaker, mentionNames, `sp-${index}`)}
                        </span>
                      )}
                      <span className="dialogue-text">
                        <InlineMarkdown
                          text={block.complete === false ? block.text : stripOuterQuotes(block.text)}
                          mentionNames={mentionNames}
                        />
                      </span>
                    </>
                  )}
                  {block.kind === 'thought' && (
                    <span className="italic text-tavern-text-muted">{block.text}</span>
                  )}
                  {block.kind === 'narration' && (
                    <InlineMarkdown text={block.text} mentionNames={mentionNames} />
                  )}
                  {block.kind === 'mixed' && (
                    <>
                      {splitQuoteSegments(block.text).map((seg, segIndex) =>
                        seg.quoted ? (
                          <span key={segIndex} className="dialogue-inline">
                            <InlineMarkdown text={seg.text} mentionNames={mentionNames} />
                          </span>
                        ) : (
                          <React.Fragment key={segIndex}>
                            <InlineMarkdown text={seg.text} mentionNames={mentionNames} />
                          </React.Fragment>
                        ),
                      )}
                    </>
                  )}
                </p>
              )
            })}
          </div>
        )}
        {widgetElements}
      </div>
    )
  }

  // Markdown 兼容路径（历史消息 / 开场白）
  return (
    <div
      className={cn(
        'markdown-body',
        streamingClassName && isStreaming && streamingClassName,
        className,
      )}
      onClick={
        onImageClick
          ? (e: React.MouseEvent) => {
              const target = e.target as HTMLElement
              if (target.tagName === 'IMG' && (target as HTMLImageElement).src) {
                onImageClick((target as HTMLImageElement).src)
              }
            }
          : undefined
      }
    >
      {narrativeText && (
        <ReactMarkdown
          remarkPlugins={[
            remarkGfm,
            ...(enableRoleplayRemark ? [remarkRoleplay] : []),
            remarkAudio,
            ...mentionHighlightPlugins,
          ]}
          rehypePlugins={[rehypeHighlight]}
          components={onImageClick ? activatableMarkdownComponents : markdownComponents}
        >
          {narrativeText}
        </ReactMarkdown>
      )}
      {widgetElements}
      {!narrativeText && !hasWidgets && emptyFallback}
    </div>
  )
}
