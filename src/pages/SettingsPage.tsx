import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSettingsStore } from '../store/useSettingsStore'
import { getDefaultSettings } from '../utils/defaults'
import { cn } from '../lib/utils'
import { usePersistentState } from '../lib/usePersistentState'
import { useSemanticConvergenceNotice } from '../lib/useSemanticConvergenceNotice'
import { AppearanceSection } from './settings/AppearanceSection'
import { BehaviorSection } from './settings/BehaviorSection'
import { GenerationPlanningSection } from './settings/GenerationPlanningSection'
import { UpdaterSection } from './settings/UpdaterSection'
import { SectionCard, Toggle } from '../components/common/SettingsShared'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { confirm } from '../store/useConfirmStore'
import type { CustomFont } from '../../shared/types'
import { validateProxyUrl } from '../../shared/proxy'
import {
  Settings as SettingsIcon,
  Database,
  Loader2,
  Download,
  Upload,
  Plug,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Palette,
  Sliders,
  BrainCircuit,
  Check,
  RefreshCw,
} from 'lucide-react'

// UEX-P0-13：设置分区 id（与下方 sections 渲染保持一致，用于直达定位校验）
const SECTION_IDS: readonly string[] = ['updater', 'api', 'appearance', 'behavior', 'generation', 'network', 'data']
// 与 SectionCard 的折叠持久化键保持一致（见 components/common/SettingsShared.tsx）
const SETTINGS_SECTION_STATE_KEY = 'settings-section-open-state-v1'

