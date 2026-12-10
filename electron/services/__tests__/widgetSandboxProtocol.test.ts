import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
  protocol: {
    handle: vi.fn(),
  },
}))

import { handleWidgetSandboxRequest } from '../widgetSandboxProtocol'

describe('widgetSandboxProtocol（qingyu-widget:// 安全沙箱协议）', () => {
  it('static.html 返回 200、严格 CSP 与每请求独立 script nonce（禁止卡内脚本执行）', async () => {
    const res1 = handleWidgetSandboxRequest('qingyu-widget://frame/static.html', false)
    const res2 = handleWidgetSandboxRequest('qingyu-widget://frame/static.html?v=2&img=0', false)

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)
    expect(res1.headers.get('Content-Type')).toContain('text/html')
    expect(res1.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res1.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(res1.headers.get('Cache-Control')).toBe('no-store')

    const csp1 = res1.headers.get('Content-Security-Policy') || ''
    const csp2 = res2.headers.get('Content-Security-Policy') || ''
    expect(csp1).toContain("default-src 'none'")
    expect(csp1).toContain("connect-src 'none'")
    expect(csp1).toContain("object-src 'none'")
    expect(csp1).toContain("frame-src 'none'")
    expect(csp1).toContain("worker-src 'none'")
    expect(csp1).toContain("form-action 'none'")
    expect(csp1).toContain("base-uri 'none'")
    // K3 默认禁止外部图片
    expect(csp1).toContain('img-src data:;')
    expect(csp1).not.toContain('img-src data: https:')

    // static 模式必须用随机 script nonce 而非 unsafe-inline
    const nonceMatch1 = /script-src 'nonce-([^']+)'/.exec(csp1)
    const nonceMatch2 = /script-src 'nonce-([^']+)'/.exec(csp2)
    expect(nonceMatch1).not.toBeNull()
    expect(nonceMatch2).not.toBeNull()
    expect(nonceMatch1![1]).not.toBe(nonceMatch2![1])
    expect(csp1).not.toContain("script-src 'unsafe-inline'")

    const body1 = await res1.text()
    expect(body1).toContain(`<script nonce="${nonceMatch1![1]}">`)
    expect(body1).toContain('IS_DYNAMIC = false')
  })

  it('dynamic.html 返回 200 并保持零外网 connect-src none 隔离，同时响应 K3 远程图片开关', async () => {
    const resNoImg = handleWidgetSandboxRequest('qingyu-widget://frame/dynamic.html', false)
    const resAllowImg = handleWidgetSandboxRequest('qingyu-widget://frame/dynamic.html?v=1', true)

    expect(resNoImg.status).toBe(200)
    expect(resAllowImg.status).toBe(200)

    const cspNoImg = resNoImg.headers.get('Content-Security-Policy') || ''
    const cspAllowImg = resAllowImg.headers.get('Content-Security-Policy') || ''
    expect(cspNoImg).toContain("script-src 'unsafe-inline'")
    expect(cspNoImg).toContain("connect-src 'none'")
    expect(cspNoImg).toContain('img-src data:;')
    expect(cspAllowImg).toContain('img-src data: https:;')

    const body = await resNoImg.text()
    expect(body).toContain('IS_DYNAMIC = true')
    expect(body).toContain('QingYuWidget')
    expect(body).toContain('triggerSlash')
  })

  it('拒绝未知路径、路径穿越、未知主机与非法 URL（绝不访问磁盘）', () => {
    expect(handleWidgetSandboxRequest('qingyu-widget://frame/other.html', false).status).toBe(404)
    expect(handleWidgetSandboxRequest('qingyu-widget://frame/../package.json', false).status).toBe(404)
    expect(handleWidgetSandboxRequest('qingyu-widget://evil/static.html', false).status).toBe(404)
    expect(handleWidgetSandboxRequest('file:///C:/Windows/win.ini', false).status).toBe(404)
    expect(handleWidgetSandboxRequest('not a valid url', false).status).toBe(400)
  })
})
