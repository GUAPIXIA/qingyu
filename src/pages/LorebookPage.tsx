import { useCallback, useEffect, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { EmptyState } from '../components/common/EmptyState'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { Modal } from '../components/common/Modal'
import { cn } from '../lib/utils'
import { logError } from '../lib/logger'
import { usePersistentSet } from '../lib/usePersistentState'
import {
  BookOpen,
  BookMarked,
  Plus,
  Upload,
  Download,
  Trash2,
  Pencil,
  Languages,
  Loader2,
  CircleCheck,
  CircleAlert,
  Search,
  Sparkles,
  Wand2,
  HeartPulse,
} from 'lucide-react'
import { ChevronDown, ChevronUp } from 'lucide'
import { MorphingIcon } from '../components/common/MorphingIcon'
import { useSettingsStore } from '../store/useSettingsStore'
import { resolveRendererGenerationTaskBudget } from '../store/generationTaskBudget'
import { EditorAssistant } from '../store/editorAssistant'
import { EditorSuggestions } from '../components/common/EditorSuggestions'
import type { Lorebook, LoreEntry } from '../../shared/types'
import { SEMANTIC_LABELS } from '../lib/semanticLabels'
import { isLoreEntrySemanticEligible } from '../../shared/lorebookEmbedding'
import { stripAllThinking } from '../../shared/thoughtMarkup'
import type {
  LorebookFormatChoicePending,
  LorebookImportResult,
  LorebookImportOutcome,
  LorebookKeywordLocalizationSuggestion,
} from '../../shared/ipc-api'
import type { LorebookHealthReport } from '../../shared/lorebook/health'
import { LorebookEntryEditor } from './lorebook/LorebookEntryEditor'
import { LorebookKeywordLocalizationModal } from './lorebook/LorebookKeywordLocalizationModal'
import { LorebookImportReportModal } from './lorebook/LorebookImportReportModal'
import { LorebookFormatChoiceModal } from './lorebook/LorebookFormatChoiceModal'
import { LorebookMappingWizardModal } from './lorebook/LorebookMappingWizardModal'
import { LorebookHealthReportModal } from './lorebook/LorebookHealthReportModal'
import { appendLocalizedKeywords } from '../utils/lorebookLocalization'
import { lorebookCache } from '../features/lorebook/lorebookCache'
import { Toggle } from './lorebook/lorebookComponents'
import { POSITION_LABELS, MATCH_MODE_LABELS, PRIORITY_LABELS } from './lorebook/lorebookConstants'

function createLorebook(): Lorebook {
  return {
    id: nanoid(),
    name: '新建世界书',
    description: '',
    entries: [],
    enabled: true,
    scanDepth: 4,
  }
}

function createEntry(): LoreEntry {
  return {
    id: nanoid(),
    keywords: [],
    content: '',
    position: 'before_char',
    order: 100,
    probability: 100,
    enabled: true,
    matchMode: 'both',
  }
}

/** 世界书可参与智能匹配的条目数（与主进程索引资格同口径：启用+匹配模式含语义+正文非空）。 */
function countSemanticEligible(book: Lorebook): number {
  return book.entries.filter(isLoreEntrySemanticEligible).length
}

export function LorebookPage() {
  const [lorebooks, setLorebooks] = useState<Lorebook[]>([])
  const [selectedId, setSelectedIdState] = useState<string | null>(null)
  const editorRef = useRef<EditorAssistant | null>(null)
  if (!editorRef.current) editorRef.current = new EditorAssistant('lorebook', '')
  const editor = editorRef.current
  editor.syncObject(selectedId ?? '')
  const selectedIdRef = useRef(selectedId)
  const setSelectedId = useCallback((value: string | null | ((previous: string | null) => string | null)) => {
    const next = typeof value === 'function' ? value(selectedIdRef.current) : value
    editor.syncObject(next ?? ''); selectedIdRef.current = next; setSelectedIdState(next)
  }, [editor])
  const [editingEntry, setEditingEntryState] = useState<LoreEntry | null>(null)
  const setEditingEntry = (value: LoreEntry | null) => { editor.touch(); setEditingEntryState(value) }
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteEntryId, setDeleteEntryId] = useState<string | null>(null)
  const [expandedEntries, setExpandedEntries] = usePersistentSet('lorebook-expanded-entries')
  /** AI 翻译状态：key 为字段标识 */
  const [translatingField, setTranslatingField] = useState<{ key: string; text: string } | null>(null)
  const [translateResult, setTranslateResult] = useState<string | null>(null)
  /** AI 翻译错误提示（空结果等）——UEX-P2 补2：错误带目标 fieldKey，只渲染到对应条目/字段 */
  const [translateError, setTranslateError] = useState<{ key: string; message: string } | null>(null)
  /** 语义触发：向量索引状态（lorebookId -> 已索引条目数等） */
  const [indexStatus, setIndexStatus] = useState<Record<string, { indexed: number; model: string; updatedAt: number; stale: number; upgradeRequired?: boolean }>>({})
  const [indexingId, setIndexingId] = useState<string | null>(null)
  const [indexError, setIndexError] = useState<string | null>(null)
  const [bookSearch, setBookSearch] = useState('')
  const [entrySearch, setEntrySearch] = useState('')
  const [keywordLocalizationOpen, setKeywordLocalizationOpen] = useState(false)
  const [keywordEnrichOpen, setKeywordEnrichOpen] = useState(false)
  const [importResult, setImportResult] = useState<LorebookImportResult | null>(null)
  /** 方案 §6.1：格式歧义时由用户确认实际格式 */
  const [formatChoice, setFormatChoice] = useState<LorebookFormatChoicePending | null>(null)
  const [mappingWizardOpen, setMappingWizardOpen] = useState(false)
  const [healthReport, setHealthReport] = useState<LorebookHealthReport | 'loading' | null>(null)
  const [operationError, setOperationError] = useState<{ title: string; message: string } | null>(null)
  const [importHelpOpen, setImportHelpOpen] = useState(false)

  /** 乐观冲突检测（方案 §10.3）：每本书记录最近一次保存返回的磁盘 revision 作为编辑基准 */
  const revisionRef = useRef(new Map<string, number>())
  /** 每本书串行化保存，避免在途保存返回前用旧 revision 再次保存造成误报冲突 */
  const saveQueueRef = useRef(new Map<string, Promise<unknown>>())

  const { getActiveProfile, settings } = useSettingsStore()

  /** H-09 修复：追踪活跃的 AI 请求 ID，组件卸载时取消并清理监听器 */
  const activeRequestIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const ref = activeRequestIdsRef
    editor.activate()
    return () => {
      editor.dispose()
      const ids = Array.from(ref.current)
      for (const id of ids) {
        window.api.ai.cancelChat(id).catch((e) => logError('LorebookPage:cancelChat', e))
      }
      ref.current.clear()
    }
  }, [editor])

  const selected = lorebooks.find((l) => l.id === selectedId) ?? null
  useEffect(() => { setTranslatingField(null); setTranslateResult(null); setTranslateError(null) }, [selectedId])
  const activeProfile = getActiveProfile()

  /** 刷新向量索引状态 */
  const refreshIndexStatus = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return
    try {
      const st = settings.semanticTrigger
      const status = await window.api.embedding.indexStatus(ids, st ? { provider: st.provider, baseUrl: st.baseUrl, model: st.model, apiKey: st.apiKey ?? '' } : undefined)
      setIndexStatus(status)
    } catch { /* 忽略 */ }
  }, [settings.semanticTrigger])

  useEffect(() => {
    window.api.lorebook.list().then((list) => {
      setLorebooks(list)
      list.forEach((book) => {
        if (book.runtime?.revision !== undefined) revisionRef.current.set(book.id, book.runtime.revision)
        lorebookCache.set(book.id, book)
      })
      if (list.length > 0) setSelectedId(list[0].id)
    })
  }, [setSelectedId])

  useEffect(() => {
    void refreshIndexStatus(lorebooks.map((l) => l.id))
  }, [lorebooks, refreshIndexStatus])

  /** 为当前世界书生成/重建向量索引（零配置收敛 C1：仅自动触发，无手动入口）。 */
  const handleIndexLorebook = async () => {
    // 防重入：索引期间再次触发直接忽略
    if (!selected || indexingId) return
    const st = settings.semanticTrigger
    if (!st?.enabled) return
    // 纯关键词/全禁用书没有可参与智能匹配的条目：不发起索引，也不报错（被动状态行说明）。
    if (countSemanticEligible(selected) === 0) return
    setIndexingId(selected.id)
    setIndexError(null)
    try {
      const result = await window.api.embedding.indexLorebook(selected.id, {
        provider: st.provider,
        baseUrl: st.baseUrl,
        model: st.model,
        apiKey: st.apiKey ?? '',
      })
      if (!result.ok && !result.canceled) setIndexError(result.error || '匹配索引更新失败')
      await refreshIndexStatus([selected.id])
    } catch (e) {
      setIndexError((e as Error).message)
    } finally {
      setIndexingId(null)
    }
  }

  /** 零配置收敛 C1：v1 索引静默升级、未索引书首开自动建立；按 书+模型 记忆尝试，避免循环。 */
  const autoIndexAttemptedRef = useRef(new Set<string>())
  useEffect(() => {
    if (!selected || indexingId) return
    const st = settings.semanticTrigger
    if (!st?.enabled || settings.localModels?.retrievalMode === 'lexical') return
    const status = indexStatus[selected.id]
    if (!status) return
    const needs = status.upgradeRequired || (status.indexed === 0 && countSemanticEligible(selected) > 0)
    const attemptKey = `${selected.id}:${st.model}`
    if (!needs || autoIndexAttemptedRef.current.has(attemptKey)) return
    autoIndexAttemptedRef.current.add(attemptKey)
    void handleIndexLorebook()
  // handleIndexLorebook 每渲染重建，仅按状态驱动。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, indexStatus, indexingId, settings.semanticTrigger, settings.localModels?.retrievalMode])

  /** 单本世界书的保存串行化执行：携带最新编辑基准 revision，冲突时重载磁盘版本（方案 §10.3） */
  const runQueuedSave = async (payload: Lorebook): Promise<void> => {
    const expected = revisionRef.current.get(payload.id)
    try {
      const { revision } = await window.api.lorebook.save(payload, expected)
      revisionRef.current.set(payload.id, revision)
      lorebookCache.set(payload.id, { ...payload, runtime: { ...(payload.runtime ?? { schemaVersion: 2 }), revision } })
      setLorebooks((prev) => prev.map((l) => (
        l.id === payload.id ? { ...l, runtime: { ...(l.runtime ?? { schemaVersion: 2 }), revision } } : l
      )))
    } catch (error) {
      if (error instanceof Error && error.message.includes('LOREBOOK_SAVE_CONFLICT')) {
        const list = await window.api.lorebook.list()
        revisionRef.current.clear()
        list.forEach((book) => {
          if (book.runtime?.revision !== undefined) revisionRef.current.set(book.id, book.runtime.revision)
          lorebookCache.set(book.id, book)
        })
        setLorebooks(list)
        setOperationError({
          title: '世界书保存冲突',
          message: '该世界书已被其他窗口修改，已重新加载磁盘上的最新版本；请在最新版本上继续编辑。',
        })
        return
      }
      throw error
    }
  }

  const enqueueSave = (payload: Lorebook): Promise<void> => {
    const prev = saveQueueRef.current.get(payload.id) ?? Promise.resolve()
    const task = prev.then(
      () => runQueuedSave(payload),
      () => runQueuedSave(payload),
    )
    const tail = task.then(() => {}, () => {})
    saveQueueRef.current.set(payload.id, tail)
    tail.then(() => {
      if (saveQueueRef.current.get(payload.id) === tail) saveQueueRef.current.delete(payload.id)
    })
    return task
  }

  const updateLorebook = async (id: string, patch: Partial<Lorebook>): Promise<boolean> => {
    editor.touch()
    const current = lorebooks.find((l) => l.id === id)
    if (!current) return false
    const updated: Lorebook = { ...current, ...patch }
    setLorebooks((prev) => prev.map((l) => (l.id === id ? updated : l)))
    try {
      await enqueueSave(updated)
      return true
    } catch (error) {
      // M9：失败回滚乐观更新
      setLorebooks((prev) => prev.map((l) => (l.id === id ? current : l)))
      setOperationError({
        title: '世界书保存失败',
        message: error instanceof Error ? error.message : String(error),
      })
      return false
    }
  }

  const handleNew = async () => {
    const lb = createLorebook()
    setLorebooks((prev) => [...prev, lb])
    setSelectedId(lb.id)
    setEditingEntry(null)
    setKeywordLocalizationOpen(false)
    try {
      await enqueueSave(lb)
    } catch (error) {
      // UEX-P1-22：新建失败时移除乐观插入的世界书（对齐 M9 失败回滚模式）
      setLorebooks((prev) => prev.filter((l) => l.id !== lb.id))
      setSelectedId((prev) => (prev === lb.id ? null : prev))
      revisionRef.current.delete(lb.id)
      setOperationError({
        title: '世界书保存失败',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const handleImport = async (options?: { pendingId?: string; adapterId?: string }) => {
    setOperationError(null)
    try {
      const outcome: LorebookImportOutcome | null = await window.api.lorebook.importJsonDetailed(options)
      if (!outcome) return
      if ('needsFormatChoice' in outcome) {
        // 方案 §6.1：格式歧义，弹窗让用户选择后再导入
        setFormatChoice(outcome)
        return
      }
      setFormatChoice(null)
      setLorebooks((prev) => [...prev, outcome.lorebook])
      if (outcome.lorebook.runtime?.revision !== undefined) {
        revisionRef.current.set(outcome.lorebook.id, outcome.lorebook.runtime.revision)
      }
      setSelectedId(outcome.lorebook.id)
      setEditingEntry(null)
      setKeywordLocalizationOpen(false)
      setImportResult(outcome)
    } catch (error) {
      setFormatChoice(null)
      setOperationError({
        title: '世界书导入失败',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const handleHealthCheck = async () => {
    setHealthReport('loading')
    try {
      setHealthReport(await window.api.lorebook.healthCheck())
    } catch (error) {
      setHealthReport(null)
      setOperationError({
        title: '健康检查失败',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /** UEX-P2 补3：从健康报告定位问题条目——选中所属世界书并打开该条目编辑 */
  const handleLocateEntry = (entryId: string, bookId: string) => {
    const book = lorebooks.find((l) => l.id === bookId)
    const entry = book?.entries.find((e) => e.id === entryId)
    if (!book || !entry) {
      setOperationError({
        title: '无法定位条目',
        message: '未在当前世界书列表中找到该条目，可能已被删除；请重新运行健康检查。',
      })
      return
    }
    setSelectedId(bookId)
    setEntrySearch('')
    setKeywordLocalizationOpen(false)
    setHealthReport(null)
    setEditingEntry({ ...entry })
  }

  const handleDelete = async () => {
    if (!deleteId) return
    await window.api.lorebook.delete(deleteId)
    revisionRef.current.delete(deleteId)
    setLorebooks((prev) => prev.filter((l) => l.id !== deleteId))
    if (selectedId === deleteId) setSelectedId(null)
    setDeleteId(null)
  }

  const handleExport = async () => {
    if (!selected) return
    try {
      await window.api.lorebook.exportJson(selected.id)
    } catch (error) {
      setOperationError({
        title: '世界书导出失败',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const handleNewEntry = () => {
    setEditingEntry(createEntry())
  }

  const handleEditEntry = (entry: LoreEntry) => {
    setEditingEntry({ ...entry })
  }

  const handleSaveEntry = () => {
    if (!editingEntry || !selected) return
    const exists = selected.entries.some((e) => e.id === editingEntry.id)
    const entries = exists
      ? selected.entries.map((e) => (e.id === editingEntry.id ? editingEntry : e))
      : [...selected.entries, editingEntry]
    updateLorebook(selected.id, { entries })
    setEditingEntry(null)
  }

  const handleDeleteEntry = () => {
    if (!deleteEntryId || !selected) return
    const entries = selected.entries.filter((e) => e.id !== deleteEntryId)
    updateLorebook(selected.id, { entries })
    if (editingEntry?.id === deleteEntryId) setEditingEntry(null)
    setDeleteEntryId(null)
  }

  const handleApplyLocalizedKeywords = async (
    suggestions: LorebookKeywordLocalizationSuggestion[],
  ) => {
    if (!selected) return
    await updateLorebook(selected.id, {
      entries: appendLocalizedKeywords(selected, suggestions),
    })
  }

  /** AI 翻译文本并在目标字段中应用 */
  const handleAiTranslate = async (text: string, fieldKey: string, onApply: (translated: string) => void) => {
    if (!text.trim() || translatingField) return
    const profile = getActiveProfile()
    if (!profile) return

    setTranslatingField({ key: fieldKey, text })
    setTranslateResult(null)
    setTranslateError(null)

    const ticket = editor.begin('translation', [fieldKey, text, selected, editingEntry])
    const requestId = ticket.task.id
    try {
    const targetLang = settings.translationTargetLang || '中文'
    const model = profile.model
    const translationPlan = await resolveRendererGenerationTaskBudget({
      profile,
      model,
      task: 'translation',
      inputChars: text.length,
      usageTaskType: 'translation',
    })
      const result = stripAllThinking(await editor.request(ticket, {
      requestId,
      messages: [
        { role: 'system', content: `你是一个翻译助手。请将以下文本翻译成${targetLang}。只输出翻译结果，不要添加任何解释或额外内容。保留原文中的标点符号风格。` },
        { role: 'user', content: text },
      ],
      provider: profile.provider,
      apiKey: profile.apiKey,
      baseUrl: profile.baseUrl,
      model,
      temperature: 0.3,
      topP: 0.9,
      maxTokens: translationPlan.requestMaxTokens,
      frequencyPenalty: 0,
      presencePenalty: 0,
      stream: true,
      observability: { source: 'aux', taskType: 'translation' },
      adaptiveOutputBudget: translationPlan.adaptiveOutputBudget,
      reasoningGate: translationPlan.reasoningGate,
    }, text => {
        if (editor.current(ticket)) setTranslateResult(stripAllThinking(text))
      }))
      if (editor.current(ticket) && (useSettingsStore.getState().settings.translationTargetLang || '中文') === targetLang) {
        if (result.trim()) onApply(result)
        else setTranslateError({ key: fieldKey, message: '翻译结果为空，请重试或更换模型' })
      } else editor.keep(ticket, result, fieldKey)
    } catch (error) {
      if (editor.owns(ticket)) setTranslateError({ key: fieldKey, message: `翻译失败：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      if (editor.owns(ticket)) { setTranslatingField(null); setTranslateResult(null) }
      editor.finish(ticket)
    }
  }

  const toggleEntryExpand = (entryId: string) => {
    setExpandedEntries((prev) => {
      const next = new Set(prev)
      if (next.has(entryId)) next.delete(entryId)
      else next.add(entryId)
      return next
    })
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <EditorSuggestions suggestions={editor.suggestions} objectId={selectedId ?? ''} />
      {/* 顶栏 */}
      <header className="flex items-center justify-between px-4 h-14 border-b border-tavern-border-soft bg-tavern-bg-soft shrink-0">
        <h1 className="font-display text-lg font-bold">世界书</h1>
        <div className="flex items-center gap-2">
          <div className="relative">
            <div className="inline-flex items-stretch" role="group" aria-label="导入、映射向导与说明">
              <button onClick={() => handleImport()} className="btn-primary rounded-r-none">
                <Upload className="w-4 h-4" />
                导入
              </button>
              <button onClick={() => setMappingWizardOpen(true)} className="btn-secondary rounded-none border-l-0">
                <Wand2 className="w-4 h-4" />
                映射向导
              </button>
              <button
                type="button"
                aria-label="查看导入方式说明"
                aria-expanded={importHelpOpen}
                aria-controls="lorebook-import-help"
                title={importHelpOpen ? '隐藏导入方式说明' : '查看导入方式说明'}
                onClick={() => setImportHelpOpen((open) => !open)}
                className={cn(
                  'flex w-9 items-center justify-center rounded-r-lg border border-l-0 transition-colors',
                  importHelpOpen
                    ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
                    : 'border-tavern-border bg-tavern-bg-card text-tavern-text-muted hover:bg-tavern-bg-hover hover:text-tavern-accent',
                )}
              >
                <CircleAlert className="h-4 w-4" />
              </button>
            </div>
            {importHelpOpen && (
              <div
                id="lorebook-import-help"
                className="absolute right-0 top-full z-40 mt-2 w-80 rounded-xl border border-tavern-border bg-tavern-bg-card p-3 shadow-xl"
              >
                <div className="space-y-3 text-xs leading-5">
                  <div>
                    <p className="font-medium text-tavern-text">导入</p>
                    <p className="text-tavern-text-muted">自动识别轻语、SillyTavern、CCv2/CCv3 等已支持的标准世界书格式。</p>
                  </div>
                  <div className="border-t border-tavern-border-soft pt-3">
                    <p className="font-medium text-tavern-text">映射向导</p>
                    <p className="text-tavern-text-muted">用于无法自动识别的自定义 JSON，手动指定名称、关键词、正文等字段的对应关系。</p>
                  </div>
                </div>
              </div>
            )}
          </div>
          <button onClick={handleNew} className="btn-secondary">
            <Plus className="w-4 h-4" />
            新建
          </button>
          <button onClick={() => void handleHealthCheck()} className="btn-secondary">
            <HeartPulse className="w-4 h-4" />
            健康检查
          </button>
          <button onClick={handleExport} className="btn-secondary" disabled={!selected}>
            <Download className="w-4 h-4" />
            导出
          </button>
        </div>
      </header>

      {lorebooks.length === 0 ? (
        <EmptyState
          className="h-full"
          icon={<BookOpen className="w-8 h-8" />}
          title="还没有世界书"
          description="创建你的第一本世界书，为角色扮演添加丰富的世界观设定"
          action={
            <div className="flex gap-2">
              <button className="btn-primary" onClick={handleNew}>
                <Plus className="w-4 h-4" />
                新建世界书
              </button>
              <button className="btn-secondary" onClick={() => handleImport()}>
                <Upload className="w-4 h-4" />
                导入世界书
              </button>
            </div>
          }
        />
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* 左侧列表 - S3：书级搜索 */}
          <aside className="w-72 border-r border-tavern-border-soft overflow-y-auto p-3 space-y-2 shrink-0 flex flex-col">
            <div className="flex items-center gap-2 bg-tavern-bg rounded-lg px-2 py-1.5 border border-tavern-border-soft shrink-0">
              <Search className="w-3.5 h-3.5 text-tavern-text-muted" aria-hidden />
              <input value={bookSearch} onChange={e => setBookSearch(e.target.value)} placeholder="搜索世界书..." className="flex-1 bg-transparent outline-none text-sm placeholder:text-tavern-text-muted" aria-label="搜索世界书" />
            </div>
            <div className="space-y-2 flex-1 overflow-y-auto">
            {(bookSearch.trim() ? lorebooks.filter(lb => lb.name.toLowerCase().includes(bookSearch.toLowerCase()) || lb.description.toLowerCase().includes(bookSearch.toLowerCase())) : lorebooks).map((lb) => (
              <div
                key={lb.id}
                onClick={() => {
                  setSelectedId(lb.id)
                  setEditingEntry(null)
                  setKeywordLocalizationOpen(false)
                }}
                className={cn(
                  'card p-3 cursor-pointer transition-colors',
                  lb.id === selectedId
                    ? 'border-tavern-accent ring-1 ring-tavern-accent'
                    : 'hover:bg-tavern-bg-hover'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <BookMarked className="w-4 h-4 text-tavern-accent shrink-0" />
                      <span className="font-medium text-sm text-tavern-text truncate">
                        {lb.name}
                      </span>
                    </div>
                    <p className="text-xs text-tavern-text-muted mt-1 line-clamp-2">
                      {lb.description || '无描述'}
                    </p>
                    <div className="text-xs text-tavern-text-muted mt-1.5">
                      {lb.entries.length} 个条目
                    </div>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    <Toggle
                      label={`启用世界书：${lb.name}`}
                      checked={lb.enabled}
                      onChange={(v) => updateLorebook(lb.id, { enabled: v })}
                    />
                  </div>
                </div>
              </div>
            ))}
            </div>
          </aside>

          {/* 右侧编辑区 */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {!selected ? (
              <EmptyState
                className="h-full"
                icon={<BookOpen className="w-8 h-8" />}
                title="选择一本世界书"
                description="从左侧选择一本世界书来编辑其条目"
              />
            ) : (
              <>
                {/* 世界书信息 */}
                <div className="p-4 border-b border-tavern-border-soft space-y-3 shrink-0">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 grid grid-cols-2 gap-3">
                      <div>
                        <label className="label">名称</label>
                        <div className="flex gap-1.5">
                          <input
                            className="input flex-1"
                            value={selected.name}
                            onChange={(e) => updateLorebook(selected.id, { name: e.target.value })}
                          />
                          <button
                            className="btn-ghost p-1.5 shrink-0"
                            title="AI 翻译名称"
                            disabled={!!translatingField}
                            onClick={() => handleAiTranslate(selected.name, `name-${selected.id}`, (translated) => {
                              updateLorebook(selected.id, { name: translated })
                            })}
                          >
                            {translatingField?.key === `name-${selected.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Languages className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        {/* UEX-P2 补2：名称翻译错误就地提示（不再串到其他条目） */}
                        {translateError?.key === `name-${selected.id}` && (
                          <p className="mt-1 text-xs text-tavern-danger">{translateError.message}</p>
                        )}
                      </div>
                      <div>
                        <label className="label">扫描深度（最近 N 条消息）</label>
                        <input
                          type="number"
                          min={0}
                          className="input"
                          value={selected.scanDepth}
                          onChange={(e) =>
                            updateLorebook(selected.id, {
                              scanDepth: Number.isFinite(e.currentTarget.valueAsNumber)
                                ? Math.max(0, Math.floor(e.currentTarget.valueAsNumber))
                                : 0,
                            })
                          }
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-6">
                      {/* 修复 L3：label 包裹「启用」文本与开关（删除按钮留在 label 外） */}
                      <label className="flex items-center gap-2 cursor-pointer">
                        <span className="text-sm text-tavern-text-soft">启用</span>
                        <Toggle
                          label="启用世界书"
                          checked={selected.enabled}
                          onChange={(v) => updateLorebook(selected.id, { enabled: v })}
                        />
                      </label>
                      <button
                        className="btn-danger"
                        onClick={() => setDeleteId(selected.id)}
                        title="删除世界书"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="label">描述</label>
                    <div className="flex gap-1.5">
                      <input
                        className="input flex-1"
                        value={selected.description}
                        onChange={(e) =>
                          updateLorebook(selected.id, { description: e.target.value })
                        }
                      />
                      <button
                        className="btn-ghost p-1.5 shrink-0"
                        title="AI 翻译描述"
                        disabled={!!translatingField || !selected.description}
                        onClick={() => handleAiTranslate(selected.description, `desc-${selected.id}`, (translated) => {
                          updateLorebook(selected.id, { description: translated })
                        })}
                      >
                        {translatingField?.key === `desc-${selected.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Languages className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    {/* UEX-P2 补2：描述翻译错误就地提示（不再串到其他条目） */}
                    {translateError?.key === `desc-${selected.id}` && (
                      <p className="mt-1 text-xs text-tavern-danger">{translateError.message}</p>
                    )}
                  </div>

                  {/* 语义触发：AI 辅助折叠 + 被动状态（零配置收敛 C3/C4） */}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <details className="relative">
                      <summary className="btn-secondary text-xs inline-flex cursor-pointer select-none items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        AI 辅助
                      </summary>
                      <div className="absolute left-0 top-full z-20 mt-1 flex w-max flex-col gap-1 rounded-lg border border-tavern-border-soft bg-tavern-bg-card p-1.5 shadow-xl">
                        <button
                          className="btn-secondary w-full justify-start whitespace-nowrap rounded px-2.5 py-1.5 text-xs"
                          disabled={selected.entries.length === 0}
                          onClick={() => setKeywordLocalizationOpen(true)}
                          title="使用当前聊天模型为英文条目生成中文触发词；无需语义索引"
                        >
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          生成中文触发词
                        </button>
                        <button
                          className="btn-secondary w-full justify-start whitespace-nowrap rounded px-2.5 py-1.5 text-xs"
                          disabled={selected.entries.length === 0}
                          onClick={() => setKeywordEnrichOpen(true)}
                          title="使用当前聊天模型从条目正文提取实体、别名与跨语言关键词（阶段4 enrichment 管线）；无需语义索引"
                        >
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          AI 扩词
                        </button>
                      </div>
                    </details>
                    {indexingId === selected.id ? (
                      <span className="text-xs text-tavern-text-muted flex items-center gap-1">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        更新中…
                      </span>
                    ) : countSemanticEligible(selected) === 0 ? (
                      <span className="text-xs text-tavern-text-muted flex items-center gap-1">
                        <CircleAlert className="w-3.5 h-3.5 text-tavern-text-muted" />
                        {SEMANTIC_LABELS.keywordOnly}
                      </span>
                    ) : indexStatus[selected.id] && indexStatus[selected.id].indexed > 0 ? (
                      <span className="text-xs text-tavern-text-muted flex items-center gap-1">
                        <CircleCheck className="w-3.5 h-3.5 text-tavern-accent" />
                        智能匹配已就绪 · 已索引 {indexStatus[selected.id].indexed} 条
                      </span>
                    ) : (
                      <span className="text-xs text-tavern-text-muted flex items-center gap-1">
                        <CircleAlert className="w-3.5 h-3.5 text-tavern-text-muted" />
                        保存后自动建立匹配索引
                      </span>
                    )}
                    {indexError && (
                      <span className="text-xs text-tavern-text-muted" title={indexError}>{SEMANTIC_LABELS.unavailable}</span>
                    )}
                  </div>
                </div>

                {/* 条目列表 - S3：条目搜索与过滤 */}
                <div className="flex-1 overflow-y-auto p-4">
                  <div className="flex items-center justify-between mb-3 gap-2">
                    <h3 className="font-medium text-sm text-tavern-text shrink-0">
                      条目（{selected.entries.length}）
                    </h3>
                    <div className="flex items-center gap-2 flex-1 justify-end">
                      <div className="flex items-center gap-1.5 bg-tavern-bg rounded-lg px-2 py-1 border border-tavern-border-soft w-48">
                        <Search className="w-3.5 h-3.5 text-tavern-text-muted shrink-0" aria-hidden />
                        <input value={entrySearch} onChange={e => setEntrySearch(e.target.value)} placeholder="搜索条目..." className="flex-1 bg-transparent outline-none text-xs placeholder:text-tavern-text-muted" aria-label="搜索条目" />
                      </div>
                      <button className="btn-secondary shrink-0" onClick={handleNewEntry}>
                        <Plus className="w-4 h-4" />
                        新建条目
                      </button>
                    </div>
                  </div>
                  {(() => {
                    const q = entrySearch.trim().toLowerCase()
                    const filtered = q ? selected.entries.filter(e => e.keywords.join(' ').toLowerCase().includes(q) || e.content.toLowerCase().includes(q)) : selected.entries
                    if (filtered.length === 0 && selected.entries.length > 0) {
                      return <div className="text-center py-8 text-sm text-tavern-text-muted">无匹配条目</div>
                    }
                    if (selected.entries.length === 0) {
                      return <div className="text-center py-10 text-sm text-tavern-text-muted">暂无条目，点击「新建条目」开始添加</div>
                    }
                    return (
                    <div className="space-y-2">
                      {filtered.map((entry) => (
                        <div key={entry.id} className="card p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap gap-1 mb-1.5">
                                {entry.keywords.length === 0 ? (
                                  <span className="text-xs text-tavern-text-muted">无关键词</span>
                                ) : (
                                  entry.keywords.map((k, i) => (
                                    <span
                                      key={i}
                                      className="px-1.5 py-0.5 rounded bg-tavern-accent-soft text-tavern-accent text-xs"
                                    >
                                      {k}
                                    </span>
                                  ))
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => toggleEntryExpand(entry.id)}
                                  className="text-xs text-tavern-text-muted hover:text-tavern-text flex items-center gap-0.5"
                                  title={expandedEntries.has(entry.id) ? '收起内容' : '展开内容'}
                                >
                                  <MorphingIcon icon={expandedEntries.has(entry.id) ? ChevronUp : ChevronDown} className="w-3 h-3" />
                                </button>
                                <p className={cn(
                                  'text-xs text-tavern-text-soft',
                                  expandedEntries.has(entry.id) ? '' : 'line-clamp-2'
                                )}>
                                  {entry.content || '无内容'}
                                </p>
                                {/* 翻译内容展示 */}
                                {entry.translation && (
                                  <div className={cn(
                                    'mt-1.5 pl-2 border-l-2 border-tavern-accent',
                                    expandedEntries.has(entry.id) ? '' : 'line-clamp-2'
                                  )}>
                                    <span className="text-xs text-tavern-accent font-medium">翻译：</span>
                                    <p className="text-xs text-tavern-text-soft mt-0.5 whitespace-pre-wrap">
                                      {entry.translation}
                                    </p>
                                  </div>
                                )}
                                {/* 翻译流式预览（条目列表） */}
                                {translatingField?.key === `entry-${entry.id}` && translateResult !== null && (
                                  <div className="mt-1.5 p-2 rounded bg-tavern-bg-hover border border-tavern-border-soft text-xs text-tavern-text-soft max-h-24 overflow-y-auto">
                                    {translateResult || '...'}
                                  </div>
                                )}
                                {/* 翻译错误提示（条目列表）——UEX-P2 补2：只渲染到发起翻译的条目 */}
                                {translateError?.key === `entry-${entry.id}` && (
                                  <div className="mt-1.5 text-xs text-tavern-danger">{translateError.message}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-3 mt-1.5 text-xs text-tavern-text-muted">
                                <span className={cn(
                                  'px-1.5 py-0.5 rounded',
                                  entry.priority === 'always'
                                    ? 'bg-tavern-accent-soft text-tavern-accent'
                                    : entry.priority === 'detail'
                                      ? 'bg-tavern-bg-hover/50 text-tavern-text-muted/70'
                                      : 'bg-tavern-bg-hover text-tavern-text-soft',
                                )}>
                                  {PRIORITY_LABELS[entry.priority ?? 'conditional']}
                                </span>
                                <span>{POSITION_LABELS[entry.position]}</span>
                                <span>顺序 {entry.order}</span>
                                <span>概率 {entry.probability}%</span>
                                <span className="px-1.5 py-0.5 rounded bg-tavern-bg-hover text-tavern-text-soft">
                                  {MATCH_MODE_LABELS[entry.matchMode ?? 'both']}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <div onClick={(e) => e.stopPropagation()}>
                                <Toggle
                                  label={`启用条目：${entry.keywords?.join('、') || entry.id}`}
                                  checked={entry.enabled}
                                  onChange={(v) => {
                                    const entries = selected.entries.map((e) =>
                                      e.id === entry.id ? { ...e, enabled: v } : e
                                    )
                                    updateLorebook(selected.id, { entries })
                                  }}
                                />
                              </div>
                              <button
                                className="btn-ghost p-1.5"
                                onClick={() => handleEditEntry(entry)}
                                title="编辑"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                className={cn(
                                  'btn-ghost p-1.5',
                                  entry.translation && 'text-tavern-accent'
                                )}
                                title={entry.translation ? 'AI 翻译此条目（已有翻译）' : 'AI 翻译此条目'}
                                disabled={!!translatingField || !entry.content}
                                onClick={() => handleAiTranslate(entry.content, `entry-${entry.id}`, (translated) => {
                                  const entries = selected.entries.map((e) =>
                                    e.id === entry.id ? { ...e, translation: translated } : e
                                  )
                                  updateLorebook(selected.id, { entries })
                                })}
                              >
                                {translatingField?.key === `entry-${entry.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Languages className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                className="btn-ghost p-1.5 text-tavern-danger"
                                onClick={() => setDeleteEntryId(entry.id)}
                                title="删除"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                  })()}
                </div>

                {/* 条目编辑弹窗（交互与角色卡编辑器一致） */}
                {editingEntry && (
                  <LorebookEntryEditor
                    lorebook={selected}
                    editingEntry={editingEntry}
                    isNew={!selected.entries.some((e) => e.id === editingEntry.id)}
                    setEditingEntry={setEditingEntry}
                    translatingField={translatingField}
                    translateResult={translateResult}
                    translateError={translateError}
                    onTranslate={handleAiTranslate}
                    onSave={handleSaveEntry}
                    onCancel={() => setEditingEntry(null)}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 删除世界书确认 */}
      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="删除世界书"
        message="确定要删除这本世界书吗？所有条目都将被删除。此操作不可撤销。"
        confirmText="删除"
        danger
      />

      {/* 删除条目确认 */}
      <ConfirmDialog
        open={!!deleteEntryId}
        onClose={() => setDeleteEntryId(null)}
        onConfirm={handleDeleteEntry}
        title="删除条目"
        message="确定要删除这个条目吗？此操作不可撤销。"
        confirmText="删除"
        danger
      />

      {keywordLocalizationOpen && selected && (
        <LorebookKeywordLocalizationModal
          lorebook={selected}
          profile={activeProfile}
          model={settings.activeModel || activeProfile?.model || ''}
          onApply={handleApplyLocalizedKeywords}
          onClose={() => setKeywordLocalizationOpen(false)}
        />
      )}

      {keywordEnrichOpen && selected && (
        <LorebookKeywordLocalizationModal
          lorebook={selected}
          profile={activeProfile}
          model={settings.activeModel || activeProfile?.model || ''}
          mode="enrich"
          onApply={handleApplyLocalizedKeywords}
          onClose={() => setKeywordEnrichOpen(false)}
        />
      )}

      {formatChoice && (
        <LorebookFormatChoiceModal
          choice={formatChoice}
          onConfirm={(adapterId) => handleImport({ pendingId: formatChoice.pendingId, adapterId })}
          onCancel={() => setFormatChoice(null)}
        />
      )}

      {importResult && (
        <LorebookImportReportModal
          result={importResult}
          onClose={() => setImportResult(null)}
        />
      )}

      {healthReport && (
        <LorebookHealthReportModal report={healthReport} onLocate={handleLocateEntry} onClose={() => setHealthReport(null)} />
      )}

      {mappingWizardOpen && (
        <LorebookMappingWizardModal
          onImported={(imported) => {
            setMappingWizardOpen(false)
            setLorebooks((prev) => [...prev, imported.lorebook])
            if (imported.lorebook.runtime?.revision !== undefined) {
              revisionRef.current.set(imported.lorebook.id, imported.lorebook.runtime.revision)
            }
            setSelectedId(imported.lorebook.id)
            setEditingEntry(null)
            setImportResult(imported)
          }}
          onClose={() => setMappingWizardOpen(false)}
        />
      )}

      <Modal
        open={!!operationError}
        onClose={() => setOperationError(null)}
        title={operationError?.title}
        width="sm"
        footer={<button className="btn-primary px-4 py-2" onClick={() => setOperationError(null)}>知道了</button>}
      >
        <p className="text-sm leading-relaxed text-tavern-text-soft">{operationError?.message}</p>
      </Modal>
    </div>
  )
}
