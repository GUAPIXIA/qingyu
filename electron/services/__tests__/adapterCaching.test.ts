import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockProxyFetch } = vi.hoisted(() => ({
  mockProxyFetch: vi.fn(),
}))

vi.mock('../proxyFetch', () => ({
  proxyFetch: mockProxyFetch,
}))

import { claudeAdapter } from '../adapters/claude'
import { openaiAdapter } from '../adapters/openai'
import { geminiAdapter } from '../adapters/gemini'
import type { ChatParams } from '../../../shared/types'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeBaseParams(overrides: Partial<ChatParams> = {}): ChatParams {
  return {
    requestId: 'req-cache-1',
    provider: 'claude',
    apiKey: 'sk-test',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4',
    temperature: 0.8,
    topP: 0.95,
    maxTokens: 1024,
    frequencyPenalty: 0,
    presencePenalty: 0,
    stream: false,
    promptCaching: true,
    messages: [
      { role: 'system', content: '你是测试角色设定' },
      { role: 'user', content: '第一轮问题' },
      { role: 'assistant', content: '第一轮回答' },
      { role: 'user', content: '第二轮新问题' },
    ],
    ...overrides,
  }
}

describe('Prompt Caching 断点注入、400 自动降级与缓存命中 Token 解析', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('Claude 开启 promptCaching 时对 system 与倒数第二条历史打 ephemeral 断点，并汇总缓存读写到总 promptTokens', async () => {
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        content: [{ type: 'text', text: '收到' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 120,
          cache_read_input_tokens: 4000,
          cache_creation_input_tokens: 300,
          output_tokens: 55,
        },
      }),
    )

    const onUsage = vi.fn()
    const result = await claudeAdapter.chat(makeBaseParams(), () => {}, new AbortController().signal, onUsage)

    const sentBody = JSON.parse(mockProxyFetch.mock.calls[0][1].body as string) as {
      system: Array<{ type: string; text: string; cache_control?: { type: string } }>
      messages: Array<{ role: string; content: unknown }>
    }
    expect(sentBody.system).toEqual([
      { type: 'text', text: '你是测试角色设定', cache_control: { type: 'ephemeral' } },
    ])
    // 倒数第二条（第一轮回答）打断点；最新 user 保持纯文本
    expect(sentBody.messages[0]).toEqual({ role: 'user', content: '第一轮问题' })
    expect(sentBody.messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: '第一轮回答', cache_control: { type: 'ephemeral' } }],
    })
    expect(sentBody.messages[2]).toEqual({ role: 'user', content: '第二轮新问题' })

    expect(result.usage).toEqual({
      promptTokens: 4420,
      completionTokens: 55,
      cacheReadTokens: 4000,
      cacheWriteTokens: 300,
    })
    expect(onUsage).toHaveBeenCalledWith({
      promptTokens: 4420,
      completionTokens: 55,
      totalTokens: 4475,
      cacheReadTokens: 4000,
      cacheWriteTokens: 300,
    })
  })

  it('Claude 第三方中转拒绝 cache_control（400）时，自动剥离缓存标记无感重发', async () => {
    mockProxyFetch
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: 'Extra inputs are not permitted: cache_control' } }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          content: [{ type: 'text', text: '降级成功' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 500, output_tokens: 20 },
        }),
      )

    const result = await claudeAdapter.chat(makeBaseParams(), () => {}, new AbortController().signal)
    expect(result.text).toBe('降级成功')
    expect(mockProxyFetch).toHaveBeenCalledTimes(2)

    const retryBody = JSON.parse(mockProxyFetch.mock.calls[1][1].body as string) as {
      system: unknown
      messages: Array<{ role: string; content: unknown }>
    }
    expect(retryBody.system).toBe('你是测试角色设定')
    expect(retryBody.messages[1]).toEqual({ role: 'assistant', content: '第一轮回答' })
  })

  it('OpenAI / DeepSeek 正确解析 prompt_tokens_details.cached_tokens 与 prompt_cache_hit_tokens', async () => {
    // 1. OpenAI 标准 cached_tokens
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 5000,
          completion_tokens: 100,
          total_tokens: 5100,
          prompt_tokens_details: { cached_tokens: 3800 },
        },
      }),
    )
    const rOpenAI = await openaiAdapter.chat(
      makeBaseParams({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' }),
      () => {},
      new AbortController().signal,
    )
    expect(rOpenAI.usage).toEqual({
      promptTokens: 5000,
      completionTokens: 100,
      cacheReadTokens: 3800,
    })

    // 2. DeepSeek prompt_cache_hit_tokens
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        choices: [{ message: { content: 'deepseek ok' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 6000,
          completion_tokens: 200,
          total_tokens: 6200,
          prompt_cache_hit_tokens: 5200,
          prompt_cache_miss_tokens: 800,
        },
      }),
    )
    const rDeepSeek = await openaiAdapter.chat(
      makeBaseParams({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }),
      () => {},
      new AbortController().signal,
    )
    expect(rDeepSeek.usage).toEqual({
      promptTokens: 6000,
      completionTokens: 200,
      cacheReadTokens: 5200,
    })
  })

  it('OpenRouter 路由 Claude 时注入 cache_control 并在 400 时自动剥离重试', async () => {
    mockProxyFetch
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: 'cache_control not supported on this route' } }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          choices: [{ message: { content: 'router ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 2000, completion_tokens: 80, total_tokens: 2080 },
        }),
      )

    const res = await openaiAdapter.chat(
      makeBaseParams({
        provider: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'anthropic/claude-sonnet-4',
      }),
      () => {},
      new AbortController().signal,
    )
    expect(res.text).toBe('router ok')
    expect(mockProxyFetch).toHaveBeenCalledTimes(2)
    const firstBody = JSON.parse(mockProxyFetch.mock.calls[0][1].body as string) as {
      messages: Array<{ role: string; content: unknown }>
    }
    expect(firstBody.messages[0].content).toEqual([
      { type: 'text', text: '你是测试角色设定', cache_control: { type: 'ephemeral' } },
    ])
    const retryBody = JSON.parse(mockProxyFetch.mock.calls[1][1].body as string) as {
      messages: Array<{ role: string; content: unknown }>
    }
    expect(retryBody.messages[0].content).toBe('你是测试角色设定')
  })

  it('Gemini 正确解析 usageMetadata.cachedContentTokenCount', async () => {
    mockProxyFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        candidates: [{ content: { parts: [{ text: 'gemini ok' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 8000,
          candidatesTokenCount: 150,
          totalTokenCount: 8150,
          cachedContentTokenCount: 6400,
        },
      }),
    )

    const res = await geminiAdapter.chat(
      makeBaseParams({
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: 'gemini-2.5-flash',
      }),
      () => {},
      new AbortController().signal,
    )
    expect(res.usage).toEqual({
      promptTokens: 8000,
      completionTokens: 150,
      cacheReadTokens: 6400,
    })
  })
})
