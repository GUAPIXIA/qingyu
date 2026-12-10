import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { NativeStatusCard, PendingWidgetPill } from '../NativeStatusCard'
import { registerDraftBridge } from '../draftBridge'
import type { StructuredStatusCard } from '../../../../shared/chat-core/statusWidget'

const sampleCard: StructuredStatusCard = {
  id: 'status-1',
  title: '苏晚 · 状态面板',
  subtitle: '21:30 · 雨夜咖啡馆',
  sections: [
    {
      title: '基础状态',
      fields: [
        { kind: 'meter', key: '好感度', value: 78, max: 100, delta: 8 },
        { kind: 'meter', key: '警觉度', value: 20, max: 100, unit: '%', delta: -5 },
        { kind: 'text', key: '心情', value: '放松了许多' },
      ],
    },
    {
      title: '背包',
      fields: [
        { kind: 'tags', key: '物品', tags: ['旧钥匙', '牛皮笔记本'] },
      ],
    },
  ],
  actions: [
    { label: '递出热茶', fillText: '我把温热的红茶推到她手边。' },
  ],
  rawSource: '```status\n好感度: 78/100\n```',
}

describe('NativeStatusCard（轨 A 原生动态状态面板）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    registerDraftBridge('single', null)
    registerDraftBridge('group', null)
  })

  it('渲染标题、进度条、数值变化 delta、标签与源码切换', () => {
    render(<NativeStatusCard card={sampleCard} />)

    expect(screen.getByText('苏晚 · 状态面板')).toBeTruthy()
    expect(screen.getByText('21:30 · 雨夜咖啡馆')).toBeTruthy()
    expect(screen.getByText('78/100')).toBeTruthy()
    expect(screen.getByText('▲+8')).toBeTruthy()
    expect(screen.getByText('20%')).toBeTruthy()
    expect(screen.getByText('▼-5')).toBeTruthy()
    expect(screen.getByText('旧钥匙')).toBeTruthy()
    expect(screen.getByText('牛皮笔记本')).toBeTruthy()

    // 切换源码视图
    fireEvent.click(screen.getByRole('button', { name: '查看原始状态文本' }))
    expect(screen.getByText(/```status/)).toBeTruthy()

    // 折叠面板
    fireEvent.click(screen.getByRole('button', { name: '折叠状态面板' }))
    expect(screen.queryByText(/```status/)).toBeNull()
  })

  it('K2：点击快捷行动仅填入输入框草稿，绝不自动发送消息', () => {
    const setDraft = vi.fn()
    registerDraftBridge('single', { getText: () => '', setDraft })

    render(<NativeStatusCard card={sampleCard} draftScope="single" />)
    fireEvent.click(screen.getByRole('button', { name: /递出热茶/ }))

    expect(setDraft).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith('我把温热的红茶推到她手边。')
  })

  it('PendingWidgetPill 渲染流式占位提示', () => {
    render(<PendingWidgetPill kind="status" chars={128} />)
    expect(screen.getByText('正在接收动态状态面板…')).toBeTruthy()
    expect(screen.getByText('128 字符')).toBeTruthy()
  })
})
