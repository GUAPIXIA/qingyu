/**
 * 轨 B 独立隔离沙箱协议处理器：`qingyu-widget://`
 *
 * 仅在内存中返回两个固定引导文档：
 * - `qingyu-widget://frame/static.html`：静态 HTML+CSS 沙箱（带每请求随机 script nonce，浏览器级禁止任何卡内脚本）
 * - `qingyu-widget://frame/dynamic.html`：已信任角色的交互脚本沙箱（null-origin + connect-src 'none'）
 *
 * 绝不读取磁盘，绝不暴露 IPC，除上述两个白名单路径外一律返回 404。
 */
import { protocol } from 'electron'
import { randomBytes } from 'node:crypto'
import {
  buildWidgetSandboxCsp,
  buildWidgetSandboxDocument,
  WIDGET_PROTOCOL_SCHEME,
  type WidgetSandboxMode,
} from '../../shared/chat-core/widgetSandboxHtml'

/** 纯响应处理器，导出供单元测试直接调用（无需启动 Electron 主循环） */
export function handleWidgetSandboxRequest(
  requestUrl: string,
  allowRemoteImages: boolean,
): Response {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return new Response('Bad Request', { status: 400 })
  }

  if (url.protocol !== `${WIDGET_PROTOCOL_SCHEME}:` || url.hostname !== 'frame') {
    return new Response('Not Found', { status: 404 })
  }

  let mode: WidgetSandboxMode | null = null
  if (url.pathname === '/static.html') mode = 'static'
  else if (url.pathname === '/dynamic.html') mode = 'dynamic'

  if (!mode) {
    return new Response('Not Found', { status: 404 })
  }

  const scriptNonce = mode === 'static' ? randomBytes(16).toString('base64url') : undefined
  const csp = buildWidgetSandboxCsp({
    mode,
    allowRemoteImages,
    scriptNonce,
    includeFrameAncestors: true,
  })
  const html = buildWidgetSandboxDocument({
    mode,
    allowRemoteImages,
    scriptNonce,
    embedMetaCsp: false,
  })

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    },
  })
}

/** 在 app.whenReady() 内注册 qingyu-widget:// 协议处理器 */
export function registerWidgetSandboxProtocol(getAllowRemoteImages: () => boolean): void {
  protocol.handle(WIDGET_PROTOCOL_SCHEME, (request) => {
    let allowRemote = false
    try {
      allowRemote = Boolean(getAllowRemoteImages())
    } catch {
      allowRemote = false
    }
    return handleWidgetSandboxRequest(request.url, allowRemote)
  })
}
