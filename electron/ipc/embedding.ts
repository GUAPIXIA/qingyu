/**
 * 语义触发（向量 RAG）IPC
 *
 * - embedding:test            测试嵌入服务连接
 * - embedding:indexLorebook   为世界书启用条目生成向量索引
 * - embedding:indexStatus     查询世界书索引状态
 * - embedding:removeIndex     删除世界书索引
 * - embedding:semanticSearch  扫描文本语义检索（供 buildContext 合并注入）
 */

import type { IpcMain, WebContents } from 'electron'
import { join } from 'node:path'
import { DIRS } from '../services/storage'
import { readLorebookView } from '../services/lorebookDocumentStore'
import { embedTexts, testEmbedding, isEmbeddingConfigured, type EmbeddingConfig } from '../services/embedding'
import { getVectorIndex, saveVectorIndex, patchVectorIndex, removeVectorIndex, countIndexedEntries, countStaleEntries } from '../services/vectorStore'
import { safeId } from '../utils/pathGuard'
import { safeSend } from '../utils/safeSend'
import { IPC_EVENTS } from '../../shared/ipc-channels'
import { createLogger } from '../services/logger'
import type { Lorebook, LoreEntry } from '../../shared/types'
import type { VectorIndex, VectorSpace } from '../services/vectorStore'
import { topKSimilar, topKSimilarNormalized, l2Normalize, type SimilarityHit } from '../../shared/chat-core/vector'
import {
  expandEntryChunks,
  aggregateEntryScores,
  rankEntryAggregates,
  type SemanticEntryChunkMeta,
} from '../../shared/chat-core/semanticRetrieval'
import { getLocalModelManager } from './localModels'
import { readSettingsFromDisk, restoreSecrets } from './settings'
import { LOCAL_MODEL_RETRIEVAL_PROFILES } from '../services/localModels/catalog'
import { embedLorebookEntries } from '../services/lorebookEmbeddingIndex'
import { isLoreEntrySemanticEligible } from '../../shared/lorebookEmbedding'
import {
  REMOTE_INDEX_CHUNK_CHARS as SHARED_REMOTE_INDEX_CHUNK_CHARS,
  VECTOR_INDEX_VERSION,
  mapFactSearchHits as mapFactSearchHitsShared,
  isSemanticEligible as isSemanticEligibleShared,
  vectorSpaceFromConfig as vectorSpaceFromConfigShared,
  isVectorIndexCompatible as isVectorIndexCompatibleShared,
  resolveSemanticThreshold as resolveSemanticThresholdShared,
  type SemanticRetrievalDomain,
} from '../../shared/chat-core/embeddingPolicy'

const log = createLogger('embedding-ipc')

async function embedWithProvider(config: EmbeddingConfig, texts: string[], inputKind: 'query' | 'passage', signal?: AbortSignal): Promise<number[][]> {
  // UEX-P1-28：signal 传入嵌入调用——远程 fetch 可真中断；本地 worker 不可中断（条目边界停止）
  if (config.provider === 'local') return getLocalModelManager().embed(texts, inputKind)
  return embedTexts(config, texts, inputKind, signal)
}

export function mapFactSearchHits(
  hits: Array<{ id: string; score: number }>,
  facts: string[],
): Array<{ text: string; index: number; score: number }> {
  return mapFactSearchHitsShared(hits, facts)
}

/** 条目是否参与语义匹配 */
export function isSemanticEligible(entry: LoreEntry): boolean {
  return isSemanticEligibleShared(entry)
}

/** 查询向量与索引必须由同一模型生成，否则维度即使碰巧一致，相似度也没有意义。 */
export function vectorSpaceFromConfig(config: EmbeddingConfig): VectorSpace {
  // 判定逻辑在 shared（两端共用）；返回结构一致，此处仅按 Electron 侧类型收窄
  return vectorSpaceFromConfigShared(config) as VectorSpace
}

export function isVectorIndexCompatible(index: Pick<VectorIndex, 'model' | 'provider' | 'modelId' | 'modelVersion'> & { version?: number }, config: Pick<EmbeddingConfig, 'model'> & Partial<Pick<EmbeddingConfig, 'provider'>>): boolean {
  return isVectorIndexCompatibleShared(index, config)
}

/** 读取单个世界书 */
function readLorebook(id: string): Lorebook | null {
  safeId(id)
  return readLorebookView(join(DIRS.lorebooks(), `${id}.json`))
}

