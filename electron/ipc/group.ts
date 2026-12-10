import { upsertCompressionCache } from '../../shared/chat-core/lorebook'
import { isFeatureTaskCancelled } from '../services/featureTaskLifecycle'
import { assertFeatureCommit, matchesFeatureSource, compressionVersion, groupFeatureScope, type FeatureCommit, type FeatureSource } from '../../shared/featureSource'
import type { IpcMain } from 'electron'
import { notifyGroupSpatialSourceChanged, prepareGroupSessionDeletion } from '../services/groupLifecycle'
import { certifyGroupSpatialMessage } from '../features/spatial/dialogue/groupCheckpoint'
import { join } from 'node:path'
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, renameSync, rmSync } from 'node:fs'
import { DIRS, readJson, countLines, withFileLock } from '../services/storage'
import { escapeMarkdownContent } from '../utils/markdown'
import { createLogger } from '../services/logger'
import type { BranchColor, GroupChat, GroupMessage, GroupSession, SessionCheckpoint, Settings } from '../../shared/types'
import { isBranchColor, sanitizeBranchPreview } from '../../shared/chat-core/branchTree'
import { getDefaultSettings } from '../../shared/defaults'
import { nanoid } from 'nanoid'
import { projectExportMessage } from '../../shared/chat-core/sessionExport'
import { safeId } from '../utils/pathGuard'
import { isNarrativeMode, resolveNarrativeMode } from '../../shared/narrativeMode'
import { resolveDefaultGroupMemoryConfig } from '../../shared/defaultMemory'
import { withMessageIdentity } from '../../shared/messageIdentity'
import { commitThroughDomain, type DomainWriteFile } from '../domain/syncDomainService'

const log = createLogger('group')

/**
 * 群聊实体的规范 payload
 *
 * 为可测性加 `export`（**不改任何行为**）：跨端 sync-payload golden 直接以这个函数为 oracle。
 * 注意它是**稀疏白名单**：只发 `name`/`memberIds`/`createdAt`/`updatedAt`，
 * 群聊的调度参数（`chatMode`/`maxRounds`/`speakerInterval`/`presetId`/…）两端都**没有**下发
 * ——这是当前契约的口径，不是遗漏（要同步得先改契约）。
 */
export function groupEntityPayload(group: GroupChat): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: group.name,
    memberIds: group.memberIds ?? [],
  }
  if (typeof group.createdAt === 'number') payload.createdAt = group.createdAt
  if (typeof group.updatedAt === 'number') payload.updatedAt = group.updatedAt
  return payload
}

/** 群会话实体的规范 payload */
function groupSessionEntityPayload(groupId: string, session: GroupSession): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...session } as unknown as Record<string, unknown>
  delete payload.id
  if (!payload.groupId) payload.groupId = groupId
  return payload
}

/** 群消息实体的规范 payload */
function groupMessageEntityPayload(sessionId: string, message: GroupMessage): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...message } as unknown as Record<string, unknown>
  delete payload.id
  if (!payload.sessionId) payload.sessionId = sessionId
  return payload
}

/** 解析已落盘 JSONL 的最终状态（同 id 行以最后一行为准） */
function readMessageMapFromDisk(filePath: string): Map<string, GroupMessage> {
  const map = new Map<string, GroupMessage>()
  if (!existsSync(filePath)) return map
  const content = readFileSync(filePath, 'utf-8')
  for (const line of content.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line) as GroupMessage
      if (parsed && typeof parsed.id === 'string' && parsed.id) map.set(parsed.id, parsed)
    } catch {
      /* 损坏行忽略 */
    }
  }
  return map
}

/**
 * 群聊目录级删除（S2-04）：回收站中的 sessions.json 与各 .jsonl
 * 写 tombstone 并在同一事务内删除文件。
 */
function journalTrashedGroupData(groupId: string, trashDir: string): void {
  const sessionsFile = join(trashDir, 'sessions.json')
  const sessions = existsSync(sessionsFile)
    ? (readJson<GroupSession[]>(sessionsFile) ?? [])
    : []

  const messageDeletes: Array<{ entityId: string; parentId: string }> = []
  const messageFiles: DomainWriteFile[] = []
  for (const name of readdirSync(trashDir)) {
    if (!name.endsWith('.jsonl')) continue
    const sessionId = name.replace(/\.jsonl$/, '')
    const filePath = join(trashDir, name)
    for (const m of readMessageMapFromDisk(filePath).values()) {
      messageDeletes.push({ entityId: m.id, parentId: sessionId })
    }
    messageFiles.push({ path: filePath, content: null })
  }
  if (messageFiles.length > 0) {
    commitThroughDomain({
      domain: 'group',
      // D-11：群消息独立实体类型，不与单聊 message 混用
      entityType: 'group_message',
      puts: [],
      deletes: messageDeletes,
      files: messageFiles,
    })
  }
  if (existsSync(sessionsFile)) {
    commitThroughDomain({
      domain: 'group',
      // D-11：群会话独立实体类型，不与单聊 session 混用
      entityType: 'group_session',
      puts: [],
      deletes: sessions.map((s) => ({ entityId: s.id, parentId: groupId })),
      files: [{ path: sessionsFile, content: null }],
    })
  }
}

/** group:updateSession 允许更新的字段白名单（防止注入 id/groupId 等关键字段） */
const GROUP_UPDATE_SESSION_FIELDS = new Set([
  'title',
  'spatialNarrativeSyncPolicy',
  'messageCount',
  'memoryEnabled',
  'memoryMode',
  'autoMemoryInterval',
  'memory',
  'memoryCurrentState',
  'memoryUpdatedAt',
  'memoryFacts',
  'memoryFactHistory',
  'memoryFactParseFailureCount',
  'memoryFactRetryAfterVersion',
  'factsVectors',
  'memoryLastMessageId',
  'memoryVersion',
  'memorySource',
  'memoryTaskId',
  'factsVectorVersion',
  'compressedSummary',
  'compressedRange',
  'compressedSource',
  'personaId',
  'narrativeMode',
  'spatialContextEnabled',
  'spatialBoardEnabled',
  'dialogueDirectionsEnabled',
  'recentTriggeredIds',
  'lorebookCompressionCache',
  'parentSessionId',
  'rootSessionId',
  'branchFromMessageId',
  'branchFromOriginMessageId',
  'branchFromIndex',
  'branchFromPreview',
  'branchNote',
  'branchColor',
  'checkpoints',
  'lastMessage',
])

const SETTINGS_FILE = () => join(DIRS.config(), 'settings.json')

function getDefaultPersonaId(): string | null {
  const settings = readJson<Settings>(SETTINGS_FILE()) ?? getDefaultSettings()
  return settings.defaultPersonaId ?? null
}

