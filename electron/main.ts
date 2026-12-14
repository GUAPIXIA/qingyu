import { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, protocol, session } from 'electron'
import { join } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { registerCharacterIPC } from './ipc/character'
import { registerChatIPC } from './ipc/chat'
import { registerChatTaskIPC } from './ipc/chatTasks'
import { registerSettingsIPC, readSettingsFromDisk } from './ipc/settings'
import { registerLorebookIPC } from './ipc/lorebook'
import { registerEmbeddingIPC } from './ipc/embedding'
import { registerLocalModelIPC } from './ipc/localModels'
import { registerQuickReplyIPC } from './ipc/quickReply'
import { registerPresetIPC } from './ipc/preset'
import { registerAIIPC } from './services/ai'
import { registerTTSIPC, killTTS } from './ipc/tts'
import { registerImageGenIPC } from './ipc/imageGen'
import { registerFileIPC } from './ipc/file'
import { registerRegexIPC } from './ipc/regex'
import { registerPersonaIPC } from './ipc/persona'
import { registerUsageIPC } from './ipc/usage'
import { registerMcpIPC } from './ipc/mcp'
import { registerGroupIPC } from './ipc/group'
import { registerSpatialIPC } from './ipc/spatial'
import { registerAnnouncementIPC } from './ipc/announcement'
import { registerUpdaterIPC } from './services/updater'
import { registerWindowControlsIPC, attachWindowStateBroadcast } from './ipc/windowControls'
import { loadWindowState, trackWindowState } from './features/windowState'
import { ensureSyncDomain, runBootstrapIfEnabled, setSyncDomainUserDataResolver } from './domain/syncDomainService'
import { schedulePce01GuiBench } from './pce01GuiBench'
import { IPC_EVENTS } from '../shared/ipc-channels'
import { mcpManager } from './mcp/manager'
import { ensureDataDir, DIRS } from './services/storage'
import { registerWidgetSandboxProtocol } from './services/widgetSandboxProtocol'
import { WIDGET_PROTOCOL_SCHEME } from '../shared/chat-core/widgetSandboxHtml'
import { initLogger, createLogger, getRecentLogs } from './services/logger'
import { sanitizeApiKey } from './utils/pathGuard'

// 注册自定义协议为标准协议（必须在 app.ready 之前）
// qingyu-widget:// 仅启用 standard 以便 iframe URL 解析，绝不授予 bypassCSP / supportFetchAPI / allowServiceWorkers
protocol.registerSchemesAsPrivileged([
  { scheme: 'tavern', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: WIDGET_PROTOCOL_SCHEME, privileges: { standard: true } },
])

const isDev = !app.isPackaged
const appIcon = join(__dirname, '../png/2048圆角.png')

// 全局错误兜底：捕获未处理的 Promise rejection 和未捕获异常，避免静默丢失
process.on('unhandledRejection', (reason) => {
  const logger = createLogger('process')
  if (reason instanceof Error) {
    logger.error('未处理的 Promise rejection', { error: reason.message, stack: reason.stack?.split('\n').slice(0, 5).join(' | ') })
  } else {
    logger.error('未处理的 Promise rejection', { reason: String(reason) })
  }
})

process.on('uncaughtException', (err) => {
  const logger = createLogger('process')
  logger.error('未捕获的异常', { error: err.message, stack: err.stack?.split('\n').slice(0, 5).join(' | ') })
})

let mainWindow: BrowserWindow | null = null

/** 修复 H1：原生菜单命令下发给渲染层（与渲染层快捷键走同一套动作） */
function sendMenuCommand(command: unknown): void {
  const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0]
  if (target && !target.isDestroyed()) target.webContents.send('menu:command', command)
}

function zoomBy(delta: number): void {
  const wc = mainWindow?.webContents
  if (!wc || wc.isDestroyed()) return
  const next = Math.min(4, Math.max(-2, wc.getZoomLevel() + delta))
  wc.setZoomLevel(next)
}

/**
 * 修复 H1：恢复原生应用菜单（此前 setApplicationMenu(null) 把编辑角色、缩放、
 * 全屏、设置入口全部抹掉）。Windows 上 autoHideMenuBar 隐藏菜单栏，Alt 可唤出。
 * 注意：新建对话/导出/复制/命令面板的快捷键仍由渲染层全局监听（浏览器预览同样可用），
 * 菜单项不重复注册 accelerator，避免抢键；菜单点击通过 IPC 触发同一动作。
 */
function buildAppMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '轻语',
      submenu: [
        { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => sendMenuCommand({ type: 'navigate', path: '/settings' }) },
        { type: 'separator' },
        { label: '新建对话', click: () => sendMenuCommand({ type: 'new-chat' }) },
        { label: '导出当前对话', click: () => sendMenuCommand({ type: 'export-chat' }) },
        { label: '复制最后一条 AI 回复', click: () => sendMenuCommand({ type: 'copy-last-ai' }) },
        { label: '命令面板', click: () => sendMenuCommand({ type: 'open-palette' }) },
        { type: 'separator' },
        ...(isMac
          ? [
              { role: 'hide' as const, label: '隐藏轻语' },
              { role: 'hideOthers' as const, label: '隐藏其他' },
              { role: 'unhide' as const, label: '显示全部' },
              { type: 'separator' as const },
              { role: 'quit' as const, label: '退出轻语' },
            ]
          : [{ role: 'quit' as const, label: '退出轻语' }]),
      ],
    },
    { role: 'editMenu', label: '编辑' },
    {
      label: '视图',
      submenu: [
        {
          label: '全屏',
          accelerator: 'F11',
          click: () => {
            const win = mainWindow
            if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen())
          },
        },
        { type: 'separator' },
        { label: '放大', accelerator: 'CmdOrCtrl+=', click: () => zoomBy(0.5) },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => zoomBy(-0.5) },
        { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => { mainWindow?.webContents.setZoomLevel(0) } },
        ...(isDev
          ? [
              { type: 'separator' as const },
              { role: 'reload' as const, label: '重新加载' },
              { role: 'toggleDevTools' as const, label: '开发者工具' },
            ]
          : []),
      ],
    },
    { role: 'windowMenu', label: '窗口' },
  ]
  return Menu.buildFromTemplate(template)
}

function createWindow() {
  // 恢复上次退出时的窗口尺寸 / 位置 / 最大化状态（首次启动用默认 1280×800）
  const windowState = loadWindowState()
  // 修复 M11：启动背景色跟随上次会话主题（无记录时跟随系统），消除浅色主题下的黑闪
  const startDark = windowState.theme ? windowState.theme === 'dark' : nativeTheme.shouldUseDarkColors
  mainWindow = new BrowserWindow({
    ...(windowState.x !== undefined && windowState.y !== undefined
      ? { x: windowState.x, y: windowState.y }
      : {}),
    width: windowState.width,
    height: windowState.height,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: startDark ? '#1a1625' : '#f8f7fa',
    title: '轻语',
    icon: appIcon,
    // 无边框窗口：Windows 去掉原生标题栏与窗口按钮，由渲染层 WindowCaption 自绘
    //（保留原生窗口边框/圆角/缩放命中区）。
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const } : {}),
    // 修复 H1：菜单默认隐藏（Alt 唤出），不占用自绘标题栏空间
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.once('ready-to-show', () => {
    if (windowState.maximized) mainWindow?.maximize()
    mainWindow?.show()
  })

  // 记录窗口尺寸/位置/最大化，供下次启动恢复
  trackWindowState(mainWindow)

  // 自绘标题栏：窗口最大化/全屏状态变化时广播给渲染层
  attachWindowStateBroadcast(mainWindow)

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }

  // 外部链接用系统浏览器打开（仅允许 http/https）
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 页面内导航防护：仅允许应用自身 URL（dev: vite 服务；prod: 本地 index.html），
  // 其余一律拦截并用系统浏览器打开。
  // 防止 AI 消息/角色卡中的 Markdown 链接（<a href> 点击触发页面导航）把主窗口导航到外部站点
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed =
      (isDev && url.startsWith('http://localhost:5173')) ||
      (!isDev && url.startsWith('file://') && url.includes('/dist/index.html'))
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url)
      }
    }
  })
}

