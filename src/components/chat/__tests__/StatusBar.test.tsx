import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { StatusBar } from '../StatusBar'
import { useChatStore } from '../../../store/useChatStore'
import { useCharacterStore } from '../../../store/useCharacterStore'
import type { Message } from '../../../../shared/types'

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1', sessionId: 's1', characterId: 'c1', role: 'assistant',
    content: '她笑了笑。', images: [], isEditing: false, timestamp: 1,
    ...overrides,
  }
}

describe('StatusBar（对话页状态条）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('勾选的世界书不在对话页展示：只有激活世界书时整条不渲染', () => {
    useChatStore.setState({ activeLorebookIds: ['lb-1'] })
    useCharacterStore.setState({
      currentCharacter: { id: 'c1', name: 'Gloomy', lorebookId: 'lb-1' } as never,
    })
    vi.mocked(window.api.lorebook.list).mockResolvedValue([
      { id: 'lb-1', name: 'Gloomy的世界书' },
    ] as never)

    const { container, queryByText } = render(<StatusBar messages={[makeMessage()]} />)

    expect(queryByText('Gloomy的世界书')).toBeNull()
    expect(container.firstChild).toBeNull()
    // 不再为展示世界书而拉取全量列表
    expect(window.api.lorebook.list).not.toHaveBeenCalled()
  })

  it('回复中解析出的状态项仍然展示', () => {
    useChatStore.setState({ activeLorebookIds: [] })
    const { getByText, queryByText } = render(
      <StatusBar messages={[makeMessage({ content: '她点头。[Status: 好感=62]' })]} />,
    )

    expect(getByText('62')).toBeTruthy()
    expect(getByText('好感:')).toBeTruthy()
    expect(queryByText('世界书')).toBeNull()
  })

  it('没有状态项时整条不渲染（不再保留空条占位）', () => {
    useChatStore.setState({ activeLorebookIds: ['lb-1'] })
    const { container } = render(<StatusBar messages={[makeMessage()]} />)
    expect(container.firstChild).toBeNull()
  })

  it('支持结构化 ```status 块、显示跨轮变化 delta 并可展开完整 NativeStatusCard', () => {
    const msgs = [
      makeMessage({
        id: 'm1',
        content: '开场。\n```status\ntitle: 角色状态\n好感度: 60/100\n```',
      }),
      makeMessage({
        id: 'm2',
        content: '后续。\n```status\ntitle: 苏晚状态\n好感度: 72/100\n物品: 旧钥匙, 信封\n```',
      }),
    ]
    const { getByText, queryByText, getByRole } = render(<StatusBar messages={msgs} />)

    expect(getByText('好感度:')).toBeTruthy()
    expect(getByText('72/100')).toBeTruthy()
    expect(getByText('+12')).toBeTruthy()
    expect(queryByText('苏晚状态')).toBeNull()

    fireEvent.click(getByRole('button', { name: /详情/ }))
    expect(getByText('苏晚状态')).toBeTruthy()
    expect(getByText('旧钥匙')).toBeTruthy()
  })
})
