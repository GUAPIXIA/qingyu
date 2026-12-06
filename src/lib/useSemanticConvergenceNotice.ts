import { useEffect } from 'react'
import { useSettingsStore } from '../store/useSettingsStore'
import { pushToast } from '../store/useToastStore'

/**
 * 零配置收敛 A4：迁移（v5→v6）把智能匹配默认开启后，首次进入设置页给一条可关闭 toast。
 * 一次性：展示即清除持久化标记（semanticConvergenceNoticePending），刷新/重进不再重复；
 * 显式 lexical 关闭的迁移用户不置标记，故不会看到此提示。
 */
export function useSemanticConvergenceNotice(): void {
  const loaded = useSettingsStore((s) => s.loaded)
  const pending = useSettingsStore((s) => s.settings.semanticConvergenceNoticePending)
  const updateSettings = useSettingsStore((s) => s.updateSettings)

  useEffect(() => {
    if (!loaded || !pending) return
    pushToast({
      variant: 'info',
      title: '智能匹配已默认开启',
      description: '可在设置中关闭',
      durationMs: 8000,
      requestId: 'semantic-convergence-notice',
    })
    updateSettings({ semanticConvergenceNoticePending: false })
  }, [loaded, pending, updateSettings])
}