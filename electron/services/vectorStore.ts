/**
 * 向量索引持久化（轻量 JSON 文件方案，零原生依赖）
 *
 * 数据目录：data/vectors/<lorebookId>.json
 * 每个世界书一个索引文件。v2（语义检索质量优化方案·改动 A）：
 * 条目 id → chunk 向量数组（每个 chunk 存储前 L2 归一化，检索时直接点积、按条目取 max）。
 * v1（一条目一向量，质心合并）索引由 isVectorIndexCompatible 判不兼容，需重建。
 */

import { join } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { DIRS, readJson, writeJson, removeFile } from './storage'
import { l2Normalize } from '../../shared/chat-core/vector'
import { VECTOR_INDEX_VERSION } from '../../shared/chat-core/embeddingPolicy'
import { createLogger } from './logger'

const log = createLogger('vectorStore')

export interface VectorIndex {
  version: number
  model: string
  provider?: 'openai' | 'ollama' | 'local'
  modelId?: string
  modelVersion?: string
  dimensions?: number
  /** 条目 id → chunk 向量数组（v2；每个 chunk 已归一化，顺序即切片顺序） */
  entries: Record<string, number[][]>
  updatedAt: number
  /** 生成该索引时读取到的世界书修订号；增量更新完成后同步推进。 */
  sourceRevision?: number
  /** 内容已变化、向量过期的条目 id（世界书保存时对比标记，重建索引后清空） */
  stale?: string[]
}

const CURRENT_VERSION = VECTOR_INDEX_VERSION

export interface VectorSpace {
  provider: 'openai' | 'ollama' | 'local'
  model: string
  modelId?: string
  modelVersion?: string
}

/** 内存缓存，避免频繁磁盘读取（LRU 上限，防止无限增长） */
const cache = new Map<string, VectorIndex>()
/** 缓存条目上限（超出时淘汰最久未用的） */
const CACHE_MAX = 20

