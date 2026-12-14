import { useState, useEffect, useMemo, useRef } from 'react'
import { X, Sliders, BookOpen, Cpu, Gauge, Hash, Sparkles, Search, ChevronDown, Lock, RefreshCw, Info, Plug, Loader2, CheckCircle2, XCircle, MessageSquare, ArrowDownToLine, Eye, Image as ImageIcon, Images, Download, Trash2, Users, Layers, GitBranch } from 'lucide-react'
import type { Preset, Lorebook, GroupChat, ResponseLengthMode } from '../../../shared/types'
import { isModularPreset } from '../../../shared/chat-core/promptComposer'
import { useChatStore } from '../../store/useChatStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { useCharacterStore } from '../../store/useCharacterStore'
import { getEffectiveLorebookIds } from '../../../shared/chat-core/lorebook'
import { lorebookCache } from '../../features/lorebook/lorebookCache'
import { cn } from '../../lib/utils'
import { useOverlayRegistration } from '../../lib/overlayRegistry'
import { logError } from '../../lib/logger'
import { RESPONSE_LENGTH_LABELS, resolveResponsePolicy } from '../../../shared/responsePolicy'
import {
  enabledProfileOverride,
  formatRequestBudgetRisk,
} from '../../../shared/modelOutputProfile'
import { resolveGenerationTaskBudget } from '../../../shared/generationTaskBudget'

interface QuickSettingsPanelProps {
  open: boolean
  onClose: () => void
  messages: Array<{ images?: string[] }>
  onShowContextViewer: () => void
  onShowBgPanel: () => void
  onExport: () => void
  onClearConfirm: () => void
  /** 打开剧情分支树（单聊可用） */
  onOpenBranchTree?: () => void
  /** 传入时切换为群聊模式，复用单聊快捷设置并写回群聊级预设/世界书/节奏。 */
  group?: GroupChat
  onSaveGroup?: (group: GroupChat) => void | Promise<void>
  /** 会话级“下一步方向”开关（单聊/群聊由页面注入当前值与 setter）。 */
  dialogueDirectionsEnabled?: boolean
  onSetDialogueDirections?: (enabled: boolean) => void | Promise<void>
  /** 预设在快捷面板中修改条目开关后回调（供群聊页刷新本地预设缓存） */
  onPresetUpdated?: (preset: Preset) => void
}

const QUICK_BUTTON_ICON_CLASS = 'w-4 h-4 shrink-0'

