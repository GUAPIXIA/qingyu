/**
 * 语义检索评测指标（语义检索质量优化方案·改动 C，纯函数，可无模型单测）。
 *
 * 口径：
 * - recall@K：正例查询的期望条目中，落在检索结果前 K 位的比例（宏平均）。
 * - MRR：正例查询首个期望条目排名的倒数均值（未命中记 0）。
 * - 负例误报率：期望为空的查询中，前 K 位出现任意条目的比例。
 *
 * 评测脚本与 CI 守护共用本模块；检索聚合口径见 shared/chat-core/semanticRetrieval。
 */

export interface EvalQuery {
  /** 查询文本（窗口扫描文本） */
  query: string
  /** 次查询（末条用户消息）；双查询评测时提供 */
  secondaryQuery?: string
  /** 期望命中的条目键 `${lbId}:${entryId}`；负例为空数组 */
  expected: string[]
  /** 检索域 */
  domain: 'lore' | 'facts'
  note?: string
}

export interface EvalCaseResult {
  query: EvalQuery
  /** 检索聚合后按分降序的条目键 */
  ranked: string[]
}

export function topKKeys(ranked: string[], k: number): string[] {
  return ranked.slice(0, Math.max(0, k))
}

/** 单个正例查询的 recall@K；expected 为空时返回 NaN（调用方按负例处理）。 */
export function recallAtK(ranked: string[], expected: string[], k: number): number {
  if (expected.length === 0) return NaN
  const top = new Set(topKKeys(ranked, k))
  const hit = expected.filter((key) => top.has(key)).length
  return hit / expected.length
}

/** 首个期望条目的 1-based 排名；未命中返回 0。 */
export function firstRelevantRank(ranked: string[], expected: string[]): number {
  const expectedSet = new Set(expected)
  for (let i = 0; i < ranked.length; i++) {
    if (expectedSet.has(ranked[i])) return i + 1
  }
  return 0
}

export interface RetrievalMetrics {
  k: number
  positives: number
  negatives: number
  /** 正例宏平均 recall@K */
  recallAtK: number
  /** 正例 MRR */
  mrr: number
  /** 负例误报率（前 K 位出现任意条目的负例比例） */
  falsePositiveRate: number
}

export function aggregateMetrics(results: EvalCaseResult[], k: number): RetrievalMetrics {
  let recallSum = 0
  let rrSum = 0
  let positives = 0
  let negatives = 0
  let falsePositives = 0
  for (const { query, ranked } of results) {
    if (query.expected.length === 0) {
      negatives++
      if (topKKeys(ranked, k).length > 0) falsePositives++
      continue
    }
    positives++
    recallSum += recallAtK(ranked, query.expected, k)
    const rank = firstRelevantRank(ranked, query.expected)
    rrSum += rank > 0 ? 1 / rank : 0
  }
  return {
    k,
    positives,
    negatives,
    recallAtK: positives > 0 ? recallSum / positives : 0,
    mrr: positives > 0 ? rrSum / positives : 0,
    falsePositiveRate: negatives > 0 ? falsePositives / negatives : 0,
  }
}