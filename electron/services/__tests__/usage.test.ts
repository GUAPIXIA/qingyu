import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageRecord } from '../../../shared/types'

vi.mock('../storage', () => ({
  DIRS: { config: () => '/mock/config' },
  readJson: vi.fn(() => []),
  writeJson: vi.fn(),
  withFileLock: vi.fn(),
}))

vi.mock('../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import { aggregateUsage } from '../usage'

function record(timestamp: string, totalChars: number): UsageRecord {
  return {
    id: timestamp,
    timestamp: Date.parse(timestamp),
    characterId: 'char-1',
    sessionId: 'session-1',
    model: 'model-1',
    inputChars: 0,
    outputChars: totalChars,
    totalChars,
  }
}

describe('aggregateUsage 按天统计', () => {
  beforeEach(() => vi.clearAllMocks())

  it('按用户时区归日，并按日期倒序而不是按字符量排序', () => {
    const result = aggregateUsage([
      record('2026-09-09T15:30:00.000Z', 900),
      record('2026-09-09T16:30:00.000Z', 10),
    ], 'day', 'Asia/Shanghai')

    expect(result.map((item) => item.key)).toEqual(['2026-09-10', '2026-09-09'])
    expect(result.map((item) => item.totalChars)).toEqual([10, 900])
  })

  it('正确聚合精确 Token、缓存读写与推理计数，且兼容纯字符历史记录', () => {
    const records: UsageRecord[] = [
      record('2026-09-10T01:00:00.000Z', 300),
      {
        ...record('2026-09-10T02:00:00.000Z', 500),
        model: 'claude-sonnet-4',
        promptTokens: 10_000,
        completionTokens: 500,
        cacheReadTokens: 8_000,
        cacheWriteTokens: 500,
        reasoningTokens: 120,
      },
      {
        ...record('2026-09-10T03:00:00.000Z', 400),
        model: 'deepseek-chat',
        promptTokens: 4_000,
        completionTokens: 300,
        cacheReadTokens: 3_000,
      },
    ]

    const byDay = aggregateUsage(records, 'day', 'Asia/Shanghai')
    expect(byDay).toHaveLength(1)
    expect(byDay[0]).toMatchObject({
      key: '2026-09-10',
      totalChars: 1200,
      count: 3,
      promptTokens: 14_000,
      completionTokens: 800,
      totalTokens: 14_800,
      cacheReadTokens: 11_000,
      cacheWriteTokens: 500,
      reasoningTokens: 120,
      tokenRecordCount: 2,
    })
  })
})