const REMOTE_INDEX_CHUNK_CHARS = SHARED_REMOTE_INDEX_CHUNK_CHARS

/** 手动阈值优先；自动模式按已评测的本地模型校准（分域），未知模型使用保守通用值。 */
export function resolveSemanticThreshold(config: EmbeddingConfig, requested?: number, domain: SemanticRetrievalDomain = 'lore'): number {
  return resolveSemanticThresholdShared(config, requested, LOCAL_MODEL_RETRIEVAL_PROFILES, domain)
}

function resolveIndexChunkChars(config: EmbeddingConfig): number {
  if (config.provider !== 'local') return REMOTE_INDEX_CHUNK_CHARS
  const manifest = getLocalModelManager().activeManifest()
  if (!manifest || `${manifest.id}@${manifest.version}` !== config.model) {
    throw new Error('当前启用的本地向量模型与语义检索配置不一致')
  }
  // 字符只是切片单位；worker 仍会按 manifest.maxTokens 做真实 tokenizer 截断。
  return Math.max(256, manifest.maxTokens * 2)
}

/** UEX-P1-28：索引批次选项——取消信号 + 逐条目进度回调 */
export interface IndexLorebookOptions {
  signal?: AbortSignal
  onEntry?: (progress: { current: number; total: number; entryName?: string }) => void
}