function getDefaultGroupNarrativeMode(groupId: string) {
  const settings = readJson<Settings>(SETTINGS_FILE()) ?? getDefaultSettings()
  const group = loadGroups().find((item) => item.id === groupId)
  return resolveNarrativeMode(group?.defaultNarrativeMode, settings.defaultNarrativeMode)
}

/** 新建群聊会话的默认长记忆配置：与渲染层 applyDefaultGroupMemory 共用 shared/defaultMemory 唯一决策表 */
function getDefaultGroupMemoryConfig() {
  const settings = readJson<Settings>(SETTINGS_FILE()) ?? getDefaultSettings()
  return resolveDefaultGroupMemoryConfig(settings)
}

function validateGroupNarrativeMode(group: GroupChat): void {
  if (group.defaultNarrativeMode !== undefined && !isNarrativeMode(group.defaultNarrativeMode)) {
    throw new Error('参数无效：defaultNarrativeMode')
  }
}

// ===================== 路径工具 =====================

function getGroupDir(groupId: string): string {
  return join(DIRS.groups(), groupId)
}

function getSessionsFile(groupId: string): string {
  return join(getGroupDir(groupId), 'sessions.json')
}

function getSessionFile(groupId: string, sessionId: string): string {
  return join(getGroupDir(groupId), `${sessionId}.jsonl`)
}

function getIndexFile(): string {
  return join(DIRS.groups(), 'index.json')
}

// ===================== 群聊 CRUD =====================

function loadGroups(): GroupChat[] {
  const file = getIndexFile()
  if (!existsSync(file)) return []
  return readJson<GroupChat[]>(file) ?? []
}

/** S2-04：index.json 与其 group journal 同一事务提交（按磁盘旧状态 diff） */
function saveGroups(groups: GroupChat[]): void {
  mkdirSync(DIRS.groups(), { recursive: true })
  const file = getIndexFile()
  const previous = existsSync(file) ? (readJson<GroupChat[]>(file) ?? []) : []
  for (const group of groups) {
    const old = previous.find(item => item.id === group.id)
    const changed = old && (JSON.stringify(old.memberIds) !== JSON.stringify(group.memberIds) || old.chatMode !== group.chatMode)
    group.spatialSourceEpoch = changed ? nanoid() : old?.spatialSourceEpoch
  }
  const previousById = new Map(previous.map((g) => [g.id, JSON.stringify(g)]))
  const nextIds = new Set(groups.map((g) => g.id))

  commitThroughDomain({
    domain: 'group',
    entityType: 'group',
    puts: groups
      .filter((g) => previousById.get(g.id) !== JSON.stringify(g))
      .map((g) => ({ entityId: g.id, payload: groupEntityPayload(g), schemaVersion: 1 })),
    deletes: previous
      .filter((g) => !nextIds.has(g.id))
      .map((g) => ({ entityId: g.id })),
    files: [{ path: file, content: JSON.stringify(groups, null, 2) }],
  })
}

// ===================== 会话管理 =====================

function loadSessions(groupId: string): GroupSession[] {
  const file = getSessionsFile(groupId)
  if (!existsSync(file)) return []
  return readJson<GroupSession[]>(file) ?? []
}

/** S2-04：群会话文件与其 journal 同一事务提交 */
function saveSessions(groupId: string, sessions: GroupSession[]): void {
  const dir = getGroupDir(groupId)
  mkdirSync(dir, { recursive: true })
  const file = getSessionsFile(groupId)
  const previous = existsSync(file) ? (readJson<GroupSession[]>(file) ?? []) : []
  const previousById = new Map(previous.map((s) => [s.id, JSON.stringify(s)]))
  const nextIds = new Set(sessions.map((s) => s.id))

  commitThroughDomain({
    domain: 'group',
    // D-11：群会话独立实体类型
    entityType: 'group_session',
    puts: sessions
      .filter((s) => previousById.get(s.id) !== JSON.stringify(s))
      .map((s) => ({
        entityId: s.id,
        payload: groupSessionEntityPayload(groupId, s),
        parentId: groupId,
        references: [groupId],
        schemaVersion: 1,
      })),
    deletes: previous
      .filter((s) => !nextIds.has(s.id))
      .map((s) => ({ entityId: s.id, parentId: groupId })),
    files: [{ path: file, content: JSON.stringify(sessions, null, 2) }],
  })
}

// 与 chat.ts 对齐：sessions.json / index.json / 消息文件的读-改-写统一走 per-file 锁，
// 避免并发 IPC handler 互相覆盖（BUG-10/19 同类问题）
function withIndexLock<T>(fn: () => T | Promise<T>): Promise<T> {
  return withFileLock(getIndexFile(), fn)
}

function withSessionsLock<T>(groupId: string, fn: () => T | Promise<T>): Promise<T> {
  return withFileLock(getSessionsFile(groupId), fn)
}

function withSessionFileLock<T>(groupId: string, sessionId: string, fn: () => T | Promise<T>): Promise<T> {
  return withFileLock(getSessionFile(groupId, sessionId), fn)
}

function cleanGroupSessionUpdates(updates: Record<string, unknown>): Record<string, unknown> {
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw new Error('参数无效：updates 必须为对象')
  }
  const clean: Record<string, unknown> = {}
  for (const key of Object.keys(updates)) {
    if (!GROUP_UPDATE_SESSION_FIELDS.has(key)) continue
    const value = updates[key]
    if (key === 'title' && typeof value === 'string' && value.length > 200) {
      throw new Error('标题长度不能超过 200 字符')
    }
    if (key === 'narrativeMode' && !isNarrativeMode(value)) {
      throw new Error('参数无效：narrativeMode')
    }
    if (key === 'spatialNarrativeSyncPolicy' && value !== 'off' && value !== 'suggest') throw new Error('参数无效：群聊剧情同步仅支持关闭或需确认')
    if (['dialogueDirectionsEnabled', 'spatialContextEnabled', 'spatialBoardEnabled'].includes(key) && typeof value !== 'boolean') {
      throw new Error('参数无效：dialogueDirectionsEnabled')
    }
    if (key === 'branchNote' && value !== undefined && value !== null) {
      if (typeof value !== 'string') throw new Error('参数无效：branchNote')
      clean[key] = value.trim().slice(0, 120)
      continue
    }
    if (key === 'branchColor') {
      if (value === null || value === undefined || value === '') {
        clean[key] = undefined
        continue
      }
      if (!isBranchColor(value)) throw new Error('参数无效：branchColor')
      clean[key] = value
      continue
    }
    if (key === 'checkpoints') {
      if (!Array.isArray(value)) throw new Error('参数无效：checkpoints 必须为数组')
      if (value.length > 50) throw new Error('存档点数量超出上限（最多 50 个）')
      clean[key] = value
        .filter((cp): cp is SessionCheckpoint => Boolean(cp && typeof cp === 'object' && typeof (cp as SessionCheckpoint).id === 'string' && typeof (cp as SessionCheckpoint).messageId === 'string'))
        .map((cp) => ({
          id: cp.id.slice(0, 64),
          messageId: cp.messageId.slice(0, 128),
          messageIndex: typeof cp.messageIndex === 'number' && Number.isFinite(cp.messageIndex) ? Math.max(1, Math.floor(cp.messageIndex)) : 1,
          label: typeof cp.label === 'string' && cp.label.trim() ? cp.label.trim().slice(0, 60) : '存档点',
          excerpt: typeof cp.excerpt === 'string' ? cp.excerpt.slice(0, 80) : '',
          createdAt: typeof cp.createdAt === 'number' && Number.isFinite(cp.createdAt) ? cp.createdAt : Date.now(),
        }))
      continue
    }
    clean[key] = value
  }
  return clean
}