app.whenReady().then(async () => {
  // 生产环境注入 CSP（本地 file:// 页面无响应头，通过 webRequest 注入）
  // 消息/公告渲染即使出现 HTML 注入也有脚本执行兜底限制
  if (!isDev) {
    const CSP = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: tavern: https: http:",
      "font-src 'self' data: file:",
      "connect-src 'self' https: wss:",  // P0-5: 去掉 http:/ws: 防止 XSS 绕过后外发数据到内网/攻击者服务器
      `frame-src 'self' file: ${WIDGET_PROTOCOL_SCHEME}:`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ')
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      // qingyu-widget:// 由专用协议处理器自带更严格的隔离 CSP，避免被主窗口 CSP 覆盖
      if (details.url.startsWith(`${WIDGET_PROTOCOL_SCHEME}://`)) {
        callback({ responseHeaders: details.responseHeaders })
        return
      }
      const isSpatialFrame = /\/spatial-board\/index\.html(?:[?#]|$)/.test(details.url)
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [`${CSP}; frame-ancestors ${isSpatialFrame ? "'self' file:" : "'none'"}`],
        },
      })
    })
  }

  // 修复 H1：原生应用菜单（编辑角色/缩放/全屏/设置入口），替代一刀切的 null
  Menu.setApplicationMenu(buildAppMenu())
  // 显式设置应用名称（控制左上角标题栏显示）
  app.setName('轻语')

  await ensureDataDir()

  // 阶段 2 S2-02/S2-05：初始化同步域（设备身份 + journal 元数据库 + 启动恢复），
  // 并在已接管数据域上执行幂等 bootstrap（含 Backup V2 checkpoint）。
  const syncLog = createLogger('sync-domain')
  try {
    setSyncDomainUserDataResolver(() => app.getPath('userData'))
    ensureSyncDomain(app.getPath('userData'))
    const bootstrap = runBootstrapIfEnabled(app.getPath('userData'))
    if (bootstrap && !bootstrap.alreadyBootstrapped) {
      syncLog.info('同步域 bootstrap 完成', {
        entityCount: bootstrap.entityCount,
        issues: bootstrap.issues.length,
        checkpoint: bootstrap.checkpointId ?? '(skipped)',
      })
    }
  } catch (err) {
    syncLog.error('同步域初始化失败（不阻断启动）', { err: String(err) })
  }

  // 注册 tavern:// 协议处理器：角色图片直接从磁盘按需加载，不经 base64/IPC
  const charDir = DIRS.characters()
  protocol.handle('tavern', (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'character') {
      return new Response('Not found', { status: 404 })
    }
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length !== 2) return new Response('Bad request', { status: 400 })
    const [id, kind] = parts
    // 路径穿越防护：只允许字母、数字、下划线、短横线
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return new Response('Forbidden', { status: 403 })
    if (kind !== 'avatar' && kind !== 'cover') return new Response('Bad request', { status: 400 })

    const mimeTypes: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
    const extensions = ['png', 'jpg', 'jpeg', 'gif', 'webp']
    // cover 请求先找 _cover 文件，找不到回退到 avatar 文件（与原 cover||avatar 逻辑一致）
    const suffixes = kind === 'cover' ? ['_cover', ''] : ['']
    for (const suffix of suffixes) {
      for (const ext of extensions) {
        const filePath = join(charDir, `${id}${suffix}.${ext}`)
        if (existsSync(filePath)) {
          return new Response(new Uint8Array(readFileSync(filePath)), { headers: { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' } })
        }
      }
    }
    return new Response('Not found', { status: 404 })
  })

  // 注册 qingyu-widget:// 前端美化卡安全沙箱协议（纯内存响应、零磁盘访问、独立强 CSP）
  registerWidgetSandboxProtocol(
    () => readSettingsFromDisk().frontendCards?.allowRemoteImages === true,
  )

  initLogger(app.getPath('userData'))

  const appLogger = createLogger('main')
  appLogger.info('轻语启动', { version: app.getVersion(), isDev })

  // 拦截 ipcMain.handle，统一捕获所有 IPC 处理器异常并记录（不吞错误，仍向渲染进程抛出）
  const _originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, handler: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
    return _originalHandle(channel, async (event, ...args) => {
      try {
        return await handler(event, ...args)
      } catch (err) {
        const ipcLogger = createLogger('ipc')
        const errMsg = err instanceof Error ? err.message : String(err)
        const errStack = err instanceof Error ? err.stack?.split('\n').slice(0, 5).join(' | ') : undefined
        // 脱敏后记录：错误消息/堆栈可能包含 API Key
        ipcLogger.error(`IPC ${channel} 异常`, { error: sanitizeApiKey(errMsg), ...(errStack ? { stack: sanitizeApiKey(errStack) } : {}) })
        throw err
      }
    })
  }) as typeof ipcMain.handle

  // 注册所有 IPC 处理器（注册器集中收口：新增 IPC 模块在此登记，防止遗漏）
  const ipcRegistrars: Array<() => void> = [
    () => registerCharacterIPC(ipcMain, dialog),
    () => registerChatIPC(ipcMain),
    () => registerChatTaskIPC(ipcMain, () => BrowserWindow.getAllWindows()[0] ?? null),
    () => registerSettingsIPC(ipcMain, dialog),
    () => registerLorebookIPC(ipcMain, dialog),
    () => registerEmbeddingIPC(ipcMain),
    () => registerLocalModelIPC(ipcMain, dialog, app, () => BrowserWindow.getAllWindows()),
    () => registerQuickReplyIPC(ipcMain, dialog),
    () => registerPresetIPC(ipcMain, dialog),
    () => registerAIIPC(ipcMain),
    () => registerTTSIPC(ipcMain),
    () => registerImageGenIPC(ipcMain),
    () => registerFileIPC(ipcMain, dialog, app),
    () => registerRegexIPC(ipcMain),
    () => registerPersonaIPC(ipcMain),
    () => registerUsageIPC(ipcMain),
    () => registerMcpIPC(ipcMain),
    () => registerGroupIPC(ipcMain),
    () => registerSpatialIPC(ipcMain),
    () => registerAnnouncementIPC(ipcMain),
    () => registerUpdaterIPC(ipcMain),
    () => registerWindowControlsIPC(ipcMain, () => mainWindow),
  ]
  for (const register of ipcRegistrars) {
    register()
  }

  // 阶段 0c + 阶段一：会话变更事件总线——渲染层上报 session:changed -> 广播 session:updated
  // 给**其他**窗口（排除来源窗口，避免发送者自我刷新打断对话）
  ipcMain.on(IPC_EVENTS.sessionChanged, (event, payload: { sessionId: string; change: string }) => {
    if (!payload || typeof payload.sessionId !== 'string') return
    for (const win of BrowserWindow.getAllWindows()) {
      // 排除来源窗口：发送者不需要（也不应）收到自己的变更通知
      if (win.isDestroyed() || !win.webContents || win.webContents === event.sender) continue
      win.webContents.send(IPC_EVENTS.sessionUpdated, payload)
    }
  })

  // 应用版本号
  ipcMain.handle('app:getVersion', () => app.getVersion())

  // 打开外部链接（仅允许 http/https）
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https?:\/\//.test(url)) {
      return shell.openExternal(url)
    }
    throw new Error('仅支持 http/https 链接')
  })

  // 自动启动配置为 autoStart 的 MCP server
  const logger = createLogger('main')
  mcpManager.autoStartAll().catch((err) => {
    logger.error('MCP 自动启动失败', { error: err.message })
  })

  // 日志 IPC（level 运行时校验，防止渲染进程传入任意方法名）
  const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error'])
  ipcMain.handle('log:write', (_event, level: string, mod: string, message: string, meta?: Record<string, unknown>) => {
    if (!LOG_LEVELS.has(level) || typeof mod !== 'string' || typeof message !== 'string') {
      throw new Error('日志参数无效')
    }
    const logger = createLogger(mod.slice(0, 64))
    if (level === 'debug') logger.debug(message, meta)
    else if (level === 'info') logger.info(message, meta)
    else if (level === 'warn') logger.warn(message, meta)
    else logger.error(message, meta)
  })
  ipcMain.handle('log:getRecent', (_event, limit?: number) => {
    return getRecentLogs(limit || 200)
  })

  createWindow()
  // PCE-01 GUI A/B 取证：仅 PCE01_GUI_BENCH=1 时在真实主进程内采 wall-clock
  schedulePce01GuiBench()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// L-04 修复：应用退出前关闭所有 MCP server + TTS 进程，等待 pending IPC 写入完成
let isQuitting = false
app.on('before-quit', async (event) => {
  if (isQuitting) return
  isQuitting = true
  event.preventDefault()
  killTTS()
  try {
    await Promise.race([
      Promise.all([mcpManager.shutdownAll()]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('shutdown timeout')), 3000)),
    ])
  } catch {
    createLogger('main').warn('MCP 进程关闭超时，强制退出')
  }
  // 等待 pending IPC 调用（如翻译 saveMessage）完成
  await new Promise(resolve => setTimeout(resolve, 500))
  app.exit(0)
})
