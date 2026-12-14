import { useEffect, useRef, useState } from 'react'
import { useSettingsStore } from '../store/useSettingsStore'
import { pushToast } from '../store/useToastStore'
import { useSemanticConvergenceNotice } from '../lib/useSemanticConvergenceNotice'
import { PROVIDER_INFO, isConnectionConfigured } from '../utils/defaults'
import { cn } from '../lib/utils'
import { usePersistentState } from '../lib/usePersistentState'
import type { ProviderType, ConnectionProfile, ProxyMode } from '../../shared/types'
import { resolveProfileProxyUrl } from '../../shared/chatConnection'
import { sanitizeProxyUrl, validateProxyUrl } from '../../shared/proxy'
import {
  Plug,
  Loader2,
  Check,
  X,
  Plus,
  Trash2,
  Circle,
  Zap,
  Volume2,
  Image,
  EyeIcon,
  Brain,
} from 'lucide-react'
import { Eye, EyeOff } from 'lucide'
import { MorphingIcon } from '../components/common/MorphingIcon'
import { ConfirmDialog } from '../components/common/ConfirmDialog'
import { TTSModelsSection } from '../components/api/TTSModelsSection'
import { ImageGenModelsSection } from '../components/api/ImageGenModelsSection'
import { VisionModelsSection } from '../components/api/VisionModelsSection'
import { SemanticRetrievalSection } from './settings/SemanticRetrievalSection'

/**
 * 协议类型：只保留真实通信协议。
 * DeepSeek / Groq / 硅基流动 / OpenRouter / OpenCode Go 等服务商均为 OpenAI 兼容，
 * 本地 vLLM / LM Studio / TabbyAPI 亦为 OpenAI 兼容（本地地址免 Key），由快速填入或手填 Base URL 区分。
 */
const PROVIDERS: ProviderType[] = ['openai', 'claude', 'gemini', 'ollama']

/** 快速配置预设（model 为可选的推荐默认模型，填入时模型为空则自动补上）
 * provider 统一为 openai：服务商均为 OpenAI 兼容协议，由 baseUrl 区分 */
