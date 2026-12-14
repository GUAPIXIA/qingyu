import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Code2,
  Eye,
  LayoutTemplate,
  RotateCw,
  ShieldAlert,
} from 'lucide-react'
import type { HtmlWidgetBlock } from '../../../shared/chat-core/widgetExtractor'
import {
  buildWidgetSandboxDocument,
  WIDGET_DYNAMIC_URL,
  WIDGET_MAX_FILL_LENGTH,
  WIDGET_MAX_HEIGHT,
  WIDGET_MIN_HEIGHT,
  WIDGET_STATIC_URL,
  type WidgetSandboxMode,
  type WidgetThemePayload,
} from '../../../shared/chat-core/widgetSandboxHtml'
import { cn } from '../../lib/utils'
import { useSettingsStore } from '../../store/useSettingsStore'
import { pushToast } from '../../store/useToastStore'
import { applyDirectionToDraft, type DraftScope } from './draftBridge'

export interface SandboxWidgetFrameProps {
  widget: HtmlWidgetBlock
  characterId?: string | null
  draftScope?: DraftScope
  /** K4：是否自动挂载 live iframe；超出活跃窗口的较早消息默认折叠占位 */
  autoMount?: boolean
  /** 全局开关：是否允许已信任角色运行动态脚本卡片 */
  allowSandboxedScripts?: boolean
  /** K3：是否允许加载 https 远程图片（默认 false） */
  allowRemoteImages?: boolean
  /** K1：当前角色是否在本地信任列表中 */
  isCharacterTrusted?: boolean
  /** K1：将当前角色加入本地信任列表（仅写入 Settings，不污染角色卡） */
  onTrustCharacter?: (characterId: string) => void
  className?: string
}

function generateNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '')
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
}

function isElectronRuntime(): boolean {
  return typeof navigator !== 'undefined' && /\bElectron\b/i.test(navigator.userAgent)
}

function readHostThemePayload(): WidgetThemePayload {
  const root = typeof document !== 'undefined' ? document.documentElement : null
  const isDark = root ? root.classList.contains('dark') : true
  const vars: Record<string, string> = {}

  if (root && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(root)
    const pairs: Array<[string, string]> = [
      ['--tavern-bg', '--qy-bg'],
      ['--tavern-bg-soft', '--qy-bg-soft'],
      ['--tavern-bg-card', '--qy-bg-card'],
      ['--tavern-border', '--qy-border'],
      ['--tavern-text', '--qy-text'],
      ['--tavern-text-soft', '--qy-text-soft'],
      ['--tavern-text-muted', '--qy-text-muted'],
      ['--color-accent', '--qy-accent'],
      ['--color-accent-soft', '--qy-accent-soft'],
      ['--tavern-danger', '--qy-danger'],
      ['--tavern-success', '--qy-success'],
    ]
    for (const [srcVar, dstVar] of pairs) {
      const val = style.getPropertyValue(srcVar).trim()
      if (val) vars[dstVar] = val
    }
  }

  return { mode: isDark ? 'dark' : 'light', vars }
}

/**
 * 轨 B：安全沙箱化 HTML/CSS/可选 JS 前端美化卡容器
 *
 * 安全不变量：
 * - iframe 固定 `sandbox="allow-scripts"`，绝不授予 `allow-same-origin` / `allow-popups` / `allow-top-navigation`；
 * - 纯静态 HTML+CSS 自动走 `static` 模式（零脚本执行 + 浏览器 CSP nonce 兜底）；
 * - 含脚本卡片走 K1 角色级信任门控（仅本次运行 / 始终信任该角色 / 静态预览 / 查看源码）；
 * - postMessage 强校验 `event.source === iframe.contentWindow` 与单帧随机 token；
 * - K2 交互仅通过 `applyDirectionToDraft` 填入输入框，绝不自动发送。
 */
