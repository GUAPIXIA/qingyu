import { useEffect, useState } from 'react'
import { Minus, X } from 'lucide-react'
import { Copy, Moon, Square, Sun } from 'lucide'
import { MorphingIcon } from '../common/MorphingIcon'
import appIcon from '../../assets/app-icon.png'
import { getWindowControls } from '../../lib/windowControls'
import { switchThemeWithTransition } from '../../lib/themeTransition'
import { useSettingsStore } from '../../store/useSettingsStore'
import { pushToast } from '../../store/useToastStore'

/**
 * 无边框窗口的自绘顶部标题栏（30px）。
 *
 * 主进程在 Windows 上以 `titleBarStyle: 'hidden'` 隐藏原生标题栏与窗口按钮，
 * 改由本组件绘制：左侧「品牌图标 + 应用名」，右侧「主题切换 + 最小化 + 最大化/还原 + 关闭」。
 * 浏览器 / 测试 / 非 Windows 环境没有窗口桥（或平台不匹配），组件直接不渲染，
 * 不会出现"假窗口按钮"。
 *
 * 注意：
 * - 拖动区由 CSS `.app-caption` 的 `-webkit-app-region: drag` 提供，按钮容器为 no-drag；
 * - 主题切换落到 useSettingsStore（'system' 模式按系统解析结果换算）；
 * - 全屏时隐藏标题栏，保持沉浸内容。
 */
export function WindowCaption() {
  const [api] = useState(() => getWindowControls())
  const [maximized, setMaximized] = useState(false)
  const [fullScreen, setFullScreen] = useState(false)
  const theme = useSettingsStore((s) => s.settings.theme)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystemDark(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // 初始状态 + 后续广播：最大化/还原图标与全屏隐藏都靠这里
  useEffect(() => {
    if (!api) return
    let alive = true
    api.isMaximized()
      .then((value) => {
        if (alive) setMaximized(value)
      })
      .catch(() => {})
    const unsubscribe = api.onStateChanged((state) => {
      if (!alive) return
      setMaximized(state.maximized)
      setFullScreen(state.fullScreen)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [api])

  if (!api || api.platform !== 'win32' || fullScreen) return null

  const isDark = theme === 'system' ? systemDark : theme === 'dark'
  const themeLabel = isDark ? '切换为浅色模式' : '切换为深色模式'

  return (
    <div className="app-caption" data-testid="window-caption" aria-label="窗口标题栏">
      <div className="app-caption__brand" aria-label="轻语">
        <span className="app-caption__mark" aria-hidden="true">
          {/* 与应用窗口/任务栏图标同源（png/2048圆角.png），保证标题栏图标设置一致 */}
          <img src={appIcon} alt="" draggable={false} />
        </span>
        <span className="app-caption__title" aria-hidden="true">轻语</span>
      </div>

      <div className="app-caption__controls">
        <button
          type="button"
          className="app-caption__button"
          aria-label={themeLabel}
          title={themeLabel}
          onClick={(event) => {
            // 从实时 store 读取最新主题，避免快速连点在重渲染前读到旧的闭包 isDark
            const currentTheme = useSettingsStore.getState().settings.theme
            const currentIsDark = currentTheme === 'system' ? systemDark : currentTheme === 'dark'
            const nextTheme = currentIsDark ? 'light' : 'dark'
            switchThemeWithTransition({
              nextTheme,
              applyState: () => updateSettings({ theme: nextTheme }),
              event,
            })
            // 修复 M11：一键切换会静默退出「跟随系统」——明确告知并提供恢复动作
            if (currentTheme === 'system') {
              pushToast({
                variant: 'info',
                title: nextTheme === 'dark' ? '已切换为深色模式' : '已切换为浅色模式',
                description: '外观不再跟随系统设置。',
                requestId: 'theme-manual',
                action: { label: '恢复跟随系统', onClick: () => updateSettings({ theme: 'system' }) },
              })
            }
          }}
        >
          <MorphingIcon icon={isDark ? Sun : Moon} />
        </button>
        <button
          type="button"
          className="app-caption__button"
          aria-label="最小化"
          title="最小化"
          onClick={() => void api.minimize()}
        >
          <Minus />
        </button>
        <button
          type="button"
          className="app-caption__button"
          aria-label={maximized ? '还原' : '最大化'}
          title={maximized ? '还原' : '最大化'}
          onClick={() => void api.toggleMaximize()}
        >
          <MorphingIcon icon={maximized ? Copy : Square} />
        </button>
        <button
          type="button"
          className="app-caption__button app-caption__button--close"
          aria-label="关闭"
          title="关闭"
          onClick={() => void api.close()}
        >
          <X />
        </button>
      </div>
    </div>
  )
}
