import { useState, useMemo, useEffect, useCallback, useDeferredValue, useRef, type DragEvent } from "react"
import { useNavigate } from "react-router-dom"
import { usePersistentState } from "../lib/usePersistentState"
import {
  CHARACTER_SORT_STORAGE_KEY,
  isCharacterSortKey,
  sortCharactersForDisplay,
  type CharacterSortKey,
} from "../lib/characterOrder"
import { useCharacterStore } from "../store/useCharacterStore"
import { useToastStore } from "../store/useToastStore"
import { CharacterCard } from "../components/character/CharacterCard"
import { CharacterEditor } from "../components/character/CharacterEditor"
import { CharacterDetail } from "../components/character/CharacterDetail"
import { EmptyState } from "../components/common/EmptyState"
import { ConfirmDialog } from "../components/common/ConfirmDialog"
import { Modal } from "../components/common/Modal"
import { cn } from "../lib/utils"
import { Users, Upload, Search, AlertCircle, X, CheckCircle, Info, Grid3X3, List, Loader2, FileWarning, ArrowDownUp, Sparkles, BookOpen, Wand2 } from "lucide-react"
import type { Character } from "../../shared/types"
// UEX-P1-17：导入同名冲突策略类型
import type { CharacterImportConflictPolicy } from "../../shared/ipc-api"

type CardSize = "sm" | "md" | "lg"

function loadCardSize(): CardSize {
  try { return (localStorage.getItem("char-card-size") as CardSize) || "md" } catch { return "md" }
}

/** UEX-P1-17：读取同名冲突策略（默认另存副本；覆盖仅用户显式选择过才记住） */
function loadImportConflict(): CharacterImportConflictPolicy {
  try { return localStorage.getItem("char-import-conflict") === "overwrite" ? "overwrite" : "copy" } catch { return "copy" }
}

function isSupportedCardFile(nameOrPath: string): boolean {
  return /\.(png|json)$/i.test(nameOrPath.trim())
}

function hasDraggedFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types
  if (!types) return false
  return Array.from(types).includes("Files")
}

function resolveDroppedFilePath(file: File): string {
  try {
    const resolved = window.api.file?.getPathForFile?.(file)
    if (resolved) return resolved
  } catch {
    // 非 Electron 环境或虚拟 File 回退
  }
  const legacyPath = (file as File & { path?: string }).path
  return typeof legacyPath === "string" ? legacyPath : ""
}