export function SandboxWidgetFrame({
  widget,
  characterId,
  draftScope = 'single',
  autoMount = true,
  allowSandboxedScripts = true,
  allowRemoteImages = false,
  isCharacterTrusted = false,
  onTrustCharacter,
  className,
}: SandboxWidgetFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [manualExpand, setManualExpand] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const [runOnceMode, setRunOnceMode] = useState<WidgetSandboxMode | null>(null)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [frameHeight, setFrameHeight] = useState(160)
  const [heightCapped, setHeightCapped] = useState(false)

  const themeSetting = useSettingsStore((s) => s.settings.theme)
  const themeColor = useSettingsStore((s) => s.settings.themeColor)

  // K4：活跃窗口内自动挂载；窗口外折叠为轻量占位，点击后可手动展开
  const isMounted = autoMount || manualExpand

  // K1：判定当前应进入的沙箱运行模式（null = 展示信任拦截卡片）
  const effectiveMode: WidgetSandboxMode | null = useMemo(() => {
    if (!widget.hasScript) return 'static'
    if (runOnceMode) return runOnceMode
    if (allowSandboxedScripts && isCharacterTrusted) return 'dynamic'
    return null
  }, [widget.hasScript, runOnceMode, allowSandboxedScripts, isCharacterTrusted])

  const shouldRenderIframe = isMounted && !collapsed && !showSource && effectiveMode !== null

  // 每次挂载/切换模式/重载时生成全新随机 token 与 srcDoc 兜底 script nonce
  const { token, fallbackDoc } = useMemo(() => {
    const nextToken = generateNonce()
    const mode: WidgetSandboxMode = effectiveMode ?? 'static'
    const doc = isElectronRuntime()
      ? null
      : buildWidgetSandboxDocument({
          mode,
          allowRemoteImages,
          scriptNonce: mode === 'static' ? generateNonce() : undefined,
          embedMetaCsp: true,
        })
    return { token: nextToken, fallbackDoc: doc }
    // 依赖所有影响 iframe 重建的维度
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget.id, widget.html, effectiveMode, allowRemoteImages, reloadSeq])

  const postInitToFrame = useCallback(() => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    win.postMessage(
      {
        type: 'qy:init',
        token,
        html: widget.html,
        theme: readHostThemePayload(),
      },
      '*',
    )
  }, [token, widget.html])

  // 监听来自当前沙箱 iframe 的受限消息（qy:ready / qy:resize / qy:fill-draft）
  useEffect(() => {
    if (!shouldRenderIframe) return

    const handleMessage = (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow
      if (!win || event.source !== win) return
      const data = event.data
      if (!data || typeof data !== 'object') return

      if (data.type === 'qy:ready') {
        postInitToFrame()
        return
      }

      if (data.token !== token) return

      if (data.type === 'qy:resize') {
        const rawHeight = Number(data.height)
        if (Number.isFinite(rawHeight) && rawHeight > 0) {
          const clamped = Math.max(
            WIDGET_MIN_HEIGHT,
            Math.min(WIDGET_MAX_HEIGHT, Math.ceil(rawHeight)),
          )
          setFrameHeight(clamped)
          setHeightCapped(Math.ceil(rawHeight) > WIDGET_MAX_HEIGHT)
        }
        return
      }

      if (data.type === 'qy:fill-draft') {
        const rawText = typeof data.text === 'string' ? data.text.trim() : ''
        if (!rawText) return
        const safeText = rawText.slice(0, WIDGET_MAX_FILL_LENGTH)
        const ok = applyDirectionToDraft(draftScope, safeText)
        if (ok) {
          pushToast({
            variant: 'success',
            title: '已填入输入框',
            description: safeText.length > 36 ? `${safeText.slice(0, 36)}…` : safeText,
            durationMs: 2200,
          })
        } else {
          pushToast({
            variant: 'info',
            title: '当前页面无可填入的输入框',
            durationMs: 2200,
          })
        }
      }
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [shouldRenderIframe, token, postInitToFrame, draftScope])

  // 宿主浅色/深色或主题色切换时，实时向活跃沙箱推送 CSS 变量，无需重载卡片
  useEffect(() => {
    if (!shouldRenderIframe) return
    const win = iframeRef.current?.contentWindow
    if (!win) return
    const raf = window.requestAnimationFrame(() => {
      win.postMessage(
        {
          type: 'qy:theme',
          token,
          theme: readHostThemePayload(),
        },
        '*',
      )
    })
    return () => window.cancelAnimationFrame(raf)
  }, [shouldRenderIframe, token, themeSetting, themeColor])

  // K4：较早历史消息的轻量点击展开占位
  if (!isMounted) {
    return (
      <div
        className={cn(
          'my-2.5 flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border border-tavern-border/80 bg-tavern-bg-card shadow-sm not-prose',
          className,
        )}
        data-sandbox-widget-placeholder="true"
      >
        <div className="flex items-center gap-2 min-w-0 text-xs text-tavern-text-muted">
          <LayoutTemplate className="w-3.5 h-3.5 text-tavern-accent shrink-0" />
          <span className="truncate">
            历史前端美化卡已自动休眠（{widget.hasScript ? '含脚本' : '纯静态'}，节省内存）
          </span>
        </div>
        <button
          type="button"
          onClick={() => setManualExpand(true)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-tavern-accent/12 hover:bg-tavern-accent/20 text-tavern-accent border border-tavern-accent/25 transition-colors shrink-0 cursor-pointer"
        >
          <Eye className="w-3 h-3" />
          <span>展开卡片</span>
        </button>
      </div>
    )
  }

  const iframeSrc =
    fallbackDoc === null && effectiveMode
      ? `${effectiveMode === 'dynamic' ? WIDGET_DYNAMIC_URL : WIDGET_STATIC_URL}?v=${reloadSeq}&img=${allowRemoteImages ? '1' : '0'}`
      : undefined

  const headerMeta =
    effectiveMode === null
      ? { icon: ShieldAlert, label: '含脚本 · 待确认', tone: 'text-amber-500 dark:text-amber-400' }
      : showSource
        ? { icon: Code2, label: '卡片源码', tone: 'text-tavern-accent' }
        : { icon: LayoutTemplate, label: '已折叠前端卡片', tone: 'text-tavern-text-muted' }

  const HeaderIcon = headerMeta.icon

  const actionButtons = (
    <>
      {shouldRenderIframe && (
        <button
          type="button"
          onClick={() => {
            setFrameHeight(160)
            setReloadSeq((n) => n + 1)
          }}
          title="重新加载卡片"
          aria-label="重新加载卡片"
          className="p-1 rounded-md text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setShowSource((v) => !v)
          if (collapsed) setCollapsed(false)
        }}
        title={showSource ? '返回渲染视图' : '查看 HTML 源码'}
        aria-label={showSource ? '返回渲染视图' : '查看 HTML 源码'}
        className={cn(
          'p-1 rounded-md transition-colors',
          showSource
            ? 'bg-tavern-accent-soft text-tavern-accent'
            : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover',
        )}
      >
        <Code2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        title={collapsed ? '展开卡片' : '折叠卡片'}
        aria-label={collapsed ? '展开卡片' : '折叠卡片'}
        className="p-1 rounded-md text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover transition-colors"
      >
        <ChevronDown
          className={cn(
            'w-3.5 h-3.5 transition-transform duration-200',
            collapsed && '-rotate-90',
          )}
        />
      </button>
    </>
  )

  return (
    <section
      className={cn(
        shouldRenderIframe
          ? 'my-1.5 relative group/widget not-prose'
          : 'my-2.5 rounded-2xl border border-tavern-border/80 bg-tavern-bg-card shadow-sm overflow-hidden not-prose',
        className,
      )}
      data-sandbox-widget="true"
      data-sandbox-mode={effectiveMode ?? 'gated'}
    >
      {/* 正常渲染态：隐藏「沙箱动态卡/静态隔离卡」常驻标头以保持沉浸代入感，仅悬停右上角淡入操作按钮 */}
      {shouldRenderIframe ? (
        <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 px-1 py-0.5 rounded-lg border border-tavern-border/70 bg-tavern-bg-card/85 backdrop-blur-sm shadow-sm opacity-0 pointer-events-none group-hover/widget:opacity-100 group-hover/widget:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
          {widget.truncated && (
            <span className="text-[0.625rem] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 dark:text-amber-400">
              超 512KB 已截断
            </span>
          )}
          {heightCapped && (
            <span className="text-[0.625rem] px-1.5 py-0.5 rounded bg-tavern-accent-soft text-tavern-accent">
              框内可滚动
            </span>
          )}
          {actionButtons}
        </div>
      ) : (
        /* 待确认 / 查看源码 / 折叠态：展示清晰控制栏 */
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-tavern-border-soft bg-tavern-bg-soft/55">
          <div className="flex items-center gap-1.5 min-w-0">
            <HeaderIcon className={cn('w-3.5 h-3.5 shrink-0', headerMeta.tone)} />
            <span className="text-xs font-medium text-tavern-text-soft truncate">
              {headerMeta.label}
            </span>
            {widget.truncated && (
              <span className="text-[0.625rem] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/25">
                源码超 512KB 已截断
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">{actionButtons}</div>
        </div>
      )}

      {/* 主体区 */}
      {!collapsed && (
        <div>
          {showSource ? (
            <div className="p-3">
              <pre className="text-[0.6875rem] leading-relaxed font-mono text-tavern-text-soft bg-tavern-bg/75 border border-tavern-border-soft/70 rounded-lg p-2.5 max-h-80 overflow-auto whitespace-pre-wrap select-text">
                {widget.html}
              </pre>
            </div>
          ) : effectiveMode === null ? (
            /* K1：含脚本动态前端卡首次信任门控 */
            <div className="p-3.5 space-y-3" data-sandbox-trust-gate="true">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-tavern-text">
                    此前端美化卡包含交互脚本
                  </div>
                  <p className="text-tavern-text-muted leading-relaxed">
                    {allowSandboxedScripts
                      ? '启用后卡片将在零权限隔离沙箱中运行：无法访问本机文件、API 密钥或发起外部网络请求，卡片内的快捷按钮也只会填入输入框而不会自动发送。'
                      : '你已在「设置 → 前端美化卡」中关闭动态脚本执行。仍可安全地以纯静态模式预览排版，或查看原始源码。'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {allowSandboxedScripts && (
                  <>
                    <button
                      type="button"
                      onClick={() => setRunOnceMode('dynamic')}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-tavern-accent text-white hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      仅本次运行
                    </button>
                    {characterId && onTrustCharacter && (
                      <button
                        type="button"
                        onClick={() => onTrustCharacter(characterId)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-tavern-accent/15 hover:bg-tavern-accent/25 text-tavern-accent border border-tavern-accent/30 transition-colors cursor-pointer"
                      >
                        始终信任该角色
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setRunOnceMode('static')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-tavern-bg/70 hover:bg-tavern-bg text-tavern-text-soft border border-tavern-border-soft transition-colors cursor-pointer"
                >
                  以纯静态模式预览
                </button>
                <button
                  type="button"
                  onClick={() => setShowSource(true)}
                  className="px-3 py-1.5 rounded-lg text-xs text-tavern-text-muted hover:text-tavern-text transition-colors cursor-pointer"
                >
                  查看源码
                </button>
              </div>
            </div>
          ) : (
            <iframe
              ref={iframeRef}
              key={`${widget.id}-${effectiveMode}-${allowRemoteImages ? '1' : '0'}-${reloadSeq}`}
              title={`前端美化卡 (${effectiveMode === 'dynamic' ? '沙箱动态' : '静态隔离'})`}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              loading="lazy"
              src={iframeSrc}
              srcDoc={fallbackDoc ?? undefined}
              onLoad={postInitToFrame}
              style={{ height: `${frameHeight}px` }}
              className="block w-full border-0 bg-transparent transition-[height] duration-150 ease-out"
            />
          )}
        </div>
      )}
    </section>
  )
}
