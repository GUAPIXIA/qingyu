import { describe, it, expect, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import { RoleplayContentRenderer } from '../RoleplayContentRenderer'
import { useSettingsStore } from '../../../store/useSettingsStore'
import { getDefaultSettings } from '../../../../shared/defaults'
import type { RegexRule } from '../../../../shared/types'

const OPENING_DISPLAY_RULE: RegexRule = {
  id: 'rx-open',
  name: '开场白前端卡',
  pattern: '【开场占位】',
  flags: 'gi',
  replacement: '```html\n<style>.hero{padding:12px}</style><div class="hero"><h2>雾港开局</h2><p>准备就绪</p></div>\n```',
  enabled: true,
  scope: 'output',
  stage: 'markdown',
  characterId: 'char-demo',
}

describe('RoleplayContentRenderer（展示层正则 → 沙箱前端卡联动）', () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: getDefaultSettings(), loaded: true })
  })

  it('非破坏性执行角色级 markdown 正则并将替换出的 HTML 卡片送入隔离沙箱 iframe（不触发空消息占位）', () => {
    const { container, queryByText } = render(
      <RoleplayContentRenderer
        content="【开场占位】"
        characterId="char-demo"
        displayRegexRules={[OPENING_DISPLAY_RULE]}
        messageDepth={0}
        emptyFallback={<span>（空消息）</span>}
      />,
    )

    expect(queryByText('（空消息）')).toBeNull()
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe!.getAttribute('sandbox')).toBe('allow-scripts')
  })

  it('流式期对正则/原文产出的 HTML 前端卡显示轻量占位条，结束后再挂载 iframe（防流式反复重载）', () => {
    const { container, rerender } = render(
      <RoleplayContentRenderer
        content="【开场占位】"
        characterId="char-demo"
        displayRegexRules={[OPENING_DISPLAY_RULE]}
        isStreaming={true}
      />,
    )

    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('[data-pending-widget="html"]')).not.toBeNull()

    rerender(
      <RoleplayContentRenderer
        content="【开场占位】"
        characterId="char-demo"
        displayRegexRules={[OPENING_DISPLAY_RULE]}
        isStreaming={false}
      />,
    )

    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.querySelector('[data-pending-widget="html"]')).toBeNull()
  })
})
