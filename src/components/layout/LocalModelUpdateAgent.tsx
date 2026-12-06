import { useEffect, useRef } from 'react'
import { useSettingsStore } from '../../store/useSettingsStore'
import { planModelUpdates, whenIdle } from '../../lib/localModelUpdates'

/**
 * 模型自动更新的执行端：策略已固定为 'auto'（设置页不再提供选择），应用启动时
 * 安装目录新版本，自检就绪后自动切换默认模型，并延迟到空闲重建索引（固定策略）。
 * 零配置收敛 A3：无默认模型时主进程首启静默准备内置离线包，本组件负责就绪后
 * 设为默认（forceLocal 不劫持已绑定连接档案的远程 embeddings 配置）。
 */
export function LocalModelUpdateAgent() {
  const pendingAutoActivate = useRef(new Map<string, string>())
  const pendingInitial = useRef(false)
  const busy = useRef(false)

  useEffect(() => {
    const api = window.api?.localModel
    if (!api) return
    let disposed = false

    const activateNewVersion = async (modelId: string, version: string, forceLocal = false) => {
      busy.current = true
      try {
        const result = await api.activate(modelId, version)
        if (!result.ok) return
        const store = useSettingsStore.getState()
        const trigger = store.settings.semanticTrigger
        if (trigger?.provider === 'local' || (forceLocal && !trigger?.profileId)) {
          store.updateSettings({ semanticTrigger: { threshold: 0.3, maxResults: 3, ...trigger, enabled: true, provider: 'local', baseUrl: '', apiKey: '', profileId: null, model: `${modelId}@${version}` } })
        }
        const prefs = store.settings.localModels
        if (prefs?.autoIndex) whenIdle(() => { void window.api.localModel.rebuildIndexes() })
      } catch { /* 切换失败保持旧版本可用，用户可在模型中心手动处理 */ } finally {
        busy.current = false
      }
    }

    const applyPlan = async () => {
      if (busy.current) return
      const prefs = useSettingsStore.getState().settings.localModels
      if (!prefs) return
      try {
        const installed = await api.installed()
        const active = installed.find((item) => item.active)
        if (!active && prefs.retrievalMode !== 'lexical') {
          // 首启准备可能已就绪（错过 progress 事件）：直接就绪模型设默认；否则等 import/install ready。
          const ready = installed.find((item) => ['ready', 'in_use'].includes(item.state))
          if (ready) void activateNewVersion(ready.manifest.id, ready.manifest.version, true)
          else pendingInitial.current = true
        }
        const catalog = await api.catalog()
        const plan = planModelUpdates(catalog, 'auto')
        pendingAutoActivate.current.clear()
        for (const update of plan.activate) void activateNewVersion(update.modelId, update.version)
        for (const update of plan.install) {
          if (update.replacesActive) pendingAutoActivate.current.set(update.modelId, update.version)
          await api.install(update.modelId, update.version).catch(() => {})
        }
      } catch { /* 目录读取失败时保持现状，下次启动重试 */ }
    }

    void applyPlan()
    const unsubscribe = api.onProgress(({ task }) => {
      if (disposed || busy.current) return
      if (task.kind !== 'install' && task.kind !== 'import') return
      if (task.state !== 'ready') return
      if (pendingAutoActivate.current.get(task.modelId) === task.version) {
        pendingAutoActivate.current.delete(task.modelId)
        void activateNewVersion(task.modelId, task.version)
        return
      }
      if (pendingInitial.current) {
        pendingInitial.current = false
        void activateNewVersion(task.modelId, task.version, true)
      }
    })
    return () => { disposed = true; unsubscribe() }
  }, [])

  return null
}