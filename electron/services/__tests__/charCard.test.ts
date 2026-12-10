/**
 * 角色卡前端扩展适配单元测试
 *
 * 覆盖：regex_scripts / quick_replies 转换、落地、幂等、跳过不支持项。
 * 通过 mock electron 的 userData 路径隔离到临时目录。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { join } from 'node:path'
import { rmSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'

// electron 运行时依赖 mock（storage.ts 使用 app.getPath）
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/qingyu-char-card-test' },
}))

// 封面下载 mock：测试环境不发起真实网络请求
const { mockDownloadImageAsBase64 } = vi.hoisted(() => ({
  mockDownloadImageAsBase64: vi.fn(),
}))
vi.mock('../charCardDownload', () => ({
  downloadImageAsBase64: mockDownloadImageAsBase64,
}))

import {
  importCardFrontendExtensions,
  importCharacterFromJson,
  exportCharacterCover,
  getCoverExtension,
  characterContentFingerprint,
  resolveImportConflict,
  removeCharacterMediaFiles,
} from '../charCard'
import { readLorebookView } from '../lorebookDocumentStore'
import type { Character } from '../../../shared/types'

const TEST_DATA_DIR = '/tmp/qingyu-char-card-test/data'

function makeCharacter(extensions: Record<string, unknown> | undefined, overrides: Partial<Character> = {}): Character {
  return {
    id: 'char-1',
    name: '测试角色',
    avatar: '',
    description: '',
    personality: '',
    scenario: '',
    firstMessage: '你好',
    exampleDialog: '',
    tags: [],
    lorebookId: null,
    alternateGreetings: [],
    creator: '',
    createdAt: 0,
    updatedAt: 0,
    extensions,
    ...overrides,
  }
}

function readRegexRules() {
  const p = join(TEST_DATA_DIR, 'config', 'regex', 'rules.json')
  if (!existsSync(p)) return []
  return JSON.parse(readFileSync(p, 'utf-8')) as Array<{ name: string; pattern: string; replacement?: string; flags?: string; scope: string; stage?: string; group?: string; enabled: boolean; characterId?: string | null; minDepth?: number | null; maxDepth?: number | null; trimStrings?: string[] }>
}

function readQuickReplyStore() {
  const p = join(TEST_DATA_DIR, 'config', 'quickReplies.json')
  if (!existsSync(p)) return { global: [], byCharacter: {} }
  return JSON.parse(readFileSync(p, 'utf-8')) as { global: unknown[]; byCharacter: Record<string, Array<{ id: string; label: string; content: string }>> }
}

beforeEach(() => {
  rmSync(TEST_DATA_DIR, { recursive: true, force: true })
  mockDownloadImageAsBase64.mockReset()
  mockDownloadImageAsBase64.mockResolvedValue({ success: false, error: '测试环境不下载', code: 'NETWORK_ERROR' })
})

describe('importCardFrontendExtensions', () => {
  it('无 extensions 时返回空结果且不写文件', () => {
    const r = importCardFrontendExtensions(makeCharacter(undefined))
    expect(r).toEqual({ regexCount: 0, quickReplyCount: 0, skipped: [] })
    expect(existsSync(join(TEST_DATA_DIR, 'config', 'regex'))).toBe(false)
    expect(existsSync(join(TEST_DATA_DIR, 'config', 'quickReplies.json'))).toBe(false)
  })

  it('导入官方 regex_scripts：placement → scope 映射', () => {
    const r = importCardFrontendExtensions(makeCharacter({
      regex_scripts: [
        { scriptName: '清理星号', findRegex: '\\*\\*', replaceString: '', placement: ['ai_output'], disabled: false },
        { scriptName: '输入清洗', findRegex: '\\{\\{x\\}\\}', replaceString: 'y', placement: ['user_input'], disabled: false },
        { scriptName: '双向规则', findRegex: 'a', replaceString: 'b', placement: ['user_input', 'ai_output'], disabled: false },
      ],
    }))
    expect(r.regexCount).toBe(3)
    const rules = readRegexRules()
    expect(rules).toHaveLength(3)
    expect(rules[0]).toMatchObject({ name: '清理星号', pattern: '\\*\\*', scope: 'output', flags: 'gi', group: '角色卡导入', enabled: true, stage: 'text' })
    expect(rules[1].scope).toBe('input')
    expect(rules[2].scope).toBe('both')
  })

  it('placement 缺失时默认 both（与 ST 默认一致）', () => {
    importCardFrontendExtensions(makeCharacter({
      regex_scripts: [{ scriptName: '默认', findRegex: 'x', replaceString: 'y' }],
    }))
    const rules = readRegexRules()
    expect(rules[0].scope).toBe('both')
  })

  it('disabled 与 markdownOnly 映射', () => {
    importCardFrontendExtensions(makeCharacter({
      regex_scripts: [
        { scriptName: '禁用项', findRegex: 'a', replaceString: 'b', disabled: true },
        { scriptName: '渲染阶段', findRegex: 'c', replaceString: 'd', markdownOnly: true, placement: ['ai_output'] },
      ],
    }))
    const rules = readRegexRules()
    expect(rules[0].enabled).toBe(false)
    expect(rules[1].stage).toBe('markdown')
  })

  it('导入 promptOnly 为 prompt 阶段并保留深度窗口，跳过纯 input 的 markdownOnly', () => {
    const r = importCardFrontendExtensions(makeCharacter({
      regex_scripts: [
        { scriptName: '仅提示词', findRegex: 'a', replaceString: 'b', promptOnly: true, minDepth: 2, maxDepth: 8 },
        { scriptName: 'input渲染', findRegex: 'c', replaceString: 'd', markdownOnly: true, placement: ['user_input'] },
      ],
    }))
    expect(r.regexCount).toBe(1)
    expect(r.skipped).toEqual(['正则「input渲染」'])
    const rules = readRegexRules()
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatchObject({
      name: '仅提示词',
      pattern: 'a',
      replacement: 'b',
      stage: 'prompt',
      scope: 'both',
      minDepth: 2,
      maxDepth: 8,
      characterId: 'char-1',
    })
  })

  it('导入官方 quick_replies：text 与 command 动作', () => {
    const r = importCardFrontendExtensions(makeCharacter({
      quick_replies: [
        { id: 'qr-1', label: '摸头', message: '*摸摸你的头*', messageType: 'text', hotkey: 1 },
        { id: 'qr-2', label: '生成立绘', message: '/gen', messageType: 'command', hotkey: 2 },
      ],
    }))
    expect(r.quickReplyCount).toBe(2)
    const store = readQuickReplyStore()
    const list = store.byCharacter['char-1']
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ id: 'qr-1', label: '摸头', content: '*摸摸你的头*', action: 'text', hotkey: 1 })
    expect(list[1]).toMatchObject({ id: 'qr-2', label: '生成立绘', content: '/gen', action: 'command' })
  })

  it('幂等：重复导入不重复添加', () => {
    const exts = {
      regex_scripts: [{ scriptName: '规则A', findRegex: 'a', replaceString: 'b' }],
      quick_replies: [{ id: 'qr-1', label: '摸头', message: '内容' }],
    }
    const c = makeCharacter(exts)
    const r1 = importCardFrontendExtensions(c)
    const r2 = importCardFrontendExtensions(c)
    expect(r1.regexCount).toBe(1)
    expect(r1.quickReplyCount).toBe(1)
    expect(r2.regexCount).toBe(0)
    expect(r2.quickReplyCount).toBe(0)
    expect(readRegexRules()).toHaveLength(1)
    expect(readQuickReplyStore().byCharacter['char-1']).toHaveLength(1)
  })

  it('多张卡的正则按 characterId 独立隔离，互不覆盖', () => {
    importCardFrontendExtensions(makeCharacter({ regex_scripts: [{ scriptName: 'A', findRegex: 'x', replaceString: '1' }] }))
    const c2 = makeCharacter({ regex_scripts: [{ scriptName: 'B', findRegex: 'x', replaceString: '2' }] })
    c2.id = 'char-2'
    importCardFrontendExtensions(c2)
    const rules = readRegexRules()
    expect(rules).toHaveLength(2)
    expect(rules.find((r) => r.characterId === 'char-1')?.replacement).toBe('1')
    expect(rules.find((r) => r.characterId === 'char-2')?.replacement).toBe('2')
  })

  it('兼容 ST 数字 placement（1/2）、/pattern/gsi 字面量解包与 minDepth/trimStrings', () => {
    const r = importCardFrontendExtensions(makeCharacter({
      regex_scripts: [
        {
          scriptName: '界面美化',
          findRegex: '/<panel>([\\s\\S]*?)<\\/panel>/gsi',
          replaceString: '```html\n<div>$1</div>\n```',
          placement: [2],
          markdownOnly: true,
          minDepth: 0,
          maxDepth: 5,
          trimStrings: ['\n'],
        },
        {
          scriptName: '输入规则',
          findRegex: '/foo/i',
          replaceString: 'bar',
          placement: [1],
          markdownOnly: false,
        },
      ],
    }))
    expect(r.regexCount).toBe(2)
    const rules = readRegexRules()
    expect(rules[0]).toMatchObject({
      name: '界面美化',
      pattern: '<panel>([\\s\\S]*?)<\\/panel>',
      flags: 'gsi',
      scope: 'output',
      stage: 'markdown',
      characterId: 'char-1',
      minDepth: 0,
      maxDepth: 5,
      trimStrings: ['\n'],
    })
    expect(rules[1]).toMatchObject({
      pattern: 'foo',
      flags: 'i',
      scope: 'input',
      stage: 'text',
      characterId: 'char-1',
    })
  })
  it('损坏的既有存储不阻断导入', () => {
    mkdirSync(join(TEST_DATA_DIR, 'config', 'regex'), { recursive: true })
    writeFileSync(join(TEST_DATA_DIR, 'config', 'regex', 'rules.json'), '{{{ 损坏 JSON', 'utf-8')
    const r = importCardFrontendExtensions(makeCharacter({
      regex_scripts: [{ scriptName: 'A', findRegex: 'x', replaceString: '1' }],
    }))
    expect(r.regexCount).toBe(1)
    expect(readRegexRules()).toHaveLength(1)
  })
})

describe('角色卡内嵌世界书归一化', () => {
  it('CCv2 character_book 与独立世界书共用标准字段映射', async () => {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
    const cardPath = join(TEST_DATA_DIR, 'embedded-card.json')
    writeFileSync(cardPath, JSON.stringify({
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '内嵌书角色',
        description: '角色描述',
        first_mes: '你好',
        tags: [],
        character_book: {
          name: '标准内嵌书',
          scan_depth: 5,
          entries: [{
            id: 'entry-1',
            keys: ['王城'],
            content: '王城设定',
            enabled: true,
            insertion_order: 88,
            position: 'after_char',
            constant: true,
          }],
        },
      },
    }), 'utf-8')

    const character = await importCharacterFromJson(cardPath)
    const lorebookPath = join(TEST_DATA_DIR, 'lorebooks', `${character.lorebookId}.json`)
    const persisted = JSON.parse(readFileSync(lorebookPath, 'utf-8'))
    const lorebook = readLorebookView(lorebookPath)

    expect(persisted).toMatchObject({
      schema: 'qingyu_lorebook',
      schemaVersion: 2,
      revision: 1,
      defaults: { scanDepth: 5 },
      source: { adapterId: 'character-card.character-book', formatVersion: '2/3' },
    })
    expect(lorebook).toMatchObject({ name: '标准内嵌书', scanDepth: 5 })
    expect(lorebook?.entries[0]).toMatchObject({
      id: 'entry-1',
      keywords: ['王城'],
      order: 88,
      position: 'after_char',
      priority: 'always',
    })
  })
})

describe('封面原始 URL 提取（重加载按钮触发条件）', () => {
  async function importCard(data: Record<string, unknown>) {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
    const cardPath = join(TEST_DATA_DIR, 'card.json')
    writeFileSync(cardPath, JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data }), 'utf-8')
    return importCharacterFromJson(cardPath)
  }

  it.each(['cover', 'thumbnail', 'portrait', 'avatar', 'image', 'image_url'])(
    '下载失败时 %s 字段仍记录 _importImageUrl（按钮可见）',
    async (field) => {
      const character = await importCard({ name: '角色', first_mes: '你好', [field]: 'https://example.com/a.png' })
      // UEX-P2-04：downloadImageAsBase64 签名追加 maxRedirects/signal 尾参，断言同步
      expect(mockDownloadImageAsBase64).toHaveBeenCalledWith('https://example.com/a.png', undefined, undefined, undefined)
      expect(character._importImageUrl).toBe('https://example.com/a.png')
      expect(character.avatar).toBe('')
    },
  )

  it('裸卡顶层 thumbnail 字段也被识别', async () => {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
    const cardPath = join(TEST_DATA_DIR, 'bare.json')
    writeFileSync(cardPath, JSON.stringify({ name: '裸卡', first_mes: '你好', thumbnail: 'https://example.com/t.png' }), 'utf-8')
    const character = await importCharacterFromJson(cardPath)
    expect(character._importImageUrl).toBe('https://example.com/t.png')
  })

  it('下载成功后不再保留原始 URL（无需重加载）', async () => {
    mockDownloadImageAsBase64.mockResolvedValue({ success: true, data: 'data:image/png;base64,AAAA' })
    const character = await importCard({ name: '角色', first_mes: '你好', cover: 'https://example.com/a.png' })
    expect(character.avatar).toBe('data:image/png;base64,AAAA')
    expect(character._importImageUrl).toBeUndefined()
  })

  it('非 http(s) 来源（相对路径/内联）不产生 _importImageUrl', async () => {
    const character = await importCard({ name: '角色', first_mes: '你好', cover: 'covers/a.png' })
    expect(character._importImageUrl).toBeUndefined()
    expect(mockDownloadImageAsBase64).not.toHaveBeenCalled()
  })
})

describe('封面导出图片', () => {
  const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

  it('getCoverExtension 识别 png / jpg 格式', () => {
    expect(getCoverExtension(makeCharacter(undefined, { cover: `data:image/png;base64,${PNG_1PX}` }))).toBe('png')
    // JPEG：FF D8 FF 魔数
    expect(getCoverExtension(makeCharacter(undefined, { cover: 'data:image/jpeg;base64,/9j/4A==' }))).toBe('jpg')
  })

  it('无封面时返回 null', () => {
    expect(getCoverExtension(makeCharacter(undefined, { cover: '' }))).toBeNull()
  })

  it('导出 cover 优先于 avatar', () => {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
    const outPath = join(TEST_DATA_DIR, 'cover.png')
    const character = makeCharacter(undefined, {
      avatar: 'data:image/png;base64,AAAA',
      cover: `data:image/png;base64,${PNG_1PX}`,
    })

    exportCharacterCover(character, outPath)

    expect(readFileSync(outPath).toString('base64')).toBe(PNG_1PX)
  })

  it('cover 缺失时回退到 avatar', () => {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
    const outPath = join(TEST_DATA_DIR, 'avatar.png')
    const character = makeCharacter(undefined, { avatar: `data:image/png;base64,${PNG_1PX}` })

    exportCharacterCover(character, outPath)

    expect(readFileSync(outPath).toString('base64')).toBe(PNG_1PX)
  })

  it('无图片时抛错，不写出空文件', () => {
    const outPath = join(TEST_DATA_DIR, 'empty.png')
    expect(() => exportCharacterCover(makeCharacter(undefined), outPath)).toThrow('没有可导出的封面图片')
    expect(existsSync(outPath)).toBe(false)
  })
})

describe('UEX-P1-17：导入查重内容指纹（相同判定）', () => {
  it('媒体或前端扩展变化不再误判为相同卡', () => {
    const a = makeCharacter(undefined, {
      id: 'id-a',
      name: '艾莉娅',
      description: '星界旅行法师',
      firstMessage: '你好',
      avatar: 'data:image/png;base64,AAAA',
      cover: 'data:image/png;base64,AAAA',
      extensions: { regex_scripts: [{ findRegex: 'old', replaceString: 'A' }] },
      createdAt: 1, updatedAt: 1,
    })
    const b = makeCharacter(undefined, {
      id: 'id-b',
      name: '艾莉娅',
      description: '星界旅行法师',
      firstMessage: '你好',
      avatar: 'data:image/png;base64,BBBB',
      cover: 'data:image/jpeg;base64,CCCC',
      _importImageUrl: 'https://example.com/x.png',
      extensions: { regex_scripts: [{ findRegex: 'new', replaceString: 'B' }] },
      createdAt: 999, updatedAt: 999,
    })
    expect(characterContentFingerprint(a)).not.toBe(characterContentFingerprint(b))

    expect(characterContentFingerprint(a)).not.toBe(characterContentFingerprint({
      ...a,
      avatar: 'data:image/png;base64,BBBB',
    }))
    expect(characterContentFingerprint(a)).not.toBe(characterContentFingerprint({
      ...a,
      extensions: { regex_scripts: [{ findRegex: 'new', replaceString: 'B' }] },
    }))
  })

  it('tags 仅顺序不同视为相同；语义字段变化则指纹变化', () => {
    const base = makeCharacter(undefined, { name: '贝拉', tags: ['奇幻', '冒险'], firstMessage: '嗨' })
    const reordered = makeCharacter(undefined, { name: '贝拉', tags: ['冒险', '奇幻'], firstMessage: '嗨' })
    expect(characterContentFingerprint(base)).toBe(characterContentFingerprint(reordered))

    for (const patch of [
      { description: '新描述' },
      { personality: '冷淡' },
      { scenario: '雨夜' },
      { firstMessage: '你好呀' },
      { alternateGreetings: ['备选'] },
      { exampleDialog: '{{user}}: hi' },
      { creatorNotes: '备注' },
      { tags: ['奇幻'] },
    ] as Partial<Character>[]) {
      expect(characterContentFingerprint({ ...base, ...patch })).not.toBe(characterContentFingerprint(base))
    }
  })
})

describe('UEX-P1-17：导入冲突策略（相同跳过、冲突副本、显式覆盖）', () => {
  const existingChar = makeCharacter(undefined, {
    id: 'char-old',
    name: '艾莉娅',
    description: '星界旅行法师',
    firstMessage: '你好',
    createdAt: 111,
    pinned: true,
    lorebookId: 'lb-old',
    boundLorebookIds: ['lb-old'],
  })

  it('内容相同 → 跳过，明细注明「已存在相同角色：{name}」，不产生新卡', () => {
    const incoming = makeCharacter(undefined, {
      id: 'char-new',
      name: '艾莉娅',
      description: '星界旅行法师',
      firstMessage: '你好',
      createdAt: 222,
    })
    const r = resolveImportConflict(incoming, [existingChar], 'copy')
    expect(r.outcome).toBe('skippedIdentical')
    expect(r.note).toBe('已存在相同角色：艾莉娅')
  })

  it('显式覆盖可更新文本相同但媒体不同的角色卡', () => {
    const incoming = makeCharacter(undefined, {
      id: 'char-new',
      name: '艾莉娅',
      description: '星界旅行法师',
      firstMessage: '你好',
      avatar: 'data:image/png;base64,NEWAVATAR',
      createdAt: 222,
    })
    const r = resolveImportConflict(incoming, [existingChar], 'overwrite')
    expect(r.outcome).toBe('overwritten')
    expect(r.character.avatar).toBe('data:image/png;base64,NEWAVATAR')
  })

  it('同名不同内容默认另存副本：「{name}（副本）」，再冲突「{name}（副本 2）」递增', () => {
    const incoming = makeCharacter(undefined, { id: 'char-new', name: '艾莉娅', description: '新版本设定', firstMessage: '你好' })
    const r1 = resolveImportConflict(incoming, [existingChar], 'copy')
    expect(r1.outcome).toBe('copied')
    expect(r1.character.name).toBe('艾莉娅（副本）')
    expect(r1.note).toBe('已另存副本：艾莉娅（副本）')
    expect(r1.character.id).toBe('char-new') // 副本走既有新卡流程，不复用原卡 id

    // 再次冲突：已有「艾莉娅」与「艾莉娅（副本）」→「艾莉娅（副本 2）」
    const existing2 = [existingChar, r1.character]
    const r2 = resolveImportConflict({ ...incoming, id: 'char-new-2' }, existing2, 'copy')
    expect(r2.outcome).toBe('copied')
    expect(r2.character.name).toBe('艾莉娅（副本 2）')
  })

  it('显式覆盖：保留原卡 id/createdAt/pinned 与会话关联，更新语义字段与头像/封面', () => {
    const incoming = makeCharacter(undefined, {
      id: 'char-new',
      name: '艾莉娅',
      description: '重制版设定',
      firstMessage: '新的开场',
      avatar: 'data:image/png;base64,NEWAVATAR',
      cover: 'data:image/png;base64,NEWCOVER',
    })
    const r = resolveImportConflict(incoming, [existingChar], 'overwrite')
    expect(r.outcome).toBe('overwritten')
    expect(r.note).toBe('已覆盖同名角色：艾莉娅')
    expect(r.character.id).toBe('char-old') // 保留原 id：会话按 characterId 关联，不删会话
    expect(r.character.createdAt).toBe(111)
    expect(r.character.pinned).toBe(true)
    expect(r.character.description).toBe('重制版设定')
    expect(r.character.firstMessage).toBe('新的开场')
    expect(r.character.avatar).toBe('data:image/png;base64,NEWAVATAR')
    expect(r.character.cover).toBe('data:image/png;base64,NEWCOVER')
    // 导入卡未带内嵌世界书：保留原卡绑定
    expect(r.character.lorebookId).toBe('lb-old')
    expect(r.character.boundLorebookIds).toEqual(['lb-old'])
  })

  it('显式覆盖：导入卡带内嵌世界书时换绑新书', () => {
    const incoming = makeCharacter(undefined, {
      id: 'char-new',
      name: '艾莉娅',
      description: '重制版设定',
      firstMessage: '新的开场',
      lorebookId: 'lb-new',
    })
    const r = resolveImportConflict(incoming, [existingChar], 'overwrite')
    expect(r.outcome).toBe('overwritten')
    expect(r.character.lorebookId).toBe('lb-new')
    expect(r.character.boundLorebookIds).toEqual(['lb-new'])
  })

  it('无同名冲突 → 正常导入', () => {
    const incoming = makeCharacter(undefined, { id: 'char-new', name: '新角色', firstMessage: '你好' })
    const r = resolveImportConflict(incoming, [existingChar], 'overwrite')
    expect(r.outcome).toBe('imported')
    expect(r.character.name).toBe('新角色')
  })

  it('批内去重：把已决策角色并入 existing 后，批内相同跳过、批内同名冲突递增副本', () => {
    const known = [existingChar]
    const cardA = makeCharacter(undefined, { id: 'a', name: '卡莲', description: '内容一', firstMessage: '嗨' })
    const cardA2 = makeCharacter(undefined, { id: 'a2', name: '卡莲', description: '内容一', firstMessage: '嗨' })
    const cardB = makeCharacter(undefined, { id: 'b', name: '卡莲', description: '内容二', firstMessage: '嗨' })

    // 批内第 1 张：正常导入并入 known
    const r1 = resolveImportConflict(cardA, known, 'copy')
    expect(r1.outcome).toBe('imported')
    known.push(r1.character)

    // 批内第 2 张（与第 1 张内容相同）→ 跳过
    const r2 = resolveImportConflict(cardA2, known, 'copy')
    expect(r2.outcome).toBe('skippedIdentical')
    expect(r2.note).toBe('已存在相同角色：卡莲')

    // 批内第 3 张（同名不同内容）→ 副本命名避开批内已占用名
    const r3 = resolveImportConflict(cardB, known, 'copy')
    expect(r3.outcome).toBe('copied')
    expect(r3.character.name).toBe('卡莲（副本）')
    known.push(r3.character)

    // 批内第 4 张（再一个同名不同内容）→ 递增「（副本 2）」
    const r4 = resolveImportConflict(makeCharacter(undefined, { id: 'd', name: '卡莲', description: '内容三', firstMessage: '嗨' }), known, 'copy')
    expect(r4.character.name).toBe('卡莲（副本 2）')
  })
})

describe('UEX-P1-17：覆盖前旧媒体清理', () => {
  it('removeCharacterMediaFiles 清掉头像/封面各扩展名文件，不影响其他角色', () => {
    const dir = join(TEST_DATA_DIR, 'characters')
    mkdirSync(dir, { recursive: true })
    for (const f of ['m.png', 'm.jpg', 'm_cover.png', 'other.png']) {
      writeFileSync(join(dir, f), 'x', 'utf-8')
    }

    removeCharacterMediaFiles('m')

    for (const f of ['m.png', 'm.jpg', 'm_cover.png']) {
      expect(existsSync(join(dir, f))).toBe(false)
    }
    expect(existsSync(join(dir, 'other.png'))).toBe(true)
  })
})
