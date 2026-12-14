import { useState } from 'react'
import { nanoid } from 'nanoid'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  GripVertical,
  Layers,
  Lock,
  Plus,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import { ChevronDown, ChevronRight } from 'lucide'
import type {
  BuiltinPromptMarkerId,
  Preset,
  PresetAuxiliaryPrompts,
  PromptEntry,
  PromptPostProcessingMode,
} from '../../../shared/types'
import { BUILTIN_MARKER_LIST, BUILTIN_MARKER_META, createMarkerEntry } from '../../../shared/preset'
import { MorphingIcon } from '../common/MorphingIcon'
import { cn } from '../../lib/utils'
import { PromptEntryEditor } from './PromptEntryEditor'

interface PromptEntryListProps {
  preset: Preset
  onChange: (next: Preset) => void
  onOpenPreview: () => void
}

const ROLE_BADGE_STYLE: Record<PromptEntry['role'], { label: string; cls: string }> = {
  system: { label: 'SYS', cls: 'bg-tavern-accent-soft text-tavern-accent' },
  user: { label: 'USR', cls: 'bg-tavern-user/15 text-tavern-user' },
  assistant: { label: 'AST', cls: 'bg-tavern-assistant/15 text-tavern-assistant' },
}

const POST_PROCESSING_OPTIONS: ReadonlyArray<{ value: PromptPostProcessingMode; label: string; hint: string }> = [
  { value: 'merge', label: '智能合并并保留后置位置（推荐）', hint: '头部系统段合并，对话内/尾部系统块在 Claude/Gemini 按位置转 user 保留强约束' },
  { value: 'semi_strict', label: '半严格交替（Semi-Strict）', hint: '仅合并顶部系统段，其余按 user/assistant 交替合并' },
  { value: 'strict', label: '严格交替（Strict）', hint: '强制首条非系统消息为 user 且严格交替' },
  { value: 'none', label: '原样分条发送（仅 OpenAI 兼容）', hint: '不做连续同角色合并，完整保留每个条目边界' },
  { value: 'default', label: '轻语传统合并', hint: '将全部 system 消息合并至顶部（向后兼容旧行为）' },
]

const QUICK_ENTRY_TEMPLATES: ReadonlyArray<{
  label: string
  build: () => PromptEntry
}> = [
  {
    label: '文风约束',
    build: () => ({
      id: `tpl-style-${nanoid(6)}`,
      name: '文风与节奏约束',
      enabled: true,
      marker: false,
      role: 'system',
      content: '使用克制、具象的动作与感官细节推动场景，避免空泛形容词堆叠与机械总结。',
      injectionPosition: 'relative',
      quickToggle: true,
      source: 'custom',
    }),
  },
  {
    label: '深度防复读',
    build: () => ({
      id: `tpl-depth-${nanoid(6)}`,
      name: '深度防复读提醒',
      enabled: true,
      marker: false,
      role: 'system',
      content: '承接最近一轮情境自然推进，不要复述 {{user}} 刚说过的话，也不要代写 {{user}} 的行动与台词。',
      injectionPosition: 'in_chat',
      injectionDepth: 1,
      injectionOrder: 100,
      quickToggle: true,
      source: 'custom',
    }),
  },
  {
    label: '尾部强化',
    build: () => ({
      id: `tpl-tail-${nanoid(6)}`,
      name: '尾部角色强化',
      enabled: true,
      marker: false,
      role: 'system',
      content: '始终留在虚构剧情与 {{char}} 视角内，不输出规则解释或元话语。',
      injectionPosition: 'relative',
      quickToggle: true,
      source: 'custom',
    }),
  },
  {
    label: '轻语动态状态卡',
    build: () => ({
      id: `tpl-status-hud-${nanoid(6)}`,
      name: '轻语动态状态面板格式',
      enabled: true,
      marker: false,
      role: 'system',
      content: [
        '在每次剧情回复末尾，追加一个轻量状态块（无需手写 HTML），格式如下：',
        '```status',
        'title: {{char}} · 当前状态',
        'subtitle: 时间 · 地点',
        '[基础数值]',
        '好感度: 50/100',
        '情绪: 平静',
        '[物品与线索]',
        '物品: 随身物件1, 随身物件2',
        '[互动]',
        'action: 行动按钮名 | 点击后填入输入框的自然语言行动描写',
        '```',
        '保持字段简洁准确，数值随剧情合理微调。',
      ].join('\n'),
      injectionPosition: 'in_chat',
      injectionDepth: 0,
      injectionOrder: 95,
      quickToggle: true,
      source: 'custom',
    }),
  },
]

