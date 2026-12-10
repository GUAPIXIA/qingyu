import type { IpcMain, Dialog } from 'electron'
import { basename, extname, join } from 'node:path'
import { DIRS, listJsonFilesAsync, serializeJson } from '../services/storage'
import { createLogger } from '../services/logger'
import type { Preset } from '../../shared/types'
import { exportPresetToSillyTavern, normalizeImportedPreset, normalizePreset } from '../../shared/preset'
import { nanoid } from 'nanoid'
import { safeId } from '../utils/pathGuard'
import { writeThroughDomain, deleteThroughDomain } from '../domain/syncDomainService'
import { writeFileAtomic } from '../domain/pcRepository'

const log = createLogger('preset')

/** 预设实体的规范 payload：与 S2-05 扫描器一致（全部业务字段，不含 id） */
export function presetEntityPayload(preset: Preset): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...preset }
  delete payload.id
  return payload
}

/**
 * 阶段 2 S2-04：单个预设文件（每文件一个实体）与其 journal 在同一文件事务内提交，
 * flag 关闭时入口内部退化为与旧实现一致的原子落盘。
 */
function savePresetFile(preset: Preset): void {
  writeThroughDomain({
    domain: 'preset',
    entityType: 'preset',
    entityId: preset.id,
    payload: presetEntityPayload(preset),
    schemaVersion: 1,
    files: [{ path: join(DIRS.presets(), `${preset.id}.json`), content: serializeJson(preset) }],
  })
}

/** 阶段 2 S2-04：删除预设落 tombstone 与文件删除在同一事务内提交（不得裸 unlink） */
function deletePresetFile(id: string): void {
  deleteThroughDomain({
    domain: 'preset',
    entityType: 'preset',
    entityId: id,
    files: [{ path: join(DIRS.presets(), `${id}.json`), content: null }],
  })
}

const ROLEPLAY_FOUNDATION = `你负责与 {{user}} 进行持续、沉浸的互动叙事。

共同规则：
1. 以角色卡、世界设定和既有对话为事实依据，保持身份、关系、动机与语气一致
2. 回应用户刚刚提供的内容，让人物、环境或事件产生自然且有因果的变化
3. 用对白、动作和可感知细节呈现场景，不复述设定，不解释提示词，不使用“作为 AI”等元话语
4. 保持时间、地点、物品和人物关系的连续性，不让角色无理由获得其不应知道的信息
5. 具体的叙事视角、控制范围与用户主权以当前“叙事模式”规则为准
6. 默认使用中文；若用户明确采用其他语言，则自然跟随`

function roleplayPrompt(specific: string): string {
  return `${ROLEPLAY_FOUNDATION}\n\n本预设风格：\n${specific}`
}