async function updateSessionIfMemoryVersion(
  groupId: string,
  sessionId: string,
  expectedVersion: number,
  updates: Record<string, unknown>,
  source?: FeatureSource,
): Promise<{ applied: boolean; currentVersion: number }> {
  safeId(groupId)
  safeId(sessionId)
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw new Error('参数无效：expectedVersion')
  const clean = cleanGroupSessionUpdates(updates)
  const apply = () => withSessionsLock(groupId, () => {
    const sessions = loadSessions(groupId)
    const session = sessions.find((item) => item.id === sessionId)
    if (!session) { if (source) return { applied: false, currentVersion: 0 }; throw new Error('会话不存在') }
    const currentVersion = session.memoryVersion ?? 0
    if (source && typeof updates.memoryTaskId === 'string' && isFeatureTaskCancelled(updates.memoryTaskId)) return { applied: false, currentVersion }
    if (source && !matchesFeatureSource(source, readMessages(groupId, sessionId), session, groupFeatureScope(loadGroups().find(item => item.id === groupId) ?? { memberIds: [], chatMode: '' }))) return { applied: false, currentVersion }
    if (currentVersion !== expectedVersion) return { applied: false, currentVersion }
    Object.assign(session, clean)
    session.updatedAt = Date.now()
    saveSessions(groupId, sessions)
    return { applied: true, currentVersion: session.memoryVersion ?? currentVersion }
  })
  return source ? withSessionFileLock(groupId, sessionId, apply) : apply()
}

// ===================== 消息管理 =====================

function readMessages(groupId: string, sessionId: string): GroupMessage[] {
  const file = getSessionFile(groupId, sessionId)
  if (!existsSync(file)) return []
  const content = readFileSync(file, 'utf-8')
  const lines = content.split('\n').filter(line => line.trim())
  const messages: GroupMessage[] = []

  for (const line of lines) {
    try {
      const msg = JSON.parse(line) as GroupMessage
      if (msg.id && typeof msg.content === 'string') {
        messages.push(msg)
      }
    } catch {
      // 跳过损坏行
    }
  }

  return messages.sort((a, b) => a.timestamp - b.timestamp)
}

/** S2-04：群消息文件与其 journal 同一事务提交（按磁盘旧状态 diff） */
function writeMessages(groupId: string, sessionId: string, messages: GroupMessage[]): void {
  const dir = getGroupDir(groupId)
  mkdirSync(dir, { recursive: true })
  const filePath = getSessionFile(groupId, sessionId)
  const content = messages.map(m => JSON.stringify(m)).join('\n') + '\n'

  const previous = readMessageMapFromDisk(filePath)
  const nextIds = new Set(messages.map(m => m.id))
  commitThroughDomain({
    domain: 'group',
    // D-11：群消息独立实体类型
    entityType: 'group_message',
    puts: messages
      .filter((m) => {
        const before = previous.get(m.id)
        return !before || JSON.stringify(before) !== JSON.stringify(m)
      })
      .map((m) => ({
        entityId: m.id,
        payload: groupMessageEntityPayload(sessionId, m),
        parentId: sessionId,
        references: [sessionId],
        schemaVersion: 1,
      })),
    deletes: [...previous.values()]
      .filter((m) => !nextIds.has(m.id))
      .map((m) => ({ entityId: m.id, parentId: sessionId })),
    files: [{ path: filePath, content }],
  })
}

/** S2-04：追加单条群消息（append 事务，保持 O(1) 追加） */
function appendMessage(groupId: string, sessionId: string, message: GroupMessage): void {
  const dir = getGroupDir(groupId)
  mkdirSync(dir, { recursive: true })
  commitThroughDomain({
    domain: 'group',
    // D-11：群消息独立实体类型
    entityType: 'group_message',
    puts: [
      {
        entityId: message.id,
        payload: groupMessageEntityPayload(sessionId, message),
        parentId: sessionId,
        references: [sessionId],
        schemaVersion: 1,
      },
    ],
    deletes: [],
    files: [{ path: getSessionFile(groupId, sessionId), content: JSON.stringify(message) + '\n', append: true }],
  })
}

function updateMessage(groupId: string, sessionId: string, message: GroupMessage): void {
  const messages = readMessages(groupId, sessionId)
  const idx = messages.findIndex(m => m.id === message.id)
  if (idx >= 0) {
    messages[idx] = message
  } else {
    messages.push(message)
  }
  writeMessages(groupId, sessionId, messages)
}

// ===================== IPC 注册 =====================

