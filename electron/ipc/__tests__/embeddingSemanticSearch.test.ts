// @vitest-environment node
/**
 * 语义检索全流程（embedding:semanticSearch）：
 * 扫描文本 → 嵌入 → 与各世界书向量索引余弦 topK → 全局排序去重 → 附带条目元数据。
 * 通过真实 vectorStore（临时目录）+ 替换嵌入实现，验证 eligibility / stale / 模型一致性过滤。
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/qingyu-embedding-semantic-search' },
}))

// 本地模型嵌入：基于主题词重叠的确定性向量（8 维）。
// 维度 0=巨龙 1=雪山 2=市场 3=王城 4=森林 5=城堡 6=河流 7=其他。
// 文本包含某主题词即在该维度置 1，保证余弦相似度可控（同主题高、异主题低/正交）。
// 主题→维度映射在下方 vi.mock 的向量构造器内实现。
const LOCAL_MODEL = 'bge-small-zh@1.2.3'
/** 受控嵌入调用记录（双查询用例断言批量入参） */
const embedCalls: Array<{ texts: string[]; inputKind: string }> = []
vi.mock('../localModels', () => {
  const DIMS = 8
  const THEMES = [
    ['巨龙', 0], ['雪山', 1], ['市场', 2], ['商贩', 2], ['王城', 3], ['森林', 4], ['城堡', 5], ['河流', 6],
  ] as Array<[string, number]>
  function embedVec(text: string): number[] {
    const vec = new Array(DIMS).fill(0)
    for (const [word, dim] of THEMES) {
      if (text.includes(word) && vec[dim] === 0) vec[dim] = 1
    }
    // 无主题词时给末尾维度一个极小值，避免全零向量（零向量相似度为 0）
    if (vec.every((v) => v === 0)) vec[DIMS - 1] = 0.01
    return vec
  }
  return {
    getLocalModelManager: () => ({
      embed: (texts: string[], inputKind: 'query' | 'passage') => {
        embedCalls.push({ texts: [...texts], inputKind })
        return Promise.resolve(texts.map((t) => embedVec(`${inputKind}:${t}`)))
      },
      test: () => Promise.resolve({ ok: true, dimensions: DIMS, error: undefined }),
      activeManifest: () => ({ id: 'bge-small-zh', version: '1.2.3', maxTokens: 512 }),
    }),
  }
})

import { registerEmbeddingIPC, resolveSemanticThreshold } from '../embedding'
import { DIRS } from '../../services/storage'
import { getVectorIndex, saveVectorIndex, markStaleEntries, removeVectorIndex } from '../../services/vectorStore'

const root = '/tmp/qingyu-embedding-semantic-search'
const handlers = new Map<string, (...args: unknown[]) => unknown>()

function ipcMainMock(): IpcMain {
  return {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    }),
    removeHandler: vi.fn(),
  } as unknown as IpcMain
}

/** canonical v2 世界书（通过真实 readLorebookView 读取） */
function writeLorebook(
  id: string,
  entries: Array<{
    id: string
    content: string
    enabled?: boolean
    mode?: 'constant' | 'conditional'
    retrieval?: 'keyword' | 'semanticPreferred' | 'semanticRequired' | 'hybrid'
    position?: 'before_char' | 'after_char' | 'at_depth' | 'at_end'
    order?: number
    depth?: number
  }>,
): void {
  writeFileSync(join(DIRS.lorebooks(), `${id}.json`), JSON.stringify({
    schema: 'qingyu_lorebook',
    schemaVersion: 2,
    id,
    revision: 1,
    name: id,
    description: '',
    enabled: true,
    defaults: { scanDepth: 4, recursiveScanning: true },
    entries: entries.map((e) => ({
      id: e.id,
      enabled: e.enabled ?? true,
      content: e.content,
      activation: {
        mode: e.mode ?? 'conditional',
        budgetTier: 'standard',
        primaryKeys: [],
        secondaryKeys: [],
        aliases: [],
        keyLogic: 'any',
        caseSensitive: false,
        wholeWords: true,
        regex: { enabled: false, flags: 'i' },
        retrieval: e.retrieval ?? 'hybrid',
      },
      insertion: e.position === 'at_depth'
        ? { kind: 'chat', depth: e.depth ?? 0 }
        : e.position === 'after_char'
          ? { kind: 'prompt', anchor: 'after_character' }
          : e.position === 'at_end'
            ? { kind: 'prompt', anchor: 'prompt_end' }
            : { kind: 'prompt', anchor: 'before_character' },
      scheduling: {
        order: e.order ?? 100,
        probability: 100,
        scanDepth: 4,
        recursion: { exclude: false, prevent: false, minDepth: 0 },
        groups: [],
        groupScoring: false,
        ignoreBudget: false,
      },
    })),
    createdAt: 1,
    updatedAt: 1,
  }), 'utf8')
}

