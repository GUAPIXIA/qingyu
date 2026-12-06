/**
 * 语义检索离线评测（语义检索质量优化方案·改动 C）。
 *
 * 运行：pnpm exec tsx scripts/eval-retrieval.ts [--model bge-small-zh-v1.5] [--chunk-chars 200] [--report out.json]
 *
 * 口径与生产完全一致：复用 shared 的文档构造 / 切片 / chunk 展开 / 条目 max 聚合 / topK，
 * 本地模型按 worker 同款参数（prefix / pooling / normalize / truncation_side / maxTokens）嵌入。
 * 输出 recall@3 / MRR / 负例误报率随阈值的扫参表，并给出 facts 域阈值校准建议。
 *
 * 不依赖 Electron；模型权重取自 models/embedding/<id>/<version>。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LoreEntry } from '../shared/types'
import { buildLoreEntryEmbeddingDocument, isLoreEntrySemanticEligible, splitEmbeddingDocumentWithMeta } from '../shared/lorebookEmbedding'
import { expandEntryChunks, aggregateEntryScores, rankEntryAggregates, type SemanticEntryChunkMeta } from '../shared/chat-core/semanticRetrieval'
import { topKSimilar, topKSimilarNormalized, l2Normalize, type SimilarityHit } from '../shared/chat-core/vector'
import { aggregateMetrics, type EvalQuery, type EvalCaseResult } from '../tests/retrieval-eval/metrics'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')

interface CorpusEntry { id: string; title?: string; keywords?: string[]; secondaryKeywords?: string[]; summary?: string; content: string }
interface Corpus { lorebooks: Array<{ id: string; name: string; entries: CorpusEntry[] }>; facts: string[] }

/** transformers.js feature-extraction pipeline 的最小结构类型（仅评测用到的成员） */
interface FeatureExtractionPipe {
  tokenizer?: { truncation_side: 'left' | 'right' }
  (texts: string[], options: { pooling: string; normalize: boolean; truncation: boolean; max_length: number }): Promise<{ tolist(): number[][] }>
}

function parseArgs(): { model: string; version: string; chunkChars: number; maxResults: number; report?: string } {
  const argv = process.argv.slice(2)
  const get = (flag: string, fallback: string) => {
    const i = argv.indexOf(flag)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
  }
  return {
    model: get('--model', 'bge-small-zh-v1.5'),
    version: get('--version', '1.0.0'),
    chunkChars: Number(get('--chunk-chars', '200')),
    maxResults: Number(get('--max-results', '3')),
    report: argv.includes('--report') ? get('--report', 'retrieval-eval-report.json') : undefined,
  }
}

function compileEntry(e: CorpusEntry): LoreEntry {
  return {
    id: e.id,
    enabled: true,
    matchMode: 'both',
    keywords: e.keywords ?? [],
    secondaryKeywords: e.secondaryKeywords ?? [],
    summary: e.summary,
    content: e.content,
    runtime: { title: e.title },
  } as unknown as LoreEntry
}