async function commitFeatureResult(groupId: string, sessionId: string, input: FeatureCommit): Promise<boolean> {
  safeId(groupId); safeId(sessionId); assertFeatureCommit(input)
  return withSessionFileLock(groupId, sessionId, () => withSessionsLock(groupId, () => {
    if (isFeatureTaskCancelled(input.taskId)) return false
    const sessions = loadSessions(groupId)
    const session = sessions.find(item => item.id === sessionId)
    if (!session) return false
    const group = loadGroups().find(item => item.id === groupId)
      if (!group) return false
    if (input.feature === 'lorebook_compression') {
      session.lorebookCompressionCache = upsertCompressionCache(session.lorebookCompressionCache, input.cacheKey, input.entry)
      saveSessions(groupId, sessions)
      return true
    }
    const messages = readMessages(groupId, sessionId)
    if (!matchesFeatureSource(input.source, messages, session, groupFeatureScope(group))) return false
    if (input.feature === 'translation' || input.feature === 'direction') {
      const message = messages.find(item => item.id === input.messageId)
      if (!message || !input.source.messages.some(ref => ref.id === message.id)) return false
      if (message.featureTaskIds?.[input.feature] === input.taskId) return true
      if (input.feature === 'translation') {
        const language = readJson<Settings>(join(DIRS.config(), 'settings.json'))?.translationTargetLang || '中文'
        if (language !== input.language) return false
        updateMessage(groupId, sessionId, { ...message, translation: input.text, translationLanguage: input.language,
          translationSource: input.source, featureTaskIds: { ...message.featureTaskIds, translation: input.taskId },
          _showTranslation: true, })
      } else {
        updateMessage(groupId, sessionId, { ...message, dialogueDirections: input.directions,
          dialogueDirectionsGeneratedAt: Date.now(), dialogueDirectionsSource: input.directions.length ? input.source : null, featureTaskIds: { ...message.featureTaskIds, direction: input.taskId } })
      }
      return true
    }
    if (session.featureTaskIds?.[input.feature] === input.taskId) return true
    if (input.feature === 'title') {
      if (session.title !== input.expectedTitle || session.titleGenerated) return false
      session.title = input.text.trim().slice(0, 20)
      session.titleRevision = (session.titleRevision ?? 0) + 1
      session.titleGenerated = true
    } else {
      if (compressionVersion(session) !== input.expectedCompression || !input.source.range || JSON.stringify(input.range) !== JSON.stringify(input.source.range)) return false
      session.compressedSummary = input.text
      session.compressedRange = input.range
      session.compressedSource = input.source
    }
    session.featureTaskIds = { ...session.featureTaskIds, [input.feature]: input.taskId }
    session.updatedAt = Date.now()
    saveSessions(groupId, sessions)
    return true
  }))
}

export interface GroupForkSessionOptions {
  title?: string
  branchNote?: string
  branchColor?: BranchColor
  memoryPolicy?: 'auto' | 'inherit' | 'clear'
}

export interface GroupForkSessionResult {
  session: GroupSession
  messages: GroupMessage[]
  memoryClearedDueToRewind?: boolean
}

function buildAutoGroupBranchTitle(sourceTitle: string, existingSessions: GroupSession[]): string {
  const base = sourceTitle.replace(/(?:\s*·\s*分支(?:\s*\d+)?)+$/u, '').trim() || '新对话'
  const existingTitles = new Set(existingSessions.map((s) => s.title))
  let idx = 1
  while (idx < 999) {
    const candidate = `${base} · 分支 ${idx}`
    if (!existingTitles.has(candidate)) return candidate
    idx++
  }
  return `${base} · 分支 ${Date.now() % 10000}`
}

/**
 * 原子创建群聊剧情分支（与单聊 sessionUseCases.forkSession 语义完全对齐）：
 * - 锁序：消息文件锁 → sessions 锁（与 saveMessage/deleteSession 一致）；
 * - 截断拷贝 0..branchIdx 消息并生成干净新 ID，保留 `originMessageId`、重映射 `replyToId` 与存档点；
 * - K2 防剧透智能继承长记忆（回溯早于 memoryLastMessageId 时自动清空新分支长记忆并提示）。
 */
async function forkGroupSession(
  groupId: string,
  sourceSessionId: string,
  branchMessageId: string,
  opts?: GroupForkSessionOptions,
): Promise<GroupForkSessionResult> {
  safeId(groupId)
  safeId(sourceSessionId)
  if (typeof branchMessageId !== 'string' || branchMessageId.length === 0 || branchMessageId.length > 256) {
    throw new Error('参数无效：branchMessageId 必须为非空字符串')
  }

  return withSessionFileLock(groupId, sourceSessionId, () =>
    withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const sourceSession = sessions.find((s) => s.id === sourceSessionId)
      if (!sourceSession) throw new Error('源会话不存在')

      const sourceMessages = readMessages(groupId, sourceSessionId)
      const branchIdx = sourceMessages.findIndex((m) => m.id === branchMessageId)
      if (branchIdx < 0) throw new Error('分叉消息不存在')

      const now = Date.now()
      const newSessionId = nanoid()
      const slice = sourceMessages.slice(0, branchIdx + 1)

      const idMap = new Map<string, string>()
      for (const m of slice) {
        idMap.set(m.id, nanoid())
      }

      const copiedMessages: GroupMessage[] = slice.map((m) => {
        const nextId = idMap.get(m.id)!
        const copy: GroupMessage = {
          ...m,
          id: nextId,
          groupId,
          originMessageId: m.originMessageId ?? m.id,
        }
        if (m.replyToId) {
          const mappedReply = idMap.get(m.replyToId)
          if (mappedReply) copy.replyToId = mappedReply
          else delete copy.replyToId
        }
        delete copy.dialogueDirections
        delete copy.dialogueDirectionsGeneratedAt
        delete copy.dialogueDirectionsSource
        delete copy.spatialGroupGenerationId
        delete copy.spatialGroupComplete
        return copy
      })

      // K2 长记忆防剧透继承判定
      const policy = opts?.memoryPolicy ?? 'auto'
      const hasAnyMemory = Boolean(
        sourceSession.memory?.trim() ||
        sourceSession.memoryCurrentState?.trim() ||
        (sourceSession.memoryFacts && sourceSession.memoryFacts.length > 0),
      )
      let inheritMemory = false
      let memoryClearedDueToRewind = false
      if (hasAnyMemory) {
        if (policy === 'inherit') {
          inheritMemory = true
        } else if (policy === 'clear') {
          inheritMemory = false
          memoryClearedDueToRewind = true
        } else {
          const memIdx = sourceSession.memoryLastMessageId
            ? sourceMessages.findIndex((m) => m.id === sourceSession.memoryLastMessageId)
            : -1
          if (memIdx >= 0 && memIdx <= branchIdx) {
            inheritMemory = true
          } else {
            inheritMemory = false
            memoryClearedDueToRewind = true
          }
        }
      }

      const inheritedCheckpoints: SessionCheckpoint[] = (sourceSession.checkpoints ?? [])
        .filter((cp) => idMap.has(cp.messageId))
        .map((cp) => ({
          ...cp,
          id: nanoid(),
          messageId: idMap.get(cp.messageId)!,
        }))

      const branchMsg = sourceMessages[branchIdx]!
      const title = opts?.title?.trim()
        ? opts.title.trim().slice(0, 200)
        : buildAutoGroupBranchTitle(sourceSession.title, sessions)
      const branchNote = opts?.branchNote?.trim() ? opts.branchNote.trim().slice(0, 120) : undefined
      const branchColor = isBranchColor(opts?.branchColor) ? opts?.branchColor : undefined
      const branchPreview = sanitizeBranchPreview(branchMsg.content, 60)

      const newSession: GroupSession = {
        id: newSessionId,
        groupId,
        title,
        messageCount: copiedMessages.length,
        createdAt: now,
        updatedAt: now,
        memoryEnabled: sourceSession.memoryEnabled,
        memoryMode: sourceSession.memoryMode,
        autoMemoryInterval: sourceSession.autoMemoryInterval,
        memory: inheritMemory ? (sourceSession.memory ?? '') : '',
        memoryCurrentState: inheritMemory ? sourceSession.memoryCurrentState : undefined,
        memoryUpdatedAt: inheritMemory ? (sourceSession.memoryUpdatedAt ?? 0) : 0,
        memoryFacts: inheritMemory && sourceSession.memoryFacts ? [...sourceSession.memoryFacts] : undefined,
        memoryFactHistory: inheritMemory && sourceSession.memoryFactHistory ? [...sourceSession.memoryFactHistory] : undefined,
        factsVectors: inheritMemory && sourceSession.factsVectors ? sourceSession.factsVectors.map((v) => [...v]) : undefined,
        memoryLastMessageId:
          inheritMemory && sourceSession.memoryLastMessageId
            ? (idMap.get(sourceSession.memoryLastMessageId) ?? null)
            : null,
        memoryVersion: inheritMemory ? (sourceSession.memoryVersion ?? 0) : 0,
        factsVectorVersion: inheritMemory ? (sourceSession.factsVectorVersion ?? 0) : 0,
        personaId: sourceSession.personaId,
        narrativeMode: sourceSession.narrativeMode,
        dialogueDirectionsEnabled: sourceSession.dialogueDirectionsEnabled,
        parentSessionId: sourceSession.id,
        rootSessionId: sourceSession.rootSessionId ?? sourceSession.id,
        branchFromMessageId: branchMsg.id,
        branchFromOriginMessageId: branchMsg.originMessageId ?? branchMsg.id,
        branchFromIndex: branchIdx + 1,
        branchFromPreview: branchPreview,
        ...(branchNote ? { branchNote } : {}),
        ...(branchColor ? { branchColor } : {}),
        ...(inheritedCheckpoints.length > 0 ? { checkpoints: inheritedCheckpoints } : {}),
        ...(branchPreview ? { lastMessage: branchPreview } : {}),
      }

      writeMessages(groupId, newSessionId, copiedMessages)
      sessions.push(newSession)
      saveSessions(groupId, sessions)

      return {
        session: newSession,
        messages: copiedMessages,
        ...(memoryClearedDueToRewind ? { memoryClearedDueToRewind: true } : {}),
      }
    }),
  )
}