const PREFILL_STARTERS = [
  { label: '自然叙事开头', text: '空气安静了一瞬，' },
  { label: '心理标签引导', text: '<thought>\n' },
]

function syncDerivedPresetFields(preset: Preset, entries: PromptEntry[]): Preset {
  const mainEntry = entries.find((e) => !e.marker && e.id === 'main')
  const jailbreakEntry = entries.find((e) => !e.marker && e.id === 'jailbreak')
  const thoughtMarker = entries.find((e) => e.marker && e.markerId === 'qingyuThoughtContract')
  return {
    ...preset,
    promptMode: 'modular',
    promptEntries: entries,
    ...(mainEntry ? { systemPrompt: mainEntry.content } : {}),
    ...(jailbreakEntry ? { jailbreak: jailbreakEntry.content } : {}),
    ...(thoughtMarker ? { enableThoughtFormat: thoughtMarker.enabled } : {}),
  }
}

export function PromptEntryList({ preset, onChange, onOpenPreview }: PromptEntryListProps) {
  const entries = preset.promptEntries ?? []
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const [prefillOpen, setPrefillOpen] = useState(Boolean(preset.assistantPrefill))
  const [compatOpen, setCompatOpen] = useState(false)
  const [markerMenuOpen, setMarkerMenuOpen] = useState(false)

  const commitEntries = (nextEntries: PromptEntry[]) => {
    onChange(syncDerivedPresetFields(preset, nextEntries))
  }

  const enabledCount = entries.filter((e) => e.enabled).length
  const inChatCount = entries.filter((e) => e.enabled && e.injectionPosition === 'in_chat').length

  const existingMarkerIds = new Set(
    entries.filter((e) => e.marker && e.markerId).map((e) => e.markerId!),
  )
  const missingMarkers = BUILTIN_MARKER_LIST.filter((m) => !existingMarkerIds.has(m.id))

  const handleAddEntry = (entry?: PromptEntry) => {
    const created: PromptEntry = entry ?? {
      id: `custom-${nanoid(6)}`,
      name: '新建提示词条目',
      enabled: true,
      marker: false,
      role: 'system',
      content: '',
      injectionPosition: 'relative',
      source: 'custom',
    }
    commitEntries([...entries, created])
    setExpandedId(created.id)
  }

  const handleAddMarker = (markerId: BuiltinPromptMarkerId) => {
    commitEntries([...entries, createMarkerEntry(markerId, true, 'builtin')])
    setMarkerMenuOpen(false)
  }

  const handleUpdateEntry = (index: number, nextEntry: PromptEntry) => {
    const next = entries.slice()
    next[index] = nextEntry
    commitEntries(next)
  }

  const handleDuplicateEntry = (index: number) => {
    const src = entries[index]
    if (!src || src.marker) return
    const copy: PromptEntry = {
      ...src,
      id: `copy-${nanoid(6)}`,
      name: `${src.name} (副本)`,
      source: 'custom',
    }
    const next = entries.slice()
    next.splice(index + 1, 0, copy)
    commitEntries(next)
    setExpandedId(copy.id)
  }

  const handleDeleteEntry = (index: number) => {
    const target = entries[index]
    if (!target) return
    if (target.marker && target.markerId && BUILTIN_MARKER_META[target.markerId]?.protected) return
    const next = entries.filter((_, i) => i !== index)
    commitEntries(next)
    if (expandedId === target.id) setExpandedId(null)
  }

  const handleMove = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= entries.length || fromIndex === toIndex) return
    const next = entries.slice()
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    commitEntries(next)
  }

  const handleDropOn = (targetId: string) => {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null)
      setDragOverId(null)
      return
    }
    const fromIdx = entries.findIndex((e) => e.id === draggingId)
    const toIdx = entries.findIndex((e) => e.id === targetId)
    if (fromIdx >= 0 && toIdx >= 0) handleMove(fromIdx, toIdx)
    setDraggingId(null)
    setDragOverId(null)
  }

  const updateAux = (key: keyof PresetAuxiliaryPrompts, value: string) => {
    const current = { ...(preset.auxiliaryPrompts ?? {}) }
    if (value.trim()) current[key] = value
    else delete current[key]
    onChange({
      ...preset,
      auxiliaryPrompts: Object.keys(current).length > 0 ? current : undefined,
    })
  }

  const currentPostProcessing: PromptPostProcessingMode = preset.promptPostProcessing ?? 'merge'
  const currentPostHint = POST_PROCESSING_OPTIONS.find((o) => o.value === currentPostProcessing)?.hint

  return (
    <div className="space-y-3">
      {/* 顶栏操作条 */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-tavern-border-soft bg-tavern-bg-soft/60 px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-tavern-text">
          <Layers className="w-3.5 h-3.5 text-tavern-accent" />
          <span>条目编排</span>
          <span className="text-tavern-text-muted font-normal">
            （已启用 {enabledCount}/{entries.length}{inChatCount > 0 ? ` · 深度注入 ${inChatCount}` : ''}）
          </span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleAddEntry()}
            className="btn-primary text-xs py-1 px-2.5"
          >
            <Plus className="w-3.5 h-3.5" />
            新增条目
          </button>

          {missingMarkers.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMarkerMenuOpen((v) => !v)}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                补充槽位 ({missingMarkers.length})
              </button>
              {markerMenuOpen && (
                <div className="absolute right-0 mt-1 z-20 w-56 rounded-lg border border-tavern-border bg-tavern-bg-card shadow-xl py-1 max-h-60 overflow-y-auto">
                  {missingMarkers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleAddMarker(m.id)}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-tavern-bg-hover flex flex-col"
                    >
                      <span className="text-tavern-text font-medium">{m.label}</span>
                      <span className="text-[0.6875rem] text-tavern-text-muted">{m.description}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenPreview}
            className="btn-secondary text-xs py-1 px-2.5"
            title="使用当前角色预览最终发送给模型的消息顺序"
          >
            <Eye className="w-3.5 h-3.5" />
            预览顺序
          </button>
        </div>
      </div>

      {/* 常用模板快捷插入 */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-tavern-text-muted text-[0.6875rem]">快速插入模板：</span>
        {QUICK_ENTRY_TEMPLATES.map((tpl) => (
          <button
            key={tpl.label}
            type="button"
            onClick={() => handleAddEntry(tpl.build())}
            className="px-2 py-0.5 rounded-md border border-tavern-border-soft text-[0.6875rem] text-tavern-text-soft hover:border-tavern-accent hover:text-tavern-accent transition-colors"
          >
            + {tpl.label}
          </button>
        ))}
      </div>

      {/* 条目列表 */}
      <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-1" role="list" aria-label="Prompt 条目列表">
        {entries.map((entry, index) => {
          const isExpanded = expandedId === entry.id
          const markerMeta = entry.marker && entry.markerId ? BUILTIN_MARKER_META[entry.markerId] : null
          const isProtected = Boolean(markerMeta?.protected)
          const roleBadge = ROLE_BADGE_STYLE[entry.role]

          return (
            <div
              key={entry.id}
              role="listitem"
              draggable
              onDragStart={() => setDraggingId(entry.id)}
              onDragOver={(e) => {
                e.preventDefault()
                if (dragOverId !== entry.id) setDragOverId(entry.id)
              }}
              onDragLeave={() => {
                if (dragOverId === entry.id) setDragOverId(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                handleDropOn(entry.id)
              }}
              onDragEnd={() => {
                setDraggingId(null)
                setDragOverId(null)
              }}
              className={cn(
                'rounded-lg border px-2.5 py-2 transition-colors',
                entry.marker
                  ? 'border-dashed border-tavern-border bg-tavern-bg-soft/45'
                  : 'border-tavern-border-soft bg-tavern-bg-card',
                !entry.enabled && 'opacity-55',
                dragOverId === entry.id && draggingId !== entry.id && 'ring-2 ring-tavern-accent',
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  className="text-tavern-text-muted/60 cursor-grab active:cursor-grabbing shrink-0"
                  title="拖拽调整顺序"
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </span>

                <input
                  type="checkbox"
                  checked={entry.enabled}
                  disabled={entry.markerId === 'chatHistory'}
                  aria-label={`启用 ${entry.name}`}
                  onChange={(e) => handleUpdateEntry(index, { ...entry, enabled: e.target.checked })}
                  className="shrink-0"
                />

                <button
                  type="button"
                  onClick={() => {
                    if (!entry.marker) setExpandedId(isExpanded ? null : entry.id)
                  }}
                  className={cn(
                    'flex items-center gap-1.5 min-w-0 flex-1 text-left',
                    !entry.marker && 'hover:text-tavern-accent transition-colors',
                  )}
                >
                  {!entry.marker && (
                    <MorphingIcon
                      icon={isExpanded ? ChevronDown : ChevronRight}
                      className="w-3.5 h-3.5 text-tavern-text-muted shrink-0"
                    />
                  )}
                  <span className="text-xs font-medium text-tavern-text truncate">{entry.name}</span>

                  {entry.marker ? (
                    <span className="px-1.5 py-0.5 rounded text-[0.625rem] bg-tavern-bg-hover text-tavern-text-muted shrink-0">
                      {markerMeta?.category === 'qingyu' ? '轻语协议槽位' : '动态槽位'}
                    </span>
                  ) : (
                    <span className={cn('px-1.5 py-0.5 rounded text-[0.625rem] font-medium shrink-0', roleBadge.cls)}>
                      {roleBadge.label}
                    </span>
                  )}

                  {entry.injectionPosition === 'in_chat' && (
                    <span className="px-1.5 py-0.5 rounded text-[0.625rem] bg-amber-500/15 text-amber-500 shrink-0">
                      @深度 {entry.injectionDepth ?? 4}
                    </span>
                  )}

                  {entry.injectionTrigger && entry.injectionTrigger.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[0.625rem] bg-tavern-bg-hover text-tavern-text-muted shrink-0">
                      限定时机 ({entry.injectionTrigger.length})
                    </span>
                  )}

                  {isProtected && (
                    <span
                      className="inline-flex items-center gap-0.5 text-[0.625rem] text-tavern-text-muted shrink-0"
                      title={entry.markerId === 'qingyuSpatial' ? '会话开启空间画板时始终兜底保护' : '核心对话槽位不可删除'}
                    >
                      <Lock className="w-3 h-3" />
                    </span>
                  )}
                </button>

                {!entry.marker && (
                  <span className="text-[0.6875rem] text-tavern-text-muted tabular-nums shrink-0">
                    {entry.content.length} 字
                  </span>
                )}

                <div className="flex items-center gap-0.5 shrink-0">
                  {!entry.marker && (
                    <button
                      type="button"
                      onClick={() => handleUpdateEntry(index, { ...entry, quickToggle: !entry.quickToggle || undefined })}
                      className={cn(
                        'btn-ghost p-1',
                        entry.quickToggle ? 'text-amber-500' : 'text-tavern-text-muted hover:text-amber-500',
                      )}
                      title={entry.quickToggle ? '取消聊天快捷开关置顶' : '置顶到聊天快捷开关'}
                      aria-label={`快捷开关 ${entry.name}`}
                    >
                      <Star className={cn('w-3.5 h-3.5', entry.quickToggle && 'fill-current')} />
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => handleMove(index, index - 1)}
                    className="btn-ghost p-1 text-tavern-text-muted hover:text-tavern-text disabled:opacity-30"
                    title="上移"
                    aria-label={`上移 ${entry.name}`}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={index === entries.length - 1}
                    onClick={() => handleMove(index, index + 1)}
                    className="btn-ghost p-1 text-tavern-text-muted hover:text-tavern-text disabled:opacity-30"
                    title="下移"
                    aria-label={`下移 ${entry.name}`}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>

                  {!entry.marker && (
                    <button
                      type="button"
                      onClick={() => handleDuplicateEntry(index)}
                      className="btn-ghost p-1 text-tavern-text-muted hover:text-tavern-accent"
                      title="复制条目"
                      aria-label={`复制 ${entry.name}`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {!isProtected && (
                    <button
                      type="button"
                      onClick={() => handleDeleteEntry(index)}
                      className="btn-ghost p-1 text-tavern-text-muted hover:text-tavern-danger"
                      title="删除条目"
                      aria-label={`删除 ${entry.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {entry.marker && markerMeta && (
                <p className="mt-1 pl-11 text-[0.6875rem] text-tavern-text-muted">
                  {markerMeta.description}
                </p>
              )}

              {!entry.marker && isExpanded && (
                <PromptEntryEditor
                  entry={entry}
                  onChange={(nextEntry) => handleUpdateEntry(index, nextEntry)}
                />
              )}
            </div>
          )
        })}
      </div>

      {/* 回复预填（Assistant Prefill） */}
      <div className="rounded-lg border border-tavern-border-soft bg-tavern-bg-soft/40">
        <button
          type="button"
          onClick={() => setPrefillOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-tavern-text-soft hover:text-tavern-accent transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-tavern-accent" />
          <span>回复预填（Assistant Prefill）</span>
          <span className="ml-auto text-[0.6875rem] text-tavern-text-muted font-normal">
            {preset.assistantPrefill?.trim() ? `已配置（${preset.assistantPrefill.length} 字）` : '未启用'}
          </span>
          <MorphingIcon icon={prefillOpen ? ChevronDown : ChevronRight} className="w-3 h-3" />
        </button>
        {prefillOpen && (
          <div className="px-3 pb-3 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {PREFILL_STARTERS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => onChange({ ...preset, assistantPrefill: s.text })}
                  className="px-2 py-0.5 rounded text-[0.6875rem] bg-tavern-bg-hover text-tavern-text-muted hover:text-tavern-accent"
                >
                  示例：{s.label}
                </button>
              ))}
            </div>
            <textarea
              className="textarea min-h-[56px] text-xs font-mono"
              aria-label="回复预填内容"
              placeholder="例如：苏晚轻声道： 或 <thought>（留空则关闭；生效时会自动拼回回复开头）"
              value={preset.assistantPrefill ?? ''}
              onChange={(e) => onChange({ ...preset, assistantPrefill: e.target.value || undefined })}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-[0.6875rem] text-tavern-text-muted">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-tavern-text-soft">
                <input
                  type="checkbox"
                  checked={preset.skipPrefillOnContinue !== false}
                  onChange={(e) => onChange({ ...preset, skipPrefillOnContinue: e.target.checked })}
                />
                <span>续写模式下自动跳过预填</span>
              </label>
              <span>Claude 启用思考或端点不支持时会自动安全剥离并继续生成</span>
            </div>
          </div>
        )}
      </div>

      {/* 跨供应商兼容与 ST 辅助模板（默认折叠） */}
      <div className="rounded-lg border border-tavern-border-soft bg-tavern-bg-soft/40">
        <button
          type="button"
          onClick={() => setCompatOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-tavern-text-soft hover:text-tavern-accent transition-colors"
        >
          <span>跨供应商消息处理与辅助模板</span>
          <span className="ml-auto text-[0.6875rem] text-tavern-text-muted font-normal">
            {compatOpen ? '收起' : POST_PROCESSING_OPTIONS.find((o) => o.value === currentPostProcessing)?.label}
          </span>
          <MorphingIcon icon={compatOpen ? ChevronDown : ChevronRight} className="w-3 h-3" />
        </button>
        {compatOpen && (
          <div className="px-3 pb-3 space-y-3">
            <div>
              <label className="label text-xs">消息后处理策略（prompt_post_processing）</label>
              <select
                className="select text-xs"
                aria-label="消息后处理策略"
                value={currentPostProcessing}
                onChange={(e) => onChange({
                  ...preset,
                  promptPostProcessing: e.target.value as PromptPostProcessingMode,
                })}
              >
                {POST_PROCESSING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              {currentPostHint && (
                <p className="mt-1 text-[0.6875rem] text-tavern-text-muted">{currentPostHint}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label text-xs">续写提示（continue_nudge_prompt）</label>
                <input
                  className="input text-xs"
                  placeholder="留空则使用轻语默认续写指令"
                  value={preset.auxiliaryPrompts?.continueNudge ?? ''}
                  onChange={(e) => updateAux('continueNudge', e.target.value)}
                />
              </div>
              <div>
                <label className="label text-xs">性格包装模板（personality_format）</label>
                <input
                  className="input text-xs"
                  placeholder="例如：性格：{{personality}}"
                  value={preset.auxiliaryPrompts?.personalityFormat ?? ''}
                  onChange={(e) => updateAux('personalityFormat', e.target.value)}
                />
              </div>
              <div>
                <label className="label text-xs">场景包装模板（scenario_format）</label>
                <input
                  className="input text-xs"
                  placeholder="例如：场景：{{scenario}}"
                  value={preset.auxiliaryPrompts?.scenarioFormat ?? ''}
                  onChange={(e) => updateAux('scenarioFormat', e.target.value)}
                />
              </div>
              <div>
                <label className="label text-xs">世界书包装模板（wi_format）</label>
                <input
                  className="input text-xs"
                  placeholder="例如：[World Info]\n{0}"
                  value={preset.auxiliaryPrompts?.wiFormat ?? ''}
                  onChange={(e) => updateAux('wiFormat', e.target.value)}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
