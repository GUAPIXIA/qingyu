import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from 'react'
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import { Eye } from 'lucide-react'
import { useSettingsStore } from './store/useSettingsStore'
import { useCharacterStore } from './store/useCharacterStore'
import { useChatStore } from './store/useChatStore'
import { useGroupChatStore } from './store/useGroupChatStore'
import { useSessionSync } from './hooks/useSessionSync'
import { applyThemeToDocument } from './lib/themeTransition'
import { BUILTIN_FONTS } from './utils/defaults'
import { logError } from './lib/logger'
import { pushToast } from './store/useToastStore'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { PageFallback } from './components/common/PageFallback'
import { MainLayout } from './components/layout/MainLayout'
import { ChatPage } from './pages/ChatPage'
import { CommandPalette } from './components/common/CommandPalette'
import { hasOpenOverlay } from './lib/overlayRegistry'
import { getWindowControls, type MenuCommand } from './lib/windowControls'
// 优化：非首屏页面路由懒加载（拆包，减小初始 bundle；
// ChatPage 为默认路由保持静态导入）
function lazyPage(importer: () => Promise<Record<string, unknown>>, name: string) {
  return lazy(async () => ({ default: (await importer())[name] as ComponentType }))
}
const CharactersPage = lazyPage(() => import('./pages/CharactersPage'), 'CharactersPage')
const CharacterCreatePage = lazyPage(() => import('./pages/CharacterCreatePage'), 'CharacterCreatePage')
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'), 'SettingsPage')
const LorebookPage = lazyPage(() => import('./pages/LorebookPage'), 'LorebookPage')
const GroupChatPage = lazyPage(() => import('./pages/GroupChatPage'), 'GroupChatPage')
const ApiPage = lazyPage(() => import('./pages/ApiPage'), 'ApiPage')
const HelpPage = lazyPage(() => import('./pages/HelpPage'), 'HelpPage')
const RegexPage = lazyPage(() => import('./pages/RegexPage'), 'RegexPage')
const QuickRepliesPage = lazyPage(() => import('./pages/QuickRepliesPage'), 'QuickRepliesPage')
const PersonasPage = lazyPage(() => import('./pages/PersonasPage'), 'PersonasPage')
const PresetsPage = lazyPage(() => import('./pages/PresetsPage'), 'PresetsPage')
const UsagePage = lazyPage(() => import('./pages/UsagePage'), 'UsagePage')
const McpPage = lazyPage(() => import('./pages/McpPage'), 'McpPage')
const AnnouncementsPage = lazyPage(() => import('./pages/AnnouncementsPage'), 'AnnouncementsPage')