/**
 * 删除群聊会话（K4：默认安全重挂子分支，opts.cascadeChildren=true 时级联删除整棵子树）。
 */
async function deleteGroupSession(
  groupId: string,
  sessionId: string,
  opts?: { cascadeChildren?: boolean },
): Promise<void> {
  safeId(groupId)
  safeId(sessionId)

  const cascade = opts?.cascadeChildren === true
  const toDeleteIds = new Set<string>([sessionId])
  if (cascade) {
    const snapshot = loadSessions(groupId)
    let grew = true
    while (grew) {
      grew = false
      for (const s of snapshot) {
        if (!toDeleteIds.has(s.id) && s.parentSessionId && toDeleteIds.has(s.parentSessionId)) {
          toDeleteIds.add(s.id)
          grew = true
        }
      }
    }
  }

  for (const id of toDeleteIds) {
    await prepareGroupSessionDeletion({ groupId, sessionId: id })
    await withSessionFileLock(groupId, id, () => {
      const file = getSessionFile(groupId, id)
      if (existsSync(file)) {
        unlinkSync(file)
      }
    })
  }

  return withSessionsLock(groupId, () => {
    const sessions = loadSessions(groupId)
    const deleting = sessions.find((s) => s.id === sessionId)
    const remaining = sessions.filter((s) => !toDeleteIds.has(s.id))

    if (!cascade && deleting) {
      const newParentId =
        deleting.parentSessionId && remaining.some((s) => s.id === deleting.parentSessionId)
          ? deleting.parentSessionId
          : null

      const promotedRootIds = new Set<string>()
      for (const s of remaining) {
        if (s.parentSessionId === sessionId) {
          if (newParentId) {
            s.parentSessionId = newParentId
            s.branchFromMessageId = null
          } else {
            delete s.parentSessionId
            s.rootSessionId = s.id
            s.branchFromMessageId = null
            promotedRootIds.add(s.id)
          }
        }
      }

      if (promotedRootIds.size > 0) {
        const byId = new Map(remaining.map((s) => [s.id, s]))
        for (const s of remaining) {
          let cursor: GroupSession | undefined = s
          const seen = new Set<string>()
          while (cursor?.parentSessionId && !seen.has(cursor.id)) {
            seen.add(cursor.id)
            if (promotedRootIds.has(cursor.parentSessionId)) {
              s.rootSessionId = cursor.parentSessionId
              break
            }
            cursor = byId.get(cursor.parentSessionId)
          }
        }
      }
    }

    saveSessions(groupId, remaining)
  })
}