async function main() {
  const args = parseArgs()
  const corpus = JSON.parse(readFileSync(join(ROOT, 'tests/retrieval-eval/corpus.json'), 'utf8')) as Corpus
  const queries = readFileSync(join(ROOT, 'tests/retrieval-eval/queries.jsonl'), 'utf8')
    .split('\n').map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l) as EvalQuery)

  const modelsRoot = join(ROOT, 'models/embedding')
  const manifestPath = join(modelsRoot, args.model, args.version, 'manifest.json')
  if (!existsSync(manifestPath)) throw new Error(`模型清单不存在：${manifestPath}（请先在应用内下载本地模型）`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  // 与 localEmbeddingWorker 同款加载与嵌入参数
  const transformers = await import('@huggingface/transformers')
  transformers.env.allowRemoteModels = false
  transformers.env.allowLocalModels = true
  transformers.env.useFSCache = false
  transformers.env.localModelPath = modelsRoot.endsWith('/') ? modelsRoot : `${modelsRoot}/`
  const pipe = (await transformers.pipeline('feature-extraction', `${args.model}/${args.version}`, { dtype: manifest.dtype })) as unknown as FeatureExtractionPipe
  const embed = async (texts: string[], inputKind: 'query' | 'passage'): Promise<number[][]> => {
    if (texts.length === 0) return []
    const prefix = inputKind === 'query' ? manifest.queryPrefix : manifest.passagePrefix
    if (pipe.tokenizer) pipe.tokenizer.truncation_side = inputKind === 'query' ? 'left' : 'right'
    const out = await pipe(texts.map((t) => `${prefix ?? ''}${t}`), {
      pooling: manifest.pooling, normalize: manifest.normalize, truncation: true, max_length: manifest.maxTokens,
    })
    return out.tolist() as number[][]
  }

  console.log(`模型 ${args.model}@${args.version}（dim=${manifest.dimensions}, maxTokens=${manifest.maxTokens}），切片 ${args.chunkChars} 字符，topK=${args.maxResults}`)

  // 1. 建 v2 索引：条目 → chunk 向量
  const index: Record<string, Record<string, number[][]>> = {}
  const entryMeta: Record<string, { lbId: string; entry: LoreEntry }> = {}
  let truncated = 0
  for (const lb of corpus.lorebooks) {
    index[lb.id] = {}
    for (const raw of lb.entries) {
      const entry = compileEntry(raw)
      entryMeta[`${lb.id}:${entry.id}`] = { lbId: lb.id, entry }
      if (!isLoreEntrySemanticEligible(entry)) continue
      const split = splitEmbeddingDocumentWithMeta(buildLoreEntryEmbeddingDocument(entry), args.chunkChars)
      if (split.truncated) truncated++
      const vectors = await embed(split.chunks, 'passage')
      index[lb.id][entry.id] = vectors.map((v) => l2Normalize(v))
    }
  }
  const factVectors = (await embed(corpus.facts, 'passage')).map((v) => l2Normalize(v))
  console.log(`索引完成：${Object.values(index).reduce((n, b) => n + Object.keys(b).length, 0)} 条目，${truncated} 条触顶；事实 ${factVectors.length} 条`)

  // 2. 预嵌入查询（主 + 次），按阈值扫参时复用向量
  const loreQueries = queries.filter((q) => q.domain === 'lore')
  const factQueries = queries.filter((q) => q.domain === 'facts')
  const loreQueryVecs = new Map<EvalQuery, number[][]>()
  for (const q of loreQueries) {
    const texts = q.secondaryQuery && q.secondaryQuery.trim() !== q.query.trim() ? [q.query, q.secondaryQuery] : [q.query]
    loreQueryVecs.set(q, (await embed(texts, 'query')).map((v) => l2Normalize(v)))
  }
  const factQueryVecs = new Map<EvalQuery, number[]>()
  for (const q of factQueries) factQueryVecs.set(q, l2Normalize((await embed([q.query], 'query'))[0]))

  // 3. 检索（生产同口径）：给定阈值产出排序条目键
  function retrieveLore(q: EvalQuery, threshold: number): string[] {
    const qvecs = loreQueryVecs.get(q)!
    const allMeta = new Map<string, SemanticEntryChunkMeta>()
    const hitLists: SimilarityHit<string>[][] = []
    for (const lb of corpus.lorebooks) {
      const eligibleIds = lb.entries.map((e) => e.id).filter((id) => index[lb.id][id]?.length)
      const { items, meta } = expandEntryChunks(lb.id, eligibleIds, index[lb.id])
      for (const [id, m] of meta) allMeta.set(id, m)
      for (const qv of qvecs) hitLists.push(topKSimilarNormalized(qv, items, args.maxResults * 4, threshold))
    }
    return rankEntryAggregates(aggregateEntryScores(hitLists, allMeta)).slice(0, args.maxResults).map((a) => `${a.lbId}:${a.entryId}`)
  }
  function retrieveFacts(q: EvalQuery, threshold: number): string[] {
    const qv = factQueryVecs.get(q)!
    const items = corpus.facts.map((_, i) => ({ id: `fact:${i}`, vector: factVectors[i] }))
    return topKSimilar(qv, items, args.maxResults, threshold).map((h) => h.id)
  }

  // 4. 阈值扫参
  const thresholds = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9]
  const sweep: Record<string, Array<{ threshold: number; recallAtK: number; mrr: number; falsePositiveRate: number }>> = { lore: [], facts: [] }
  for (const domain of ['lore', 'facts'] as const) {
    const qs = domain === 'lore' ? loreQueries : factQueries
    const retrieve = domain === 'lore' ? retrieveLore : retrieveFacts
    for (const threshold of thresholds) {
      const results: EvalCaseResult[] = qs.map((q) => ({ query: q, ranked: retrieve(q, threshold) }))
      const m = aggregateMetrics(results, args.maxResults)
      sweep[domain].push({ threshold, recallAtK: m.recallAtK, mrr: m.mrr, falsePositiveRate: m.falsePositiveRate })
    }
  }

  // 5. 输出
  const fmt = (n: number) => n.toFixed(3)
  for (const domain of ['lore', 'facts'] as const) {
    console.log(`\n[${domain}] 阈值扫参（recall@${args.maxResults} / MRR / 负例误报率）`)
    console.log('  threshold  recall   mrr     fp')
    for (const row of sweep[domain]) {
      console.log(`  ${row.threshold.toFixed(2).padStart(7)}   ${fmt(row.recallAtK)}   ${fmt(row.mrr)}   ${fmt(row.falsePositiveRate)}`)
    }
  }
  // facts 校准建议：在负例误报率为 0 的前提下取 recall 最高的最小阈值
  const factBest = sweep.facts.filter((r) => r.falsePositiveRate === 0).sort((a, b) => b.recallAtK - a.recallAtK || a.threshold - b.threshold)[0]
  const loreBest = sweep.lore.filter((r) => r.falsePositiveRate === 0).sort((a, b) => b.recallAtK - a.recallAtK || a.threshold - b.threshold)[0]
  console.log(`\n校准建议（负例零误报下 recall 最优）：lore=${loreBest?.threshold ?? 'N/A'} facts=${factBest?.threshold ?? 'N/A'}`)

  if (args.report) {
    const report = { model: `${args.model}@${args.version}`, chunkChars: args.chunkChars, maxResults: args.maxResults, truncated, sweep, suggestion: { lore: loreBest?.threshold ?? null, facts: factBest?.threshold ?? null } }
    writeFileSync(join(ROOT, args.report), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(`报告已写入 ${args.report}`)
  }
}

main().catch((e) => { console.error('评测失败：', e); process.exit(1) })