export function SettingsPage() {
  const { settings, updateSettings, saveStatus, saveError, saveSettings } = useSettingsStore()
  useSemanticConvergenceNotice()
  const navigate = useNavigate()
  const location = useLocation()
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  // UEX-P2-11：导入前覆盖确认
  const [confirmImport, setConfirmImport] = useState(false)
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [customFonts, setCustomFonts] = useState<CustomFont[]>([])
  const [activeSection, setActiveSection] = usePersistentState<string>('settings-active-section', SECTION_IDS[0] ?? 'updater', {
    validate: (value): value is string => typeof value === 'string' && SECTION_IDS.includes(value),
  })
  const [fontUploading, setFontUploading] = useState(false)
  const [fontError, setFontError] = useState<string | null>(null)

  // UEX-P0-13：欢迎页/直达进入定位（location.state.section / ?section=xxx / #settings-xxx 三选一）
  const deepLinkSection = (() => {
    const fromState = (location.state as { section?: string } | null)?.section
    const fromQuery = new URLSearchParams(location.search).get('section')
    const fromHash = /^#settings-([\w-]+)$/.exec(location.hash)?.[1]
    const target = fromState || fromQuery || fromHash
    return target && SECTION_IDS.includes(target) ? target : null
  })()

  // UEX-P0-13：直达模型卡时在 SectionCard 读取折叠持久化之前写入展开状态（首次/直达场景展开）
  const expandModelsAppliedRef = useRef(false)
  if (deepLinkSection === 'api' && !expandModelsAppliedRef.current) {
    expandModelsAppliedRef.current = true
    try {
      const raw = localStorage.getItem(SETTINGS_SECTION_STATE_KEY)
      const parsed: Record<string, unknown> = raw ? JSON.parse(raw) : {}
      localStorage.setItem(SETTINGS_SECTION_STATE_KEY, JSON.stringify({ ...parsed, api: true }))
    } catch {
      // localStorage 不可用时退回 defaultOpen 折叠行为
    }
  }

  // 加载自定义字体列表
  const loadCustomFonts = useCallback(async () => {
    try {
      const fonts = await window.api.font.listFonts()
      setCustomFonts(fonts)
    } catch {
      // 忽略
    }
  }, [])

  useEffect(() => {
    loadCustomFonts()
  }, [loadCustomFonts])

  // UEX-P0-13：直达/锚点进入时定位并滚动到目标分区（原 #settings-updater 锚点泛化为任意分区）
  useEffect(() => {
    if (!deepLinkSection) return
    setActiveSection(deepLinkSection)
    const frame = requestAnimationFrame(() => {
      document.getElementById(`settings-${deepLinkSection}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [deepLinkSection, setActiveSection])

  // S2-D / P1-02：保存状态由 store 的真实落盘 Promise 结果驱动（不再用固定 500ms 计时器假成功）

  /** 上传字体文件 */
  const handleUploadFont = async () => {
    setFontError(null)
    setFontUploading(true)
    try {
      const filePath = await window.api.font.selectFont()
      if (!filePath) {
        setFontUploading(false)
        return
      }
      const fontInfo = await window.api.font.saveFont(filePath)
      // 自动应用新字体
      updateSettings({ fontFamily: fontInfo.name, customFontId: fontInfo.id })
      await loadCustomFonts()
    } catch (e) {
      setFontError(e instanceof Error ? e.message : '字体上传失败')
    } finally {
      setFontUploading(false)
    }
  }

  /** 删除自定义字体 */
  const handleDeleteFont = async (id: string) => {
    setFontError(null)
    try {
      await window.api.font.deleteFont(id)
      // 如果正在使用该字体，回退系统默认
      if (settings.customFontId === id) {
        updateSettings({ fontFamily: 'system', customFontId: null })
      }
      await loadCustomFonts()
    } catch (e) {
      setFontError(e instanceof Error ? e.message : '字体删除失败')
    }
  }

  /** 应用自定义字体 */
  const handleApplyCustomFont = (font: CustomFont) => {
    updateSettings({ fontFamily: font.name, customFontId: font.id })
  }

  /** 导出备份 - S1 Backup V2：zip + manifest，带计数与大小 */
  const handleExport = async () => {
    setBusy('export')
    setImportMsg(null)
    try {
      const result = await window.api.settings.exportBackup() as { status: string; path?: string; version?: number; counts?: Record<string, number>; totalBytes?: number; excluded?: string[] } | undefined
      if (!result || result.status === 'canceled') return
      const { cancelFeatureTasks } = await import('../store/featureTasks')
      cancelFeatureTasks()
      const v = result.version ? ` V${result.version}` : ''
      const counts = result.counts
      const detail = counts ? `（${Object.entries(counts).map(([k,v])=>`${k} ${v}`).join(' / ')}）` : ''
      const size = result.totalBytes ? ` ${(result.totalBytes/1024/1024).toFixed(2)} MB` : ''
      const excluded = result.excluded?.length ? `；未包含：${result.excluded.join('、')}` : ''
      setImportMsg({ ok: true, text: `备份已导出${v}${detail}${size}${excluded}` })
    } catch (err) {
      setImportMsg({ ok: false, text: err instanceof Error ? err.message : '导出失败' })
    } finally {
      setBusy(null)
    }
  }

  /** 导入备份 - S1 Backup V2：支持 zip/json，校验 + 全 Store 重载（UEX-P2-11：导入前确认 + 部分失败明细） */
  const handleImport = async () => {
    setBusy('import')
    setImportMsg(null)
    try {
      const result = await window.api.settings.importBackup() as { status: string; version?: number; counts?: Record<string, number> } | undefined
      if (!result || result.status === 'canceled') return
      const v = result.version ? ` V${result.version}` : ''
      const counts = result.counts
      const detail = counts ? `（${Object.entries(counts).map(([k,v])=>`${k} ${v}`).join(' / ')}）` : ''
      setImportMsg({ ok: true, text: `导入成功${v}${detail}，正在刷新...` })
      // UEX-P2-11：刷新任务按成功/失败分别统计，部分失败展示明细而非统一「导入成功」
      const reloadTasks: Array<{ label: string; run: () => Promise<unknown> }> = [
        { label: '设置', run: () => useSettingsStore.getState().loadSettings() },
        { label: '角色', run: () => import('../store/useCharacterStore').then(m => m.useCharacterStore.getState().loadCharacters()) },
        { label: '人设', run: () => import('../store/usePersonaStore').then(m => m.usePersonaStore.getState().loadPersonas()) },
        { label: '群聊', run: () => import('../store/useGroupChatStore').then(m => m.useGroupChatStore.getState().loadGroups()) },
      ]
      const settled = await Promise.allSettled(reloadTasks.map(t => t.run()))
      const failed = settled
        .map((r, i) => ({ result: r, label: reloadTasks[i].label }))
        .filter((x): x is { result: PromiseRejectedResult; label: string } => x.result.status === 'rejected')
      if (failed.length > 0) {
        const failedDetail = failed.map((x) => {
          const reason = x.result.reason instanceof Error ? x.result.reason.message : String(x.result.reason)
          return `${x.label}（${reason}）`
        }).join('；')
        setImportMsg({
          ok: false,
          text: `备份已写入${v}${detail}，但 ${failed.length} 项数据刷新失败：${failedDetail}。如列表未更新请重启应用。`,
        })
        return
      }
      // 刷新任务已经全部 settled，无需再延迟更新；避免页面卸载后计时器继续 setState。
      setImportMsg({ ok: true, text: `导入成功${v}${detail}，已刷新。如列表未更新请重启应用。` })
    } catch (err) {
      setImportMsg({ ok: false, text: err instanceof Error ? err.message : '导入失败' })
    } finally {
      setBusy(null)
    }
  }

  const sections = [
    { id: 'updater', label: '软件更新', icon: RefreshCw },
    { id: 'api', label: '模型', icon: Plug },
    { id: 'appearance', label: '外观', icon: Palette },
    { id: 'behavior', label: '行为', icon: Sliders },
    { id: 'generation', label: '生成规划', icon: BrainCircuit },
    { id: 'network', label: '网络', icon: Globe },
    { id: 'data', label: '数据管理', icon: Database },
  ] as const

  const scrollTo = (id: string) => {
    setActiveSection(id)
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // 分区标签横向滚动时，保证当前高亮的标签始终可见
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  useEffect(() => {
    tabRefs.current[activeSection]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeSection])

  // 记住上次停留的分区：无深链进入时恢复到该分区（深链优先级更高，见上方 effect）
  const restoredSectionRef = useRef(false)
  useEffect(() => {
    if (restoredSectionRef.current) return
    restoredSectionRef.current = true
    if (deepLinkSection || activeSection === sections[0].id) return
    requestAnimationFrame(() => {
      document.getElementById(`settings-${activeSection}`)?.scrollIntoView({ block: 'start' })
    })
    // 只在首次挂载时恢复一次；activeSection 之后由滚动/点击更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* 顶栏 + 分区导航合并为同一排：左侧标题与保存状态，右侧横向分区标签 */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-tavern-border-soft bg-tavern-bg-soft px-4">
        <div className="flex shrink-0 items-center gap-2">
          <SettingsIcon className="w-5 h-5 text-tavern-accent" />
          <h1 className="font-display text-lg font-bold">设置</h1>
          {saveStatus === 'saving' && (
            <span className="status-pill--warning ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
              <Loader2 className="w-3 h-3 animate-spin" />
              保存中...
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="status-pill--success ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
              <Check className="w-3 h-3" />
              已保存
            </span>
          )}
          {saveStatus === 'error' && (
            <>
              <span
                className="status-pill--danger ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs"
                title={saveError ?? undefined}
              >
                保存失败{saveError ? `：${saveError}` : ''}
              </span>
              <button
                onClick={() => { void saveSettings() }}
                className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border border-tavern-border-soft text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors"
                title="重新保存设置"
              >
                <RefreshCw className="w-3 h-3" />
                重试
              </button>
            </>
          )}
        </div>

        <nav aria-label="设置分区" className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {sections.map(s => (
            <button
              key={s.id}
              type="button"
              ref={(el) => { tabRefs.current[s.id] = el }}
              onClick={() => scrollTo(s.id)}
              aria-current={activeSection === s.id ? 'page' : undefined}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-[0.78125rem] whitespace-nowrap transition-colors',
                activeSection === s.id
                  ? 'bg-tavern-accent-soft text-tavern-accent'
                  : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover'
              )}
            >
              <s.icon className="w-3.5 h-3.5" aria-hidden /> {s.label}
            </button>
          ))}
        </nav>
      </header>

      {/* 内容区：单列滚动，随滚动高亮顶部分区标签 */}
      <div
        data-testid="settings-sections"
        className="flex-1 overflow-y-auto p-4 pb-10 space-y-4"
        onScroll={(e) => {
          const container = e.currentTarget
          const containerTop = container.getBoundingClientRect().top
          // 取「已经滚过容器顶部」的最后一个分区作为当前分区
          let current: string = sections[0].id
          for (const s of sections) {
            const el = document.getElementById(`settings-${s.id}`)
            if (el && el.getBoundingClientRect().top <= containerTop + 24) current = s.id
          }
          setActiveSection(current)
        }}
      >
        <div id="settings-updater">
        <UpdaterSection />
        </div>
        <div id="settings-api">
        <SectionCard title="模型" icon={<Plug className="w-4 h-4" />} defaultOpen={false} storageKey="api">
          <div className="mt-3">
            <p className="text-sm text-tavern-text-muted mb-3">
              管理对话连接、TTS、文本生图、识图以及语义检索模型
            </p>
            <button
              onClick={() => navigate('/api')}
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              打开模型
            </button>
          </div>
        </SectionCard>
        </div>
        <div id="settings-appearance">
        <AppearanceSection
          settings={settings}
          updateSettings={updateSettings}
          customFonts={customFonts}
          fontUploading={fontUploading}
          fontError={fontError}
          handleUploadFont={handleUploadFont}
          handleApplyCustomFont={handleApplyCustomFont}
          handleDeleteFont={handleDeleteFont}
        />
        </div>
        <div id="settings-behavior">
        <BehaviorSection settings={settings} updateSettings={updateSettings} />
        </div>
        <div id="settings-generation">
        <GenerationPlanningSection settings={settings} updateSettings={updateSettings} />
        </div>
        <div id="settings-network">
        <SectionCard title="网络" icon={<Globe className="w-4 h-4" />} storageKey="network">
          {(() => {
            const chatProxyErr = validateProxyUrl(settings.chatProxyUrl)
            const hasChatProxy = Boolean(settings.chatProxyUrl?.trim())
            const hasCoverProxy = Boolean(settings.coverProxyUrl?.trim())
            return (
              <div className="mt-3 grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2">
                {/* 左卡：对话 API 代理 */}
                <section className="flex flex-col overflow-hidden rounded-2xl border border-tavern-border-soft bg-tavern-bg-soft/35">
                  <div className="flex items-start gap-3 border-b border-tavern-border-soft bg-tavern-bg-card/45 px-4 py-3.5">
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-tavern-accent/15 bg-tavern-accent-soft text-tavern-accent">
                      <Plug className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-tavern-text">对话 API 代理</h3>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-medium',
                            chatProxyErr
                              ? 'bg-tavern-danger/10 text-tavern-danger'
                              : hasChatProxy
                                ? 'bg-tavern-accent-soft text-tavern-accent'
                                : 'bg-tavern-bg-hover text-tavern-text-muted',
                          )}
                        >
                          {chatProxyErr ? '格式无效' : hasChatProxy ? '已配置' : '直连'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">
                        全局对话请求（聊天、测试连接、模型列表、翻译等）默认经此代理发出，本地地址自动直连
                      </p>
                    </div>
                  </div>
                  <div className="flex-1 divide-y divide-tavern-border-soft px-4">
                    <div className="py-3.5">
                      <label htmlFor="chat-proxy-url" className="block text-sm font-medium text-tavern-text mb-2">
                        代理地址
                      </label>
                      <input
                        id="chat-proxy-url"
                        type="text"
                        aria-label="对话 API 代理"
                        aria-invalid={Boolean(chatProxyErr)}
                        className={cn(
                          'input w-full text-sm font-mono',
                          chatProxyErr && 'border-tavern-danger focus:border-tavern-danger',
                        )}
                        value={settings.chatProxyUrl ?? ''}
                        onChange={(e) => {
                          const val = e.target.value.trim()
                          updateSettings({ chatProxyUrl: val || undefined })
                        }}
                        placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
                      />
                      {chatProxyErr ? (
                        <p role="alert" className="mt-1.5 text-xs text-tavern-danger">
                          {chatProxyErr}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">
                          支持 http://、https://、socks5://，留空直连；单条连接可在「模型 → 对话 API」单独覆盖。
                        </p>
                      )}
                    </div>
                    {/* 修复 L3：整行 label 可点击切换 */}
                    <label className="flex items-center justify-between gap-5 py-3.5 cursor-pointer">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-tavern-text">代理不可达时自动回退直连</span>
                        <span className="block mt-0.5 text-xs leading-relaxed text-tavern-text-muted">
                          代理端口未启动或连不上（请求尚未发往上游，不会重复计费）时自动改用直连；关闭后严格仅走代理
                        </span>
                      </span>
                      <Toggle
                        label="代理不可达时自动回退直连"
                        checked={settings.chatProxyFallbackDirect !== false}
                        onChange={(checked) => updateSettings({ chatProxyFallbackDirect: checked })}
                      />
                    </label>
                  </div>
                </section>

                {/* 右卡：封面下载代理 */}
                <section className="flex flex-col overflow-hidden rounded-2xl border border-tavern-border-soft bg-tavern-bg-soft/35">
                  <div className="flex items-start gap-3 border-b border-tavern-border-soft bg-tavern-bg-card/45 px-4 py-3.5">
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-tavern-accent/15 bg-tavern-accent-soft text-tavern-accent">
                      <ImageIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-tavern-text">封面下载代理</h3>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-medium',
                            hasCoverProxy
                              ? 'bg-tavern-accent-soft text-tavern-accent'
                              : 'bg-tavern-bg-hover text-tavern-text-muted',
                          )}
                        >
                          {hasCoverProxy ? '已配置' : '直连'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">
                        导入角色卡时用于下载远程封面图片，与对话 API 代理相互独立
                      </p>
                    </div>
                  </div>
                  <div className="flex-1 divide-y divide-tavern-border-soft px-4">
                    <div className="py-3.5">
                      <label htmlFor="cover-proxy-url" className="block text-sm font-medium text-tavern-text mb-2">
                        代理地址
                      </label>
                      <input
                        id="cover-proxy-url"
                        type="text"
                        aria-label="封面下载代理"
                        className="input w-full text-sm font-mono"
                        value={settings.coverProxyUrl ?? ''}
                        onChange={(e) => {
                          const val = e.target.value.trim()
                          updateSettings({ coverProxyUrl: val || undefined })
                        }}
                        placeholder="http://127.0.0.1:7890"
                      />
                      <p className="mt-1.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">
                        导入角色卡时通过代理服务器下载封面图片，留空则直连。格式如 http://127.0.0.1:7890
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-5 py-3.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-tavern-text">直连与代理竞速回退</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-tavern-text-muted">
                          同时尝试直连与代理下载，先成功者优先；代理未启动时自动走直连
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-tavern-success/10 px-2 py-1 text-[0.625rem] font-semibold text-tavern-success">
                        始终开启
                      </span>
                    </div>
                  </div>
                </section>
              </div>
            )
          })()}
        </SectionCard>
        </div>
        <div id="settings-data">
        <SectionCard title="数据管理" icon={<Database className="w-4 h-4" />} storageKey="data">
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button onClick={handleExport} disabled={busy !== null} className="btn-secondary">
              {busy === 'export' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              导出备份
            </button>
            {/* UEX-P2-11：导入前先经 ConfirmDialog 说明覆盖影响，不再直接执行 */}
            <button onClick={() => setConfirmImport(true)} disabled={busy !== null} className="btn-secondary">
              {busy === 'import' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              导入备份
            </button>
            <button
              onClick={async () => {
                // 修复 M1：原生 confirm 换成应用内全局确认通道（样式/焦点/Esc 一致）
                const ok = await confirm({
                  title: '重置设置',
                  message: '确定要重置所有设置为默认值吗？此操作不会影响角色、会话等数据。',
                  confirmText: '重置',
                  danger: true,
                })
                if (ok) {
                  const defaults = getDefaultSettings()
                  // 保留用户的 connectionProfiles 和 API 密钥
                  defaults.connectionProfiles = settings.connectionProfiles
                  defaults.activeProfileId = settings.activeProfileId
                  updateSettings(defaults)
                }
              }}
              disabled={busy !== null}
              className="btn-secondary text-tavern-danger hover:text-tavern-danger"
            >
              重置设置
            </button>
          </div>
          {importMsg && (
            <p
              className={cn(
                'mt-2 text-xs',
                importMsg.ok ? 'text-tavern-success' : 'text-tavern-danger'
              )}
            >
              {importMsg.text}
            </p>
          )}
          {/* UEX-P2-11：导入覆盖确认（统一 ConfirmDialog） */}
          <ConfirmDialog
            open={confirmImport}
            onClose={() => setConfirmImport(false)}
            onConfirm={() => {
              setConfirmImport(false)
              void handleImport()
            }}
            title="导入备份"
            message="导入将覆盖现有数据（备份中的同名文件/记录会被覆盖，未包含的本地文件保留），并重新加载设置、角色、人设与群聊。确定继续导入吗？"
            confirmText="导入"
            danger
          />
          <div className="mt-2 space-y-1 text-xs text-tavern-text-muted">
            <p>Backup V2（zip）：包含 设置、角色（含头像/封面）、世界书、预设、身份、正则、快捷回复、MCP、用量、全部聊天记录与群聊。</p>
            <p>导入为合并式恢复：同名文件覆盖，备份中未包含的本地文件保留；写入前先完成整包校验，失败会回滚本次写入。</p>
            <p>未包含：API Key / 凭据、MCP 环境变量敏感值（KEY/TOKEN/SECRET/PASSWORD，导出时置空）、设备配对信息、向量索引（可重建）。旧版 JSON 备份仍可导入。</p>
          </div>
        </SectionCard>
        </div>
        </div>
    </div>
  )
}