const LOCAL_SPACE = { provider: 'local' as const, model: LOCAL_MODEL, modelId: 'bge-small-zh', modelVersion: '1.2.3' }

beforeEach(() => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(DIRS.lorebooks(), { recursive: true })
  // 清理 vectorStore 模块级内存缓存：先在各索引路径写入空索引覆盖残留缓存项，
  // 再 removeVectorIndex 删除文件并清除缓存（allIndexPaths 需要文件存在才能扫到路径）。
  saveVectorIndex('lb1', LOCAL_MODEL, {}, LOCAL_SPACE)
  saveVectorIndex('lb1', 'other-model', {}, { provider: 'local', model: 'other-model', modelId: 'other', modelVersion: 'v1' })
  saveVectorIndex('lb2', LOCAL_MODEL, {}, LOCAL_SPACE)
  removeVectorIndex('lb1')
  removeVectorIndex('lb2')
  handlers.clear()
  embedCalls.length = 0
  vi.stubGlobal('window', undefined)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

describe('embedding:semanticSearch 全流程', () => {
  it('自动阈值按已评测模型校准，手动值始终优先', () => {
    expect(resolveSemanticThreshold({ provider: 'local', baseUrl: '', model: 'multilingual-e5-small@1.0.0', apiKey: '' })).toBe(0.8)
    expect(resolveSemanticThreshold({ provider: 'local', baseUrl: '', model: 'multilingual-e5-small@1.0.0', apiKey: '' }, 0.55)).toBe(0.55)
    expect(resolveSemanticThreshold({ provider: 'local', baseUrl: '', model: 'unknown@1.0.0', apiKey: '' })).toBe(0.3)
  })

  it('建立索引时写入世界书修订号，并使用本地模型 token 能力切片', async () => {
    writeLorebook('lb1', [
      { id: 'dragon', content: `${'巨龙与雪山的传说。'.repeat(200)}结尾`, retrieval: 'hybrid' },
    ])
    registerEmbeddingIPC(ipcMainMock())
    const result = await handlers.get('embedding:indexLorebook')!(null, 'lb1', {
      provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '',
    }) as { ok: boolean; indexed: number }
    expect(result).toMatchObject({ ok: true, indexed: 1 })
    expect(getVectorIndex('lb1', LOCAL_SPACE)).toMatchObject({ sourceRevision: 1, entries: { dragon: expect.any(Array) } })
  })

  it('扫描文本嵌入后按余弦相似度召回语义相关条目，附带条目元数据', async () => {
    writeLorebook('lb1', [
      { id: 'dragon', content: '巨龙栖息在北方的雪山之巅，鳞片泛着寒光', retrieval: 'semanticPreferred' },
      { id: 'market', content: '南港的市场挤满了商贩与海货', retrieval: 'hybrid' },
    ])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      dragon: [[1, 0, 0, 0, 0, 0, 0, 0]],
      market: [[0, 0, 1, 0, 0, 0, 0, 0]],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.1,
      maxResults: 3,
    }) as Array<{ id: string; lbId: string; content: string; score: number; order: number }>

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ id: 'dragon', lbId: 'lb1', score: expect.any(Number) })
    expect(result[0].score).toBeGreaterThan(0)
  })

  it('threshold 过滤低相似度命中；maxResults 限制返回条数', async () => {
    writeLorebook('lb1', [
      { id: 'dragon', content: '巨龙栖息在北方的雪山之巅，鳞片泛着寒光', retrieval: 'hybrid' },
    ])
    // 与扫描文本完全无关的向量（全部维度反号）→ 相似度 < 0
    saveVectorIndex('lb1', LOCAL_MODEL, {
      dragon: [[-1, -1, -1, -1, -1, -1, -1, -1]],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const none = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.1,
      maxResults: 3,
    })
    expect(none).toEqual([])

    // maxResults = 0：topK 截断为空
    const empty = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 0,
    })
    expect(empty).toEqual([])
  })

  it('always 条目与 keyword-only 条目不参与语义检索（非语义 eligible）', async () => {
    writeLorebook('lb1', [
      { id: 'always-entry', content: '世界观的常驻规则', mode: 'constant', retrieval: 'hybrid' },
      { id: 'kw-only', content: '只有关键词的条目', retrieval: 'keyword' },
      { id: 'semantic', content: '巨龙栖息在北方的雪山之巅', retrieval: 'semanticPreferred' },
    ])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      'always-entry': [[1, 0, 0, 0, 0, 0, 0, 0]],
      'kw-only': [[1, 0, 0, 0, 0, 0, 0, 0]],
      semantic: [[1, 0, 0, 0, 0, 0, 0, 0]],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙栖息在北方的雪山之巅',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    }) as Array<{ id: string }>

    expect(result.map((h) => h.id)).toEqual(['semantic'])
  })

  it('stale（内容已变）条目的旧向量被跳过，避免误导', async () => {
    writeLorebook('lb1', [
      { id: 'dragon', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' },
      { id: 'stale-entry', content: '这座城市的市场繁华', retrieval: 'hybrid' },
    ])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      dragon: [[1, 0, 0, 0, 0, 0, 0, 0]],
      'stale-entry': [[1, 0, 0, 0, 0, 0, 0, 0]],
    }, LOCAL_SPACE)
    // 模拟世界书保存后标记过期：stale 条目不再参与检索（与 lorebook:save 的行为一致）
    markStaleEntries('lb1', ['stale-entry'])
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙栖息在北方的雪山之巅',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    }) as Array<{ id: string }>

    expect(result.map((h) => h.id)).toEqual(['dragon'])
  })

  it('多书检索合并全局排序并去重', async () => {
    writeLorebook('lb1', [{ id: 'a', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' }])
    writeLorebook('lb2', [{ id: 'b', content: '雪山之巅的巨龙传说', retrieval: 'hybrid' }])
    // a 只含「巨龙」维度；b 同时含「巨龙 + 雪山」，与查询（巨龙 + 雪山）更相似 → 分数更高
    saveVectorIndex('lb1', LOCAL_MODEL, { a: [[1, 0, 0, 0, 0, 0, 0, 0]] }, LOCAL_SPACE)
    saveVectorIndex('lb2', LOCAL_MODEL, { b: [[1, 1, 0, 0, 0, 0, 0, 0]] }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙栖息在北方的雪山之巅',
      lorebookIds: ['lb1', 'lb2'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    }) as Array<{ id: string; lbId: string; score: number }>

    expect(result.map((h) => `${h.lbId}:${h.id}`)).toEqual(['lb2:b', 'lb1:a'])
    expect(result[0].score).toBeGreaterThan(result[1].score)
  })

  it('索引模型与配置不一致时跳过该书（向量空间隔离）', async () => {
    writeLorebook('lb1', [{ id: 'a', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' }])
    // 用其他模型生成索引
    saveVectorIndex('lb1', 'other-model', { a: [[1, 0, 0, 0, 0, 0, 0, 0]] }, {
      provider: 'local', model: 'other-model', modelId: 'other', modelVersion: 'v1',
    })
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙栖息在北方的雪山之巅',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    })
    expect(result).toEqual([])
  })

  it('空扫描文本 / 未配置嵌入 / 空世界书列表均返回空结果', async () => {
    registerEmbeddingIPC(ipcMainMock())
    const search = handlers.get('embedding:semanticSearch')!
    expect(await search(null, {
      scanText: '   ',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
    })).toEqual([])
    expect(await search(null, {
      scanText: '任意文本',
      lorebookIds: ['lb1'],
      config: { provider: 'openai', baseUrl: '', model: 'x', apiKey: '' },
    })).toEqual([])
    expect(await search(null, {
      scanText: '任意文本',
      lorebookIds: [],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
    })).toEqual([])
  })

  it('at_depth 条目返回 depth 字段，其余位置不携带', async () => {
    writeLorebook('lb1', [
      { id: 'depth-entry', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid', position: 'at_depth', depth: 2 },
      { id: 'before-entry', content: '雪山之巅的巨龙传说', retrieval: 'hybrid' },
    ])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      'depth-entry': [[1, 0, 0, 0, 0, 0, 0, 0]],
      'before-entry': [[0, 0, 1, 0, 0, 0, 0, 0]],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙栖息在北方的雪山之巅',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    }) as Array<{ id: string; depth?: number }>

    const depthEntry = result.find((h) => h.id === 'depth-entry')
    const beforeEntry = result.find((h) => h.id === 'before-entry')
    expect(depthEntry?.depth).toBe(2)
    expect(beforeEntry?.depth).toBeUndefined()
  })
})

describe('v2 chunk 索引：条目级 max 聚合', () => {
  it('多主题长条目：查询命中其中一个 chunk 即高分召回（质心稀释回归）', async () => {
    writeLorebook('lb1', [
      { id: 'multi', content: '巨龙栖息在北方的雪山之巅。南港的市场挤满了商贩与海货。', retrieval: 'semanticPreferred' },
    ])
    // chunk0 = 巨龙+雪山主题，chunk1 = 市场主题。
    // v1 质心 = 两主题平均，查询「市场」相似度仅 ~0.5；v2 取 max → chunk1 完全命中（1.0）。
    saveVectorIndex('lb1', LOCAL_MODEL, {
      multi: [
        [1, 1, 0, 0, 0, 0, 0, 0],
        [0, 0, 1, 0, 0, 0, 0, 0],
      ],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '南港的市场里商贩在叫卖',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.9,
      maxResults: 3,
    }) as Array<{ id: string; score: number; bestChunkIndex?: number; chunkCount?: number }>

    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('multi')
    expect(result[0].score).toBeCloseTo(1, 5)
    expect(result[0].bestChunkIndex).toBe(1)
    expect(result[0].chunkCount).toBe(2)
  })

  it('条目分取各 chunk 最高分，bestChunkIndex 指向最佳切片', async () => {
    writeLorebook('lb1', [{ id: 'e', content: '巨龙与雪山。', retrieval: 'hybrid' }])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      e: [
        [0, 0, 1, 0, 0, 0, 0, 0], // 市场（与查询正交）
        [1, 0, 0, 0, 0, 0, 0, 0], // 巨龙（部分命中）
        [1, 1, 0, 0, 0, 0, 0, 0], // 巨龙+雪山（完全命中）
      ],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.1,
      maxResults: 3,
    }) as Array<{ id: string; score: number; bestChunkIndex?: number }>

    expect(result[0].bestChunkIndex).toBe(2)
    expect(result[0].score).toBeCloseTo(1, 5)
  })

  it('v1（质心）索引判不兼容：检索跳过该书，indexStatus 标记 upgradeRequired', async () => {
    writeLorebook('lb1', [{ id: 'a', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' }])
    // 直接写 v1 格式文件（entries 为单向量而非 chunk 数组）
    const v1Path = join(DIRS.embeddingIndexes(), 'bge-small-zh', '1.2.3', 'lb1.json')
    mkdirSync(join(DIRS.embeddingIndexes(), 'bge-small-zh', '1.2.3'), { recursive: true })
    writeFileSync(v1Path, JSON.stringify({
      version: 1,
      model: LOCAL_MODEL,
      provider: 'local',
      modelId: 'bge-small-zh',
      modelVersion: '1.2.3',
      dimensions: 8,
      entries: { a: [1, 1, 0, 0, 0, 0, 0, 0] },
      updatedAt: Date.now(),
      stale: [],
    }), 'utf8')
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: -1,
      maxResults: 10,
    })
    expect(result).toEqual([])

    const status = await handlers.get('embedding:indexStatus')!(null, ['lb1'], {
      provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '',
    }) as Record<string, { indexed: number; upgradeRequired?: boolean }>
    expect(status.lb1.indexed).toBe(1)
    expect(status.lb1.upgradeRequired).toBe(true)
  })
})

describe('双查询（改动 B）：主查询 + 末条用户消息', () => {
  it('窗口谈 A、末条问 B：两个主题条目都召回，且只发起一次批量嵌入', async () => {
    writeLorebook('lb1', [
      { id: 'dragon', content: '巨龙栖息在北方的雪山之巅', retrieval: 'semanticPreferred' },
      { id: 'market', content: '南港的市场挤满了商贩与海货', retrieval: 'semanticPreferred' },
    ])
    saveVectorIndex('lb1', LOCAL_MODEL, {
      dragon: [[1, 1, 0, 0, 0, 0, 0, 0]],
      market: [[0, 0, 1, 0, 0, 0, 0, 0]],
    }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙展翅飞过雪山',
      secondaryQuery: '南港的市场里商贩在叫卖',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.9,
      maxResults: 3,
    }) as Array<{ id: string; score: number }>

    expect(result.map((h) => h.id).sort()).toEqual(['dragon', 'market'])
    // 一次批量嵌入两条查询文本（不增加 API 往返）
    const queryCalls = embedCalls.filter((c) => c.inputKind === 'query')
    expect(queryCalls).toHaveLength(1)
    expect(queryCalls[0].texts).toEqual(['巨龙展翅飞过雪山', '南港的市场里商贩在叫卖'])
  })

  it('次查询与主查询相同或为空时退化为单查询', async () => {
    writeLorebook('lb1', [{ id: 'dragon', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' }])
    saveVectorIndex('lb1', LOCAL_MODEL, { dragon: [[1, 1, 0, 0, 0, 0, 0, 0]] }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())
    const search = handlers.get('embedding:semanticSearch')!
    const base = {
      scanText: '巨龙展翅飞过雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.1,
      maxResults: 3,
    }

    await search(null, { ...base, secondaryQuery: '巨龙展翅飞过雪山' })
    await search(null, { ...base, secondaryQuery: '   ' })
    await search(null, base)
    const queryCalls = embedCalls.filter((c) => c.inputKind === 'query')
    expect(queryCalls).toHaveLength(3)
    expect(queryCalls.every((c) => c.texts.length === 1)).toBe(true)
  })

  it('双查询按条目 max 融合：同一条目被两个查询命中时取最高分且不重复', async () => {
    writeLorebook('lb1', [{ id: 'dragon', content: '巨龙栖息在北方的雪山之巅', retrieval: 'hybrid' }])
    saveVectorIndex('lb1', LOCAL_MODEL, { dragon: [[1, 0, 0, 0, 0, 0, 0, 0]] }, LOCAL_SPACE)
    registerEmbeddingIPC(ipcMainMock())

    const result = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '巨龙',
      secondaryQuery: '巨龙与雪山',
      lorebookIds: ['lb1'],
      config: { provider: 'local', baseUrl: '', model: LOCAL_MODEL, apiKey: '' },
      threshold: 0.1,
      maxResults: 3,
    }) as Array<{ id: string; score: number }>

    expect(result).toHaveLength(1)
    // 主查询「巨龙」完全命中（1.0）；次查询「巨龙+雪山」相似度 0.707 → 取 max = 1.0
    expect(result[0].score).toBeCloseTo(1, 5)
  })
})