export default function App() {
  const navigate = useNavigate()
  const { settings, loadSettings } = useSettingsStore()
  const { loadCharacters } = useCharacterStore()
  const [paletteOpen, setPaletteOpen] = useState(false)

  // 阶段 0c：会话变更事件总线订阅（PC 双窗口同步）
  useSessionSync()

  // 初始化加载
  useEffect(() => {
    loadSettings()
    loadCharacters()
  }, [loadSettings, loadCharacters])

  // 应用退出前立即刷新待保存的设置（绕过 300ms 防抖）
  useEffect(() => {
    const handleBeforeUnload = () => {
      useSettingsStore.getState().flushSettings()
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  // L-03 修复：应用主题 + 监听系统主题变化
  useEffect(() => {
    applyThemeToDocument(settings.theme)

    // 修复 M11：把解析后的明暗同步给主进程，供下次启动选择窗口背景色（消除白闪/黑闪）
    const notifyTheme = () => {
      const resolved = settings.theme === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : settings.theme
      getWindowControls()?.setTheme?.(resolved)
    }
    notifyTheme()

    // system 模式下监听系统主题变化
    if (settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const handler = () => { applyThemeToDocument('system'); notifyTheme() }
      mq.addEventListener('change', handler)
      return () => mq.removeEventListener('change', handler)
    }
  }, [settings.theme])

  // 主题色 + 字体大小（独立 effect，避免频繁切换时重新注册 listener）
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('theme-amber', 'theme-emerald', 'theme-ocean', 'theme-rose', 'theme-purple', 'theme-cyan')
    root.classList.add(`theme-${settings.themeColor}`)
    root.classList.remove('font-compact', 'font-comfortable', 'font-loose')
    if (settings.fontSize === 'custom') {
      root.style.setProperty('--font-size-base', `${settings.fontSizeCustom || 16}px`)
      root.style.fontSize = `${settings.fontSizeCustom || 16}px`
    } else {
      root.style.removeProperty('--font-size-base')
      root.style.fontSize = ''
      root.classList.add(`font-${settings.fontSize}`)
    }
  }, [settings.themeColor, settings.fontSize, settings.fontSizeCustom])

  // 字体族应用 + 自定义字体 @font-face 注入（font-display: swap 避免加载卡顿）
  useEffect(() => {
    const applyFont = async () => {
      const fontFamily = settings.fontFamily ?? 'system'
      const customFontId = settings.customFontId ?? null

      let styleEl = document.getElementById('custom-fonts') as HTMLStyleElement | null

      // 内置字体
      const builtin = BUILTIN_FONTS.find(f => f.value === fontFamily)
      if (builtin) {
        document.body.style.fontFamily = builtin.family
        // 清理自定义字体样式
        if (styleEl) {
          styleEl.textContent = ''
        }
        return
      }

      // 自定义字体
      if (customFontId) {
        try {
          const fontPath = await window.api.font.getFontPath(customFontId)
          if (!fontPath) {
            // 字体文件不存在，回退系统默认
            document.body.style.fontFamily = BUILTIN_FONTS[0].family
            return
          }
          // 注入 @font-face（font-display: swap：加载前用系统字体，加载后切换）
          if (!styleEl) {
            styleEl = document.createElement('style')
            styleEl.id = 'custom-fonts'
            document.head.appendChild(styleEl)
          }
          styleEl.textContent = `@font-face { font-family: "${fontFamily}"; src: url("${fontPath}"); font-display: swap; }`
          document.body.style.fontFamily = `"${fontFamily}", sans-serif`
        } catch (e) {
          logError('App:applyCustomFont', e)
          document.body.style.fontFamily = BUILTIN_FONTS[0].family
        }
      } else {
        document.body.style.fontFamily = BUILTIN_FONTS[0].family
      }
    }
    applyFont()
  }, [settings.fontFamily, settings.customFontId])

  // 全局错误兜底：捕获未处理的 Promise rejection 和渲染进程异常
  useEffect(() => {
    // 修复 M12：人话摘要 + 「复制错误详情」动作，替代直接抛原始异常文本
    const reportUnexpected = (raw: string, requestId: string) => {
      pushToast({
        variant: 'error',
        title: '应用遇到意外问题',
        description: '刚才的操作可能未完成，可重试；若反复出现请重启应用。',
        requestId,
        action: {
          label: '复制错误详情',
          onClick: () => {
            navigator.clipboard?.writeText(raw).then(
              () => pushToast({ variant: 'success', title: '错误详情已复制', requestId: 'err-copied' }),
              () => pushToast({ variant: 'error', title: '复制失败', description: '请查看日志文件获取详情。', requestId: 'err-copy-fail' }),
            )
          },
        },
      })
    }
    const handleUnhandledRejection = (e: PromiseRejectionEvent) => {
      logError('App:unhandledRejection', e.reason)
      e.preventDefault()
      reportUnexpected(String((e.reason as Error)?.stack ?? (e.reason as Error)?.message ?? e.reason ?? ''), 'unhandled')
    }
    const handleError = (e: ErrorEvent) => {
      logError('App:uncaughtError', e.error ?? e.message)
      e.preventDefault()
      // UEX-P0-02：未捕获渲染异常不再仅记日志——一次性 error toast（requestId 限频）
      reportUnexpected(String((e.error as Error)?.stack ?? e.message ?? ''), 'uncaught')
    }
    window.addEventListener('unhandledrejection', handleUnhandledRejection)
    window.addEventListener('error', handleError)
    return () => {
      window.removeEventListener('unhandledrejection', handleUnhandledRejection)
      window.removeEventListener('error', handleError)
    }
  }, [])

  // 全局动作（快捷键与原生菜单共用同一套，修复 H1）
  const newChat = useCallback(() => {
    navigate('/chat')
    // UEX-P1-36：双 rAF 等待 ChatPage 挂载并注册监听器，替换原 60ms setTimeout 竞态
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('shortcut:new-chat'))
      })
    })
  }, [navigate])
  const exportChat = useCallback(() => {
    window.dispatchEvent(new CustomEvent('shortcut:export-chat'))
  }, [])
  const copyLastAi = useCallback(() => {
    window.dispatchEvent(new CustomEvent('shortcut:copy-last-ai'))
  }, [])
  const openPalette = useCallback(() => setPaletteOpen(true), [])

  // 修复 H1：订阅原生应用菜单命令
  useEffect(() => {
    const controls = getWindowControls()
    if (!controls?.onMenuCommand) return
    return controls.onMenuCommand((command: MenuCommand) => {
      switch (command.type) {
        case 'new-chat': newChat(); break
        case 'export-chat': exportChat(); break
        case 'copy-last-ai': copyLastAi(); break
        case 'open-palette': openPalette(); break
        case 'navigate': navigate(command.path); break
      }
    })
  }, [newChat, exportChat, copyLastAi, openPalette, navigate])

  // 全局键盘快捷键
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+N: 新建对话
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault()
        newChat()
      }
      // Ctrl+E: 导出对话
      if (e.ctrlKey && e.key === 'e') {
        e.preventDefault()
        exportChat()
      }
      // Ctrl+/: 打开命令面板
      if (e.ctrlKey && e.key === '/') {
        e.preventDefault()
        openPalette()
      }
      // Ctrl+Shift+C: 复制最后一条 AI 回复
      if (e.ctrlKey && e.shiftKey && e.key === 'C') {
        e.preventDefault()
        copyLastAi()
      }
      // Esc: 停止生成（修复 M13：查询显式弹层注册表，不再依赖 .fixed.inset-0 CSS 类）
      if (e.key === 'Escape' && !hasOpenOverlay()) {
        if (useChatStore.getState().isStreaming) {
          useChatStore.getState().stopStreaming()
        }
        if (useGroupChatStore.getState().isStreaming) {
          useGroupChatStore.getState().stopStreaming()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [newChat, exportChat, copyLastAi, openPalette])

  const isPreview = (() => { try { const p = new URLSearchParams(window.location.search).get('preview') === '1'; const m = Boolean((window as unknown as { __previewMode?: boolean }).__previewMode); return p || m } catch { return false } })()
  return (
    <>
      {isPreview && (
        <div className="h-6 shrink-0 flex items-center justify-center gap-2 bg-amber-100 text-amber-800 text-xs dark:bg-amber-900/30 dark:text-amber-200 border-b border-amber-200 dark:border-amber-700">
          <span className="inline-flex items-center gap-1.5"><Eye className="w-3.5 h-3.5" aria-hidden="true" /> 预览模式 — 未连接 Electron，仅供界面查看（{window.location.search.includes('preview') ? '?preview=1' : '无 preload'}）</span>
          <a href="?" className="underline hover:no-underline">退出预览</a>
        </div>
      )}
      <Routes>
      <Route path="/" element={<MainLayout />}>
        <Route index element={<Navigate to="/chat" replace />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="api" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><ApiPage /></Suspense></ErrorBoundary>} />
        <Route path="characters" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><CharactersPage /></Suspense></ErrorBoundary>} />
        <Route path="character-create" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><CharacterCreatePage /></Suspense></ErrorBoundary>} />
        <Route path="settings" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><SettingsPage /></Suspense></ErrorBoundary>} />
        <Route path="lorebook" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><LorebookPage /></Suspense></ErrorBoundary>} />
        <Route path="presets" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><PresetsPage /></Suspense></ErrorBoundary>} />
        <Route path="group" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><GroupChatPage /></Suspense></ErrorBoundary>} />
        <Route path="regex" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><RegexPage /></Suspense></ErrorBoundary>} />
        <Route path="quick-replies" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><QuickRepliesPage /></Suspense></ErrorBoundary>} />
        <Route path="personas" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><PersonasPage /></Suspense></ErrorBoundary>} />
        <Route path="usage" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><UsagePage /></Suspense></ErrorBoundary>} />
        <Route path="mcp" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><McpPage /></Suspense></ErrorBoundary>} />
        <Route path="announcements" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><AnnouncementsPage /></Suspense></ErrorBoundary>} />
        <Route path="help" element={<ErrorBoundary><Suspense fallback={<PageFallback />}><HelpPage /></Suspense></ErrorBoundary>} />
      </Route>
      </Routes>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  )
}
