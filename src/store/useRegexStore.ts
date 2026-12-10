import { create } from 'zustand'
import type { RegexRule } from '../../shared/types'

interface RegexStoreState {
  rules: RegexRule[]
  loaded: boolean
  loading: boolean
  loadRules: () => Promise<RegexRule[]>
  refreshRules: () => Promise<RegexRule[]>
  setRules: (rules: RegexRule[]) => void
}

/**
 * 渲染层正则规则缓存（供对话气泡展示层实时执行 `stage === 'markdown'` 规则，
 * 避免每条消息挂载都触发 IPC 读盘）。
 */
export const useRegexStore = create<RegexStoreState>((set, get) => ({
  rules: [],
  loaded: false,
  loading: false,
  loadRules: async () => {
    const state = get()
    if (state.loaded || state.loading) return state.rules
    return state.refreshRules()
  },
  refreshRules: async () => {
    set({ loading: true })
    try {
      const list = await window.api.regex.list()
      const safe = Array.isArray(list) ? list : []
      set({ rules: safe, loaded: true, loading: false })
      return safe
    } catch {
      set({ loading: false })
      return get().rules
    }
  },
  setRules: (rules) => set({ rules, loaded: true, loading: false }),
}))
