// @vitest-environment node
/**
 * 零配置收敛 §9.1 验收：断网全新安装 E2E（服务级真跑，非 mock 嵌入）。
 *
 * 链路：全新 userData（无 settings、无已装模型）+ fetch 全局拒绝（断网）→
 * registerLocalModelIPC 首启静默导入内置签名离线包（Ed25519+SHA-256 校验管线）→
 * activate 设默认 → 导入世界书 → embedding:indexLorebook 真实 ONNX worker 建索引 →
 * embedding:semanticSearch 命中目标条目。
 *
 * 断言零设置操作（settings.json 全程不落盘）与零网络请求（fetch 从未被调用）。
 * 真实 LocalModelManager / 真实 vectorStore / 真实检索纯函数，仅 IPC 传输层用 handler 捕获替代。
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'

const ROOT = '/tmp/qingyu-zeroconfig-e2e'

vi.mock('electron', () => ({
  app: { getPath: () => ROOT },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
}))

/** 断网：任何网络请求直接失败，证明内置包路径零网络依赖 */
const fetchStub = vi.fn(() => Promise.reject(new Error('offline: network disabled')))
vi.stubGlobal('fetch', fetchStub)

import { registerLocalModelIPC, getLocalModelManager } from '../localModels'
import { registerEmbeddingIPC } from '../embedding'
import { DIRS } from '../../services/storage'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
function ipcMainMock(): IpcMain {
  return {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => { handlers.set(channel, handler) }),
    removeHandler: vi.fn(),
  } as unknown as IpcMain
}

const CONFIG = { provider: 'local' as const, baseUrl: '', apiKey: '', model: 'bge-small-zh-v1.5@1.0.0' }
const BUNDLED_PACKAGE = 'bge-small-zh-v1.5@1.0.0.qymodel'

/** canonical v2 世界书（与生产 readLorebookView 同口径） */
function writeLorebook(id: string, entries: Array<{ id: string; content: string }>): void {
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
      enabled: true,
      content: e.content,
      activation: {
        mode: 'conditional', budgetTier: 'standard', primaryKeys: [], secondaryKeys: [], aliases: [],
        keyLogic: 'any', caseSensitive: false, wholeWords: true, regex: { enabled: false, flags: 'i' },
        retrieval: 'hybrid',
      },
      insertion: { kind: 'prompt', anchor: 'before_character' },
      scheduling: {
        order: 100, probability: 100, scanDepth: 4,
        recursion: { exclude: false, prevent: false, minDepth: 0 },
        groups: [], groupScoring: false, ignoreBudget: false,
      },
    })),
    createdAt: 1,
    updatedAt: 1,
  }), 'utf8')
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等待超时：${label}`)
}

describe('零配置收敛 §9.1 断网全新安装 E2E', () => {
  beforeAll(async () => {
    rmSync(ROOT, { recursive: true, force: true })
    mkdirSync(join(ROOT, 'resources', 'models'), { recursive: true })
    mkdirSync(DIRS.lorebooks(), { recursive: true })
    // 模拟安装包资源：内置签名离线包随 resources 落地
    copyFileSync(
      join(process.cwd(), 'resources', 'models', BUNDLED_PACKAGE),
      join(ROOT, 'resources', 'models', BUNDLED_PACKAGE),
    )
    registerLocalModelIPC(
      ipcMainMock(),
      { showOpenDialog: vi.fn() } as never,
      { getVersion: () => '0.23.0', isPackaged: false, getAppPath: () => ROOT, getPath: () => join(ROOT, 'qingyu.exe') } as never,
      () => [],
    )
    registerEmbeddingIPC(ipcMainMock())
    // 首启静默备齐：导入任务终态且模型 ready（全程无网络）
    await waitFor(async () => {
      const tasks = (await handlers.get('localModel:tasks')!()) as Array<{ kind: string; state: string; error?: string }>
      const failed = tasks.find((t) => (t.kind === 'install' || t.kind === 'import') && ['failed', 'corrupted'].includes(t.state))
      if (failed) throw new Error(`内置模型导入失败：${failed.error ?? failed.state}`)
      const running = tasks.some((t) => (t.kind === 'install' || t.kind === 'import') && ['queued', 'downloading', 'verifying', 'installing', 'testing'].includes(t.state))
      if (running) return false
      const installed = (await handlers.get('localModel:installed')!()) as Array<{ state: string }>
      return installed.some((m) => m.state === 'ready' || m.state === 'in_use')
    }, 90_000, '内置模型首启导入')
    const activation = await handlers.get('localModel:activate')!(null, 'bge-small-zh-v1.5', '1.0.0') as { ok: boolean; error?: string }
    expect(activation.ok, JSON.stringify(activation)).toBe(true)
  }, 120_000)

  afterAll(async () => {
    await getLocalModelManager().shutdown()
    rmSync(ROOT, { recursive: true, force: true })
    vi.unstubAllGlobals()
  })

  it('导入世界书→本地索引→语义命中，全程零设置零网络', async () => {
    writeLorebook('lb-e2e', [
      { id: 'dragon', content: '巨龙盘踞在雪山之巅，守护着远古的宝藏。' },
      { id: 'market', content: '市场里商贩云集，交易香料与丝绸。' },
    ])
    const indexed = await handlers.get('embedding:indexLorebook')!(null, 'lb-e2e', CONFIG) as { ok: boolean; indexed: number }
    expect(indexed.ok).toBe(true)
    expect(indexed.indexed).toBe(2)

    const hits = await handlers.get('embedding:semanticSearch')!(null, {
      scanText: '雪山上的巨龙传说',
      lorebookIds: ['lb-e2e'],
      config: CONFIG,
      maxResults: 3,
    }) as Array<{ id: string; lbId: string; score: number }>
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].id).toBe('dragon')
    expect(hits[0].lbId).toBe('lb-e2e')
    expect(hits[0].score).toBeGreaterThan(0.3)

    // 零设置操作：全新安装全程未写 settings.json；零网络：fetch 从未被调用
    expect(existsSync(join(DIRS.config(), 'settings.json'))).toBe(false)
    expect(fetchStub).not.toHaveBeenCalled()
  }, 120_000)
})