export function QuickSettingsPanel({
  open,
  onClose,
  messages,
  onShowContextViewer,
  onShowBgPanel,
  onExport,
  onClearConfirm,
  onOpenBranchTree,
  group,
  onSaveGroup,
  dialogueDirectionsEnabled,
  onSetDialogueDirections,
  onPresetUpdated,
}: QuickSettingsPanelProps) {
  // 修复 M13：显式登记弹层
  useOverlayRegistration(open)
  // P-6 修复：字段级选择器订阅
  const chatActivePresetId = useChatStore((s) => s.activePresetId)
  const chatActiveLorebookIds = useChatStore((s) => s.activeLorebookIds)
  const setActivePreset = useChatStore((s) => s.setActivePreset)
  const setActiveLorebooks = useChatStore((s) => s.setActiveLorebooks)
  const saveLorebookBinding = useChatStore((s) => s.saveLorebookBinding)
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const currentCharacter = useCharacterStore(s => s.currentCharacter)
  const characters = useCharacterStore(s => s.characters)
  const currentCharId = currentCharacter?.id
  const isGroup = !!group
  const activePresetId = group ? group.presetId : chatActivePresetId
  const [presets, setPresets] = useState<Preset[]>([])
  const [lorebooks, setLorebooks] = useState<Lorebook[]>([])
  const [lorebookExpanded, setLorebookExpanded] = useState(false)
  const [lorebookSearch, setLorebookSearch] = useState('')
  const [presetEntriesExpanded, setPresetEntriesExpanded] = useState(false)
  // 模型列表
  const [modelList, setModelList] = useState<string[]>([])
  const [modelListLoading, setModelListLoading] = useState(false)
  const [modelListError, setModelListError] = useState(false)
  const [modelExpanded, setModelExpanded] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  // 连接测试
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  // 桌面键盘惯例：Esc 关闭面板；打开时把焦点移入面板，关闭后由触发按钮自然收回。
  // onClose 用 ref 持有：父级传内联箭头函数，若进 deps 会在每次父渲染时重跑 effect 并把焦点抢回面板。
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const activePreset = presets.find((p) => p.id === activePresetId)
  const quickToggleEntries = useMemo(() => {
    if (!isModularPreset(activePreset)) return []
    const statics = activePreset.promptEntries.filter((e) => !e.marker)
    const starred = statics.filter((e) => e.quickToggle)
    return starred.length > 0 ? starred : statics.slice(0, 10)
  }, [activePreset])

  const handleTogglePresetEntry = async (entryId: string) => {
    if (!activePreset || !isModularPreset(activePreset)) return
    const nextEntries = activePreset.promptEntries.map((e) =>
      e.id === entryId ? { ...e, enabled: !e.enabled } : e,
    )
    const nextPreset: Preset = { ...activePreset, promptEntries: nextEntries }
    try {
      const saved = await window.api.preset.save(nextPreset)
      setPresets((prev) => {
        const exists = prev.some((p) => p.id === saved.id)
        return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [...prev, saved]
      })
      if (saved.id !== activePreset.id) {
        changeActivePreset(saved.id)
      }
      onPresetUpdated?.(saved)
    } catch (e) {
      logError('QuickSettings:togglePresetEntry', e)
    }
  }
  const outputBudgetPreview = useMemo(() => {
    const profile = settings.connectionProfiles.find((item) => item.id === settings.activeProfileId)
    const model = settings.activeModel || profile?.model || 'gpt-4o-mini'
    const responsePolicy = resolveResponsePolicy({
      presetHint: activePreset?.responseLengthHint,
      defaultMode: settings.defaultResponseLength,
    })
    const budget = resolveGenerationTaskBudget({
      task: 'main',
      model,
      expectedBodyChars: responsePolicy.hardMaxChars,
      userHardCap: activePreset?.maxTokens,
      profileOverride: enabledProfileOverride(profile?.capabilityOverride),
    })
    return {
      requestMaxTokens: budget.requestMaxTokens,
      riskMessage: formatRequestBudgetRisk(budget),
    }
  }, [activePreset, settings.activeModel, settings.activeProfileId, settings.connectionProfiles, settings.defaultResponseLength])
  const generatedImages = useMemo(
    () => messages.flatMap((message) => message.images ?? []).slice(-12).reverse(),
    [messages],
  )
  // 计算角色绑定的世界书 ID 列表
  const boundLorebookIds = useMemo(() => {
    if (group) {
      return [...new Set(group.memberIds.flatMap((memberId) => {
        const member = characters.find((character) => character.id === memberId)
        return getEffectiveLorebookIds(member)
      }))]
    }
    return getEffectiveLorebookIds(currentCharacter)
  }, [characters, currentCharacter, group])

  const activeLorebookIds = useMemo(
    () => group
      ? [...new Set([...boundLorebookIds, ...group.lorebookIds])]
      : chatActiveLorebookIds,
    [boundLorebookIds, chatActiveLorebookIds, group],
  )

  // 区分绑定和手动选择的世界书
  const manualLorebookIds = useMemo(
    () => group
      ? group.lorebookIds.filter(id => !boundLorebookIds.includes(id))
      : activeLorebookIds.filter(id => !boundLorebookIds.includes(id)),
    [activeLorebookIds, boundLorebookIds, group],
  )

  const changeActivePreset = (presetId: string | null) => {
    if (group && onSaveGroup) {
      void onSaveGroup({ ...group, presetId })
      return
    }
    setActivePreset(presetId, currentCharId)
  }

  const changeActiveLorebooks = (ids: string[]) => {
    if (group && onSaveGroup) {
      const memberBound = new Set(boundLorebookIds)
      void onSaveGroup({ ...group, lorebookIds: [...new Set(ids.filter((id) => !memberBound.has(id)))] })
      return
    }
    setActiveLorebooks(ids, currentCharId)
  }

  // 组件挂载时预加载世界书（确保绑定芯片始终有名称）
  useEffect(() => {
    window.api.lorebook.list().then((lbs) => {
      setLorebooks(lbs)
      for (const lb of lbs) { lorebookCache.set(lb.id, lb) }
    }).catch((e) => logError('QuickSettings:loadModels', e))
  }, [])

  // 面板打开时刷新预设和世界书（获取最新数据）
  useEffect(() => {
    if (!open) return
    window.api.preset.list().then(setPresets)
    window.api.lorebook.list().then((lbs) => {
      setLorebooks(lbs)
      for (const lb of lbs) { lorebookCache.set(lb.id, lb) }
      // 移除已禁用的世界书从激活列表
      const disabledIds = lbs.filter(lb => !lb.enabled).map(lb => lb.id)
      if (disabledIds.some(id => activeLorebookIds.includes(id))) {
        changeActiveLorebooks(activeLorebookIds.filter(id => !disabledIds.includes(id)))
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 面板打开时获取模型列表
  useEffect(() => {
    if (!open) return
    const p = useSettingsStore.getState().getActiveProfile()
    if (!p) {
      setModelListError(true)
      setModelList([])
      return
    }
    setModelListLoading(true)
    setModelListError(false)
    window.api.ai.listModels(p.provider, p.baseUrl, p.apiKey, p.proxyUrl)
      .then((res) => {
        if (res.success && res.models && res.models.length > 0) {
          setModelList(res.models)
          setModelListError(false)
        } else {
          setModelListError(true)
          setModelList([])
        }
      })
      .catch(() => {
        setModelListError(true)
        setModelList([])
      })
      .finally(() => setModelListLoading(false))
  }, [open])

  // 从 API 获取模型列表的手动刷新
  const refreshModels = () => {
    const p = useSettingsStore.getState().getActiveProfile()
    if (!p) return
    setModelListLoading(true)
    setModelListError(false)
    window.api.ai.listModels(p.provider, p.baseUrl, p.apiKey, p.proxyUrl)
      .then((res) => {
        if (res.success && res.models && res.models.length > 0) {
          setModelList(res.models)
        } else {
          setModelListError(true)
        }
      })
      .catch(() => setModelListError(true))
      .finally(() => setModelListLoading(false))
  }

  /** 测试当前 API 连接 */
  const handleTestConnection = async () => {
    const p = useSettingsStore.getState().getActiveProfile()
    if (!p) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.ai.testConnection({
        type: p.provider,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model || settings.activeModel || 'gpt-4o-mini',
        ...(p.proxyUrl !== undefined ? { proxyUrl: p.proxyUrl } : {}),
      })
      setTestResult({
        success: res.success,
        message: res.success
          ? (res.models && res.models.length > 0 ? `连接成功，${res.models.length} 个模型可用` : '连接成功')
          : (res.error ?? '连接失败'),
      })
    } catch (e) {
      setTestResult({ success: false, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setTesting(false)
    }
  }

  const profile = useSettingsStore.getState().getActiveProfile()
  const openConversationTool = (action: () => void) => {
    onClose()
    action()
  }

  return (
    <>
      {/* 遮罩 */}
      {open && <div className="fixed inset-0 z-30" aria-hidden="true" onClick={onClose} />}

      {/* 面板：使用 inset-y-0 贴合主容器高度（避免 .route-enter transform 容器下 height:100vh 叠加 30px 标题栏导致底部被裁切无法滚到底） */}
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={isGroup ? '群聊快捷设置' : '快捷设置'}
        className={cn(
        'quick-settings-panel fixed right-0 inset-y-0 w-[360px] max-w-full bg-tavern-bg-card border-l border-tavern-border z-40 transition-transform duration-300 flex flex-col overflow-hidden focus:outline-none',
        open ? 'translate-x-0' : 'translate-x-full'
      )}>
        {/* 头部 */}
        <div className="shrink-0 flex items-center justify-between px-5 h-14 border-b border-tavern-border-soft bg-tavern-bg-card z-10">
          <h3 className="font-display font-bold flex items-center gap-2 text-[15px]">
            <Sliders className="w-4 h-4 text-tavern-accent" />
            {isGroup ? '群聊快捷设置' : '快捷设置'}
          </h3>
          <QuickIconButton label="关闭快捷设置" onClick={onClose}>
            <X className={QUICK_BUTTON_ICON_CLASS} />
          </QuickIconButton>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 pb-10 space-y-6">

          {/* ===== 模型 ===== */}
          <Section icon={Cpu} title="模型">
            {/* API 模型下拉框 */}
            {!modelListError && modelList.length > 0 ? (
              <div className="space-y-1.5">
                {/* 已选中 + 展开按钮 */}
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setModelExpanded(!modelExpanded)}
                    aria-expanded={modelExpanded}
                    className="flex items-center gap-1.5 flex-1 min-w-0 px-2 py-1.5 rounded-md text-[0.8125rem] bg-tavern-bg-soft border border-tavern-border-soft hover:border-tavern-border transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                  >
                    <span className="truncate flex-1">{settings.activeModel || '选择模型'}</span>
                    <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 text-tavern-text-muted transition-transform', modelExpanded && 'rotate-180')} />
                  </button>
                  <QuickIconButton
                    onClick={refreshModels}
                    disabled={modelListLoading}
                    label="刷新模型列表"
                  >
                    <RefreshCw className={cn(QUICK_BUTTON_ICON_CLASS, modelListLoading && 'animate-spin')} />
                  </QuickIconButton>
                  <QuickIconButton
                    onClick={handleTestConnection}
                    disabled={testing || !profile}
                    label="测试连接"
                  >
                    {testing ? <Loader2 className={cn(QUICK_BUTTON_ICON_CLASS, 'animate-spin')} /> : <Plug className={QUICK_BUTTON_ICON_CLASS} />}
                  </QuickIconButton>
                </div>
                {/* 展开的搜索+列表 */}
                {modelExpanded && (
                  <div className="space-y-1 animate-fade-in">
                    {modelList.length > 8 && (
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-tavern-bg-soft border border-tavern-border-soft">
                        <Search className="w-3.5 h-3.5 text-tavern-text-muted shrink-0" />
                        <input
                          className="bg-transparent text-[0.8125rem] flex-1 outline-none placeholder:text-tavern-text-muted"
                          placeholder="搜索模型..."
                          aria-label="搜索模型"
                          value={modelSearch}
                          onChange={e => setModelSearch(e.target.value)}
                        />
                        {modelSearch && (
                          <QuickIconButton compact label="清除模型搜索" onClick={() => setModelSearch('')}>
                            <X className="w-3.5 h-3.5" />
                          </QuickIconButton>
                        )}
                      </div>
                    )}
                    <div className="max-h-40 overflow-y-auto -mx-0.5 px-0.5 space-y-0.5" role="listbox" aria-label="模型列表">
                      {modelList
                        .filter(m => !modelSearch || m.toLowerCase().includes(modelSearch.toLowerCase()))
                        .map((m) => {
                          const isActive = (settings.activeModel || profile?.model) === m
                          return (
                            <button
                              key={m}
                              role="option"
                              aria-selected={isActive}
                              onClick={() => {
                                updateSettings({ activeModel: m })
                                setModelExpanded(false)
                                setModelSearch('')
                              }}
                              className={cn(
                                'w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[0.8125rem] transition-colors truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]',
                                isActive
                                  ? 'bg-tavern-accent-soft text-tavern-accent-hover dark:text-tavern-accent'
                                  : 'hover:bg-tavern-bg-hover text-tavern-text-soft'
                              )}
                            >
                              <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', isActive ? 'bg-tavern-accent' : 'bg-tavern-border')} />
                              <span className="truncate">{m}</span>
                              {isActive && <span className="ml-auto text-[0.8125rem] text-tavern-accent-hover dark:text-tavern-accent shrink-0">当前</span>}
                            </button>
                          )
                        })}
                    </div>
                  </div>
                )}
              </div>
            ) : modelListLoading ? (
              <div className="flex items-center gap-2 py-1.5 text-[0.8125rem] text-tavern-text-muted">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                获取模型列表...
              </div>
            ) : (
              /* 兜底：无可用模型列表时显示文本输入 */
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  className="input text-[0.8125rem] flex-1 min-w-0"
                  aria-label="模型名称"
                  value={settings.activeModel}
                  onChange={(e) => updateSettings({ activeModel: e.target.value })}
                  placeholder="输入模型名称"
                />
                <QuickIconButton
                  onClick={handleTestConnection}
                  disabled={testing || !profile}
                  label="测试连接"
                >
                  {testing ? <Loader2 className={cn(QUICK_BUTTON_ICON_CLASS, 'animate-spin')} /> : <Plug className={QUICK_BUTTON_ICON_CLASS} />}
                </QuickIconButton>
              </div>
            )}
            {testResult && (
              <p className={cn('text-[0.8125rem] mt-1.5 flex items-start gap-1', testResult.success ? 'text-tavern-success' : 'text-tavern-danger')}>
                {testResult.success ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" /> : <XCircle className="w-3.5 h-3.5 shrink-0 mt-px" />}
                <span className="break-all">{testResult.message}</span>
              </p>
            )}
          </Section>

          {/* ===== 预设 ===== */}
          <Section icon={Sparkles} title="预设">
            <select
              aria-label={isGroup ? '群聊预设' : '对话预设'}
              className="input text-[0.8125rem]"
              value={activePresetId ?? ''}
              onChange={(e) => changeActivePreset(e.target.value || null)}
            >
              <option value="">默认</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            {activePreset && (
              <div className="mt-2 grid grid-cols-3 gap-1.5 text-[0.8125rem] text-tavern-text-muted">
                <ParamChip label="温度" value={activePreset.temperature} />
                <ParamChip label="Top P" value={activePreset.topP} />
                <ParamChip
                  label="预设篇幅"
                  value={activePreset.responseLengthHint && activePreset.responseLengthHint !== 'auto'
                    ? RESPONSE_LENGTH_LABELS[activePreset.responseLengthHint]
                    : '跟随默认'}
                />
              </div>
            )}
            {activePreset && quickToggleEntries.length > 0 && (
              <div className="mt-2.5 rounded-lg border border-tavern-border-soft bg-tavern-bg-soft/60">
                <button
                  type="button"
                  onClick={() => setPresetEntriesExpanded((v) => !v)}
                  className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-[0.8125rem] text-tavern-text-soft hover:text-tavern-accent-hover dark:hover:text-tavern-accent transition-colors"
                  aria-expanded={presetEntriesExpanded}
                >
                  <Layers className="w-3.5 h-3.5 text-tavern-accent shrink-0" />
                  <span>预设条目快捷开关</span>
                  <span className="ml-auto text-[0.8125rem] text-tavern-text-muted">
                    {quickToggleEntries.filter((e) => e.enabled).length}/{quickToggleEntries.length}
                  </span>
                  <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 text-tavern-text-muted transition-transform', presetEntriesExpanded && 'rotate-180')} />
                </button>
                {presetEntriesExpanded && (
                  <div className="px-2 pb-2 space-y-1 max-h-44 overflow-y-auto">
                    {quickToggleEntries.map((entry) => (
                      <label
                        key={entry.id}
                        className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-tavern-bg-hover cursor-pointer text-[0.8125rem] text-tavern-text-soft"
                      >
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={() => void handleTogglePresetEntry(entry.id)}
                          className="shrink-0 h-4 w-4 accent-[var(--color-accent)]"
                        />
                        <span className="truncate flex-1">{entry.name}</span>
                        {entry.injectionPosition === 'in_chat' && (
                          <span className="text-[0.8125rem] text-amber-700 dark:text-amber-400 shrink-0">@{entry.injectionDepth ?? 4}</span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Section>

          {/* ===== 世界书 ===== */}
          <Section
            icon={BookOpen}
            title="世界书"
            hint={
              <p>
                常驻设定优先保留，其余内容按相关性自动分配上下文空间。
              </p>
            }
          >
            {lorebooks.length === 0 ? (
              <p className="text-[0.8125rem] text-tavern-text-muted py-1">暂无世界书</p>
            ) : (
              <>
                {/* 已选中芯片 + 展开按钮 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* 角色绑定的世界书 - 始终显示，不受 activeLorebookIds 影响 */}
                  {boundLorebookIds.map(id => {
                    const lb = lorebooks.find(l => l.id === id)
                    if (!lb) return null
                    const isActive = activeLorebookIds.includes(id)
                    return (
                      <span
                        key={id}
                        className={cn(
                          'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[0.8125rem] border transition-colors',
                          isActive
                            ? 'bg-tavern-accent-soft text-tavern-accent-hover dark:text-tavern-accent-hover dark:text-tavern-accent border-tavern-accent-soft'
                            : 'bg-tavern-bg-soft text-tavern-text-muted border-tavern-border-soft'
                        )}
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span className="max-w-[80px] truncate">{lb.name}</span>
                        {!isActive && (
                          <QuickIconButton
                            compact
                            onClick={() => changeActiveLorebooks([...activeLorebookIds, id])}
                            label={`激活世界书 ${lb.name}`}
                          >
                            <ChevronDown className="w-3.5 h-3.5 rotate-[-90deg]" />
                          </QuickIconButton>
                        )}
                      </span>
                    )
                  })}
                  {/* 手动选择的世界书 */}
                  {manualLorebookIds.map(id => {
                    const lb = lorebooks.find(l => l.id === id)
                    return lb ? (
                      <span key={id} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[0.8125rem] bg-tavern-bg-soft text-tavern-text-soft border border-tavern-border-soft">
                        {lb.name}
                        <QuickIconButton
                          compact
                          danger
                          onClick={() => changeActiveLorebooks(activeLorebookIds.filter(i => i !== id))}
                          label={`移除世界书 ${lb.name}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </QuickIconButton>
                      </span>
                    ) : null
                  })}
                  <button
                    onClick={() => setLorebookExpanded(!lorebookExpanded)}
                    aria-expanded={lorebookExpanded}
                    className="text-[0.8125rem] text-tavern-text-muted hover:text-tavern-text transition-colors ml-0.5 px-2 py-1.5 rounded-md hover:bg-tavern-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                  >
                    {lorebookExpanded ? '收起' : `选择世界书${activeLorebookIds.length > 0 ? ` (+${lorebooks.filter(lb => lb.enabled).length - activeLorebookIds.length})` : ` (${lorebooks.filter(lb => lb.enabled).length})`}`}
                    <ChevronDown className={cn('w-3.5 h-3.5 ml-0.5 inline transition-transform', lorebookExpanded && 'rotate-180')} />
                  </button>
                </div>

                {/* 展开的搜索+列表 */}
                {lorebookExpanded && (
                  <div className="mt-2 space-y-1.5 animate-fade-in">
                    {lorebooks.length > 6 && (
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-tavern-bg-soft border border-tavern-border-soft">
                        <Search className="w-3.5 h-3.5 text-tavern-text-muted shrink-0" />
                        <input
                          className="bg-transparent text-[0.8125rem] flex-1 outline-none placeholder:text-tavern-text-muted"
                          placeholder="搜索..."
                          aria-label="搜索世界书"
                          value={lorebookSearch}
                          onChange={e => setLorebookSearch(e.target.value)}
                        />
                        {lorebookSearch && (
                          <QuickIconButton compact label="清除世界书搜索" onClick={() => setLorebookSearch('')}>
                            <X className="w-3.5 h-3.5" />
                          </QuickIconButton>
                        )}
                      </div>
                    )}
                    <div className="max-h-40 overflow-y-auto -mx-0.5 px-0.5 space-y-0.5" role="listbox" aria-multiselectable="true" aria-label="世界书列表">
                      {lorebooks.filter(lb => lb.enabled && (!lorebookSearch || lb.name.toLowerCase().includes(lorebookSearch.toLowerCase()))).map(lb => {
                        const checked = activeLorebookIds.includes(lb.id)
                        const isBound = boundLorebookIds.includes(lb.id)
                        return (
                          <button
                            key={lb.id}
                            role="option"
                            aria-selected={checked}
                            disabled={isGroup && isBound}
                            onClick={() => {
                              if (isGroup && isBound) return
                              if (checked) {
                                changeActiveLorebooks(activeLorebookIds.filter(id2 => id2 !== lb.id))
                              } else {
                                changeActiveLorebooks([...activeLorebookIds, lb.id])
                              }
                            }}
                            className={cn(
                              'w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[0.8125rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]',
                              checked ? 'bg-tavern-accent-soft text-tavern-accent-hover dark:text-tavern-accent' : 'hover:bg-tavern-bg-hover text-tavern-text-soft'
                            )}
                          >
                            <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', checked ? 'bg-tavern-accent' : 'bg-tavern-border')} />
                            <span className="truncate flex-1">{lb.name}</span>
                            {isBound && <Lock className="w-3.5 h-3.5 text-tavern-accent shrink-0" />}
                            <span className="text-[0.8125rem] text-tavern-text-muted shrink-0 tabular-nums">{lb.entries.length}条</span>
                          </button>
                        )
                      })}
                    </div>
                    {boundLorebookIds.length > 0 && (
                      <p className="text-[0.8125rem] text-tavern-text-muted flex items-center gap-1 pt-0.5">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        标注锁图标的为{isGroup ? '成员绑定' : '角色绑定'}世界书，{isGroup ? '在群聊中始终生效' : '切换角色时自动激活'}
                      </p>
                    )}
                    {activeLorebookIds.length > 0 && (
                      <button
                        className="text-[0.8125rem] text-tavern-text-muted hover:text-tavern-danger transition-colors px-2 py-1.5 rounded-md hover:bg-tavern-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                        onClick={() => changeActiveLorebooks(boundLorebookIds)}
                      >
                        清除全部 ({activeLorebookIds.length})
                      </button>
                    )}
                    {/* 当前选择与角色默认不同时，显示"保存为默认"按钮 */}
                    {!isGroup && currentCharId && activeLorebookIds.length > 0 && (() => {
                      const boundSet = new Set(boundLorebookIds)
                      const activeSet = new Set(activeLorebookIds)
                      const differs = boundSet.size !== activeSet.size || [...boundSet].some(id => !activeSet.has(id))
                      return differs ? (
                        <button
                          className="text-[0.8125rem] text-tavern-accent hover:text-tavern-accent-hover transition-colors ml-2 px-2 py-1.5 rounded-md hover:bg-tavern-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                          onClick={() => saveLorebookBinding(currentCharId, activeLorebookIds)}
                        >
                          保存为默认 ({activeLorebookIds.length})
                        </button>
                      ) : null
                    })()}
                  </div>
                )}
              </>
            )}
          </Section>

          {/* ===== 对话交互 ===== */}
          <Section
            icon={Sparkles}
            title="对话交互"
            hint={
              <p>
                AI 回复后生成 3 个可选方向；点选只回填输入框，不自动发送。
              </p>
            }
          >
            <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[0.8125rem] font-medium text-tavern-text-soft">下一步方向</p>
                </div>
                <ToggleSwitch
                  label="下一步方向"
                  checked={!!dialogueDirectionsEnabled}
                  onChange={(value) => void onSetDialogueDirections?.(value)}
                />
              </div>
            </div>
          </Section>

          {group && onSaveGroup && (
            <Section icon={Users} title="接力设置">
              <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-2.5 space-y-3">
                <p className="text-[0.8125rem] leading-relaxed text-tavern-text-muted">
                  回复规则在输入区切换；这里仅配置“按顺序”模式的连续接力。
                </p>
                {group.chatMode === 'polling' ? (
                  <>
                  <div className="flex items-center justify-between border-t border-tavern-border-soft pt-2">
                    <span className="min-w-0">
                      <span className="block text-[0.8125rem] text-tavern-text-soft">自动接力</span>
                      <span className="block text-[0.8125rem] text-tavern-text-muted">角色回复后自动轮到下一位</span>
                    </span>
                    <ToggleSwitch
                      label="群聊自动接力"
                      checked={group.autoMode}
                      onChange={(autoMode) => void onSaveGroup({ ...group, autoMode })}
                    />
                  </div>
                  {group.autoMode && (
                    <div className="grid grid-cols-2 gap-2 border-t border-tavern-border-soft pt-2">
                      <label className="space-y-1 text-[0.8125rem] text-tavern-text-muted">
                        <span>每次接力上限</span>
                        <input
                          aria-label="每次接力最大轮数"
                          type="number"
                          min={1}
                          max={20}
                          value={group.maxRounds}
                          onChange={(event) => void onSaveGroup({ ...group, maxRounds: Math.max(1, Math.min(20, Number(event.target.value) || 1)) })}
                          className="w-full rounded-lg border border-tavern-border-soft bg-tavern-bg-card px-2 py-1.5 text-[0.8125rem] text-tavern-text outline-none focus:border-tavern-accent"
                        />
                      </label>
                      <label className="space-y-1 text-[0.8125rem] text-tavern-text-muted">
                        <span>回复间隔</span>
                        <select
                          aria-label="连续接力回复间隔"
                          value={group.speakerInterval}
                          onChange={(event) => void onSaveGroup({ ...group, speakerInterval: Number(event.target.value) })}
                          className="w-full rounded-lg border border-tavern-border-soft bg-tavern-bg-card px-2 py-1.5 text-[0.8125rem] text-tavern-text outline-none focus:border-tavern-accent"
                        >
                          <option value={500}>0.5 秒</option>
                          <option value={1000}>1 秒</option>
                          <option value={2000}>2 秒</option>
                          <option value={3000}>3 秒</option>
                          <option value={5000}>5 秒</option>
                        </select>
                      </label>
                    </div>
                  )}
                  </>
                ) : (
                  <p className="border-t border-tavern-border-soft pt-2 text-[0.8125rem] text-tavern-text-muted">
                    当前回复规则不使用连续接力。
                  </p>
                )}
              </div>
            </Section>
          )}

          {/* ===== 回复长度 ===== */}
          <Section
            icon={Gauge}
            title="回复长度"
            hint={
              outputBudgetPreview.riskMessage ? (
                <p>
                  {outputBudgetPreview.riskMessage} 请前往“预设”的高级参数调整硬上限。
                </p>
              ) : (
                <p>
                  只选篇幅偏好即可，系统会自动安排输出；无需填写 Token。
                </p>
              )
            }
          >
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-tavern-bg-soft p-1" role="radiogroup" aria-label="默认回复长度">
              {(['auto', 'brief', 'balanced', 'detailed'] as ResponseLengthMode[]).map((value) => {
                const selected = (settings.defaultResponseLength ?? 'auto') === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => updateSettings({ defaultResponseLength: value })}
                    className={cn(
                      'rounded-lg px-1.5 py-2 text-[0.8125rem] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_45%,transparent)]',
                      selected ? 'bg-tavern-bg-card text-tavern-accent shadow-sm' : 'text-tavern-text-muted hover:text-tavern-text',
                    )}
                  >
                    {RESPONSE_LENGTH_LABELS[value]}
                  </button>
                )
              })}
            </div>
          </Section>

          {/* ===== 对话操作 ===== */}
          <Section icon={MessageSquare} title="对话操作">
            <div className="space-y-2.5">
              <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ArrowDownToLine className="w-4 h-4 shrink-0 text-tavern-text-muted" />
                    <div className="min-w-0">
                      <p className="text-[0.8125rem] font-medium text-tavern-text-soft leading-tight">自动滚动</p>
                      <p className="text-[0.8125rem] text-tavern-text-muted leading-tight mt-0.5">生成时跟随最新消息</p>
                    </div>
                  </div>
                  <ToggleSwitch
                    label="自动滚动"
                    checked={settings.autoScroll}
                    onChange={(value) => updateSettings({ autoScroll: value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {onOpenBranchTree && (
                  <ActionButton
                    icon={GitBranch}
                    label="剧情分支树"
                    className="col-span-2"
                    onClick={() => openConversationTool(onOpenBranchTree)}
                  />
                )}
                <ActionButton icon={Eye} label="查看上下文" onClick={() => openConversationTool(onShowContextViewer)} />
                <ActionButton icon={isGroup ? Users : ImageIcon} label={isGroup ? '群聊管理' : '聊天背景'} onClick={() => openConversationTool(onShowBgPanel)} />
                <ActionButton icon={Download} label="导出对话" onClick={() => openConversationTool(onExport)} />
                <ActionButton danger icon={Trash2} label="清空对话" onClick={() => openConversationTool(onClearConfirm)} />
              </div>

              <div className="rounded-xl border border-tavern-border-soft bg-tavern-bg-soft p-2.5">
                <div className="flex items-center justify-between mb-2">
                  <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-tavern-text-soft">
                    <Images className="w-3.5 h-3.5 text-tavern-text-muted" />
                    生图历史
                  </span>
                  {generatedImages.length > 0 && (
                    <span className="text-[0.8125rem] tabular-nums text-tavern-text-muted">最近 {generatedImages.length} 张</span>
                  )}
                </div>
                {generatedImages.length === 0 ? (
                  <p className="py-2 text-center text-[0.8125rem] text-tavern-text-muted">
                    暂无生图记录
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5">
                    {generatedImages.map((image, index) => (
                      <button
                        key={`${image.slice(0, 32)}-${index}`}
                        type="button"
                        aria-label={`复制生图数据 ${index + 1}`}
                        title="复制图片数据（base64）"
                        onClick={() => navigator.clipboard.writeText(image).catch(() => useChatStore.setState({ error: '复制图片数据失败：无法访问剪贴板' }))}
                        className="aspect-square rounded-lg overflow-hidden bg-tavern-bg-hover border border-transparent hover:border-tavern-accent hover:shadow-sm transition-all"
                      >
                        <img src={image} className="w-full h-full object-cover" alt={`生图 ${index + 1}`} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* ===== 显示选项 ===== */}
          <Section icon={Hash} title="显示">
            <div className="space-y-2">
              <ToggleRow checked={settings.showTokenCount} onChange={(v) => updateSettings({ showTokenCount: v })}>
                显示字符计数
              </ToggleRow>
              <ToggleRow checked={settings.htmlRendering} onChange={(v) => updateSettings({ htmlRendering: v })}>
                HTML 渲染
              </ToggleRow>
              <ToggleRow checked={settings.streamOutput} onChange={(v) => updateSettings({ streamOutput: v })}>
                流式输出
              </ToggleRow>
            </div>
          </Section>

          {/* ===== 上下文注入 ===== */}
          <Section
            icon={Sliders}
            title="上下文注入"
            hint={
              <p>
                控制角色卡中的场景和对话示例何时发送给模型；这是全局设置，同时作用于单聊与群聊。
              </p>
            }
          >
            <div className="space-y-2">
              {/* 角色卡场景设定发送模式（全局） */}
              <div className="flex items-center justify-between gap-2 py-0.5">
                <span
                  className="text-[0.8125rem] text-tavern-text-soft select-none"
                  title="默认仅首轮发送，避免后续剧情被反复拉回初始场景"
                >
                  场景设定发送
                </span>
                <select
                  aria-label="场景设定发送"
                  value={settings.scenarioInjectionMode ?? 'first_turn'}
                  onChange={(e) => updateSettings({ scenarioInjectionMode: e.target.value as 'always' | 'first_turn' | 'off' })}
                  className="input text-[0.8125rem] py-1 px-2 w-24"
                >
                  <option value="first_turn">仅首轮</option>
                  <option value="always">每轮</option>
                  <option value="off">关闭</option>
                </select>
                <HintIcon
                  align="right"
                  placement="top"
                  hint={
                    <>
                      <p>
                        角色卡「场景设定」描述故事的<strong className="text-tavern-text-soft">初始环境与背景</strong>。
                      </p>
                      <p className="mt-1.5 pt-1.5 border-t border-tavern-border-soft">
                        推荐仅首轮发送，避免剧情发展后仍反复强调已经过期的初始场景。
                      </p>
                    </>
                  }
                />
              </div>
              {/* 对话示例发送模式 */}
              <div className="flex items-center justify-between gap-2 py-0.5">
                <span
                  className="text-[0.8125rem] text-tavern-text-soft select-none"
                  title="仅首轮/关闭可节省每轮固定开销"
                >
                  对话示例发送
                </span>
                <select
                  aria-label="对话示例发送"
                  value={settings.exampleDialogMode ?? 'always'}
                  onChange={(e) => updateSettings({ exampleDialogMode: e.target.value as 'always' | 'first_turn' | 'off' })}
                  className="input text-[0.8125rem] py-1 px-2 w-24"
                >
                  <option value="always">每轮</option>
                  <option value="first_turn">仅首轮</option>
                  <option value="off">关闭</option>
                </select>
                {/* 示例对话作用提示：ⓘ 点击弹出 */}
                <HintIcon
                  align="right"
                  placement="top"
                  hint={
                    <>
                      <p>
                        角色卡「对话示例」会作为<strong className="text-tavern-text-soft">风格示范</strong>注入上下文，
                        帮助 AI 模仿角色的语气、口癖与格式（few-shot）。
                      </p>
                      <p className="mt-1.5 pt-1.5 border-t border-tavern-border-soft">
                        仅首轮 / 关闭可节省每轮固定开销。
                      </p>
                    </>
                  }
                />
              </div>
            </div>
          </Section>

        </div>
      </div>
    </>
  )
}

/* ===== 子组件 ===== */

function QuickIconButton({
  label,
  onClick,
  children,
  disabled = false,
  compact = false,
  danger = false,
  className,
  ariaExpanded,
}: {
  label: string
  onClick: React.MouseEventHandler<HTMLButtonElement>
  children: React.ReactNode
  disabled?: boolean
  compact?: boolean
  danger?: boolean
  className?: string
  ariaExpanded?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={ariaExpanded}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-transparent text-tavern-text-muted transition-colors',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_60%,transparent)]',
        'disabled:cursor-not-allowed disabled:opacity-40',
        compact ? 'h-7 w-7 rounded-md' : 'h-8 w-8 rounded-lg',
        danger
          ? 'hover:border-[color-mix(in_srgb,var(--tavern-danger)_30%,transparent)] hover:bg-[color-mix(in_srgb,var(--tavern-danger)_12%,transparent)] hover:text-tavern-danger'
          : 'hover:border-tavern-border-soft hover:bg-tavern-bg-hover hover:text-tavern-accent',
        className,
      )}
    >
      {children}
    </button>
  )
}

function ActionButton({ icon: Icon, label, onClick, danger = false, className }: {
  icon: React.ElementType
  label: string
  onClick: () => void
  danger?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex items-center gap-2 min-w-0 px-3 py-2.5 rounded-xl border text-left text-[0.8125rem] transition-colors',
        danger
          ? 'border-[color-mix(in_srgb,var(--tavern-danger)_24%,transparent)] bg-[color-mix(in_srgb,var(--tavern-danger)_7%,transparent)] text-tavern-danger hover:bg-[color-mix(in_srgb,var(--tavern-danger)_13%,transparent)]'
          : 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-soft hover:border-[color-mix(in_srgb,var(--color-accent)_40%,transparent)] hover:text-tavern-accent',
        className,
      )}
    >
      <Icon className={cn(QUICK_BUTTON_ICON_CLASS, danger ? 'text-tavern-danger' : 'text-tavern-text-muted')} />
      <span className="truncate">{label}</span>
    </button>
  )
}

function ToggleSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 rounded-full border-2 border-transparent transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent',
        checked ? 'bg-tavern-accent' : 'bg-tavern-bg-hover',
      )}
    >
      <span className={cn(
        'pointer-events-none inline-block h-6 w-6 rounded-full bg-white shadow transition-transform',
        checked ? 'translate-x-5' : 'translate-x-0',
      )} />
    </button>
  )
}

function Section({ icon: Icon, title, hint, children }: {
  icon: React.ElementType
  title: string
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-tavern-accent-soft text-tavern-accent-hover dark:text-tavern-accent">
          <Icon className="w-3.5 h-3.5" />
        </span>
        <span className="text-[0.8125rem] font-semibold tracking-wide text-tavern-text">{title}</span>
        {hint != null && (
          <span className="ml-auto">
            <HintIcon align="right" hint={hint} />
          </span>
        )}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  )
}

function ParamChip({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="px-2.5 py-1.5 rounded-lg bg-tavern-bg-soft border border-tavern-border-soft text-center">
      <div className="text-[0.8125rem] tracking-wide text-tavern-text-muted">{label}</div>
      <div className="mt-0.5 font-mono font-medium text-[0.875rem]">{value ?? '-'}</div>
    </div>
  )
}

/** ⓘ 点击弹出提示（说明气泡）
 * 关闭机制：document 级点击监听（不依赖 fixed 遮罩，规避面板 transform 导致 fixed 定位失效的问题）
 */
function HintIcon({
  hint,
  align = 'left',
  placement = 'bottom',
}: {
  hint: React.ReactNode
  align?: 'left' | 'right'
  placement?: 'top' | 'bottom'
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    // 捕获阶段监听，确保先于面板其他点击处理
    document.addEventListener('click', handler)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', handler)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span ref={ref} className="relative inline-flex">
      <QuickIconButton
        compact
        label="查看说明"
        ariaExpanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }}
      >
        <Info className="w-3.5 h-3.5" />
      </QuickIconButton>
      {open && (
        <div role="dialog" aria-label="说明" className={cn(
          'absolute w-60 p-3 rounded-lg bg-tavern-bg-card border border-tavern-border shadow-xl z-50 text-[0.8125rem] leading-relaxed text-tavern-text-muted',
          placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1',
          align === 'right' ? 'right-0' : 'left-0',
        )}>
          {hint}
        </div>
      )}
    </span>
  )
}

function ToggleRow({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-2 cursor-pointer py-1">
      <span className="text-[0.8125rem] text-tavern-text-soft select-none">{children}</span>
      <ToggleSwitch
        label={typeof children === 'string' ? children : '切换'}
        checked={checked}
        onChange={onChange}
      />
    </label>
  )
}
