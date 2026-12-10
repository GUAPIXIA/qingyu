/**
 * regex IPC 处理器单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockReadJson, mockCommitThroughDomain, mockExistsSync, mockReadFileSync } = vi.hoisted(() => ({
  mockReadJson: vi.fn(),
  mockCommitThroughDomain: vi.fn(),
  mockExistsSync: vi.fn(),
  mockReadFileSync: vi.fn(),
}))

vi.mock('../../services/storage', async () => {
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  return {
    DIRS: { config: () => join(tmpdir(), 'qingyu-regex-test') },
    readJson: mockReadJson,
    writeJson: vi.fn(),
    serializeJson: (v: unknown) => JSON.stringify(v, null, 2),
    withFileLock: vi.fn((_path: string, fn: () => unknown) => fn()),
  }
})

vi.mock('../../domain/syncDomainService', () => ({
  commitThroughDomain: mockCommitThroughDomain,
}))

vi.mock('../../services/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const patched = {
    ...actual,
    existsSync: mockExistsSync,
    readFileSync: mockReadFileSync,
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    renameSync: vi.fn(),
    unlinkSync: vi.fn(),
  }
  return {
    ...patched,
    default: patched,
  }
})

describe('regex IPC', () => {
  let handlers: Record<string, (...args: unknown[]) => unknown>
  let deleteRulesByCharacterId: (characterId: string) => Promise<number>

  beforeEach(async () => {
    vi.clearAllMocks()
    mockReadJson.mockReturnValue([])
    mockExistsSync.mockReturnValue(false)
    mockReadFileSync.mockReturnValue('[]')
    handlers = {}
    const mockIpcMain = {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers[channel] = handler
      }),
    }
    const mod = await import('../regex')
    deleteRulesByCharacterId = mod.deleteRulesByCharacterId
    mod.registerRegexIPC(mockIpcMain as any)
  })

  describe('regex:list', () => {
    it('返回正则规则列表', async () => {
      const result = await handlers['regex:list']()
      expect(Array.isArray(result)).toBe(true)
    })
  })

  describe('deleteRulesByCharacterId', () => {
    it('仅删除目标角色的专属正则，保留全局与其他角色规则', async () => {
      const existing = [
        { id: 'r-global', name: '全局', pattern: 'a', replacement: 'b', flags: 'g', enabled: true, scope: 'both' },
        { id: 'r-c1-a', name: '角色1展示', pattern: 'c', replacement: 'd', flags: 'g', enabled: true, scope: 'output', stage: 'markdown', characterId: 'char-1' },
        { id: 'r-c1-b', name: '角色1发送', pattern: 'e', replacement: '', flags: 'g', enabled: true, scope: 'output', stage: 'prompt', characterId: 'char-1' },
        { id: 'r-c2', name: '角色2规则', pattern: 'f', replacement: 'g', flags: 'g', enabled: true, scope: 'both', characterId: 'char-2' },
      ]
      mockExistsSync.mockReturnValue(true)
      mockReadFileSync.mockReturnValue(JSON.stringify(existing))

      const removed = await deleteRulesByCharacterId('char-1')
      expect(removed).toBe(2)
      expect(mockCommitThroughDomain).toHaveBeenCalledTimes(1)
      const callArg = mockCommitThroughDomain.mock.calls[0][0]
      expect(callArg.deletes).toEqual([{ entityId: 'r-c1-a' }, { entityId: 'r-c1-b' }])
      const written = JSON.parse(callArg.files[0].content)
      expect(written.map((r: { id: string }) => r.id)).toEqual(['r-global', 'r-c2'])
    })

    it('无匹配规则时不触发磁盘写入', async () => {
      mockExistsSync.mockReturnValue(true)
      mockReadFileSync.mockReturnValue(JSON.stringify([
        { id: 'r-global', name: '全局', pattern: 'a', replacement: 'b', flags: 'g', enabled: true, scope: 'both' },
      ]))

      const removed = await deleteRulesByCharacterId('char-missing')
      expect(removed).toBe(0)
      expect(mockCommitThroughDomain).not.toHaveBeenCalled()
    })
  })
})