function cacheSet(key: string, value: VectorIndex): void {
  cache.delete(key)
  cache.set(key, value)
  // 超出上限：淘汰最早插入的条目
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

function cacheGet(key: string): VectorIndex | null {
  const v = cache.get(key)
  if (!v) return null
  // LRU：访问即提升到最新
  cache.delete(key)
  cache.set(key, v)
  return v
}

function indexPath(lorebookId: string, space?: VectorSpace): string {
  if (space?.provider === 'local' && space.modelId && space.modelVersion) {
    return join(DIRS.embeddingIndexes(), space.modelId, space.modelVersion, `${lorebookId}.json`)
  }
  return join(DIRS.vectors(), `${lorebookId}.json`)
}

function allIndexPaths(lorebookId: string): string[] {
  const paths = [indexPath(lorebookId)]
  const root = DIRS.embeddingIndexes()
  if (!existsSync(root)) return paths
  for (const model of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const modelDir = join(root, model.name)
    for (const version of readdirSync(modelDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const path = join(modelDir, version.name, `${lorebookId}.json`)
      if (existsSync(path)) paths.push(path)
    }
  }
  return paths
}

/** 读取向量索引（带内存缓存） */
export function getVectorIndex(lorebookId: string, space?: VectorSpace): VectorIndex | null {
  const path = indexPath(lorebookId, space)
  const cached = cacheGet(path)
  if (cached) return cached
  const index = readJson<VectorIndex>(path)
  if (index && index.entries && typeof index.entries === 'object') {
    cacheSet(path, index)
    return index
  }
  return null
}

/** 读取多个世界书的向量索引 */
export function getVectorIndexes(lorebookIds: string[]): Map<string, VectorIndex> {
  const result = new Map<string, VectorIndex>()
  for (const id of lorebookIds) {
    const index = getVectorIndex(id)
    if (index) result.set(id, index)
  }
  return result
}

/** 归一化一组 chunk 向量：逐片 L2 归一化 + 维度一致性过滤（空片/异维片丢弃）。 */
function normalizeChunkVectors(chunks: number[][], expectedDim: number | null): { vectors: number[][]; dim: number | null } {
  const vectors: number[][] = []
  let dim = expectedDim
  for (const chunk of chunks) {
    if (!Array.isArray(chunk) || chunk.length === 0) continue
    if (dim === null) dim = chunk.length
    else if (chunk.length !== dim) continue
    vectors.push(l2Normalize(chunk))
  }
  return { vectors, dim }
}

/**
 * 保存向量索引（v2：条目 id → chunk 向量数组）。每个 chunk 存储前 L2 归一化（检索时直接点积）。
 * 同一索引内所有 chunk 维度必须一致（不一致说明嵌入服务配置变更，异维片丢弃）。
 * @param partial 为 null 时清空该世界书的索引
 */
export function saveVectorIndex(
  lorebookId: string,
  model: string,
  vectors: Record<string, number[][]>,
  space?: VectorSpace,
  sourceRevision?: number,
): VectorIndex {
  const normalized: Record<string, number[][]> = {}
  let dim: number | null = null
  for (const [id, chunks] of Object.entries(vectors)) {
    if (!Array.isArray(chunks)) continue
    const result = normalizeChunkVectors(chunks, dim)
    dim = result.dim
    if (result.vectors.length > 0) normalized[id] = result.vectors
    else if (chunks.length > 0) log.warn('向量维度不一致或为空，已跳过该条目', { lorebookId, id })
  }
  const index: VectorIndex = {
    version: CURRENT_VERSION,
    model,
    provider: space?.provider,
    modelId: space?.modelId,
    modelVersion: space?.modelVersion,
    dimensions: dim ?? undefined,
    entries: normalized,
    updatedAt: Date.now(),
    sourceRevision,
    stale: [],
  }
  const path = indexPath(lorebookId, space)
  writeJson(path, index)
  cacheSet(path, index)
  return index
}

/**
 * 增量写入同一向量空间：更新变化条目、删除已失去语义资格的条目，并只清理这些条目的 stale 标记。
 * 调用方在索引不存在或向量空间变化时应执行全量 saveVectorIndex。
 */
export function patchVectorIndex(
  lorebookId: string,
  model: string,
  vectors: Record<string, number[][]>,
  removeIds: string[],
  space?: VectorSpace,
  sourceRevision?: number,
): VectorIndex | null {
  const current = getVectorIndex(lorebookId, space)
  if (!current || current.model !== model) return null
  const entries = { ...current.entries }
  for (const id of removeIds) delete entries[id]
  const expectedDimensions = current.dimensions ?? null
  for (const [id, chunks] of Object.entries(vectors)) {
    if (!Array.isArray(chunks)) continue
    const result = normalizeChunkVectors(chunks, expectedDimensions)
    if (result.vectors.length === 0) continue
    entries[id] = result.vectors
  }
  const touched = new Set([...removeIds, ...Object.keys(vectors)])
  const updated: VectorIndex = {
    ...current,
    version: CURRENT_VERSION,
    entries,
    dimensions: current.dimensions ?? Object.values(entries)[0]?.[0]?.length,
    updatedAt: Date.now(),
    sourceRevision,
    stale: (current.stale ?? []).filter((id) => !touched.has(id)),
  }
  const path = indexPath(lorebookId, space)
  writeJson(path, updated)
  cacheSet(path, updated)
  return updated
}

/** 删除向量索引（世界书删除时调用） */
export function removeVectorIndex(lorebookId: string): void {
  for (const path of allIndexPaths(lorebookId)) {
    removeFile(path)
    cache.delete(path)
  }
  log.info('向量索引已删除', { lorebookId })
}

/** 统计索引中条目数量 */
export function countIndexedEntries(lorebookId: string, space?: VectorSpace): number {
  const index = getVectorIndex(lorebookId, space)
  return index ? Object.keys(index.entries).length : 0
}

/** 统计索引中 chunk 向量总数（v2 状态展示用；v1 文件按条目数近似） */
export function countIndexedChunks(lorebookId: string, space?: VectorSpace): number {
  const index = getVectorIndex(lorebookId, space)
  if (!index) return 0
  let count = 0
  for (const chunks of Object.values(index.entries)) {
    count += Array.isArray(chunks) ? chunks.length : 0
  }
  return count
}

/**
 * 标记条目向量过期（世界书保存后，内容/启用/匹配模式变化的条目）。
 * 检索时跳过这些条目，避免旧向量误导；UI 可见"过期"状态。
 */
export function markStaleEntries(lorebookId: string, changedIds: string[]): void {
  if (!changedIds || changedIds.length === 0) return
  let maxStale = 0
  for (const path of allIndexPaths(lorebookId)) {
    const index = readJson<VectorIndex>(path)
    if (!index?.entries) continue
    const stale = new Set(index.stale ?? [])
    for (const id of changedIds) if (id in index.entries) stale.add(id)
    if (stale.size === 0) continue
    const updated = { ...index, stale: [...stale], updatedAt: Date.now() }
    writeJson(path, updated)
    cacheSet(path, updated)
    maxStale = Math.max(maxStale, stale.size)
  }
  if (maxStale) log.info('条目向量已标记过期', { lorebookId, count: maxStale })
}

/** 清空过期标记（重建索引后调用） */
export function clearStaleEntries(lorebookId: string, space?: VectorSpace): void {
  const index = getVectorIndex(lorebookId, space)
  if (!index) return
  if (!index.stale || index.stale.length === 0) return
  const updated = { ...index, stale: [], updatedAt: Date.now() }
  const path = indexPath(lorebookId, space)
  writeJson(path, updated)
  cacheSet(path, updated)
}

/** 统计过期条目数量 */
export function countStaleEntries(lorebookId: string, space?: VectorSpace): number {
  const index = getVectorIndex(lorebookId, space)
  return index ? (index.stale ?? []).length : 0
}