export async function indexLorebookWithConfig(
  lorebookId: string,
  config: EmbeddingConfig,
  changedIds?: string[],
  options?: IndexLorebookOptions,
): Promise<import('../../shared/ipc-api').IndexResult> {
  const lb = readLorebook(lorebookId)
  if (!lb) return { ok: false, error: '世界书不存在' }
  if (!isEmbeddingConfigured(config)) return { ok: false, error: '嵌入服务未配置（需填写模型及有效连接）' }

  const space = vectorSpaceFromConfig(config)
  const current = getVectorIndex(lorebookId, space)
  const incremental = Boolean(changedIds?.length && current && isVectorIndexCompatible(current, config))
  const changed = new Set(changedIds ?? [])
  const sourceEntries = incremental ? lb.entries.filter((entry) => changed.has(entry.id)) : lb.entries
  const allEligible = lb.entries.filter(isLoreEntrySemanticEligible)
  if (!incremental && allEligible.length === 0) return { ok: false, error: '没有可索引的条目（需启用且匹配模式包含“语义”）' }

  try {
    const embedded = await embedLorebookEntries(
      sourceEntries,
      (texts, inputKind, signal) => embedWithProvider(config, texts, inputKind, signal),
      resolveIndexChunkChars(config),
      options,
    )
    const completedIds = Object.keys(embedded.vectors)
    if (embedded.canceled) {
      // UEX-P1-28：取消不回滚——已完成条目向量写入索引保留；未处理条目保持原状
      const existing = getVectorIndex(lorebookId, space)
      if (existing && isVectorIndexCompatible(existing, config)) {
        if (completedIds.length > 0) {
          // 只刷新已完成条目（清其 stale），不动未处理条目；sourceRevision 保持不变
          patchVectorIndex(lorebookId, config.model, embedded.vectors, completedIds, space, existing.sourceRevision)
        }
      } else if (completedIds.length > 0) {
        // 尚无兼容索引：写入部分索引（不声明修订号，待下次完整索引收敛）
        saveVectorIndex(lorebookId, config.model, embedded.vectors, space)
      }
    } else if (incremental) {
      const patched = patchVectorIndex(
        lorebookId,
        config.model,
        embedded.vectors,
        [...changed],
        space,
        lb.runtime?.revision,
      )
      if (!patched) throw new Error('增量索引的向量空间已变化，请重建索引')
    } else {
      saveVectorIndex(lorebookId, config.model, embedded.vectors, space, lb.runtime?.revision)
    }
    log.info(embedded.canceled ? '世界书向量索引已取消（已完成条目保留）' : incremental ? '世界书向量索引已增量更新' : '世界书向量索引完成', {
      lorebookId,
      name: lb.name,
      total: allEligible.length,
      indexed: completedIds.length,
      chunks: embedded.chunkCount,
      revision: lb.runtime?.revision,
    })
    if (embedded.truncatedIds.length > 0) {
      log.warn('部分条目超出切片保护线，中段内容未被索引覆盖', { lorebookId, truncatedIds: embedded.truncatedIds })
    }
    return { ok: true, canceled: embedded.canceled, total: allEligible.length, indexed: completedIds.length, failed: embedded.failed }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const autoIndexQueues = new Map<string, Promise<void>>()
const pendingAutoIndexIds = new Map<string, Set<string>>()

/** 保存世界书后的真实自动索引：同一本书串行收敛到磁盘最新修订，不阻塞保存返回。 */
export function scheduleLorebookAutoIndex(lorebookId: string, changedIds: string[]): void {
  if (changedIds.length === 0) return
  const pending = pendingAutoIndexIds.get(lorebookId) ?? new Set<string>()
  for (const id of changedIds) pending.add(id)
  pendingAutoIndexIds.set(lorebookId, pending)
  if (autoIndexQueues.has(lorebookId)) return

  const run = Promise.resolve().then(async () => {
    while (pending.size > 0) {
      const batch = [...pending]
      pending.clear()
      const settings = readSettingsFromDisk()
      restoreSecrets(settings)
      const config = settings.semanticTrigger
      if (settings.localModels?.autoIndex === false || !config?.enabled || !isEmbeddingConfigured(config)) continue
      const result = await indexLorebookWithConfig(lorebookId, config, batch)
      if (!result.ok) log.warn('世界书自动增量索引失败', { lorebookId, error: result.error })
    }
  })
  const settled = run.catch((error) => {
    log.warn('世界书自动增量索引异常', { lorebookId, error: error instanceof Error ? error.message : String(error) })
  })
  const tracked = settled.finally(() => {
    pendingAutoIndexIds.delete(lorebookId)
    if (autoIndexQueues.get(lorebookId) === tracked) autoIndexQueues.delete(lorebookId)
  })
  autoIndexQueues.set(lorebookId, tracked)
}

/** 语义检索命中项（主进程 → 渲染进程） */
export interface SemanticHit {
  /** 条目 id（渲染进程用 lbId:id 组装触发键） */
  id: string
  lbId: string
  content: string
  position: LoreEntry['position']
  order: number
  depth?: number
  score: number
  /** 条目手写摘要（阶段三：预算紧张时代替全文注入） */
  summary?: string
  /** v2 chunk 索引：命中分最高的切片下标（诊断用） */
  bestChunkIndex?: number
  /** v2 chunk 索引：该条目切片总数（诊断用） */
  chunkCount?: number
}

/**
 * UEX-P1-28：进行中的手动索引批次（模块级唯一，天然构成防重入锁）。
 * - controller：中断在途嵌入请求（远程 fetch 真中断；本地 worker 不可中断，条目边界停止）
 * - canceled：条目边界处检查的取消标志（新批次开始即重置）
 */
interface IndexBatchState {
  lorebookId: string
  controller: AbortController
  canceled: boolean
}
let currentIndexBatch: IndexBatchState | null = null

export function registerEmbeddingIPC(ipcMain: IpcMain): void {
  // 测试嵌入服务连接
  ipcMain.handle('embedding:test', async (_e, config: EmbeddingConfig) => {
    if (config.provider === 'local') {
      const [modelId, version] = config.model.split('@')
      const result = await getLocalModelManager().test(modelId, version)
      return { ok: result.ok, dim: result.dimensions, error: result.error }
    }
    return testEmbedding(config)
  })

  // 为世界书生成/重建向量索引（UEX-P1-28：逐条目进度上报 + 可取消 + 防重入）
  ipcMain.handle('embedding:indexLorebook', async (event, lorebookId: string, config: EmbeddingConfig) => {
    // UEX-P1-28：防重入兜底——已有索引批次进行中时直接拒绝（UI 侧另有入口禁用）
    if (currentIndexBatch) return { ok: false, error: '已有索引任务进行中' }
    // UEX-P1-28：新批次开始即重置取消状态（全新 AbortController 与取消标志）
    const batch: IndexBatchState = { lorebookId, controller: new AbortController(), canceled: false }
    currentIndexBatch = batch
    try {
      const sender = (event as { sender?: WebContents } | null)?.sender
      return await indexLorebookWithConfig(lorebookId, config, undefined, {
        signal: batch.controller.signal,
        onEntry: (progress) => {
          // UEX-P1-28：逐条目推进上报 { current, total, entryName? }（renderer 可能已销毁，safeSend 兜底）
          if (sender) safeSend(sender, IPC_EVENTS.lorebookIndexProgress, { lorebookId, ...progress })
        },
      })
    } finally {
      // UEX-P1-28：批次结束（含取消/异常）即释放防重入锁，支持取消后立即重新发起
      if (currentIndexBatch === batch) currentIndexBatch = null
    }
  })

  // 取消索引（UEX-P1-28：幂等——重复点击/无进行中批次/非目标书均安全）
  ipcMain.handle('embedding:indexCancel', (_e, lorebookId?: string) => {
    const batch = currentIndexBatch
    if (batch && !batch.canceled && (!lorebookId || batch.lorebookId === lorebookId)) {
      batch.canceled = true
      // 中断在途嵌入请求；本地 worker 嵌入不可中断，条目边界处停止
      batch.controller.abort()
      log.info('语义索引取消请求已接收', { lorebookId: batch.lorebookId })
    }
    return { ok: true }
  })

  // 查询索引状态
  ipcMain.handle('embedding:indexStatus', async (_e, lorebookIds: string[], config?: EmbeddingConfig) => {
    const space = config && isEmbeddingConfigured(config) ? vectorSpaceFromConfig(config) : undefined
    const result: Record<string, { indexed: number; model: string; updatedAt: number; stale: number; upgradeRequired?: boolean }> = {}
    for (const id of lorebookIds) {
      safeId(id)
      const index = getVectorIndex(id, space)
      result[id] = index
        ? {
            indexed: countIndexedEntries(id, space),
            model: index.model,
            updatedAt: index.updatedAt,
            stale: countStaleEntries(id, space),
            // v1（质心）索引需重建为 v2（chunk）：UI 显示"索引格式需升级"
            upgradeRequired: (index.version ?? 1) !== VECTOR_INDEX_VERSION,
          }
        : { indexed: 0, model: '', updatedAt: 0, stale: 0 }
    }
    return result
  })

  // 删除世界书向量索引
  ipcMain.handle('embedding:removeIndex', async (_e, lorebookId: string) => {
    safeId(lorebookId)
    removeVectorIndex(lorebookId)
    return { ok: true }
  })

  // 批量嵌入（会话事实向量化用，渲染进程存会话字段）
  ipcMain.handle('embedding:embedFacts', async (_e, config: EmbeddingConfig, texts: string[]) => {
    if (!isEmbeddingConfigured(config) || !Array.isArray(texts) || texts.length === 0) return []
    try {
      return await embedWithProvider(config, texts.map((t) => String(t)), 'passage')
    } catch (e) {
      log.warn('事实向量化失败（回退全量注入）', { error: (e as Error).message })
      return []
    }
  })

  // 事实语义检索：查询 → 向量 → 与事实向量余弦 topK → 返回文本与真实相似度
  ipcMain.handle('embedding:searchFacts', async (_e, payload: {
    query: string
    facts: string[]
    vectors: number[][]
    config: EmbeddingConfig
    threshold?: number
    maxResults?: number
  }) => {
    const { query, facts, vectors, config } = payload
    // 事实域独立校准阈值（短句与世界书文档的相似度分布不同）
    const threshold = resolveSemanticThreshold(config, payload.threshold, 'facts')
    const maxResults = typeof payload.maxResults === 'number' ? payload.maxResults : 3
    if (!query?.trim() || !isEmbeddingConfigured(config)) return []
    if (!Array.isArray(facts) || facts.length === 0 || !Array.isArray(vectors) || vectors.length !== facts.length) return []
    try {
      const [queryVec] = await embedWithProvider(config, [query], 'query')
      if (!queryVec || queryVec.length === 0) return []
      const items = facts.map((_, i) => ({ id: String(i), vector: vectors[i] ?? [] }))
      // 事实向量可能来自旧版本会话（未归一化），保留通用 topKSimilar 以兼容；
      // 新写入的事实向量已在渲染层存前归一化（vectorizeSessionFacts）。
      const hits = topKSimilar(queryVec, items, maxResults, threshold)
      return mapFactSearchHits(hits, facts)
    } catch (e) {
      log.warn('事实语义检索失败（回退全量注入）', { error: (e as Error).message })
      return []
    }
  })

  // 语义检索：扫描文本 → 向量 → 与各世界书条目 chunk 向量余弦相似 → 条目级 max 聚合 → topK
  // v2（改动 A）：条目按 chunk 展开检索，条目分 = 各 chunk 最高分——多主题长条目不再被质心稀释。
  // 双查询（改动 B）：主查询（窗口扫描文本）+ 次查询（末条用户消息）一次批量嵌入，按条目 max 融合。
  ipcMain.handle('embedding:semanticSearch', async (
    _e,
    payload: {
      scanText: string
      lorebookIds: string[]
      config: EmbeddingConfig
      threshold?: number
      maxResults?: number
      secondaryQuery?: string
    },
  ) => {
    const { scanText, lorebookIds, config, secondaryQuery } = payload
    const threshold = resolveSemanticThreshold(config, payload.threshold)
    const maxResults = typeof payload.maxResults === 'number' ? payload.maxResults : 3

    if (!scanText?.trim()) return []
    if (!isEmbeddingConfigured(config)) return []
    if (lorebookIds.length === 0) return []

    try {
      // 1. 收集可参与语义匹配的条目（enabled + matchMode 语义相关 + v2 兼容索引；stale 一并取出复用）
      const indexed: { lb: Lorebook; vectors: Record<string, number[][]>; stale: Set<string> }[] = []
      for (const id of lorebookIds) {
        const lb = readLorebook(id)
        const index = getVectorIndex(id, vectorSpaceFromConfig(config))
        if (!lb || !index || !isVectorIndexCompatible(index, config)) continue
        indexed.push({ lb, vectors: index.entries, stale: new Set(index.stale ?? []) })
      }
      if (indexed.length === 0) return []

      // 2. 查询文本批量嵌入（主查询 + 次查询一次调用，不增加 API 往返）；
      //    远端提供方不保证归一化，查询侧统一归一化一次，检索走点积快速路径。
      const queries = [scanText]
      const secondary = secondaryQuery?.trim()
      if (secondary && secondary !== scanText.trim()) queries.push(secondary)
      const queryVecs = (await embedWithProvider(config, queries, 'query')).map((vec) => l2Normalize(vec))
      if (queryVecs.length === 0 || queryVecs[0].length === 0) return []

      // 3. 逐条目 chunk 展开 → 每个查询各取候选 → 按条目聚合 max 分（共用 shared 纯函数，评测同口径）
      const allMeta = new Map<string, SemanticEntryChunkMeta>()
      const hitLists: SimilarityHit<string>[][] = []
      for (const { lb, vectors, stale } of indexed) {
        const eligibleIds = lb.entries
          .filter((entry) => entry.enabled && isSemanticEligible(entry) && !stale.has(entry.id))
          .map((entry) => entry.id)
        const { items, meta } = expandEntryChunks(lb.id, eligibleIds, vectors)
        if (items.length === 0) continue
        for (const [id, m] of meta) allMeta.set(id, m)
        for (const queryVec of queryVecs) {
          if (queryVec.length === 0) continue
          // chunk 展开后候选变多，每书候选上限放宽到 maxResults×4（聚合后全局仍取 maxResults）
          hitLists.push(topKSimilarNormalized(queryVec, items, maxResults * 4, threshold))
        }
      }
      const ranked = rankEntryAggregates(aggregateEntryScores(hitLists, allMeta))

      // 4. 全局排序取 topK，并附带条目元数据（条目级去重由聚合键保证）
      const results: SemanticHit[] = []
      for (const agg of ranked) {
        const lb = indexed.find((i) => i.lb.id === agg.lbId)?.lb
        const entry = lb?.entries.find((e) => e.id === agg.entryId)
        if (!entry) continue
        results.push({
          id: entry.id,
          lbId: agg.lbId,
          content: entry.content,
          position: entry.position,
          order: entry.order,
          depth: entry.position === 'at_depth' ? entry.depth ?? 0 : undefined,
          score: agg.score,
          summary: entry.summary,
          bestChunkIndex: agg.bestChunkIndex,
          chunkCount: agg.chunkCount,
        })
        if (results.length >= maxResults) break
      }
      return results
    } catch (e) {
      log.warn('语义检索失败（静默降级为纯关键词）', { error: (e as Error).message })
      // 空数组表示“语义通道可用，但没有命中”。请求异常必须继续向上抛，
      // 让渲染层能标记通道不可用，并仅使用词法/关键词通道。
      throw e
    }
  })
}
