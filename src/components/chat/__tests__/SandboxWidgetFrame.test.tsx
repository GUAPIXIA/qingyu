import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { SandboxWidgetFrame } from '../SandboxWidgetFrame'
import { registerDraftBridge } from '../draftBridge'
import { useSettingsStore } from '../../../store/useSettingsStore'
import { getDefaultSettings } from '../../../../shared/defaults'
import type { HtmlWidgetBlock } from '../../../../shared/chat-core/widgetExtractor'

const staticWidget: HtmlWidgetBlock = {
  id: 'html-1',
  html: '<style>.box{padding:8px}</style><div class="box"><h3>角色卡</h3><p>状态正常</p></div>',
  hasScript: false,
  sourceKind: 'raw_html',
}

const scriptWidget: HtmlWidgetBlock = {
  id: 'html-2',
  html: '<div class="box"><button id="b">点我</button></div><script>document.getElementById("b").onclick=()=>QingYuWidget.fillDraft("你好")</script>',
  hasScript: true,
  sourceKind: 'fence',
}

describe('SandboxWidgetFrame（轨 B 安全沙箱前端美化卡）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSettingsStore.setState({ settings: getDefaultSettings(), loaded: true })
  })

  afterEach(() => {
    registerDraftBridge('single', null)
  })

  it('纯静态 HTML+CSS 卡自动挂载 iframe，且 sandbox 绝不包含 allow-same-origin / popups / top-navigation', () => {
    const { container } = render(<SandboxWidgetFrame widget={staticWidget} />)
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    const sandbox = iframe!.getAttribute('sandbox') || ''
    expect(sandbox).toBe('allow-scripts')
    expect(sandbox).not.toContain('allow-same-origin')
    expect(sandbox).not.toContain('allow-popups')
    expect(sandbox).not.toContain('allow-top-navigation')
    expect(sandbox).not.toContain('allow-forms')
    expect(iframe!.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('K1 信任门控：含脚本卡片对未信任角色默认拦截，支持仅本次运行 / 始终信任 / 静态预览 / 查看源码', () => {
    const onTrust = vi.fn()
    const { container } = render(
      <SandboxWidgetFrame
        widget={scriptWidget}
        characterId="char-1"
        isCharacterTrusted={false}
        onTrustCharacter={onTrust}
      />,
    )

    // 初始拦截，未挂载 iframe
    expect(container.querySelector('[data-sandbox-trust-gate="true"]')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()

    // 点击「始终信任该角色」触发回调（仅本地写入 Settings）
    fireEvent.click(screen.getByRole('button', { name: '始终信任该角色' }))
    expect(onTrust).toHaveBeenCalledWith('char-1')

    // 点击「仅本次运行」挂载 dynamic 模式 iframe
    fireEvent.click(screen.getByRole('button', { name: '仅本次运行' }))
    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.querySelector('[data-sandbox-mode="dynamic"]')).not.toBeNull()
  })

  it('全局关闭 allowSandboxedScripts 时不提供运行脚本按钮，仅允许纯静态预览或查看源码', () => {
    const { container } = render(
      <SandboxWidgetFrame
        widget={scriptWidget}
        characterId="char-1"
        allowSandboxedScripts={false}
        isCharacterTrusted={true}
      />,
    )

    expect(container.querySelector('iframe')).toBeNull()
    expect(screen.queryByRole('button', { name: '仅本次运行' })).toBeNull()
    expect(screen.queryByRole('button', { name: '始终信任该角色' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '以纯静态模式预览' }))
    expect(container.querySelector('[data-sandbox-mode="static"]')).not.toBeNull()
    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('K4 活跃窗口外默认渲染轻量休眠占位，点击「展开卡片」后挂载', () => {
    const { container } = render(<SandboxWidgetFrame widget={staticWidget} autoMount={false} />)
    expect(container.querySelector('[data-sandbox-widget-placeholder="true"]')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '展开卡片' }))
    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('强校验 postMessage 的 event.source 与随机 token，拒绝伪造消息，高度钳位 [24, 8000]，fill-draft 仅写草稿', () => {
    const setDraft = vi.fn()
    registerDraftBridge('single', { getText: () => '', setDraft })

    const { container } = render(<SandboxWidgetFrame widget={staticWidget} draftScope="single" />)
    const iframe = container.querySelector('iframe')!
    const postedToFrame: Array<{ payload: Record<string, unknown> }> = []
    const fakeFrameWin = {
      postMessage: vi.fn((payload: Record<string, unknown>) => {
        postedToFrame.push({ payload })
      }),
    } as unknown as Window

    Object.defineProperty(iframe, 'contentWindow', { value: fakeFrameWin, configurable: true })

    // 1. 触发 qy:ready，捕获宿主颁发的单帧随机 token
    window.dispatchEvent(new MessageEvent('message', { source: fakeFrameWin, data: { type: 'qy:ready' } }))
    const initMsg = postedToFrame.find((m) => m.payload.type === 'qy:init')
    expect(initMsg).toBeDefined()
    const token = initMsg!.payload.token as string
    expect(typeof token).toBe('string')
    expect(token.length).toBeGreaterThanOrEqual(8)

    // 2. 伪造来源（错误 source）→ 被忽略
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        data: { type: 'qy:fill-draft', token, text: '伪造来源' },
      }),
    )
    expect(setDraft).not.toHaveBeenCalled()

    // 3. 错误 token → 被忽略
    window.dispatchEvent(
      new MessageEvent('message', {
        source: fakeFrameWin,
        data: { type: 'qy:fill-draft', token: 'wrong-token', text: '伪造token' },
      }),
    )
    expect(setDraft).not.toHaveBeenCalled()

    // 4. 合法高度更新 → 超上限钳位到 8000，超下限钳位到 24
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeFrameWin,
          data: { type: 'qy:resize', token, height: 99999 },
        }),
      )
    })
    expect(iframe.style.height).toBe('8000px')

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeFrameWin,
          data: { type: 'qy:resize', token, height: 5 },
        }),
      )
    })
    expect(iframe.style.height).toBe('24px')

    // 5. 合法 qy:fill-draft → 仅写入输入框草稿（K2）
    window.dispatchEvent(
      new MessageEvent('message', {
        source: fakeFrameWin,
        data: { type: 'qy:fill-draft', token, text: '我递给她一把伞。' },
      }),
    )
    expect(setDraft).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith('我递给她一把伞。')
  })
})
