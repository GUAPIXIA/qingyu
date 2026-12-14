import { useEffect, useRef, useState } from 'react'
import { Brain } from 'lucide-react'
import type { InstalledLocalModel, LocalModelTaskSnapshot } from '../../../shared/localModels'
import type { SemanticTriggerConfig, Settings } from '../../../shared/types'
import { SectionCard, Toggle } from '../../components/common/SettingsShared'
import { SEMANTIC_LABELS } from '../../lib/semanticLabels'
import { cn } from '../../lib/utils'
import { LocalModelsSection } from './LocalModelsSection'
import { SemanticSection } from './SemanticSection'

interface Props {
  settings: Settings
  updateSettings: (partial: Partial<Settings>) => void
  embedTestBusy: boolean
  embedTestResult: { ok: boolean; text: string } | null
  handleEmbedTest: () => void
}

function defaultTrigger(current?: SemanticTriggerConfig): SemanticTriggerConfig {
  return current ?? {
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434',
    model: 'nomic-embed-text',
    apiKey: '',
    thresholdMode: 'auto',
    threshold: 0.3,
    maxResults: 3,
  }
}

/** 零配置收敛 B2：主视图仅「一个开关 + 一行状态」，驾驶舱下沉「高级」折叠；失败时状态行一键修复。 */
export function SemanticRetrievalSection(props: Props) {
  const { settings, updateSettings, embedTestBusy, embedTestResult, handleEmbedTest } = props
  const preferences = settings.localModels ?? {
    retrievalMode: 'auto' as const,
    autoIndex: true,
    updatePolicy: 'auto' as const,
    idleOnly: true,
    batchSize: 8,
  }
  const trigger = defaultTrigger(settings.semanticTrigger)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [installed, setInstalled] = useState<InstalledLocalModel[]>([])
  const [tasks, setTasks] = useState<LocalModelTaskSnapshot[]>([])
  const advancedRef = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const api = window.api?.localModel
    if (!api) return
    let disposed = false
    const refresh = () => {
      void Promise.all([api.installed(), api.tasks()])
        .then(([nextInstalled, nextTasks]) => {
          if (!disposed) { setInstalled(nextInstalled); setTasks(nextTasks) }
        })
        .catch(() => {})
    }
    refresh()
    const unsubscribe = api.onProgress(() => refresh())
    return () => { disposed = true; unsubscribe() }
  }, [])

  /** 语义检索是否生效（开关开且策略非仅词法） */
  const semanticActive = trigger.enabled && preferences.retrievalMode !== 'lexical'
  const activeModel = installed.find((item) => item.active)
  const failedTask = tasks.find((task) => (task.kind === 'install' || task.kind === 'import') && ['failed', 'corrupted'].includes(task.state))

  const status = !semanticActive
    ? { label: '已关闭', detail: '世界书按关键词与 BM25 匹配', repair: false }
    : !activeModel && failedTask
      ? { label: SEMANTIC_LABELS.statusError, detail: failedTask.error ?? '模型准备失败', repair: true }
      : activeModel || trigger.provider !== 'local'
        ? { label: SEMANTIC_LABELS.statusReady, detail: trigger.provider === 'local' ? (activeModel?.manifest.displayName ?? trigger.model) : (trigger.model || '远程 embeddings') }
        : { label: SEMANTIC_LABELS.statusPreparing, detail: '默认模型正在后台准备，期间使用关键词匹配', repair: false }

  /** 总开关：关闭同步为仅词法；开启时自动推导来源（本地默认模型优先，其次连接档案）。 */
  const setSemanticEnabled = async (enabled: boolean) => {
    setMessage(null)
    if (!enabled) {
      updateSettings({
        localModels: { ...preferences, retrievalMode: 'lexical' },
        semanticTrigger: { ...trigger, enabled: false },
      })
      return
    }
    try {
      const installedModels = await window.api.localModel.installed()
      const active = installedModels.find((item) => item.active)
      if (active) {
        updateSettings({
          localModels: { ...preferences, retrievalMode: 'auto' },
          semanticTrigger: {
            ...trigger,
            enabled: true,
            provider: 'local',
            baseUrl: '',
            apiKey: '',
            profileId: null,
            model: `${active.manifest.id}@${active.manifest.version}`,
          },
        })
        return
      }
      const profile = settings.connectionProfiles[0]
      if (profile) {
        const provider = profile.provider === 'ollama' ? 'ollama' as const : 'openai' as const
        updateSettings({
          localModels: { ...preferences, retrievalMode: 'auto' },
          semanticTrigger: {
            ...trigger,
            enabled: true,
            provider,
            profileId: profile.id,
            baseUrl: profile.baseUrl,
            apiKey: profile.apiKey ?? '',
            model: trigger.provider === provider && trigger.model
              ? trigger.model
              : provider === 'ollama' ? 'nomic-embed-text' : 'text-embedding-3-small',
          },
        })
        return
      }
      // 没有可用向量来源：保持开启，运行时词法兜底；模型就绪后自动生效（零配置收敛 A5）。
      updateSettings({
        localModels: { ...preferences, retrievalMode: 'auto' },
        semanticTrigger: { ...trigger, enabled: true },
      })
      setMessage({ ok: true, text: '当前没有可用的向量来源，正在使用关键词匹配；模型就绪后自动启用。' })
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : '无法启用语义检索' })
    }
  }

  return (
    <SectionCard title={SEMANTIC_LABELS.cardTitle} icon={<Brain className="h-4 w-4" />} storageKey="semantic-retrieval">
      <div className="mt-3 space-y-4">
        <div className="flex flex-col gap-3 rounded-lg border border-tavern-border-soft bg-tavern-bg-hover/45 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-tavern-text-muted">当前状态</p>
            <p className="mt-1 text-sm font-medium text-tavern-text">
              {status.label}
              {status.repair && (
                <button
                  className="ml-2 text-xs font-medium text-tavern-accent hover:underline"
                  onClick={() => { if (advancedRef.current) advancedRef.current.open = true }}
                >
                  {SEMANTIC_LABELS.repair}
                </button>
              )}
            </p>
            <p className="mt-0.5 text-xs text-tavern-text-muted">{status.detail}</p>
          </div>
          {/* 修复 L3：整行 label 可点击切换 */}
          <label className="flex items-center gap-3 cursor-pointer">
            <Toggle
              checked={semanticActive}
              onChange={(value) => { void setSemanticEnabled(value) }}
              label={SEMANTIC_LABELS.toggle}
            />
            <span className="text-xs font-medium text-tavern-text">{SEMANTIC_LABELS.toggle} {semanticActive ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        {message && <p className={cn('text-xs', message.ok ? 'text-tavern-success' : 'text-tavern-danger')}>{message.text}</p>}

        <details ref={advancedRef} className="rounded-lg border border-tavern-border-soft">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">{SEMANTIC_LABELS.advanced}</summary>
          <div className="space-y-6 border-t border-tavern-border-soft p-3">
            <section className="space-y-3" aria-labelledby="semantic-source-heading">
              <div>
                <h3 id="semantic-source-heading" className="text-sm font-medium">向量来源与召回</h3>
                <p className="mt-0.5 text-xs text-tavern-text-muted">当前来源与世界书召回范围。</p>
              </div>
              <SemanticSection
                settings={settings}
                updateSettings={updateSettings}
                embedTestBusy={embedTestBusy}
                embedTestResult={embedTestResult}
                handleEmbedTest={handleEmbedTest}
              />
            </section>

            <section className="space-y-3 border-t border-tavern-border-soft pt-4" aria-labelledby="local-model-heading">
              <div>
                <h3 id="local-model-heading" className="text-sm font-medium">本地模型与索引</h3>
                <p className="mt-0.5 text-xs text-tavern-text-muted">下载安装并设为默认后参与本地检索。</p>
              </div>
              <LocalModelsSection embedded settings={settings} updateSettings={updateSettings} />
            </section>
          </div>
        </details>
      </div>
    </SectionCard>
  )
}