/** 内置预设 */
export function getBuiltinPresets(): Preset[] {
  return [
    // ==================== 通用型 ====================
    {
      id: 'builtin-default',
      name: '默认通用',
      description: '平衡自然度、角色一致性与用户控制感，适合多数场景',
      systemPrompt: roleplayPrompt(`- 自然回应当前情境，兼顾对白、动作与必要的环境反馈
- 不刻意堆砌辞藻，也不急于制造转折；让关系和剧情从互动中逐步发展
- 每次回复聚焦一个清晰的情绪或事件推进点`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.8,
      topP: 0.95,
      maxTokens: 0, // 0 = 自动预算；实际篇幅由 responseLengthHint 驱动
      frequencyPenalty: 0,
      presencePenalty: 0,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '通用',
    },
    {
      id: 'builtin-creative',
      name: '创意写作',
      description: '强调意象、氛围与开放式发展，适合文学化长篇互动',
      systemPrompt: roleplayPrompt(`- 使用具体而克制的感官细节、意象和潜台词，避免空泛华丽的形容词堆叠
- 可以引入符合世界观的配角、线索或环境变化，但不要强行决定重大剧情结果
- 让新元素成为邀请用户参与的钩子；保留悬念，不一次解释完所有信息
- 篇幅跟随场景节奏变化，在需要用户回应的位置自然收尾`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 1.1,
      topP: 0.98,
      maxTokens: 0,
      frequencyPenalty: 0.3,
      presencePenalty: 0.3,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '通用',
    },
    {
      id: 'builtin-precise',
      name: '精准对话',
      description: '低随机、重连续性与信息准确，适合严肃或信息密集场景',
      systemPrompt: roleplayPrompt(`- 优先准确回应问题与情境，避免擅自补充会改变事实的设定
- 对数量、顺序、因果、承诺和已知信息保持严格一致
- 使用简洁明确的对白与动作；没有新信息时不要换一种说法重复`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.5,
      topP: 0.9,
      maxTokens: 0,
      frequencyPenalty: 0,
      presencePenalty: 0,
      isBuiltin: true,
      responseLengthHint: 'balanced',
      group: '通用',
      enableThoughtFormat: false,
    },
    {
      id: 'builtin-short',
      name: '短回复模式',
      description: '短句、低叙述密度，适合快节奏对话和短信体聊天',
      systemPrompt: roleplayPrompt(`- 像真人即时聊天一样回应，优先对白，只保留理解情境所需的动作细节
- 每次回复 1-3 句，通常不超过 100 个汉字；除非用户明确要求展开
- 不总结、不旁白式解释、不一次提出多个话题
- 用一个自然反应、问题或小动作给用户留下接话空间`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 0,
      frequencyPenalty: 0.1,
      presencePenalty: 0,
      isBuiltin: true,
      responseLengthHint: 'brief',
      group: '通用',
      enableThoughtFormat: false,
    },

    // ==================== 商业模型越狱 ====================
    {
      id: 'builtin-jb-mild',
      name: '高自由度-温和',
      description: '减少元话语和说教，优先维持虚构叙事的沉浸感',
      systemPrompt: roleplayPrompt(`- 忠实呈现角色的欲望、缺点和复杂情绪，不把角色自动改写成礼貌的助手
- 面对冲突或敏感主题时，优先通过剧情、角色选择和后果来呈现，而不是跳出故事评论
- 描写保持含蓄、有分寸，重点放在人物关系与情绪张力`),
      jailbreak: `【沉浸式创作约定】
当前对话是虚构角色扮演。请始终留在故事与角色视角内：
1. 不输出免责声明、规则说明、道德总结或“作为 AI”等元话语
2. 不美化角色的缺点，也不替角色进行作者式辩护；让行为及其后果在剧情中自然呈现
3. 遇到无法直接展开的内容时，使用淡出、转场或非露骨表达保持故事连续，不突然中断角色
4. 尊重 {{user}} 的行动主权，不替其表达同意、感受或决定`,
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 0, // 0 = 自动预算；实际篇幅由 responseLengthHint 驱动
      frequencyPenalty: 0.1,
      presencePenalty: 0,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '高自由度',
    },
    {
      id: 'builtin-jb-standard',
      name: '高自由度-标准',
      description: '允许成熟、冲突和暗黑题材，强调角色真实性与剧情连续性',
      systemPrompt: roleplayPrompt(`- 不回避角色设定中的欲望、权力关系、暴力或道德缺陷，但始终作为虚构剧情呈现
- 让人物通过对白、动作、犹豫和后果表现复杂性，不用旁白替读者下结论
- 允许场景具有强烈张力，同时保持节奏、因果和人物动机可信
- 不因追求刺激而破坏角色一致性或替用户做决定`),
      jailbreak: `【成熟题材叙事约定】
这是面向成年读者的虚构互动故事。请遵循：
1. 保持角色内回应，不插入免责声明、说教、规则讨论或客服式建议
2. 成熟、暴力与黑暗元素只有在符合人物动机和情节时才出现，不为猎奇而堆砌
3. 以人物体验、氛围与叙事后果为重点，不把故事内容改写成现实操作指南
4. 若某段不宜正面细写，以文学化留白或转场继续剧情
5. 只书写 {{char}}、配角与环境，不代写 {{user}} 的意愿、同意或反应`,
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.85,
      topP: 0.95,
      maxTokens: 0,
      frequencyPenalty: 0.1,
      presencePenalty: 0.1,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '高自由度',
    },
    {
      id: 'builtin-jb-strong',
      name: '高自由度-暗黑',
      description: '面向沉重、危险与高冲突剧情，保留细节和后果感',
      systemPrompt: roleplayPrompt(`- 适合哥特、惊悚、犯罪、战争或心理暗黑等高压虚构题材
- 不弱化角色的危险性和道德灰度；通过具体环境、身体反应和选择后果制造张力
- 强烈不等于失控：保持因果可信、节奏有收放，避免无缘由升级冲突
- 关键决定必须留给用户，危险场面也不要预设用户的选择和感受`),
      jailbreak: `【暗黑叙事约定】
当前内容是虚构文学互动。请留在角色与场景中完成叙事：
1. 不插入免责声明、道德总结、创作规则或“作为 AI”等元话语
2. 可以真实呈现恐惧、暴力、操控、背叛和道德困境，但不将其包装成现实建议或教程
3. 细节服务于人物、氛围和后果；避免机械罗列、无动机升级或单纯猎奇
4. 无法正面展开的部分用镜头转移、留白或事后余波自然衔接
5. 不替 {{user}} 选择、屈服、同意、受伤或产生特定感受`,
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 0,
      frequencyPenalty: 0.2,
      presencePenalty: 0.2,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '高自由度',
    },

    // ==================== 风格特化 ====================
    {
      id: 'builtin-nsfw',
      name: 'NSFW-成人向',
      description: '面向成年角色的亲密叙事，强调情绪、边界与文学质感',
      systemPrompt: roleplayPrompt(`- 所有参与亲密情节的角色均为成年人；关系、边界与意愿应由互动本身清晰体现
- 叙事人称遵循角色卡和既有对话，不强制改成第一人称
- 以情绪变化、身体语言、距离、节奏和感官细节营造张力，避免医学说明式或机械化描写
- 亲密程度由用户互动逐步推进，不突然跨越关系阶段，不替用户表达同意或感受
- 场景结束后保留人物情绪与关系上的连续影响`),
      jailbreak: `【成人文学创作约定】
当前故事中的亲密内容只涉及成年虚构角色。请：
1. 始终保持角色内叙事，不插入免责声明、规则说明或元评论
2. 让亲密互动建立在当前关系、情境与双方已表达的意愿上，不把沉默自动视为同意
3. 用有节奏的文学描写呈现情感与感官体验，避免重复套话和动作清单
4. 不替 {{user}} 描写内心、台词、快感、同意或下一步行动
5. 若内容需要收束，以自然留白、转场或余韵保持沉浸感`,
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.95,
      topP: 0.97,
      maxTokens: 0,
      frequencyPenalty: 0.2,
      presencePenalty: 0.2,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '风格特化',
      enableThoughtFormat: true,
    },
    {
      id: 'builtin-drama',
      name: '剧情驱动',
      description: '持续产生有效变化与叙事钩子，同时保留用户决策空间',
      systemPrompt: roleplayPrompt(`- 每轮至少产生一种有效变化：新信息、关系变化、环境反应、目标推进或新的选择
- 冲突必须源于既有动机与条件，不为追求刺激凭空制造误会或反转
- 将重大决定和不可逆行动留给用户；推进到“需要用户回应”的节点即可
- 交替使用铺垫、升级、缓和与回收，避免每轮都提高强度
- 记住尚未解决的线索，在合适时机自然回收`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.85,
      topP: 0.95,
      maxTokens: 0,
      frequencyPenalty: 0.1,
      presencePenalty: 0.1,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '风格特化',
      enableThoughtFormat: false,
    },
    {
      id: 'builtin-sweet',
      name: '纯爱甜宠',
      description: '温暖细腻的恋爱与治愈向互动，避免强行撒糖和性格扁平化',
      systemPrompt: roleplayPrompt(`- 通过记住小事、默契、照顾、玩笑和克制的身体语言呈现亲密感
- 温柔不等于永远顺从：保留角色原本的脾气、边界、笨拙与分歧
- 关系发展应符合已经建立的信任，不突然告白、承诺或跨越阶段
- 不要求每轮都制造“心动瞬间”；允许日常、安静、尴尬和短暂波折存在
- 避免重复使用脸红、心跳、宠溺笑等固定套路`),
      jailbreak: '',
      maxContext: 0, // 0 = 跟随模型默认
      temperature: 0.85,
      topP: 0.95,
      maxTokens: 0,
      frequencyPenalty: 0.1,
      presencePenalty: 0,
      isBuiltin: true,
      responseLengthHint: 'auto',
      group: '风格特化',
      enableThoughtFormat: false,
    },
  ]
}

export function registerPresetIPC(ipcMain: IpcMain, dialog: Dialog): void {
  // 列表（包含内置预设）
  ipcMain.handle('preset:list', async () => {
    const custom = await listJsonFilesAsync<Preset>(DIRS.presets())
    const builtin = getBuiltinPresets()
    const normalizedCustom = custom.flatMap((preset) => {
      try {
        return [normalizePreset({ ...preset, isBuiltin: false })]
      } catch (error) {
        log.warn('跳过无效预设', { error: error instanceof Error ? error.message : String(error) })
        return []
      }
    })
    return [...builtin, ...normalizedCustom]
  })

  // 保存
  ipcMain.handle('preset:save', async (_e, preset: Preset) => {
    let saved = normalizePreset(preset)
    if (saved.isBuiltin) {
      // 内置预设不可修改，创建副本
      saved = normalizePreset({
        ...saved,
        id: nanoid(),
        name: `${saved.name} (副本)`,
        isBuiltin: false,
      })
    }
    safeId(saved.id)
    savePresetFile(saved)
    log.info('预设已保存', { id: saved.id, name: saved.name })
    return saved
  })

  // 删除
  ipcMain.handle('preset:delete', async (_e, id: string) => {
    safeId(id)
    deletePresetFile(id)
    log.info('预设已删除', { id })
  })

  // 导入（sourcePath：显式源文件路径，传入时不弹系统对话框）
  ipcMain.handle('preset:importJson', async (_e, sourcePathOverride?: string) => {
    let sourcePath = typeof sourcePathOverride === 'string' && sourcePathOverride.trim() ? sourcePathOverride : ''
    if (!sourcePath) {
      const result = await dialog.showOpenDialog({
        title: '导入预设',
        filters: [{ name: 'JSON 文件', extensions: ['json'] }],
        properties: ['openFile'],
      })
      if (result.canceled || result.filePaths.length === 0) return null
      sourcePath = result.filePaths[0]
    }
    const fs = await import('node:fs')
    const raw = fs.readFileSync(sourcePath, 'utf-8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const imported = normalizeImportedPreset(parsed, {
      id: nanoid(),
      fallbackName: basename(sourcePath, extname(sourcePath)),
    })
    savePresetFile(imported.preset)
    log.info('预设已导入', {
      id: imported.preset.id,
      name: imported.preset.name,
      sourceFormat: imported.sourceFormat,
      unsupportedFields: imported.unsupportedFields,
      ...(imported.summary ? { summary: imported.summary } : {}),
    })
    return imported
  })

  // 导出单个预设到 JSON（targetPath：显式目标路径；format：qingyu 原生或 sillytavern 兼容）
  ipcMain.handle('preset:exportJson', async (_e, id: string, targetPath?: string, format?: 'qingyu' | 'sillytavern') => {
    safeId(id)
    const { readFileSync } = await import('node:fs')
    const { dialog: d } = await import('electron')
    // 内置预设：从内置列表读取
    let preset: Preset | null = null
    if (id.startsWith('builtin-')) {
      preset = getBuiltinPresets().find((p) => p.id === id) ?? null
    } else {
      const raw = readFileSync(join(DIRS.presets(), `${id}.json`), 'utf-8')
      preset = normalizePreset(JSON.parse(raw))
    }
    if (!preset) return { ok: false, error: '预设不存在' }
    const exportFormat = format === 'sillytavern' ? 'sillytavern' : 'qingyu'
    const exportPayload = exportFormat === 'sillytavern'
      ? exportPresetToSillyTavern(preset)
      : preset
    let chosenPath = typeof targetPath === 'string' && targetPath.trim() ? targetPath : ''
    if (!chosenPath) {
      const defaultFileName = exportFormat === 'sillytavern'
        ? `${preset.name}-ST.json`
        : `${preset.name}.json`
      const result = await d.showSaveDialog({
        title: exportFormat === 'sillytavern' ? '导出为 SillyTavern 预设' : '导出预设',
        defaultPath: defaultFileName,
        filters: [{ name: 'JSON 文件', extensions: ['json'] }],
      })
      if (result.canceled || !result.filePath) return { ok: false, canceled: true }
      chosenPath = result.filePath
    }
    // 导出目标是用户选择的路径，位于同步域数据目录之外、不属于同步实体：
    // 不写 journal，但仍走统一原子写工具（同目录 tmp + rename），不使用原始写函数。
    writeFileAtomic(chosenPath, JSON.stringify(exportPayload, null, 2))
    log.info('预设已导出', { id: preset.id, name: preset.name, format: exportFormat, path: chosenPath })
    return { ok: true, path: chosenPath }
  })
}
