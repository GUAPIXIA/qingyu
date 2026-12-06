import { describe, expect, it } from 'vitest'
import { recallAtK, firstRelevantRank, aggregateMetrics, topKKeys, type EvalCaseResult } from '../metrics'

describe('retrieval-eval metrics', () => {
  it('topKKeys 截断与负 k 守卫', () => {
    expect(topKKeys(['a', 'b', 'c'], 2)).toEqual(['a', 'b'])
    expect(topKKeys(['a'], -1)).toEqual([])
  })

  it('recallAtK：期望命中比例', () => {
    expect(recallAtK(['a', 'b', 'c'], ['a', 'c'], 3)).toBe(1)
    expect(recallAtK(['a', 'b', 'c'], ['a', 'c'], 1)).toBe(0.5)
    expect(recallAtK(['a'], ['x'], 3)).toBe(0)
    expect(recallAtK(['a'], [], 3)).toBeNaN()
  })

  it('firstRelevantRank：首个期望条目 1-based 排名', () => {
    expect(firstRelevantRank(['x', 'a', 'b'], ['a', 'b'])).toBe(2)
    expect(firstRelevantRank(['x'], ['a'])).toBe(0)
  })

  it('aggregateMetrics：正例宏平均 + 负例误报率', () => {
    const results: EvalCaseResult[] = [
      { query: { query: 'q1', expected: ['a'], domain: 'lore' }, ranked: ['a', 'b'] },
      { query: { query: 'q2', expected: ['b'], domain: 'lore' }, ranked: ['x', 'b'] },
      { query: { query: 'n1', expected: [], domain: 'lore' }, ranked: ['z'] },
      { query: { query: 'n2', expected: [], domain: 'lore' }, ranked: [] },
    ]
    const m = aggregateMetrics(results, 3)
    expect(m.positives).toBe(2)
    expect(m.negatives).toBe(2)
    expect(m.recallAtK).toBe(1)
    expect(m.mrr).toBeCloseTo((1 + 0.5) / 2)
    expect(m.falsePositiveRate).toBe(0.5)
  })

  it('无正例 / 无负例时不产生 NaN', () => {
    const m = aggregateMetrics([{ query: { query: 'n', expected: [], domain: 'lore' }, ranked: [] }], 3)
    expect(m.recallAtK).toBe(0)
    expect(m.mrr).toBe(0)
    expect(m.falsePositiveRate).toBe(0)
  })
})