import type { Character } from '../../../shared/types'
import { stripAllThinking } from '../../../shared/thoughtMarkup'
import { useCharacterStore } from '../../store/useCharacterStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { useToastStore } from '../../store/useToastStore'
import { resolveRendererGenerationTaskBudget } from '../../store/generationTaskBudget'
import { formatRelativeTime } from '../../utils/format'
import { charAssetUrl } from '../../utils/asset'
import { getDisplayName } from '../../../shared/chat-core/variables'
import { isLocalProvider, isLocalUrl } from '../../utils/defaults'
import { Edit3, Trash2, MessageSquare, Download, Pin, Languages, Loader2, MoreHorizontal } from 'lucide-react'
import { Eye, EyeOff } from 'lucide'
import { MorphingIcon } from '../common/MorphingIcon'
import { useState, useMemo, memo } from 'react'
import { useOverlayRegistration } from '../../lib/overlayRegistry'
import { cn } from '../../lib/utils'

interface CharacterCardProps {
  character: Character
  onEdit: (char: Character) => void
  onDelete: (id: string) => void
  onChat: (char: Character) => void
  onDetail?: (char: Character) => void
  viewMode?: 'grid' | 'list'
  cardSize?: 'sm' | 'md' | 'lg'
}

/** 按逗号、中文逗号、换行分割 personality 文本为碎片 */
function splitPersonality(text: string): string[] {
  return text
    .split(/[,，、\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 0 && s.length < 20)
}

const SIZE_CONFIG = {
  sm: {
    coverAspect: 'aspect-square',
    nameSize: 'text-xs',
    showPersonality: 0,
    // 小卡片去掉时间行后底部有空余：多显示标签，避免只留「1 个标签 +6」浪费整行宽度。
    // 固定单行（不换行）+ 单标签截断：8 列窄卡（约 168px）只放得下 2 个标签，3 个会被截成 Wit… 反而不可读；
    // 长标签折行还会把卡片撑高、同排高度不齐。
    showTags: 2,
    tagRow: 'flex-nowrap overflow-hidden',
    // 首个标签保宽（不足时截断），其余标签吃剩余宽度：避免两者被一起压缩成 Dom… / Wit…
    tagItemLead: 'shrink-0 max-w-[5.5rem] truncate',
    tagItem: 'min-w-0 truncate',
    compactTags: true,
    showScenario: false,
    showCreator: false,
    padding: 'p-1.5',
    gap: 'gap-1',
    tagSize: 'text-[0.625rem]',
  },
  md: {
    coverAspect: 'aspect-[3/4]',
    nameSize: 'text-sm',
    showPersonality: 3,
    showTags: 3,
    tagRow: 'flex-wrap',
    compactTags: false,
    tagItemLead: '',
    tagItem: '',
    showScenario: true,
    showCreator: true,
    padding: 'p-2.5',
    gap: 'gap-1.5',
    tagSize: 'text-[0.625rem]',
  },
  lg: {
    coverAspect: 'aspect-[2/3]',
    nameSize: 'text-base',
    showPersonality: 99,
    showTags: 99,
    tagRow: 'flex-wrap',
    compactTags: false,
    tagItemLead: '',
    tagItem: '',
    showScenario: true,
    showCreator: true,
    padding: 'p-3',
    gap: 'gap-2',
    tagSize: 'text-xs',
  },
} as const

function CharacterCardImpl({ character, onEdit, onDelete, onChat, onDetail, viewMode = 'grid', cardSize = 'md' }: CharacterCardProps) {
  const exportPng = useCharacterStore(s => s.exportPng)
  const exportJson = useCharacterStore(s => s.exportJson)
  const exportCover = useCharacterStore(s => s.exportCover)
  const togglePin = useCharacterStore(s => s.togglePin)
  const patchCharacter = useCharacterStore(s => s.patchCharacter)
  const blurStrength = useSettingsStore(s => s.settings.coverBlurStrength ?? 8)
  const [showMenu, setShowMenu] = useState(false)
  const [showCardMenu, setShowCardMenu] = useState(false)
  const [imgError, setImgError] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  // 修复 M13：显式登记弹层（卡片菜单 / 封面预览）
  useOverlayRegistration(showCardMenu)
  useOverlayRegistration(showPreview)
  const [translating, setTranslating] = useState(false)
  // UEX-P1-18：导出进行中态（按钮 disabled/图标转圈，防重入）
  const [exporting, setExporting] = useState<'png' | 'json' | 'cover' | null>(null)
  const coverSrc = charAssetUrl(character.id, 'cover', character.updatedAt)
  const blurEnabled = character.coverBlurEnabled === true

  const handleTranslateFirstMessage = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const text = character.firstMessage
    if (!text || translating) return

    const profile = useSettingsStore.getState().getActiveProfile()
    if (!profile || (!profile.apiKey && !isLocalProvider(profile.provider) && !isLocalUrl(profile.baseUrl))) {
      // UEX-P1-20：未配置翻译通道时不再静默返回（requestId 去重防刷屏）
      useToastStore.getState().push({ variant: 'warning', title: '请先配置 API 连接', description: '在「API」页面配置对话模型后再翻译', requestId: 'char-translate-fm' })
      return
    }

    setTranslating(true)
    const requestId = `translate-fm-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const model = profile.model
    const translationPlan = await resolveRendererGenerationTaskBudget({
      profile,
      model,
      task: 'translation',
      inputChars: text.length,
      usageTaskType: 'translation',
    })

    try {
      const result = await new Promise<string>((resolve) => {
        let collected = ''
        const unbindChunk = window.api.ai.onChunk((data) => {
          if (data.requestId !== requestId) return
          collected += data.text
        })
        const unbindDone = window.api.ai.onComplete((payload) => {
          if (payload.requestId !== requestId) return
          unbindChunk(); unbindDone(); unbindError()
          const cleaned = stripAllThinking(collected)
          resolve(cleaned || text)
        })
        const unbindError = window.api.ai.onError((data) => {
          if (data.requestId !== requestId) return
          unbindChunk(); unbindDone(); unbindError()
          resolve('')
        })

        window.api.ai.chat({
          requestId,
          messages: [
            {
              role: 'system',
              content: [
                '你是一位资深的 AI 角色扮演本地化翻译专家，专门将英文角色卡精准翻译为中文。',
                '- 这是角色初次见面对话/开场独白，保持人物语气和口吻风格',
                '- 对话中的人名一并翻译为中文',
                '- 保留所有 Markdown 格式、特殊标记（{{user}}、{{char}}、*动作描写* 等）不变',
                '- 只输出翻译结果，禁止添加解释、备注或额外内容',
              ].join('\n'),
            },
            { role: 'user', content: text },
          ],
          provider: profile.provider,
          apiKey: profile.apiKey,
          baseUrl: profile.baseUrl,
          model,
          ...(profile.proxyUrl !== undefined ? { proxyUrl: profile.proxyUrl } : {}),
          temperature: 0.3,
          topP: 0.9,
          maxTokens: translationPlan.requestMaxTokens,
          frequencyPenalty: 0,
          presencePenalty: 0,
          stream: true,
          observability: { source: 'aux', taskType: 'translation' },
          adaptiveOutputBudget: translationPlan.adaptiveOutputBudget,
          reasoningGate: translationPlan.reasoningGate,
        })
      })

      if (result) {
        const tc = { ...(character.translatedContent || {}) }
        tc.firstMessage = result
        useCharacterStore.getState().patchCharacter(character.id, { translatedContent: tc } as Partial<Character>)
      } else {
        // UEX-P1-20：翻译失败不再静默（requestId 去重防刷屏）
        useToastStore.getState().push({ variant: 'error', title: '首条消息翻译失败', description: '可稍后重试', requestId: 'char-translate-fm' })
      }
    } catch {
      // UEX-P1-20：翻译异常给出提示（此前静默）
      useToastStore.getState().push({ variant: 'error', title: '首条消息翻译失败', description: '可稍后重试', requestId: 'char-translate-fm' })
    } finally {
      setTranslating(false)
    }
  }

  const personalityChips = useMemo(() => {
    const text = character.translatedContent?.personality ?? character.personality
    if (!text) return []
    return splitPersonality(text)
  }, [character.personality, character.translatedContent?.personality])

  const scenarioText = character.translatedContent?.scenario ?? character.scenario

  const handlePreviewClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (coverSrc && !imgError) setShowPreview(true)
  }

  const toggleBlur = () => {
    patchCharacter(character.id, { coverBlurEnabled: !blurEnabled })
  }

  // UEX-P1-18：导出统一入口——await 结果、进行中态、防重入
  const handleExport = async (kind: 'png' | 'json' | 'cover') => {
    if (exporting) return
    setExporting(kind)
    try {
      if (kind === 'png') await exportPng(character.id)
      else if (kind === 'json') await exportJson(character.id)
      else await exportCover(character.id)
    } finally {
      setExporting(null)
      setShowCardMenu(false)
      setShowMenu(false)
    }
  }

  const cfg = SIZE_CONFIG[cardSize]

  const renderAvatar = (className: string) => (
    <div
      className={cn('bg-tavern-bg-hover overflow-hidden cursor-pointer relative group/cover', className)}
      onClick={handlePreviewClick}
    >
      {coverSrc && !imgError ? (
        <>
          <div
            className="absolute inset-0"
            style={blurEnabled ? { filter: `blur(${blurStrength}px)` } : undefined}
          >
            <img
              src={coverSrc}
              alt={character.name}
              loading="lazy"
              className={cn(
                'w-full h-full object-cover transition-all duration-300',
                blurEnabled ? 'scale-110' : 'group-hover/cover:scale-105',
              )}
              onError={() => setImgError(true)}
            />
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); toggleBlur() }}
            className={cn(
              'absolute top-2 right-2 p-1.5 rounded-full transition-all duration-200 z-10',
              'opacity-0 group-hover/cover:opacity-100',
              blurEnabled
                ? 'bg-tavern-accent/80 text-white'
                : 'bg-black/40 text-white/60 hover:bg-black/60 hover:text-white',
            )}
            title={blurEnabled ? '取消毛玻璃' : '毛玻璃效果'}
          >
            <MorphingIcon icon={blurEnabled ? EyeOff : Eye} className="w-3.5 h-3.5" />
          </button>
        </>
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <span className={cn('font-display text-tavern-text-muted', viewMode === 'list' ? 'text-xl' : cardSize === 'sm' ? 'text-2xl' : 'text-4xl')}>
            {character.translatedContent?.name?.[0] ?? character.name[0]}
          </span>
        </div>
      )}
    </div>
  )

  // 常驻“开始对话”图标按钮，其余操作收进更多菜单。
  const actionButtons = (
    <>
      <button
        onClick={(e) => { e.stopPropagation(); onChat(character) }}
        aria-label="开始对话"
        title="开始对话"
        className="inline-flex items-center justify-center p-2 rounded-full bg-tavern-accent text-white hover:bg-tavern-accent-hover transition-colors shadow-sm"
      >
        <MessageSquare className="w-4 h-4" aria-hidden />
      </button>
      <div className="relative">
        <button
          onClick={(e) => { e.stopPropagation(); setShowCardMenu(v => !v) }}
          aria-label="更多操作"
          aria-expanded={showCardMenu}
          className="p-2 rounded-full bg-white/90 text-gray-700 hover:bg-white shadow-sm transition-colors"
        >
          <MoreHorizontal className="w-4 h-4" aria-hidden />
        </button>
        {showCardMenu && (
          <>
            <div className="fixed inset-0 z-10" onClick={(e) => { e.stopPropagation(); setShowCardMenu(false) }} />
            <div className="absolute bottom-full right-0 mb-1 z-20 bg-tavern-bg-card border border-tavern-border rounded-lg shadow-xl py-1 text-sm min-w-[140px]" role="menu">
              <button
                role="menuitem"
                onClick={(e) => { e.stopPropagation(); onEdit(character); setShowCardMenu(false) }}
                className="w-full px-3 py-2 text-left hover:bg-tavern-bg-hover flex items-center gap-2"
              >
                <Edit3 className="w-3.5 h-3.5" /> 编辑
              </button>
              <button
                role="menuitem"
                onClick={(e) => { e.stopPropagation(); setShowMenu(v => !v) }}
                className="w-full px-3 py-2 text-left hover:bg-tavern-bg-hover flex items-center justify-between"
              >
                <span className="flex items-center gap-2"><Download className="w-3.5 h-3.5" /> 导出</span>
                <span className="text-xs text-tavern-text-muted">{showMenu ? '▲' : '▼'}</span>
              </button>
              {showMenu && (
                <div className="mx-2 mb-1 bg-tavern-bg-hover/50 rounded p-1 space-y-1">
                  {/* UEX-P1-18：await 导出结果 + 进行中态（转圈/禁用/防重入） */}
                  <button onClick={(e) => { e.stopPropagation(); handleExport('png') }} disabled={exporting !== null} className="w-full px-2 py-1 text-left hover:bg-tavern-bg-hover rounded-sm text-xs flex items-center gap-1.5 disabled:opacity-50">
                    {exporting === 'png' && <Loader2 className="w-3 h-3 animate-spin" />}PNG
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); handleExport('json') }} disabled={exporting !== null} className="w-full px-2 py-1 text-left hover:bg-tavern-bg-hover rounded-sm text-xs flex items-center gap-1.5 disabled:opacity-50">
                    {exporting === 'json' && <Loader2 className="w-3 h-3 animate-spin" />}JSON
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); handleExport('cover') }} disabled={exporting !== null} className="w-full px-2 py-1 text-left hover:bg-tavern-bg-hover rounded-sm text-xs flex items-center gap-1.5 disabled:opacity-50">
                    {exporting === 'cover' && <Loader2 className="w-3 h-3 animate-spin" />}封面图片
                  </button>
                </div>
              )}
              <div className="border-t border-tavern-border-soft my-1" />
              <button
                role="menuitem"
                onClick={(e) => { e.stopPropagation(); setShowCardMenu(false); onDelete(character.id) }}
                className="w-full px-3 py-2 text-left hover:bg-tavern-danger/10 text-tavern-danger flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" /> 删除
              </button>
            </div>
          </>
        )}
      </div>
    </>
  )

  // 标签 + 性格碎片行（防御：已落盘脏数据的 tags 可能是字符串）
  const renderTagsAndChips = () => {
    const safeTags: string[] = Array.isArray(character.tags)
      ? character.tags
      : typeof character.tags === 'string'
        ? (character.tags as string).split(/[,，、\n]+/).map((s: string) => s.trim()).filter(Boolean)
        : []
    const visibleTags = safeTags.slice(0, cfg.showTags)
    const hiddenTagCount = safeTags.length - visibleTags.length
    const visibleChips = personalityChips.slice(0, cfg.showPersonality)
    const hiddenChipCount = personalityChips.length - visibleChips.length

    return (
      <div className={cn('flex items-center', cfg.gap, cfg.tagRow)}>
        {/* 性格碎片 — 区别于 tags 的柔和色彩。小卡 showPersonality=0：碎片全部不显示，
            隐藏计数也不再渲染，否则会和标签计数并排出现两个 +N。 */}
        {visibleChips.map((chip, index) => (
          <span
            key={`p-${chip}`}
            className={cn(
              'px-1.5 py-0.5 rounded-full bg-tavern-accent/10 text-tavern-accent/80',
              cfg.tagSize,
              index === 0 ? cfg.tagItemLead : cfg.tagItem,
            )}
          >
            {chip}
          </span>
        ))}
        {cfg.showPersonality > 0 && hiddenChipCount > 0 && (
          <span className={cn('shrink-0 text-tavern-text-muted', cfg.tagSize)}>+{hiddenChipCount}</span>
        )}
        {/* 标签 */}
        {visibleTags.map((tag, index) => (
          <span
            key={tag}
            className={cn(
              'px-1.5 py-0.5 rounded bg-tavern-bg-hover text-tavern-text-soft',
              cfg.tagSize,
              index === 0 ? cn('card-tag-lead', cfg.tagItemLead) : cfg.tagItem,
              index === 1 && cfg.compactTags && 'card-tag-secondary',
            )}
          >
            {tag}
          </span>
        ))}
        {/* 剩余计数：小卡按容器宽度切换文案（窄卡只显示 1 个标签时多算 1 个），避免计数与实际显示不一致 */}
        {cfg.compactTags ? (
          <>
            {safeTags.length >= 2 && (
              <span className={cn('shrink-0 text-tavern-text-muted card-tag-count-1', cfg.tagSize)}>
                +{safeTags.length - 1}
              </span>
            )}
            {hiddenTagCount > 0 && (
              <span className={cn('shrink-0 text-tavern-text-muted card-tag-count-2', cfg.tagSize)}>
                +{hiddenTagCount}
              </span>
            )}
          </>
        ) : (
          hiddenTagCount > 0 && (
            <span className={cn('shrink-0 text-tavern-text-muted', cfg.tagSize)}>+{hiddenTagCount}</span>
          )
        )}
      </div>
    )
  }

  // 共享的大图预览
  const previewOverlay = showPreview && coverSrc && (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-8 animate-fade-in"
      onClick={() => setShowPreview(false)}
    >
      <button
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors text-lg"
        onClick={() => setShowPreview(false)}
      >
        ✕
      </button>
      <img
        src={coverSrc}
        alt={character.name}
        className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  )

  // ====== 列表模式 ======
  if (viewMode === 'list') {
    return (
      <>
        <div
          className="flex gap-4 p-3 rounded-xl border border-tavern-border-soft bg-tavern-bg-card hover:border-tavern-accent/50 transition-colors group cursor-pointer"
          onClick={() => onDetail?.(character)}
        >
          <div className="shrink-0 relative">
            {renderAvatar('w-20 h-28 rounded-md overflow-hidden')}
            <button
              onClick={(e) => { e.stopPropagation(); togglePin(character.id) }}
              className={cn(
                'absolute top-1 left-1 p-1 rounded-full transition-all duration-200 z-10',
                character.pinned
                  ? 'bg-tavern-accent text-white'
                  : 'bg-black/40 text-white/60 hover:bg-black/60 hover:text-white opacity-0 group-hover:opacity-100'
              )}
              title={character.pinned ? '取消置顶' : '置顶'}
            >
              <Pin className={cn('w-3 h-3', character.pinned && 'fill-current')} />
            </button>
          </div>

          <div className="flex-1 min-w-0 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-medium text-tavern-text">{getDisplayName(character)}</h3>
                {character.pinned && <Pin className="w-3 h-3 text-tavern-accent fill-current" />}
              </div>
              <div className="mt-1.5">{renderTagsAndChips()}</div>
              {cfg.showScenario && scenarioText && (
                <p className="text-xs text-tavern-text-muted/70 mt-1 line-clamp-1 italic">{scenarioText}</p>
              )}
              {character.firstMessage && (
                <p className="text-xs text-tavern-text-muted/70 mt-1 line-clamp-2 leading-relaxed">{character.translatedContent?.firstMessage ?? character.firstMessage}</p>
              )}
            </div>
            <div className="flex items-center justify-between mt-2">
              <div className="flex items-center gap-2 text-xs text-tavern-text-muted">
                <span>{formatRelativeTime(character.updatedAt)}</span>
                {/* 首条消息翻译按钮 */}
                {character.firstMessage && !character.translatedContent?.firstMessage && (
                  <button
                    onClick={handleTranslateFirstMessage}
                    disabled={translating}
                    className="p-0.5 rounded text-tavern-text-muted hover:text-tavern-accent hover:bg-tavern-accent/10 transition-colors"
                    title="翻译首条消息"
                  >
                    {translating ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Languages className="w-3 h-3" />
                    )}
                  </button>
                )}
                {cfg.showCreator && character.creator && (
                  <span className="text-tavern-text-muted/60">@{character.creator}</span>
                )}
              </div>
              <div className="flex gap-1">{actionButtons}</div>
            </div>
          </div>
        </div>
        {previewOverlay}
      </>
    )
  }

  // ====== 网格模式 ======
  return (
    <div
      className={cn(
        'card overflow-hidden group hover:border-tavern-accent transition-colors cursor-pointer',
        cardSize === 'sm' && 'card-sm',
      )}
      onClick={() => onDetail?.(character)}
    >
      {/* 封面区 */}
      <div className="relative">
        {renderAvatar(cfg.coverAspect)}

        {/* 置顶按钮 */}
        <button
          onClick={(e) => { e.stopPropagation(); togglePin(character.id) }}
          className={cn(
            'absolute top-2 left-2 p-1.5 rounded-full transition-all duration-200 z-10',
            'opacity-0 group-hover:opacity-100',
            character.pinned
              ? 'bg-tavern-accent text-white opacity-100'
              : 'bg-black/40 text-white/60 hover:bg-black/60 hover:text-white'
          )}
          title={character.pinned ? '取消置顶' : '置顶'}
        >
          <Pin className={cn('w-3.5 h-3.5', character.pinned && 'fill-current')} />
        </button>

        {/* 操作按钮 - S2-C：常驻主按钮，hover 才显示渐变遮罩 */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-2 flex items-end justify-end gap-1 pointer-events-none">
          <div className="pointer-events-auto flex gap-1 items-center">{actionButtons}</div>
        </div>
        {/* hover 遮罩（仅装饰，不控制按钮可见性） */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" aria-hidden />
      </div>

      {/* 信息区 */}
      <div className={cfg.padding}>
        <h3 className={cn('font-medium text-tavern-text truncate', cfg.nameSize)}>
          {getDisplayName(character)}
        </h3>

        {/* 性格碎片 + 标签 */}
        {(() => {
          const safeLen = Array.isArray(character.tags) ? character.tags.length : typeof character.tags === 'string' ? 1 : 0
          return (personalityChips.length > 0 || safeLen > 0) && (
            <div className="mt-1.5">{renderTagsAndChips()}</div>
          )
        })()}

        {/* 场景预览 */}
        {cfg.showScenario && scenarioText && (
          <p className="text-xs text-tavern-text-muted/60 mt-1 line-clamp-1 italic">
            {scenarioText}
          </p>
        )}

        {/* 首条消息预览（中/大卡） */}
        {cardSize !== 'sm' && character.firstMessage && (
          <p className={cn('text-tavern-text-muted/70 mt-1 line-clamp-2 leading-relaxed', cardSize === 'lg' ? 'text-xs' : 'text-[0.6875rem]')}>
            {character.translatedContent?.firstMessage ?? character.firstMessage}
          </p>
        )}

        {/* 底部：时间 + 翻译 + 创作者（小卡不显示时间，空间留给标签） */}
        {cardSize !== 'sm' && (
          <div className="flex items-center justify-between mt-1.5 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-tavern-text-muted shrink-0">{formatRelativeTime(character.updatedAt)}</span>
              {/* 首条消息翻译按钮（有首条消息时显示） */}
              {character.firstMessage && !character.translatedContent?.firstMessage && (
                <button
                  onClick={handleTranslateFirstMessage}
                  disabled={translating}
                  className="shrink-0 p-0.5 rounded text-tavern-text-muted hover:text-tavern-accent hover:bg-tavern-accent/10 transition-colors"
                  title="翻译首条消息"
                >
                  {translating ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Languages className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>
            {cfg.showCreator && character.creator && (
              <span className="text-tavern-text-muted/50 truncate ml-2">@{character.creator}</span>
            )}
          </div>
        )}
      </div>

      {previewOverlay}
    </div>
  )
}

export const CharacterCard = memo(CharacterCardImpl)