const QUICK_PRESETS: Record<string, { name: string; provider: ProviderType; baseUrl: string; desc: string; model?: string }> = {
  deepseek: { name: 'DeepSeek', provider: 'openai', baseUrl: 'https://api.deepseek.com', desc: '高性价比' },
  groq: { name: 'Groq', provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1', desc: '极速推理' },
  kimi: { name: 'Kimi', provider: 'openai', baseUrl: 'https://api.moonshot.cn/v1', desc: '长上下文' },
  zhipu: { name: '智谱', provider: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', desc: '清华系' },
  siliconflow: { name: '硅基流动', provider: 'openai', baseUrl: 'https://api.siliconflow.cn/v1', desc: '多模型' },
  dashscope: { name: '阿里百炼', provider: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', desc: '通义千问' },
  openai: { name: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', desc: 'GPT 系列' },
  ollama: { name: 'Ollama', provider: 'ollama', baseUrl: 'http://localhost:11434', desc: '本地运行' },
  openrouter: { name: 'OpenRouter', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', desc: '一个 key 全模型' },
  opencodeGo: { name: 'OpenCode Go', provider: 'openai', baseUrl: 'https://opencode.ai/zen/go/v1', desc: '低价订阅', model: 'glm-5.2' },
} as const

type PresetKey = keyof typeof QUICK_PRESETS

const TABS = [
  { key: 'chat', label: '对话 API', icon: Plug },
  { key: 'tts', label: 'TTS', icon: Volume2 },
  { key: 'image', label: '生图', icon: Image },
  { key: 'vision', label: '识图', icon: EyeIcon },
  { key: 'semantic', label: '智能匹配', icon: Brain },
] as const

type TabKey = (typeof TABS)[number]['key']

/** 解析上下文长度输入，支持 128k/128K/1m/1M 简写 */
function parseContextInput(value: string): number {
  const trimmed = value.trim()
  if (!trimmed) return 0
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(k|m)?$/i)
  if (!match) return Number(trimmed) || 0
  const num = parseFloat(match[1])
  const unit = match[2]?.toLowerCase()
  if (unit === 'k') return Math.round(num * 1000)
  if (unit === 'm') return Math.round(num * 1000000)
  return num
}

/** 格式化上下文长度为可读字符串 */
function formatContextLength(n: number): string {
  if (!n || n <= 0) return ''
  if (n >= 1000000) {
    const v = n / 1000000
    return v % 1 === 0 ? `${v}M` : `${v.toFixed(1)}M`
  }
  if (n >= 1000) {
    const v = n / 1000
    return v % 1 === 0 ? `${v}K` : `${v.toFixed(1)}K`
  }
  return String(n)
}

export function ApiPage() {
  const {
    settings,
    updateSettings,
    addProfile,
    updateProfile,
    deleteProfile,
    setActiveProfileId,
    getActiveProfile,
    saveStatus,
    saveError,
  } = useSettingsStore()
  useSemanticConvergenceNotice()

  const [tab, setTab] = usePersistentState<TabKey>('api-active-tab', 'chat', {
    validate: (value): value is TabKey => TABS.some((item) => item.key === value),
  })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [contextRawInput, setContextRawInput] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [proxyError, setProxyError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<
    { success: boolean; models?: string[]; error?: string } | null
  >(null)
  const [embedTestBusy, setEmbedTestBusy] = useState(false)
  const [embedTestResult, setEmbedTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  // 编辑表单临时状态
  const [editForm, setEditForm] = useState<ConnectionProfile>({
    id: '',
    name: '',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    apiKey: '',
    maxContext: 131072,
  })

  const activeProfile = getActiveProfile()
  const isConnected = isConnectionConfigured(activeProfile)

  // UEX-P1-24：落盘失败必须在 /api 页可见（saveStatus/saveError 原先仅设置页顶栏消费）
  useEffect(() => {
    if (saveStatus === 'error' && saveError) {
      pushToast({ variant: 'error', title: '模型配置保存失败', description: saveError, requestId: 'api-save-error' })
    }
  }, [saveStatus, saveError])

  // UEX-P1-25：切换编辑目标前的未保存修改保护（dirty 比对 + ConfirmDialog 确认）
  const editBaselineRef = useRef<{ form: ConnectionProfile; context: string } | null>(null)
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null)

  const isEditDirty = () => {
    const baseline = editBaselineRef.current
    if (!baseline) return false
    return (
      JSON.stringify(editForm) !== JSON.stringify(baseline.form)
      || (contextRawInput || '') !== baseline.context
    )
  }

  /** 切换编辑目标（换卡/折叠/新建）统一走此守卫，避免未保存输入被静默丢弃 */
  const guardEditSwitch = (action: () => void) => {
    if (isEditDirty()) setPendingSwitch(() => action)
    else action()
  }

  const resetForm = () => {
    setEditForm({ id: '', name: '', provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '', maxContext: 131072 })
    setContextRawInput('')
    setShowKey(false)
    setTestResult(null)
    setNameError(null)
    setProxyError(null)
    setEditingId(null)
    editBaselineRef.current = null
  }

  const openEdit = (p: ConnectionProfile) => {
    // UEX-P1-25：记录基线快照供 dirty 比对
    editBaselineRef.current = { form: { ...p }, context: formatContextLength(p.maxContext) }
    setEditForm({ ...p })
    setContextRawInput(formatContextLength(p.maxContext))
    setEditingId(p.id)
    setShowAdd(false)
    setShowKey(false)
    setTestResult(null)
    setNameError(null)
    setProxyError(null)
  }

  const openAdd = () => {
    resetForm()
    setShowAdd(true)
  }

  const handleSave = () => {
    const name = editForm.name.trim()
    if (!name) {
      setNameError('请填写连接名称')
      nameInputRef.current?.focus()
      return
    }
    const mode: ProxyMode = editForm.proxyMode ?? 'inherit'
    const trimmedProxy = editForm.proxyUrl?.trim() ?? ''
    if (mode === 'custom' && trimmedProxy) {
      const err = validateProxyUrl(trimmedProxy)
      if (err) {
        setProxyError(err)
        return
      }
    }
    // 在保存前同步上下文长度（用户可能未触发 blur 直接点了保存）
    const maxContext = contextRawInput.trim()
      ? parseContextInput(contextRawInput)
      : editForm.maxContext
    const profile: ConnectionProfile = {
      ...editForm,
      name,
      maxContext,
      proxyMode: mode === 'inherit' ? undefined : mode,
      proxyUrl: mode === 'custom' ? (trimmedProxy || undefined) : undefined,
    }
    if (editingId) {
      updateProfile(editingId, profile)
    } else {
      addProfile(profile)
      setShowAdd(false)
    }
    resetForm()
    // UEX-P1-24：保存成功就地反馈
    pushToast({ variant: 'success', title: editingId ? '连接已保存' : '连接已创建', description: name })
  }

  const [deleteProfileId, setDeleteProfileId] = useState<string | null>(null)
  const handleDelete = (id: string) => {
    setDeleteProfileId(id)
  }
  const confirmDeleteProfile = () => {
    if (deleteProfileId) {
      deleteProfile(deleteProfileId)
      if (editingId === deleteProfileId) {
        resetForm()
      }
    }
    setDeleteProfileId(null)
  }

  const handleTest = async () => {
    const mode: ProxyMode = editForm.proxyMode ?? 'inherit'
    if (mode === 'custom' && editForm.proxyUrl?.trim()) {
      const err = validateProxyUrl(editForm.proxyUrl)
      if (err) {
        setProxyError(err)
        setTestResult({ success: false, error: err })
        return
      }
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.ai.testConnection({
        type: editForm.provider,
        apiKey: editForm.apiKey,
        baseUrl: editForm.baseUrl,
        model: editForm.model || 'gpt-4o-mini',
        proxyUrl: resolveProfileProxyUrl(editForm, settings.chatProxyUrl) ?? '',
      })
      setTestResult(res)
    } catch (err) {
      setTestResult({ success: false, error: err instanceof Error ? err.message : '未知错误' })
    } finally {
      setTesting(false)
    }
  }

  /** 测试语义检索当前使用的本地或远程向量来源。 */
  const handleEmbedTest = async () => {
    const trigger = settings.semanticTrigger
    if (!trigger) return
    let effective = trigger
    if (trigger.provider !== 'local' && trigger.profileId) {
      const profile = settings.connectionProfiles.find((item) => item.id === trigger.profileId)
      if (profile) {
        effective = {
          ...trigger,
          provider: profile.provider === 'ollama' ? 'ollama' : 'openai',
          baseUrl: profile.baseUrl,
          apiKey: profile.apiKey ?? '',
        }
      }
    }
    setEmbedTestBusy(true)
    setEmbedTestResult(null)
    try {
      const result = await window.api.embedding.test({
        provider: effective.provider,
        baseUrl: effective.baseUrl,
        model: effective.model,
        apiKey: effective.apiKey ?? '',
      })
      setEmbedTestResult(result.ok
        ? { ok: true, text: `连接成功，向量维度 ${result.dim}` }
        : { ok: false, text: result.error || '连接失败' })
    } catch (error) {
      setEmbedTestResult({ ok: false, text: error instanceof Error ? error.message : '连接失败' })
    } finally {
      setEmbedTestBusy(false)
    }
  }

  const applyPreset = (key: PresetKey) => {
    const preset = QUICK_PRESETS[key]
    setEditForm((f) => ({
      ...f,
      // 名称为空时自动填充预设名，避免快速填入后保存按钮仍禁用
      name: f.name.trim() ? f.name : preset.name,
      provider: preset.provider,
      baseUrl: preset.baseUrl,
      // 模型为空时自动填入预设推荐模型（如 OpenCode Go → glm-5.2）
      model: f.model.trim() ? f.model : (preset.model ?? ''),
    }))
    setNameError(null)
    setTestResult(null)
  }

  /** 模型列表中存在但当前协议/上游不可用的模型及原因（OpenCode Go 全量实测） */
  const MODEL_NOTES: Record<string, { disabled: boolean; note: string }> = {
    'gpt-5.6-luna': { disabled: true, note: '仅支持 /responses 端点，当前协议不可用' },
    'mimo-v2-pro': { disabled: true, note: '已弃用，建议迁移 mimo-v2.5-pro' },
    'mimo-v2-omni': { disabled: true, note: '已弃用，建议迁移 mimo-v2.5' },
    'grok-4.5': { disabled: true, note: '上游暂不可用（Router.Unavailable）' },
    'hy3-preview': { disabled: true, note: '上游暂不可用（ModelNotFound）' },
  }

  const renderModelChip = (m: string) => {
    const info = MODEL_NOTES[m]
    const disabled = info?.disabled ?? false
    return (
      <button
        key={m}
        disabled={disabled}
        onClick={() => setEditForm((f) => ({ ...f, model: m }))}
        title={info?.note}
        className={cn(
          'px-2 py-0.5 rounded text-xs font-mono border transition-colors',
          disabled
            ? 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-muted line-through cursor-not-allowed'
            : editForm.model === m
              ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
              : 'border-tavern-border-soft bg-tavern-bg-soft hover:border-tavern-border text-tavern-text-soft'
        )}
      >
        {m}
      </button>
    )
  }

  const providerLabel = (p: ProviderType) => PROVIDER_INFO[p].name

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* 顶栏 */}
      <header className="flex items-center justify-between px-4 h-14 border-b border-tavern-border-soft bg-tavern-bg-soft shrink-0">
        <div className="flex items-center gap-2">
          <Plug className="w-5 h-5 text-tavern-accent" />
          <h1 className="font-display text-lg font-bold">模型</h1>
        </div>
        {/* 当前活跃状态 */}
        <div className="flex items-center gap-2 text-xs">
          <span
            className={cn(
              'w-2 h-2 rounded-full',
              isConnected ? 'bg-tavern-success animate-pulse-soft' : 'bg-tavern-danger'
            )}
          />
          <span className="text-tavern-text-soft">
            {isConnected && activeProfile
              ? `${activeProfile.model || '未选模型'}`
              : '未连接'}
          </span>
        </div>
      </header>

      {/* Tab 导航 */}
      <div className="flex overflow-x-auto px-4 pt-2 gap-1 border-b border-tavern-border-soft bg-tavern-bg-soft">
        {TABS.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-2 rounded-t-lg text-sm font-medium transition-colors -mb-px',
                tab === t.key
                  ? 'border border-b-0 border-tavern-border-soft bg-tavern-bg text-tavern-accent'
                  : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover/50'
              )}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          )
        })}
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'chat' && (
          <div className="space-y-3">{renderChatProfiles()}</div>
        )}
        {tab === 'tts' && (
          <div>
            <h3 className="font-display text-sm font-semibold mb-3 text-tavern-text-soft flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-tavern-accent" />TTS 语音合成模型
            </h3>
            <TTSModelsSection />
          </div>
        )}
        {tab === 'image' && (
          <div>
            <h3 className="font-display text-sm font-semibold mb-3 text-tavern-text-soft flex items-center gap-2">
              <Image className="w-4 h-4 text-tavern-accent" />文本生图模型
            </h3>
            <ImageGenModelsSection />
          </div>
        )}
        {tab === 'vision' && (
          <div>
            <h3 className="font-display text-sm font-semibold mb-3 text-tavern-text-soft flex items-center gap-2">
              <EyeIcon className="w-4 h-4 text-tavern-accent" />识图模型
            </h3>
            <VisionModelsSection />
          </div>
        )}
        {tab === 'semantic' && (
          <div className="mx-auto max-w-5xl">
            <SemanticRetrievalSection
              settings={settings}
              updateSettings={updateSettings}
              embedTestBusy={embedTestBusy}
              embedTestResult={embedTestResult}
              handleEmbedTest={handleEmbedTest}
            />
          </div>
        )}
      </div>
    </div>
  )

  function renderProxyField() {
    const mode: ProxyMode = editForm.proxyMode ?? 'inherit'
    const globalProxyDisplay = sanitizeProxyUrl(settings.chatProxyUrl)
    const liveProxyErr = mode === 'custom' ? (proxyError ?? validateProxyUrl(editForm.proxyUrl)) : null
    const options: Array<{ value: ProxyMode; label: string }> = [
      { value: 'inherit', label: '跟随全局' },
      { value: 'direct', label: '强制直连' },
      { value: 'custom', label: '自定义代理' },
    ]
    return (
      <div>
        <label className="label">代理设置</label>
        <div className="flex flex-wrap gap-1.5">
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={mode === opt.value}
              onClick={() => {
                setProxyError(null)
                setEditForm((f) => ({
                  ...f,
                  proxyMode: opt.value === 'inherit' ? undefined : opt.value,
                  ...(opt.value !== 'custom' ? { proxyUrl: undefined } : {}),
                }))
              }}
              className={cn(
                'px-2.5 py-1 rounded text-xs border transition-colors',
                mode === opt.value
                  ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
                  : 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-soft hover:border-tavern-border',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {mode === 'custom' ? (
          <div className="mt-2">
            <input
              type="text"
              aria-label="自定义代理地址"
              aria-invalid={Boolean(liveProxyErr)}
              className={cn(
                'input w-full text-xs font-mono',
                liveProxyErr && 'border-tavern-danger focus:border-tavern-danger',
              )}
              value={editForm.proxyUrl ?? ''}
              onChange={(e) => {
                const value = e.target.value
                setEditForm((f) => ({ ...f, proxyUrl: value }))
                setProxyError(null)
              }}
              placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
            />
            {liveProxyErr ? (
              <p role="alert" className="mt-1.5 text-xs text-tavern-danger">
                {liveProxyErr}
              </p>
            ) : (
              <p className="text-xs text-tavern-text-muted mt-1.5">
                支持 http://、https://、socks5://，留空则按直连处理
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-tavern-text-muted mt-1.5">
            {mode === 'direct'
              ? '此连接始终直连，忽略「设置 → 网络」中的全局对话 API 代理'
              : globalProxyDisplay
                ? `将使用全局对话 API 代理：${globalProxyDisplay}（本地地址自动直连）`
                : '当前未配置全局对话 API 代理，将直连；可在「设置 → 网络」配置全局代理'}
          </p>
        )}
      </div>
    )
  }

  function renderChatProfiles() {
    return (
      <>
        {settings.connectionProfiles.length === 0 && !showAdd ? (
          <div className="text-center py-12">
            <Plug className="w-12 h-12 text-tavern-text-muted mx-auto mb-3 opacity-30" />
            <p className="text-tavern-text-muted mb-3">还没有连接配置</p>
            <button onClick={() => guardEditSwitch(openAdd)} className="btn-primary inline-flex items-center gap-1.5">
              <Plus className="w-4 h-4" />
              添加连接
            </button>
          </div>
        ) : (
          <>
            {settings.connectionProfiles.map((p) => (
              <div
                key={p.id}
                className={cn(
                  'rounded-xl border transition-colors',
                  p.id === settings.activeProfileId
                    ? 'border-tavern-accent bg-tavern-accent-soft/30'
                    : 'border-tavern-border-soft bg-tavern-bg-card'
                )}
              >
                <div
                  className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-tavern-bg-hover/50 rounded-t-xl"
                  onClick={() => {
                    // 正在新建时忽略 profile 卡片点击，防止覆盖新建表单
                    if (showAdd) return
                    // UEX-P1-25：切换编辑目标前若表单有未保存修改，先经 ConfirmDialog 确认
                    guardEditSwitch(() => {
                      if (editingId === p.id) {
                        resetForm()
                      } else {
                        openEdit(p)
                      }
                    })
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {/* 点击圆点切换连接（模型随连接切换） */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (p.id !== settings.activeProfileId) setActiveProfileId(p.id)
                      }}
                      title={p.id === settings.activeProfileId ? '当前使用中' : '点击切换到此连接（模型跟随）'}
                      className="p-0.5 -m-0.5 rounded-full hover:bg-tavern-bg-hover transition-colors shrink-0 group/dot"
                    >
                      <Circle
                        className={cn(
                          'w-3 h-3 transition-colors',
                          p.id === settings.activeProfileId
                            ? 'text-tavern-success fill-current'
                            : 'text-tavern-text-muted group-hover/dot:text-tavern-success'
                        )}
                      />
                    </button>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-tavern-text truncate">{p.name}</div>
                      <div className="text-xs text-tavern-text-muted">
                        {providerLabel(p.provider)}{p.model ? ` · ${p.model}` : ''}
                        {p.proxyMode === 'direct' ? ' · 直连' : p.proxyMode === 'custom' && p.proxyUrl?.trim() ? ' · 自定义代理' : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {p.id === settings.activeProfileId ? (
                      <span className="text-xs px-2 py-0.5 rounded bg-tavern-accent-soft text-tavern-accent font-medium">
                        使用中
                      </span>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          setActiveProfileId(p.id)
                        }}
                        className="text-xs px-2 py-0.5 rounded border border-tavern-border-soft text-tavern-text-muted hover:text-tavern-accent hover:border-tavern-accent transition-colors"
                      >
                        启用
                      </button>
                    )}
                  </div>
                </div>

                {editingId === p.id && (
                  <div className="px-4 pb-4 pt-1 border-t border-tavern-border-soft">
                    <div className="space-y-3 mt-3">
                      <div className="flex items-start gap-2">
                        <div className="flex-1">
                          <input
                            ref={nameInputRef}
                            type="text"
                            className={cn('input text-sm', nameError && 'border-tavern-danger focus:border-tavern-danger')}
                            value={editForm.name}
                            onChange={(e) => {
                              const name = e.target.value
                              setEditForm((f) => ({ ...f, name }))
                              if (name.trim()) setNameError(null)
                            }}
                            placeholder="连接名称（如：我的DeepSeek）"
                            aria-invalid={Boolean(nameError)}
                            aria-describedby={nameError ? 'connection-name-error' : undefined}
                          />
                          {nameError && (
                            <p id="connection-name-error" role="alert" className="mt-1 text-xs text-tavern-danger">
                              {nameError}
                            </p>
                          )}
                        </div>
                        <button
                          onClick={() => handleDelete(p.id)}
                          className="p-2 rounded-lg text-tavern-text-muted hover:text-tavern-danger hover:bg-tavern-danger/10 transition-colors shrink-0"
                          title="删除"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div>
                        {/* 修复 M9：按钮组用 group 语义 + aria-pressed，label 不再悬空 */}
                        <span className="label" id="edit-provider-label">协议类型</span>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="edit-provider-label">
                          {PROVIDERS.map((pr) => (
                            <button
                              key={pr}
                              onClick={() => setEditForm((f) => ({ ...f, provider: pr }))}
                              aria-pressed={editForm.provider === pr}
                              className={cn(
                                'px-2.5 py-1 rounded text-xs border transition-colors',
                                editForm.provider === pr
                                  ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
                                  : 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-soft hover:border-tavern-border'
                              )}
                            >
                              {providerLabel(pr)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-tavern-bg border border-tavern-border-soft">
                        <div className="flex items-center gap-1 mb-1.5">
                          <Zap className="w-3 h-3 text-tavern-warning" />
                          <span className="text-xs text-tavern-text-soft">快速填入</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {(Object.keys(QUICK_PRESETS) as PresetKey[]).map((key) => (
                            <button
                              key={key}
                              onClick={() => applyPreset(key)}
                              className={cn(
                                'px-2 py-0.5 rounded text-xs border transition-colors',
                                editForm.baseUrl === QUICK_PRESETS[key].baseUrl
                                  ? 'border-[color-mix(in_srgb,var(--tavern-accent)_50%,transparent)] bg-tavern-accent-soft text-tavern-accent'
                                  : 'border-tavern-border-soft hover:border-tavern-border text-tavern-text-soft bg-tavern-bg-soft'
                              )}
                            >
                              {QUICK_PRESETS[key].name}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="label" htmlFor="edit-base-url">Base URL</label>
                          <input
                            id="edit-base-url"
                            type="text"
                            className="input text-xs font-mono"
                            value={editForm.baseUrl}
                            onChange={(e) => setEditForm((f) => ({ ...f, baseUrl: e.target.value }))}
                          />
                        </div>
                        <div>
                          <label className="label" htmlFor="edit-api-key">{PROVIDER_INFO[editForm.provider].keyLabel}</label>
                          <div className="relative">
                            <input
                              id="edit-api-key"
                              type={showKey ? 'text' : 'password'}
                              className="input text-xs pr-10"
                              value={editForm.apiKey}
                              onChange={(e) => setEditForm((f) => ({ ...f, apiKey: e.target.value }))}
                              placeholder={PROVIDER_INFO[editForm.provider].placeholder}
                              autoComplete="off"
                              spellCheck={false}
                            />
                            <button
                              type="button"
                              onClick={() => setShowKey((v) => !v)}
                              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                              aria-pressed={showKey}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-tavern-text-muted hover:text-tavern-text"
                            >
                              <MorphingIcon icon={showKey ? EyeOff : Eye} className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="label" htmlFor="edit-model">模型名称</label>
                        <input
                          id="edit-model"
                          type="text"
                          className="input text-sm"
                          value={editForm.model}
                          onChange={(e) => setEditForm((f) => ({ ...f, model: e.target.value }))}
                          placeholder="例如 gpt-4o-mini"
                        />
                      </div>

                      <div>
                        <label className="label" htmlFor="edit-context">上下文长度 (Token)</label>
                        <input
                          id="edit-context"
                          type="text"
                          className="input text-sm"
                          value={contextRawInput || formatContextLength(editForm.maxContext)}
                          onChange={(e) => setContextRawInput(e.target.value)}
                          onBlur={() => {
                            if (contextRawInput.trim()) {
                              setEditForm((f) => ({ ...f, maxContext: parseContextInput(contextRawInput) }))
                              setContextRawInput(formatContextLength(parseContextInput(contextRawInput)))
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur()
                            }
                          }}
                          placeholder="例如 128K、200K、1M"
                        />
                        <p className="text-xs text-tavern-text-muted mt-1">
                          支持 128K / 1M 简写。GPT-4o-mini: 128K, Claude: 200K, Gemini Flash: 1M
                        </p>
                      </div>

                      {renderProxyField()}

                      <div className="flex items-center gap-2">
                        <button onClick={handleTest} disabled={testing} className="btn-secondary text-xs">
                          {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                          测试连接
                        </button>
                        <button
                          onClick={handleSave}
                          title={!editForm.name.trim() ? '请先填写连接名称' : '保存连接'}
                          className="btn-primary text-xs"
                        >
                          <Check className="w-3.5 h-3.5" />
                          保存
                        </button>
                        <button
                          onClick={() => { resetForm() }}
                          className="px-3 py-1.5 text-xs text-tavern-text-muted hover:text-tavern-text"
                        >
                          取消
                        </button>

                        {testResult && (
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded',
                              testResult.success
                                ? 'text-tavern-success bg-tavern-success/10'
                                : 'text-tavern-danger bg-tavern-danger/10'
                            )}
                          >
                            {testResult.success ? (
                              <><Check className="w-3 h-3" />成功</>
                            ) : (
                              <><X className="w-3 h-3" />失败</>
                            )}
                          </span>
                        )}
                      </div>

                      {testResult && !testResult.success && testResult.error && (
                        <p className="text-xs text-tavern-danger break-all bg-tavern-danger/5 rounded px-2 py-1.5">{testResult.error}</p>
                      )}

                      {testResult?.success && testResult.models && testResult.models.length > 0 && (
                        <div>
                          <p className="text-xs text-tavern-text-muted mb-1.5">可用模型（{testResult.models.length}）：</p>
                          <div className="flex flex-wrap gap-1">
                            {testResult.models.map((m) => renderModelChip(m))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {showAdd ? (
              <div className="rounded-xl border border-tavern-accent bg-tavern-accent-soft/20">
                <div className="px-4 py-3 border-b border-tavern-border-soft flex items-center gap-2 text-sm font-medium text-tavern-accent">
                  <Plus className="w-4 h-4" />
                  新建连接
                </div>

                <div className="px-4 pb-4 pt-1">
                  <div className="space-y-3 mt-3">
                    <div>
                      <input
                        ref={nameInputRef}
                        type="text"
                        className={cn('input text-sm', nameError && 'border-tavern-danger focus:border-tavern-danger')}
                        value={editForm.name}
                        onChange={(e) => {
                          const name = e.target.value
                          setEditForm((f) => ({ ...f, name }))
                          if (name.trim()) setNameError(null)
                        }}
                        placeholder="连接名称（如：我的DeepSeek）"
                        aria-invalid={Boolean(nameError)}
                        aria-describedby={nameError ? 'connection-name-error' : undefined}
                        autoFocus
                      />
                      {nameError && (
                        <p id="connection-name-error" role="alert" className="mt-1 text-xs text-tavern-danger">
                          {nameError}
                        </p>
                      )}
                    </div>

                    <div>
                      {/* 修复 M9：按钮组用 group 语义 + aria-pressed，label 不再悬空 */}
                      <span className="label" id="add-provider-label">协议类型</span>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="add-provider-label">
                        {PROVIDERS.map((pr) => (
                          <button
                            key={pr}
                            onClick={() => setEditForm((f) => ({ ...f, provider: pr }))}
                            aria-pressed={editForm.provider === pr}
                            className={cn(
                              'px-2.5 py-1 rounded text-xs border transition-colors',
                              editForm.provider === pr
                                ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
                                : 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-soft hover:border-tavern-border'
                            )}
                          >
                            {providerLabel(pr)}
                          </button>
                        ))}
                      </div>
                      {editForm.provider === 'openai' && (
                        <p className="text-xs text-tavern-text-muted mt-1.5">
                          OpenAI 兼容覆盖 DeepSeek / Kimi / 智谱 / 硅基流动 / OpenRouter / OpenCode Go 等服务商，及本地 vLLM / LM Studio / TabbyAPI（本地地址免 Key）
                        </p>
                      )}
                    </div>

                    <div className="p-2.5 rounded-lg bg-tavern-bg border border-tavern-border-soft">
                      <div className="flex items-center gap-1 mb-1.5">
                        <Zap className="w-3 h-3 text-tavern-warning" />
                        <span className="text-xs text-tavern-text-soft">快速填入</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(Object.keys(QUICK_PRESETS) as PresetKey[]).map((key) => (
                          <button
                            key={key}
                            onClick={() => applyPreset(key)}
                            className={cn(
                              'px-2 py-0.5 rounded text-xs border transition-colors',
                              editForm.baseUrl === QUICK_PRESETS[key].baseUrl
                                ? 'border-[color-mix(in_srgb,var(--tavern-accent)_50%,transparent)] bg-tavern-accent-soft text-tavern-accent'
                                : 'border-tavern-border-soft hover:border-tavern-border text-tavern-text-soft bg-tavern-bg-soft'
                            )}
                          >
                            {QUICK_PRESETS[key].name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="label" htmlFor="add-base-url">Base URL</label>
                        <input
                          id="add-base-url"
                          type="text"
                          className="input text-xs font-mono"
                          value={editForm.baseUrl}
                          onChange={(e) => setEditForm((f) => ({ ...f, baseUrl: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="add-api-key">{PROVIDER_INFO[editForm.provider].keyLabel}</label>
                        <div className="relative">
                          <input
                            id="add-api-key"
                            type={showKey ? 'text' : 'password'}
                            className="input text-xs pr-10"
                            value={editForm.apiKey}
                            onChange={(e) => setEditForm((f) => ({ ...f, apiKey: e.target.value }))}
                            placeholder={PROVIDER_INFO[editForm.provider].placeholder}
                            autoComplete="off"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            onClick={() => setShowKey((v) => !v)}
                            aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                            aria-pressed={showKey}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-tavern-text-muted hover:text-tavern-text"
                          >
                            <MorphingIcon icon={showKey ? EyeOff : Eye} className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="label" htmlFor="add-model">模型名称</label>
                      <input
                        id="add-model"
                        type="text"
                        className="input text-sm"
                        value={editForm.model}
                        onChange={(e) => setEditForm((f) => ({ ...f, model: e.target.value }))}
                        placeholder="例如 gpt-4o-mini"
                      />
                    </div>

                    <div>
                      <label className="label" htmlFor="add-context">上下文长度 (Token)</label>
                      <input
                        id="add-context"
                        type="text"
                        className="input text-sm"
                        value={contextRawInput || formatContextLength(editForm.maxContext)}
                        onChange={(e) => setContextRawInput(e.target.value)}
                        onBlur={() => {
                          if (contextRawInput.trim()) {
                            setEditForm((f) => ({ ...f, maxContext: parseContextInput(contextRawInput) }))
                            setContextRawInput(formatContextLength(parseContextInput(contextRawInput)))
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur()
                          }
                        }}
                        placeholder="例如 128K、200K、1M"
                      />
                    </div>

                    {renderProxyField()}

                    <div className="flex items-center gap-2">
                      <button onClick={handleTest} disabled={testing} className="btn-secondary text-xs">
                        {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                        测试连接
                      </button>
                      <button
                        onClick={handleSave}
                        title={!editForm.name.trim() ? '请先填写连接名称' : '保存连接'}
                        className="btn-primary text-xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                        保存
                      </button>
                      <button
                        onClick={() => { setShowAdd(false); resetForm() }}
                        className="px-3 py-1.5 text-xs text-tavern-text-muted hover:text-tavern-text"
                      >
                        取消
                      </button>

                      {testResult && (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded',
                            testResult.success ? 'text-tavern-success bg-tavern-success/10' : 'text-tavern-danger bg-tavern-danger/10'
                          )}
                        >
                          {testResult.success ? (<><Check className="w-3 h-3" />成功</>) : (<><X className="w-3 h-3" />失败</>)}
                        </span>
                      )}
                    </div>

                    {testResult && !testResult.success && testResult.error && (
                      <p className="text-xs text-tavern-danger break-all bg-tavern-danger/5 rounded px-2 py-1.5">{testResult.error}</p>
                    )}

                    {testResult?.success && testResult.models && testResult.models.length > 0 && (
                      <div>
                        <p className="text-xs text-tavern-text-muted mb-1.5">可用模型（{testResult.models.length}）：</p>
                        <div className="flex flex-wrap gap-1">
                          {testResult.models.map((m) => renderModelChip(m))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <button
                onClick={() => guardEditSwitch(openAdd)}
                className="w-full flex items-center justify-center gap-1.5 py-3 rounded-xl border-2 border-dashed border-tavern-border-soft text-tavern-text-muted hover:border-tavern-accent hover:text-tavern-accent transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span className="text-sm">添加连接</span>
              </button>
            )}
          </>
        )}
        <ConfirmDialog
          open={!!deleteProfileId}
          onClose={() => setDeleteProfileId(null)}
          onConfirm={confirmDeleteProfile}
          title="删除连接"
          message="确定删除该 API 连接吗？依赖它的聊天、翻译、生图请求会失败；若为当前使用连接将自动切换到其余连接。"
          confirmText="删除"
          danger
        />
        {/* UEX-P1-25：未保存修改确认（统一 ConfirmDialog） */}
        <ConfirmDialog
          open={!!pendingSwitch}
          onClose={() => setPendingSwitch(null)}
          onConfirm={() => {
            pendingSwitch?.()
            setPendingSwitch(null)
          }}
          title="放弃未保存的修改？"
          message="当前连接表单有未保存的修改，切换编辑目标后这些修改将丢失。确定放弃吗？"
          confirmText="放弃修改"
          cancelText="继续编辑"
          danger
        />
      </>
    )
  }
}