export function registerGroupIPC(ipcMain: IpcMain): void {
  ipcMain.handle( 'group:commitFeatureResult', async (_e, groupId: string, sessionId: string, input: FeatureCommit) => commitFeatureResult(groupId, sessionId, input))

  // ---- 群聊 CRUD ----

  ipcMain.handle('group:list', async () => {
    return loadGroups()
  })

  ipcMain.handle('group:save', async (_e, group: GroupChat) => {
    safeId(group.id)
    validateGroupNarrativeMode(group)
    group.updatedAt = Date.now()
    await withIndexLock(() => {
      const groups = loadGroups()
      const idx = groups.findIndex(g => g.id === group.id)
      if (idx >= 0) {
        groups[idx] = group
      } else {
        groups.push(group)
      }
      saveGroups(groups)
    })
    notifyGroupSpatialSourceChanged({ groupId: group.id })
    log.info('群聊已保存', { groupId: group.id, name: group.name })
  })

  ipcMain.handle('group:delete', async (_e, id: string) => {
    safeId(id)
    await prepareGroupSessionDeletion({ groupId: id })
    await withIndexLock(() => {
      const groups = loadGroups().filter(g => g.id !== id)
      saveGroups(groups)
    })
    // 删除群聊目录（rename 后删除，避免与进行中的写入冲突）
    const dir = getGroupDir(id)
    if (existsSync(dir)) {
      const trashDir = join(DIRS.groups(), `.deleting-${id}-${Date.now()}`)
      // sync-bypass-ok: 目录级回收站改名（不改变业务数据语义；实体 tombstone 由 journalTrashedGroupData 记账）
      renameSync(dir, trashDir)
      journalTrashedGroupData(id, trashDir)
      rmSync(trashDir, { recursive: true, force: true })
    }
    log.info('群聊已删除', { groupId: id })
  })

  // ---- 会话管理 ----

  ipcMain.handle('group:listSessions', async (_e, groupId: string) => {
    safeId(groupId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      if (sessions.length === 0) {
        const now = Date.now()
        const defaultSession: GroupSession = {
          id: nanoid(),
          groupId,
          title: '默认会话',
          messageCount: 0,
          createdAt: now,
          updatedAt: now,
          ...getDefaultGroupMemoryConfig(),
          memory: '',
          memoryUpdatedAt: 0,
          personaId: getDefaultPersonaId(),
          narrativeMode: getDefaultGroupNarrativeMode(groupId),
        }
        sessions.push(defaultSession)
        saveSessions(groupId, sessions)
      }
      // P-1 修复：仅统计行数获取 messageCount，避免全量 JSON 解析
      return sessions.map(s => {
        const filePath = getSessionFile(groupId, s.id)
        return { ...s, messageCount: countLines(filePath) }
      })
    })
  })

  ipcMain.handle('group:createSession', async (_e, groupId: string) => {
    safeId(groupId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const now = Date.now()
      const session: GroupSession = {
        id: nanoid(),
        groupId,
        title: `新对话 ${sessions.length + 1}`,
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
        ...getDefaultGroupMemoryConfig(),
        memory: '',
        memoryUpdatedAt: 0,
        personaId: getDefaultPersonaId(),
        narrativeMode: getDefaultGroupNarrativeMode(groupId),
      }
      sessions.push(session)
      saveSessions(groupId, sessions)
      return session
    })
  })

  ipcMain.handle('group:forkSession', async (
    _e,
    groupId: string,
    sourceSessionId: string,
    branchMessageId: string,
    opts?: GroupForkSessionOptions,
  ) => {
    return forkGroupSession(groupId, sourceSessionId, branchMessageId, opts)
  })

  ipcMain.handle('group:deleteSession', async (_e, groupId: string, sessionId: string, opts?: { cascadeChildren?: boolean }) => {
    return deleteGroupSession(groupId, sessionId, opts)
  })

  ipcMain.handle('group:renameSession', async (_e, groupId: string, sessionId: string, title: string) => {
    safeId(groupId)
    safeId(sessionId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.title = title
        session.titleRevision = (session.titleRevision ?? 0) + 1
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
  })

  // ---- 消息管理 ----

  ipcMain.handle('group:listMessages', async (_e, groupId: string, sessionId?: string) => {
    safeId(groupId)
    let sid = sessionId
    if (sid) safeId(sid)
    if (!sid) {
      const sessions = loadSessions(groupId)
      sid = sessions[0]?.id
    }
    if (!sid) return []
    return readMessages(groupId, sid)
  })

  ipcMain.handle('group:saveMessage', async (_e, groupId: string, sessionId: string, msg: GroupMessage) => {
    safeId(groupId)
    safeId(sessionId)
    // 读-改-写整体持锁，避免全量重写覆盖并发追加/删除的消息
    const normalizedMessage = withMessageIdentity(certifyGroupSpatialMessage(groupId, sessionId, msg))
    await withSessionFileLock(groupId, sessionId, () => {
      const messages = readMessages(groupId, sessionId)
      const existing = messages.find(m => m.id === msg.id)
      if (existing) {
        updateMessage(groupId, sessionId, normalizedMessage)
      } else {
        appendMessage(groupId, sessionId, normalizedMessage)
      }
    })

    // 更新 session updatedAt 与轻量摘要
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.updatedAt = Date.now()
        const preview = sanitizeBranchPreview(normalizedMessage.content, 60)
        if (preview) session.lastMessage = preview
        saveSessions(groupId, sessions)
      }
    })
    notifyGroupSpatialSourceChanged({ groupId, sessionId })
  })

  // 翻译只更新冻结来源的附属字段，保留正文和主进程完整检查点。
  ipcMain.handle('group:saveTranslation', async (_e, groupId: string, sessionId: string, messageId: string, expected: { characterId: string; content: string }, translation: string | null) => {
    safeId(groupId); safeId(sessionId); safeId(messageId)
    if (!expected || typeof expected.characterId !== 'string' || typeof expected.content !== 'string' || (translation !== null && typeof translation !== 'string')) throw new Error('群聊翻译来源无效')
    return withSessionFileLock(groupId, sessionId, () => {
      if (!loadSessions(groupId).some(session => session.id === sessionId)) return false
      const message = readMessages(groupId, sessionId).find(item => item.id === messageId)
      if (!message || message.groupId !== groupId || message.characterId !== expected.characterId || message.content !== expected.content) return false
      updateMessage(groupId, sessionId, {...message, translation, _showTranslation: !!translation})
      return true
    })
  })

  // 批量保存消息：一次 IPC 读-改-写全部消息（群聊流式/自由发言拆分多次单条保存的优化，
  // 减少 3-5 次 IPC 往返与文件全量重写为 1 次）
  ipcMain.handle('group:saveMessagesBatch', async (_e, groupId: string, sessionId: string, msgs: GroupMessage[]) => {
    safeId(groupId)
    safeId(sessionId)
    if (!Array.isArray(msgs) || msgs.length === 0) return
    if (msgs.length > 200) {
      throw new Error('批量保存消息数超过上限（200）')
    }
    await withSessionFileLock(groupId, sessionId, () => {
      const messages = readMessages(groupId, sessionId)
      const existingIds = new Set(messages.map(m => m.id))
      for (const msg of msgs) {
        if (!msg || typeof msg.id !== 'string' || msg.id.length > 64) continue
        if (existingIds.has(msg.id)) {
          // 已存在则原位更新
          const idx = messages.findIndex(m => m.id === msg.id)
          messages[idx] = withMessageIdentity(certifyGroupSpatialMessage(groupId, sessionId, msg))
        } else {
          messages.push(withMessageIdentity(certifyGroupSpatialMessage(groupId, sessionId, msg)))
          existingIds.add(msg.id)
        }
      }
      writeMessages(groupId, sessionId, messages)
    })

    // 更新 session updatedAt 与轻量摘要（与单条保存一致，仅一次）
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.updatedAt = Date.now()
        const lastMsg = msgs[msgs.length - 1]
        if (lastMsg?.content) {
          const preview = sanitizeBranchPreview(lastMsg.content, 60)
          if (preview) session.lastMessage = preview
        }
        saveSessions(groupId, sessions)
      }
    })
    notifyGroupSpatialSourceChanged({ groupId, sessionId })
  })

  ipcMain.handle('group:deleteMessage', async (_e, groupId: string, sessionId: string, messageId: string) => {
    safeId(groupId)
    safeId(sessionId)
    safeId(messageId)
    await withSessionFileLock(groupId, sessionId, () => {
      const messages = readMessages(groupId, sessionId)
      const filtered = messages.filter(m => m.id !== messageId)
      writeMessages(groupId, sessionId, filtered)
    })

    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
    notifyGroupSpatialSourceChanged({ groupId, sessionId })
  })

  ipcMain.handle('group:editMessage', async (_e, groupId: string, sessionId: string, messageId: string, content: string) => {
    safeId(groupId)
    safeId(sessionId)
    safeId(messageId)
    await withSessionFileLock(groupId, sessionId, () => {
      const messages = readMessages(groupId, sessionId)
      const message = messages.find(m => m.id === messageId)
      if (message) {
        message.content = content
        writeMessages(groupId, sessionId, messages)
      }
    })
    notifyGroupSpatialSourceChanged({ groupId, sessionId })
  })

  ipcMain.handle('group:clearChat', async (_e, groupId: string, sessionId?: string) => {
    safeId(groupId)
    if (sessionId) {
      safeId(sessionId)
      // R1 修复：先取消息文件锁删除文件（锁序与 saveMessage 一致：消息锁 → sessions 锁）
      await withSessionFileLock(groupId, sessionId, () => {
        const file = getSessionFile(groupId, sessionId)
        if (existsSync(file)) {
          unlinkSync(file)
        }
      })
      return withSessionsLock(groupId, () => {
        const sessions = loadSessions(groupId)
        const session = sessions.find(s => s.id === sessionId)
        if (session) {
          session.updatedAt = Date.now()
          session.messageCount = 0
          session.memory = ''
          session.memoryCurrentState = ''
          session.memoryUpdatedAt = 0
          session.memoryFacts = []
          session.memoryFactHistory = []
          session.memoryFactParseFailureCount = 0
          session.memoryFactRetryAfterVersion = 0
          session.factsVectors = []
          session.memoryLastMessageId = null
          session.memoryVersion = 0
          session.factsVectorVersion = 0
          session.compressedSummary = null
          session.compressedRange = null
          saveSessions(groupId, sessions)
        }
      })
    } else {
      await prepareGroupSessionDeletion({ groupId })
      // 清空整个群聊（含所有会话）：先对现有文件排队加锁，再 rename 后删除
      const dir = getGroupDir(groupId)
      if (existsSync(dir)) {
        const files = readdirSync(dir).map((f) => join(dir, f))
        await Promise.all(files.map((f) => withFileLock(f, () => {})))
        const trashDir = join(DIRS.groups(), `.deleting-${groupId}-${Date.now()}`)
        // sync-bypass-ok: 目录级回收站改名（不改变业务数据语义；实体 tombstone 由 journalTrashedGroupData 记账）
        renameSync(dir, trashDir)
        journalTrashedGroupData(groupId, trashDir)
        rmSync(trashDir, { recursive: true, force: true })
      }
    }
  })

  // ---- 记忆管理 ----

  ipcMain.handle('group:updateMemory', async (_e, groupId: string, sessionId: string, memory: string) => {
    safeId(groupId)
    safeId(sessionId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.memory = memory
        session.memoryUpdatedAt = Date.now()
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
  })

  ipcMain.handle('group:toggleMemory', async (_e, groupId: string, sessionId: string, enabled: boolean) => {
    safeId(groupId)
    safeId(sessionId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.memoryEnabled = enabled
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
  })

  ipcMain.handle('group:setMemoryMode', async (_e, groupId: string, sessionId: string, mode: 'manual' | 'auto', interval?: number) => {
    safeId(groupId)
    safeId(sessionId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.memoryMode = mode
        if (interval !== undefined) session.autoMemoryInterval = interval
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
  })

  /** 通用会话字段更新（长记忆事实等） */
  ipcMain.handle('group:updateSession', (_e, groupId: string, sessionId: string, updates: Record<string, unknown>) =>
    groupData.updateSession(groupId, sessionId, updates))

  ipcMain.handle('group:updateSessionIfMemoryVersion', async (_e, groupId: string, sessionId: string, expectedVersion: number, updates: Record<string, unknown>, source?: FeatureSource) =>
    updateSessionIfMemoryVersion(groupId, sessionId, expectedVersion, updates, source))

  // ---- 导出 ----

  ipcMain.handle('group:exportChat', async (_e, groupId: string, sessionId: string, format: 'json' | 'md') => {
    safeId(groupId)
    safeId(sessionId)
    const messages = readMessages(groupId, sessionId)
    if (format === 'json') {
      return JSON.stringify(messages.map(message => ({
        ...projectExportMessage(message as unknown as Record<string, unknown>),
        characterId: message.characterId,
      })), null, 2)
    }
    // Markdown 导出（R5/N15 修复：内容统一转义，防 # 标题 / *斜体* / ![图片] 破坏格式）
    let md = ''
    for (const m of messages) {
      const speaker = m.characterId === '__user__' ? '用户' : m.characterId
      md += `**${speaker}** (${new Date(m.timestamp).toLocaleString()}):\n${escapeMarkdownContent(m.content)}\n\n`
    }
    return md
  })
}

// ============================================================================
// 数据层门面（阶段二：桥接层群聊复用，与 IPC handler 共用底层存储函数与锁）
// ============================================================================
export const groupData = {
  commitFeatureResult,
  forkSession: forkGroupSession,
  deleteSession: deleteGroupSession,
  withMessagesLock: <T>(groupId: string, sessionId: string, fn: () => T | Promise<T>): Promise<T> => { safeId(groupId); safeId(sessionId); return withSessionFileLock(groupId, sessionId, fn) },
  attachSpatialAiSession: async (groupId: string, sessionId: string,
    expected: { worldId: string | null; runtimeId: string | null; aiSessionId: string | null }, aiSessionId: string): Promise<void> => {
    safeId(groupId); safeId(sessionId); safeId(aiSessionId)
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId), session = sessions.find(item => item.id === sessionId && item.groupId === groupId)
      if (!session || (session.spatialWorldId ?? null) !== expected.worldId || (session.spatialRuntimeId ?? null) !== expected.runtimeId || (session.spatialAiSessionId ?? null) !== expected.aiSessionId) throw new Error('群聊画板助手关联范围已改变')
      session.spatialAiSessionId = aiSessionId
      saveSessions(groupId, sessions)
    })
  },
  /** 权威只读索引，不自动补建会话。 */
  readSessions: (groupId: string): GroupSession[] => { safeId(groupId); return loadSessions(groupId) },
  /** 仅更新空间绑定，恢复时保留群聊标题、身份和记忆的并发更新。 */
  updateSpatialBindingIfMatches: async (groupId: string, sessionId: string,
    before: { worldId: string | null; runtimeId: string | null }, after: { worldId: string | null; runtimeId: string | null }): Promise<void> => {
    safeId(groupId); safeId(sessionId)
    if (after.worldId) safeId(after.worldId)
    if (after.runtimeId) safeId(after.runtimeId)
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId), session = sessions.find(item => item.id === sessionId)
      if (!session || session.groupId !== groupId) throw new Error('群聊会话不存在')
      const current = { worldId: session.spatialWorldId ?? null, runtimeId: session.spatialRuntimeId ?? null }
      if (current.worldId === after.worldId && current.runtimeId === after.runtimeId) return
      if (current.worldId !== before.worldId || current.runtimeId !== before.runtimeId) throw new Error('群聊空间绑定已改变，停止事务恢复')
      session.spatialWorldId = after.worldId; session.spatialRuntimeId = after.runtimeId
      session.updatedAt = Date.now()
      saveSessions(groupId, sessions)
    })
  },
  /** 群聊列表 */
  listGroups: (): GroupChat[] => loadGroups(),

  /** 群聊会话列表（无会话时自动创建默认会话，与 group:listSessions 一致） */
  listSessions: async (groupId: string): Promise<GroupSession[]> => {
    safeId(groupId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      if (sessions.length === 0) {
        const now = Date.now()
        const defaultSession: GroupSession = {
          id: nanoid(),
          groupId,
          title: '默认会话',
          messageCount: 0,
          createdAt: now,
          updatedAt: now,
          ...getDefaultGroupMemoryConfig(),
          memory: '',
          memoryUpdatedAt: 0,
          personaId: getDefaultPersonaId(),
          narrativeMode: getDefaultGroupNarrativeMode(groupId),
        }
        sessions.push(defaultSession)
        saveSessions(groupId, sessions)
      }
      return sessions.map((s) => {
        const filePath = getSessionFile(groupId, s.id)
        return { ...s, messageCount: countLines(filePath) }
      })
    })
  },

  /** 读群聊消息（按时间升序） */
  readMessages: (groupId: string, sessionId: string): GroupMessage[] =>
    readMessages(groupId, sessionId),

  /** 追加一条群聊消息（用户发言落盘，与渲染层同一 JSONL 路径） */
  appendMessage: (groupId: string, sessionId: string, message: GroupMessage): void =>
    appendMessage(groupId, sessionId, withMessageIdentity(message)),

  /** 覆盖式写回（编辑/删除） */
  updateMessage: (groupId: string, sessionId: string, message: GroupMessage): void =>
    updateMessage(groupId, sessionId, withMessageIdentity(message)),

  /** 删除单条消息 */
  deleteMessage: async (groupId: string, sessionId: string, messageId: string): Promise<void> => {
    safeId(groupId)
    safeId(sessionId)
    safeId(messageId)
    await withSessionFileLock(groupId, sessionId, () => {
      const messages = readMessages(groupId, sessionId).filter((m) => m.id !== messageId)
      writeMessages(groupId, sessionId, messages)
    })
  },

  /** 新建群聊会话（与 IPC handler group:createSession 同一路径） */
  createSession: async (groupId: string): Promise<GroupSession> => {
    safeId(groupId)
    return withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const now = Date.now()
      const session: GroupSession = {
        id: nanoid(),
        groupId,
        title: `新对话 ${sessions.length + 1}`,
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
        ...getDefaultGroupMemoryConfig(),
        memory: '',
        memoryUpdatedAt: 0,
        personaId: getDefaultPersonaId(),
        narrativeMode: getDefaultGroupNarrativeMode(groupId),
      }
      sessions.push(session)
      saveSessions(groupId, sessions)
      return session
    })
  },

  /** 重命名群聊会话（与 IPC handler group:renameSession 同一路径） */
  renameSession: async (groupId: string, sessionId: string, title: string): Promise<void> => {
    safeId(groupId)
    safeId(sessionId)
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find((s) => s.id === sessionId)
      if (session) {
        session.title = title
        session.titleRevision = (session.titleRevision ?? 0) + 1
        session.updatedAt = Date.now()
        saveSessions(groupId, sessions)
      }
    })
  },

  /** 仅当磁盘中的 memoryVersion 仍等于 expectedVersion 时应用更新。 */
  updateSessionIfMemoryVersion,

  /** 通用群聊会话字段更新（桥接层与 IPC 共用白名单及叙事模式校验）。 */
  updateSession: async (groupId: string, sessionId: string, updates: Record<string, unknown>): Promise<void> => {
    safeId(groupId)
    safeId(sessionId)
    const clean = cleanGroupSessionUpdates(updates)
    await withSessionsLock(groupId, () => {
      const sessions = loadSessions(groupId)
      const session = sessions.find((item) => item.id === sessionId)
      if (!session) throw new Error('会话不存在')
      const spatialChanged = (clean.spatialBoardEnabled !== undefined && clean.spatialBoardEnabled !== (session.spatialBoardEnabled === true)) ||
        (clean.spatialNarrativeSyncPolicy !== undefined && clean.spatialNarrativeSyncPolicy !== (session.spatialNarrativeSyncPolicy ?? 'off')) ||
        (clean.spatialContextEnabled !== undefined && clean.spatialContextEnabled !== (session.spatialContextEnabled ?? true)) ||
        (Object.prototype.hasOwnProperty.call(clean,'personaId') && clean.personaId !== session.personaId) ||
        (clean.narrativeMode !== undefined && clean.narrativeMode !== (session.narrativeMode ?? 'immersive'))
      Object.assign(session, clean)
      if (spatialChanged) session.spatialNarrativeSyncEpoch = nanoid()
      session.updatedAt = Date.now()
      saveSessions(groupId, sessions)
    })
    if (Object.prototype.hasOwnProperty.call(clean, 'personaId') || Object.prototype.hasOwnProperty.call(clean, 'narrativeMode') || Object.prototype.hasOwnProperty.call(clean, 'spatialNarrativeSyncPolicy') || Object.prototype.hasOwnProperty.call(clean, 'spatialContextEnabled')) notifyGroupSpatialSourceChanged({ groupId, sessionId })
  },

  /** 保存/新增群聊（与 IPC handler group:save 同一路径） */
  saveGroup: async (group: GroupChat): Promise<void> => {
    safeId(group.id)
    validateGroupNarrativeMode(group)
    group.updatedAt = Date.now()
    await withIndexLock(() => {
      const groups = loadGroups()
      const idx = groups.findIndex((g) => g.id === group.id)
      if (idx >= 0) groups[idx] = group
      else groups.push(group)
      saveGroups(groups)
    })
    notifyGroupSpatialSourceChanged({ groupId: group.id })
  },
}

export type GroupData = typeof groupData
