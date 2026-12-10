import { describe, expect, it, vi, beforeEach } from 'vitest'

const { mockProxyFetch } = vi.hoisted(() => ({
  mockProxyFetch: vi.fn(),
}))

vi.mock('../proxyFetch', () => ({
  proxyFetch: mockProxyFetch,
}))

import { toOpenAIContent, toClaudeContent, toOllamaMessages } from '../adapters/vision'
import { claudeAdapter } from '../adapters/claude'
import { openaiAdapter } from '../adapters/openai'
import { mergePrefillWithOutput } from '../../../shared/chat-core/messagePostProcess'
import type { ChatParams } from '../../../shared/types'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('适配器 Prefill 保护、元数据剥离与 K4 合并', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('toOpenAIContent / toClaudeContent / toOllamaMessages 剥离 isPrefill / keepSeparate / debugSource', () => {
    const raw = [
      {
        role: 'assistant',
        content: '开头：',
        isPrefill: true,
        keepSeparate: true,
        debugSource: { kind: 'prefill', id: 'p', label: '回复预填' },
      },
    ]
    for (const converted of [toOpenAIContent(raw), toClaudeContent(raw), toOllamaMessages(raw)]) {
      expect(converted[0]).toEqual({ role: 'assistant', content: '开头：' })
      expect('isPrefill' in converted[0]).toBe(false)
      expect('keepSeparate' in converted[0]).toBe(false)
      expect('debugSource' in converted[0]).toBe(false)
    }
  })

  it('Claude 启用扩展思考时前置剥离末尾 Assistant Prefill 并返回 prefillDropped=true', async () => {
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        content: [{ type: 'text', text: '思考后的回复' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 8 },
      }),
    )

    const params: ChatParams = {
      requestId: 'r-claude-think',
      provider: 'claude',
      apiKey: 'sk-ant',
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-3-7-sonnet',
      temperature: 0.8,
      topP: 0.95,
      maxTokens: 2048,
      frequencyPenalty: 0,
      presencePenalty: 0,
      stream: false,
      reasoningGate: { level: 'low', knob: 'thinking-budget', tokens: 512 },
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '苏晚轻声道：', isPrefill: true },
      ],
    }

    const res = await claudeAdapter.chat(params, () => {}, new AbortController().signal)
    expect(res.prefillDropped).toBe(true)
    expect(res.text).toBe('思考后的回复')
    const sentBody = JSON.parse(mockProxyFetch.mock.calls[0][1].body as string) as {
      messages: Array<{ role: string; content: string }>
      thinking?: unknown
    }
    expect(sentBody.thinking).toBeDefined()
    expect(sentBody.messages).toEqual([{ role: 'user', content: '你好' }])
  })

  it('Claude 未开思考时保留末尾 Prefill 并裁剪尾部空白', async () => {
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        content: [{ type: 'text', text: '“欢迎光临。”' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 8 },
      }),
    )

    const params: ChatParams = {
      requestId: 'r-claude-prefill',
      provider: 'claude',
      apiKey: 'sk-ant',
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-3-5-sonnet',
      temperature: 0.8,
      topP: 0.95,
      maxTokens: 1024,
      frequencyPenalty: 0,
      presencePenalty: 0,
      stream: false,
      messages: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '苏晚轻声道：   ', isPrefill: true },
      ],
    }

    const res = await claudeAdapter.chat(params, () => {}, new AbortController().signal)
    expect(res.prefillDropped).toBeUndefined()
    const sentBody = JSON.parse(mockProxyFetch.mock.calls[0][1].body as string) as {
      messages: Array<{ role: string; content: string }>
    }
    expect(sentBody.messages).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '苏晚轻声道：' },
    ])
  })

  it('OpenAI 兼容端点 400 拒绝末尾 Prefill 时剥离并单次重发，标记 prefillDropped=true', async () => {
    mockProxyFetch
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: 'Conversation must end with a user message; prefill not supported' } }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          choices: [{ message: { content: '降级后的正常回复' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 6 },
        }),
      )

    const params: ChatParams = {
      requestId: 'r-openai-prefill',
      provider: 'openai',
      apiKey: 'sk-oai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
      temperature: 0.8,
      topP: 0.95,
      maxTokens: 1024,
      frequencyPenalty: 0,
      presencePenalty: 0,
      stream: false,
      messages: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '苏晚轻声道：', isPrefill: true },
      ],
    }

    const res = await openaiAdapter.chat(params, () => {}, new AbortController().signal)
    expect(mockProxyFetch).toHaveBeenCalledTimes(2)
    expect(res.prefillDropped).toBe(true)
    expect(res.text).toBe('降级后的正常回复')
    const secondBody = JSON.parse(mockProxyFetch.mock.calls[1][1].body as string) as {
      messages: Array<{ role: string; content: string }>
    }
    expect(secondBody.messages).toEqual([{ role: 'user', content: '你好' }])
  })

  it('mergePrefillWithOutput 覆盖空输出、整段回显、接缝复述与正常拼接（K4）', () => {
    expect(mergePrefillWithOutput('苏晚轻声道：', '')).toBe('')
    expect(mergePrefillWithOutput('苏晚轻声道：', '“雨停了。”')).toBe('苏晚轻声道：“雨停了。”')
    expect(mergePrefillWithOutput('苏晚轻声道：', '苏晚轻声道：“雨停了。”')).toBe('苏晚轻声道：“雨停了。”')
    expect(mergePrefillWithOutput('苏晚轻声道：', '轻声道：“雨停了。”')).toBe('苏晚轻声道：“雨停了。”')
  })
})
