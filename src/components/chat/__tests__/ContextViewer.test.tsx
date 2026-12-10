import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { ContextViewer } from '../ContextViewer'
import { useChatStore } from '../../../store/useChatStore'
import type { Character } from '../../../../shared/types'

const CHAR: Character = {
  id: 'c1',
  name: '苏晚',
  avatar: '',
  description: '旧书店老板',
  personality: '冷静',
  scenario: '雨夜',
  firstMessage: '欢迎光临',
  exampleDialog: '',
  tags: [],
  lorebookId: null,
  creator: '',
  createdAt: 1,
  updatedAt: 1,
  alternateGreetings: [],
}

describe('ContextViewer（来源标签与回复预填展示）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({
      currentSessionId: null,
      activePresetId: null,
      buildContextReport: vi.fn(() => ({
        messages: [
          {
            role: 'system',
            content: '主规则正文',
            debugSource: { kind: 'preset_entry', id: 'main', label: '预设：主提示词' },
          },
          {
            role: 'assistant',
            content: '苏晚轻声道：',
            isPrefill: true,
            debugSource: { kind: 'prefill', id: 'assistant-prefill', label: '回复预填' },
          },
        ],
        narrativeMode: 'immersive',
        lastContextUsage: { used: 20, max: 8000 },
        responsePolicy: {
          mode: 'auto',
          preferredMinChars: 80,
          preferredMaxChars: 300,
          hardMaxChars: 500,
          targetParagraphs: { min: 1, max: 3 },
          maxNewBeats: 1,
          source: 'auto',
        },
        requestMaxTokens: 1024,
        requestBudget: {
          requestMaxTokens: 1024,
          bodyReserve: 600,
          reasoningReserve: 0,
          contextLimit: 8192,
          outputLimit: 4096,
          profileSource: 'static',
          risk: 'none',
        },
        responseIntent: null,
        sceneFactor: 1,
      })) as never,
    })
  })

  it('在消息头展示 debugSource 来源徽标与回复预填标签', async () => {
    render(<ContextViewer open onClose={vi.fn()} character={CHAR} preset={null} />)
    await waitFor(() => {
      expect(screen.getByText('预设：主提示词')).toBeInTheDocument()
    })
    expect(screen.getAllByText('回复预填').length).toBeGreaterThanOrEqual(1)
  })
})