export function CharactersPage() {
  const navigate = useNavigate()
  const { characters, loaded, selectCharacter, deleteCharacter, importCards, cancelImportBatch, saveCharacter, importError, importNotice, pendingAvatarId, importProgress, importingBatch, lorebookSuggestions, bindSuggestedLorebook } = useCharacterStore()
  const [editing, setEditing] = useState(false)
  const [editCharacter, setEditCharacter] = useState<Character | null>(null)
  const [search, setSearch] = useState("")
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [viewMode, setViewMode] = usePersistentState<"grid" | "list">("characters-view-mode", "grid", {
    validate: (value): value is "grid" | "list" => value === "grid" || value === "list",
  })
  const [cardSize, setCardSize] = useState<CardSize>(loadCardSize)
  const [sortKey, setSortKey] = usePersistentState<CharacterSortKey>(CHARACTER_SORT_STORAGE_KEY, "updatedAt", {
    validate: isCharacterSortKey,
  })
  const [detailCharacter, setDetailCharacter] = useState<Character | null>(null)
  const [batchResult, setBatchResult] = useState<{ total: number; successCount: number; failCount: number; skippedCount: number; canceled: boolean; fails: { name: string; error: string }[]; skippedIdentical: number; copied: number; overwritten: number; notes: string[]; needAvatarCount: number } | null>(null)
  // UEX-P1-17：同名冲突策略（默认另存副本；「覆盖原卡」仅用户显式选择）
  const [importConflict, setImportConflict] = useState<CharacterImportConflictPolicy>(loadImportConflict)
  // UEX-P2-04：「取消导入」按钮的瞬时状态（点击后变「正在取消…」并禁用，批次结束后复位）
  const [canceling, setCanceling] = useState(false)
  // 拖拽导入状态（用深度计数避免经过子元素时遮罩闪烁）
  const [dragActive, setDragActive] = useState(false)
  const dragDepthRef = useRef(0)

  const deferredSearch = useDeferredValue(search)

  const filtered = useMemo(() => {
    let result = characters
    if (deferredSearch) {
      const q = deferredSearch.toLowerCase()
      result = result.filter((c) => {
        const nameMatch = c.name.toLowerCase().includes(q)
        const safeTags: string[] = Array.isArray(c.tags) ? c.tags : typeof c.tags === 'string' ? (c.tags as unknown as string).split(/[,，、\n]+/) : []
        const tagMatch = safeTags.some((t) => t.toLowerCase().includes(q))
        const descMatch = c.description?.toLowerCase().includes(q)
        const personalityMatch = c.personality?.toLowerCase().includes(q)
        const scenarioMatch = c.scenario?.toLowerCase().includes(q)
        return nameMatch || tagMatch || descMatch || personalityMatch || scenarioMatch
      })
    }
    return sortCharactersForDisplay(result, sortKey)
  }, [characters, deferredSearch, sortKey])

  const handleCardSizeChange = (size: CardSize) => {
    setCardSize(size)
    try { localStorage.setItem("char-card-size", size) } catch { /* ignore */ }
  }

  /** UEX-P1-17：切换同名冲突策略并记住选择（内容相同的卡不受影响，始终自动跳过） */
  const handleImportConflictChange = (policy: CharacterImportConflictPolicy) => {
    setImportConflict(policy)
    try { localStorage.setItem("char-import-conflict", policy) } catch { /* ignore */ }
  }

  const handleEdit = useCallback((char: Character) => {
    setEditCharacter({ ...char })
    setEditing(true)
  }, [])

  const [, setSavingChar] = useState(false)
  const handleSave = async (char: Character) => {
    setSavingChar(true)
    try {
      await saveCharacter(char)
      // UEX-P1-14：保存成功显式反馈，不再仅靠关闭编辑器隐式确认
      useToastStore.getState().push({ variant: 'success', title: `已保存「${char.name}」`, durationMs: 2500 })
      setEditing(false)
      setEditCharacter(null)
    } catch (e) {
      useToastStore.getState().push({ variant: 'error', title: '保存失败', description: e instanceof Error ? e.message : String(e) })
    } finally {
      setSavingChar(false)
    }
  }

  const handleStartChat = useCallback((char: Character) => {
    selectCharacter(char.id)
    navigate("/chat")
  }, [selectCharacter, navigate])

  const handleDetail = useCallback((char: Character) => {
    setDetailCharacter(char)
  }, [])

  const handleDeleteById = useCallback((id: string) => {
    setDeleteId(id)
  }, [])

  const handleDelete = async () => {
    if (deleteId) {
      await deleteCharacter(deleteId)
      setDeleteId(null)
    }
  }

  useEffect(() => {
    if (pendingAvatarId) {
      const char = characters.find(c => c.id === pendingAvatarId)
      if (char) {
        handleEdit(char)
        useCharacterStore.setState({ pendingAvatarId: null })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAvatarId, characters])

  useEffect(() => {
    return () => { if (batchTimerRef.current) clearTimeout(batchTimerRef.current) }
  }, [])

  // UEX-P2-04：批次状态变化（结束/新批次开始）即复位「正在取消…」按钮态
  useEffect(() => {
    setCanceling(false)
  }, [importingBatch])

  // 窗口失焦或拖拽结束时复位拖拽遮罩，防止拖出窗口后遮罩残留
  useEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0
      setDragActive(false)
    }
    window.addEventListener("blur", resetDrag)
    window.addEventListener("dragend", resetDrag)
    return () => {
      window.removeEventListener("blur", resetDrag)
      window.removeEventListener("dragend", resetDrag)
    }
  }, [])

  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // UEX-P2-04：导入进行中禁用所有导入入口（防重入；主进程另有「已有导入任务进行中」兜底）
  const importBusy = importingBatch || importProgress !== null

  const handleCancelImport = useCallback(async () => {
    // 主进程侧幂等：重复点击/无进行中批次均安全
    setCanceling(true)
    try {
      await cancelImportBatch()
    } catch {
      // 取消请求失败时恢复按钮，允许重试
      setCanceling(false)
    }
  }, [cancelImportBatch])

  const handleImport = useCallback(async (sourcePaths?: string[]) => {
    // UEX-P1-17：冲突策略透传（默认另存副本；「覆盖原卡」仅在选项里显式选定）
    const result = await importCards(importConflict, sourcePaths)
    if (!result) return
    const total = result.total || 0
    const successCount = result.successCount || 0
    const failCount = result.failCount || 0
    const canceled = !!result.canceled
    // 单张完成（成功/跳过相同/失败）或单张未落盘取消已由 store 给出更精准的提示/弹窗，不再叠一层「批量导入完成」条
    const showBatchBanner = total > 1 || (canceled && (total > 1 || successCount > 0 || failCount > 0))
    if (!showBatchBanner) {
      setBatchResult(null)
      return
    }
    const fails = (result.results || [])
      .filter(r => !r.success)
      .map(r => ({ name: r.name, error: r.error || "未知错误" }))
    // UEX-P1-17：查重/冲突明细（「已存在相同角色：X」/「已另存副本：…」/「已覆盖同名角色：…」）
    const notes = (result.results || [])
      .filter(r => r.outcome && r.outcome !== "imported" && r.note)
      .map(r => r.note as string)
    const skippedIdentical = result.skippedIdentical ?? 0
    const needAvatarCount = (result.results || []).filter(r => r.success && r.needAvatar).length
    setBatchResult({
      total,
      successCount,
      failCount,
      skippedCount: result.skippedCount ?? Math.max(0, total - successCount - failCount - skippedIdentical),
      canceled,
      fails,
      skippedIdentical,
      copied: result.copied ?? 0,
      overwritten: result.overwritten ?? 0,
      notes,
      needAvatarCount,
    })
    if (batchTimerRef.current) clearTimeout(batchTimerRef.current)
    // M4：有失败时结果条保持可见，便于阅读原因；UEX-P2-04：取消汇总同样不自动消失
    if (!canceled && fails.length === 0) {
      batchTimerRef.current = setTimeout(() => setBatchResult(null), 8000)
    }
  }, [importCards, importConflict])

  const handleDragEnter = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }, [])

  const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = importBusy ? "none" : "copy"
  }, [importBusy])

  const handleDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }, [])

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = 0
    setDragActive(false)
    if (importBusy) {
      useToastStore.getState().push({ variant: "info", title: "已有导入任务进行中，请稍候", durationMs: 2500 })
      return
    }
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length === 0) return

    const validPaths: string[] = []
    let unsupportedCount = 0
    let missingPathCount = 0

    for (const file of files) {
      const resolvedPath = resolveDroppedFilePath(file)
      const checkName = resolvedPath || file.name
      if (!isSupportedCardFile(checkName)) {
        unsupportedCount += 1
        continue
      }
      if (!resolvedPath) {
        missingPathCount += 1
        continue
      }
      validPaths.push(resolvedPath)
    }

    const uniquePaths = Array.from(new Set(validPaths))
    if (uniquePaths.length === 0) {
      if (missingPathCount > 0) {
        useToastStore.getState().push({ variant: "error", title: "无法读取拖拽文件路径，请点击「导入角色卡」选择文件" })
      } else if (unsupportedCount > 0) {
        useToastStore.getState().push({ variant: "error", title: "仅支持导入 PNG 或 JSON 格式的角色卡文件" })
      }
      return
    }

    if (unsupportedCount > 0) {
      useToastStore.getState().push({ variant: "info", title: `已忽略 ${unsupportedCount} 个非 PNG / JSON 文件`, durationMs: 3000 })
    }
    void handleImport(uniquePaths)
  }, [importBusy, handleImport])

  // 网格布局类：小/中/大卡片使用不同断点列数（VirtuosoGrid 已弃用——
  // 其对不等高卡片会滚动错位闪烁；直接渲染全部卡片，数量不大时更稳）
  const gridClass = viewMode === "list" ? "" : {
    sm: "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-2",
    md: "grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3",
    lg: "grid-cols-1 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 gap-4",
  }[cardSize]

  const progressPercent = importProgress && importProgress.total > 0
    ? Math.min(100, Math.round((importProgress.current / importProgress.total) * 100))
    : 0

  return (
    <div
      className="relative flex-1 flex flex-col overflow-hidden"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragActive && (
        <div
          className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-tavern-accent bg-tavern-bg/90 backdrop-blur-sm animate-fade-in"
          data-testid="character-drop-overlay"
        >
          <div className="w-14 h-14 rounded-2xl bg-tavern-accent-soft text-tavern-accent flex items-center justify-center">
            <Upload className="w-7 h-7" />
          </div>
          <div className="text-base font-semibold text-tavern-text">松开即可导入角色卡</div>
          <div className="text-xs text-tavern-text-muted">
            支持 PNG / JSON 格式，可一次拖入多个文件 · 同名冲突：{importConflict === "overwrite" ? "覆盖原卡" : "另存副本"}
          </div>
        </div>
      )}

      {importError && (
        <div className="flex items-start gap-2 px-4 py-2 bg-[color-mix(in_srgb,var(--tavern-danger)_10%,transparent)] border-b border-[color-mix(in_srgb,var(--tavern-danger)_30%,transparent)] text-tavern-danger text-sm animate-fade-in">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="flex-1 whitespace-pre-line">{importError}</span>
          <button onClick={() => useCharacterStore.setState({ importError: null })} aria-label="关闭导入错误" className="p-1 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {importNotice && (
        <div className="flex items-center gap-2 px-4 py-2 bg-[color-mix(in_srgb,var(--tavern-success)_10%,transparent)] border-b border-[color-mix(in_srgb,var(--tavern-success)_30%,transparent)] text-tavern-success text-sm animate-fade-in">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="flex-1">{importNotice}</span>
          <button onClick={() => useCharacterStore.setState({ importNotice: null })} aria-label="关闭导入提示" className="p-1 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {batchResult && (
        <div className={cn(
          "flex items-center gap-2 px-4 py-2 border-b text-sm animate-fade-in",
          batchResult.canceled || batchResult.failCount > 0
            ? "bg-[color-mix(in_srgb,var(--tavern-warning)_10%,transparent)] border-[color-mix(in_srgb,var(--tavern-warning)_30%,transparent)] text-tavern-warning"
            : "bg-[color-mix(in_srgb,var(--tavern-success)_10%,transparent)] border-[color-mix(in_srgb,var(--tavern-success)_30%,transparent)] text-tavern-success"
        )}>
          {batchResult.canceled || batchResult.failCount > 0 ? (
            <Info className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="flex-1">
            {batchResult.canceled ? (
              // UEX-P2-04：取消汇总（对齐 M4 失败明细风格，不自动消失）
              <>批量导入已取消：成功 <strong>{batchResult.successCount}</strong> 个
                ，失败 <strong>{batchResult.failCount}</strong> 个
                ，未处理 <strong>{batchResult.skippedCount}</strong> 个
              </>
            ) : (
              <>批量导入完成：成功 <strong>{batchResult.successCount}</strong> 个
                {batchResult.failCount > 0 && (
                  <>，失败 <strong>{batchResult.failCount}</strong> 个</>
                )}
              </>
            )}
            {/* UEX-P1-17：查重/冲突结果明细——「跳过 N 个相同 / 副本 M 个 / 覆盖 K 个」 */}
            {(batchResult.skippedIdentical > 0 || batchResult.copied > 0 || batchResult.overwritten > 0) && (
              <span className="ml-1 text-tavern-text-muted">
                （{[
                  batchResult.skippedIdentical > 0 ? `跳过 ${batchResult.skippedIdentical} 个相同` : null,
                  batchResult.copied > 0 ? `副本 ${batchResult.copied} 个` : null,
                  batchResult.overwritten > 0 ? `覆盖 ${batchResult.overwritten} 个` : null,
                ].filter(Boolean).join(" / ")}）
              </span>
            )}
            {/* M4 失败明细 + UEX-P1-17 查重/冲突明细（「已存在相同角色：X」等） */}
            {(batchResult.fails.length > 0 || batchResult.notes.length > 0) && (
              <span className="ml-1 text-tavern-text-muted">
                （{[...batchResult.fails.map(f => `${f.name}：${f.error}`), ...batchResult.notes].join("；")}）
              </span>
            )}
            {batchResult.needAvatarCount > 0 && (
              <span className="ml-1 text-tavern-text-muted">
                （其中 {batchResult.needAvatarCount} 个暂无封面，可在卡片编辑中补充）
              </span>
            )}
          </span>
          <button onClick={() => setBatchResult(null)} aria-label="关闭批量导入结果" className="p-1 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {importProgress && (
        <div className="px-4 py-3 border-b border-tavern-border-soft bg-tavern-bg-soft animate-fade-in">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-sm">
              {importProgress.status === "processing" ? (
                <Loader2 className="w-4 h-4 animate-spin text-tavern-accent" />
              ) : importProgress.status === "error" ? (
                <FileWarning className="w-4 h-4 text-tavern-danger" />
              ) : (
                <CheckCircle className="w-4 h-4 text-tavern-success" />
              )}
              <span className="text-tavern-text-soft">
                {importProgress.total === 1 ? (
                  "正在导入角色卡…"
                ) : (
                  <>导入中 <strong>{importProgress.current}</strong> / {importProgress.total}</>
                )}
              </span>
            </div>
            <span className={cn(
              "text-xs truncate ml-4 max-w-[50%]",
              importProgress.status === "error" ? "text-tavern-danger" : "text-tavern-text-muted"
            )}>
              {importProgress.fileName}
            </span>
            {/* UEX-P2-04：批量导入进行中可取消；点击后变「正在取消…」并禁用（主进程侧幂等） */}
            {importingBatch && (
              <button
                onClick={handleCancelImport}
                disabled={canceling}
                className="btn-secondary text-xs px-2.5 py-1 ml-2 shrink-0 text-tavern-danger border-tavern-danger/40 hover:bg-tavern-danger/10 disabled:opacity-50 disabled:cursor-not-allowed"
                title="取消本次导入，已导入的角色会保留"
              >
                {canceling ? "正在取消…" : "取消导入"}
              </button>
            )}
          </div>
          <div className="w-full h-2 rounded-full bg-tavern-bg-hover overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300 ease-out"
              style={{
                width: `${progressPercent}%`,
                /* 修复 M5：进度条跟随主题 accent / 语义 danger，不再写死琥珀金 */
                background: importProgress.status === "error"
                  ? "linear-gradient(90deg, var(--tavern-danger), color-mix(in srgb, var(--tavern-danger) 70%, white))"
                  : "linear-gradient(90deg, var(--color-accent), color-mix(in srgb, var(--color-accent) 70%, white))",
              }}
            />
          </div>
          <div className="text-xs text-tavern-text-muted text-right mt-0.5">
            {progressPercent}%
          </div>
        </div>
      )}

      {/* 顶栏操作区：PNG 与 JSON（含单张与多选批量）合为一个「导入角色卡」入口，900×600 最小窗口下保持完整文字不换行 */}
      <header className="flex items-center justify-between gap-3 px-4 h-14 border-b border-tavern-border-soft bg-tavern-bg-soft shrink-0">
        <h1 className="shrink-0 whitespace-nowrap font-display text-lg font-bold">角色管理</h1>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => navigate('/character-create')} className="btn-primary whitespace-nowrap" title="引导式制作角色卡（AI 辅助）">
            <Wand2 className="w-4 h-4" />
            制作角色卡
          </button>
          {/* UEX-P1-17：同名冲突策略（内容相同的卡始终自动跳过，不受此选项影响；覆盖仅显式选择） */}
          <select
            value={importConflict}
            onChange={(e) => handleImportConflictChange(e.target.value as CharacterImportConflictPolicy)}
            disabled={importBusy}
            className="h-[38px] shrink-0 rounded-lg border border-tavern-border bg-tavern-bg-card px-3 text-xs font-medium text-tavern-text-soft outline-none transition-colors hover:bg-tavern-bg-hover focus:border-tavern-accent disabled:opacity-50 disabled:cursor-not-allowed"
            title="导入时遇到同名但内容不同的角色卡如何处理（内容相同的卡始终自动跳过）"
            aria-label="同名冲突时"
          >
            <option value="copy">同名冲突：另存副本</option>
            <option value="overwrite">同名冲突：覆盖原卡</option>
          </select>
          {/* 统一导入入口：支持 PNG / JSON，单选或多选批量，并支持拖拽文件到页面 */}
          <button
            onClick={() => void handleImport()}
            disabled={importBusy}
            className="btn-secondary whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            title="导入 PNG / JSON 角色卡（支持多选，也可直接拖入文件）"
          >
            <Upload className="w-4 h-4" />
            <span>导入角色卡</span>
          </button>
        </div>
      </header>

      {characters.length > 0 && (
        <div className="px-4 py-3 border-b border-tavern-border-soft flex items-center gap-3 flex-wrap">
          <div className="relative max-w-xs flex-1 min-w-[160px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-tavern-text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索角色或标签..."
              className="input pl-9"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <ArrowDownUp className="w-3.5 h-3.5 text-tavern-text-muted" />
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as CharacterSortKey)}
              aria-label="排序方式"
              className="h-[38px] rounded-lg border border-tavern-border bg-tavern-bg-soft px-3 text-xs font-medium text-tavern-text-soft outline-none transition-colors hover:bg-tavern-bg-hover focus:border-tavern-accent"
            >
              <option value="updatedAt">最近更新</option>
              <option value="createdAt">创建时间</option>
              <option value="name">名称</option>
            </select>
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-0.5 bg-tavern-bg-hover rounded-lg p-0.5">
            {(["sm", "md", "lg"] as CardSize[]).map((size) => (
              <button
                key={size}
                onClick={() => handleCardSizeChange(size)}
                aria-pressed={cardSize === size}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  cardSize === size ? "bg-tavern-bg-card shadow-sm text-tavern-accent" : "text-tavern-text-muted hover:text-tavern-text"
                )}
                title={size === "sm" ? "小卡片" : size === "md" ? "中卡片" : "大卡片"}
              >
                {size === "sm" ? "小" : size === "md" ? "中" : "大"}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5 bg-tavern-bg-hover rounded-lg p-0.5">
            <button
              onClick={() => setViewMode("grid")}
              className={cn("p-1.5 rounded-md transition-colors", viewMode === "grid" ? "bg-tavern-bg-card shadow-sm text-tavern-accent" : "text-tavern-text-muted hover:text-tavern-text")}
              title="网格视图"
              aria-label="网格视图"
              aria-pressed={viewMode === "grid"}
            >
              <Grid3X3 className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode("list")}
              className={cn("p-1.5 rounded-md transition-colors", viewMode === "list" ? "bg-tavern-bg-card shadow-sm text-tavern-accent" : "text-tavern-text-muted hover:text-tavern-text")}
              title="列表视图"
              aria-label="列表视图"
              aria-pressed={viewMode === "list"}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {!loaded ? (
          // UEX-P2-05：数据未加载完成显示加载态，避免冷启动闪现「还没有角色」空态
          <div className="h-full flex flex-col items-center justify-center gap-3 text-tavern-text-muted" role="status">
            <Loader2 className="w-6 h-6 animate-spin text-tavern-accent" />
            <span className="text-sm">正在加载角色…</span>
          </div>
        ) : characters.length === 0 ? (
          <EmptyState
            className="h-full"
            icon={<Users className="w-8 h-8" />}
            title="还没有角色"
            description="制作你的第一张角色卡，或导入 / 拖入 PNG、JSON 角色卡（支持多选）"
            action={
              <div className="flex gap-2">
                <button className="btn-primary" onClick={() => navigate('/character-create')}>
                  <Wand2 className="w-4 h-4" />
                  制作角色卡
                </button>
                <button
                  className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={importBusy}
                  onClick={() => void handleImport()}
                  title="导入 PNG / JSON 角色卡（支持多选，也可直接拖入文件）"
                >
                  <Upload className="w-4 h-4" />
                  导入角色卡
                </button>
              </div>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            className="h-full"
            icon={<Search className="w-8 h-8" />}
            title="未找到匹配的角色"
            description={`没有包含 "${search}" 的角色`}
            action={
              // UEX-P2-06：搜索无结果提供一键清空
              <button className="btn-secondary" onClick={() => setSearch("")}>
                清空搜索
              </button>
            }
          />
        ) : viewMode === "list" ? (
          <div className="flex flex-col gap-3 max-w-3xl mx-auto pb-4">
            {filtered.map((char) => (
              <CharacterCard
                key={char.id}
                character={char}
                viewMode="list"
                cardSize={cardSize}
                onDetail={handleDetail}
                onEdit={handleEdit}
                onDelete={handleDeleteById}
                onChat={handleStartChat}
              />
            ))}
          </div>
        ) : (
          <div className={cn("grid pb-4", gridClass)}>
            {filtered.map((char) => (
              <CharacterCard
                key={char.id}
                character={char}
                cardSize={cardSize}
                onDetail={handleDetail}
                onEdit={handleEdit}
                onDelete={handleDeleteById}
                onChat={handleStartChat}
              />
            ))}
          </div>
        )}
      </div>

      {editing && editCharacter && (
        <CharacterEditor
          character={editCharacter}
          onSave={handleSave}
          onClose={() => { setEditing(false); setEditCharacter(null) }}
        />
      )}

      {detailCharacter && (
        <CharacterDetail
          character={detailCharacter}
          onClose={() => setDetailCharacter(null)}
          onEdit={() => {
            setDetailCharacter(null)
            handleEdit(detailCharacter)
          }}
          onChat={() => handleStartChat(detailCharacter)}
        />
      )}

      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="删除角色"
        message="确定要删除这个角色吗？将删除角色设定与封面；该角色下的会话记录会保留。此操作不可撤销。"
        confirmText="删除"
        danger
      />

      {/* 导入后世界书推荐（显式确认绑定，替代旧的静默自动绑定） */}
      <Modal
        open={!!lorebookSuggestions && lorebookSuggestions.length > 0}
        onClose={() => bindSuggestedLorebook(null)}
        title="检测到相关世界书"
        width="md"
      >
        <div className="space-y-3">
          <p className="text-sm text-tavern-text-muted">
            刚导入的角色可能与以下世界书相关，是否绑定？绑定后切换到该角色时会自动加载对应世界书。
          </p>
          {lorebookSuggestions?.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-3 p-3 rounded-lg bg-tavern-bg-soft border border-tavern-border"
            >
              <BookOpen className="w-5 h-5 text-tavern-accent shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium truncate">{s.name}</span>
                  <span className="text-[0.6875rem] px-1.5 py-0.5 rounded bg-tavern-accent-soft text-tavern-accent shrink-0">
                    匹配度 {s.score}
                  </span>
                </div>
                <p className="text-xs text-tavern-text-muted truncate mt-0.5">
                  {s.description || `${s.entryCount} 个条目`}
                </p>
              </div>
              <button
                className="btn-secondary text-xs shrink-0"
                onClick={() => bindSuggestedLorebook(s.id)}
              >
                绑定
              </button>
            </div>
          ))}
          <div className="flex justify-end pt-1">
            <button className="btn-secondary" onClick={() => bindSuggestedLorebook(null)}>
              暂不绑定
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
