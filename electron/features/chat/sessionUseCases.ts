/**
 * 主进程聊天会话用例（阶段 3A-2：从 electron/ipc/chat.ts 的 handler 与数据门面原样迁出）。
 *
 * 职责：会话列表/创建/重命名/更新/删除/清空、长记忆字段维护与历史归档、
 * 空间绑定与画板助手会话关联。删除与会话生命周期通知仍通过现有 `chatLifecycle` 协作。
 *
 * 迁移约束（方案 §4 阶段 3）：先原样搬移、保持调用时序——锁范围、事务/journal、
 * 缓存失效时机与旧实现一致。参数边界（safeId、对象形状校验）由 IPC handler 与
 * `chatData` 门面负责，本层信任调用方；`withSessionsLock` 等内部仍保留原有校验。
 */
import { join } from 'node:path'
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { nanoid } from 'nanoid'
import { DIRS, withFileLock } from '../../services/storage'
import { notifyChatSpatialSourceChanged, prepareChatSessionDeletion } from '../../services/chatLifecycle'
import { createLogger } from '../../services/logger'
import { commitThroughDomain } from '../../domain/syncDomainService'
import { isBranchColor, sanitizeBranchPreview } from '../../../shared/chat-core/branchTree'
import type { BranchColor, ChatSession, MemoryFactRecord, Message, SessionCheckpoint, SessionPreview } from '../../../shared/types'
import {
  cleanSessionUpdates,
  computeMessageMetaCached,
  createDefaultSession,
  getChatDir,
  getDefaultMemoryConfig,
  getDefaultNarrativeMode,
  getDefaultPersonaId,
  getSessionFile,
  journalTrashedChatData,
  loadSessions,
  mergeSessionUpdates,
  messagesCacheInvalidate,
  messagesCacheSet,
  migrateOldData,
  readMessages,
  saveSessions,
  withSessionFileLock,
  withSessionsLock,
  writeMessages,
} from './chatRepository'

const log = createLogger('chat')

/**
 * 会话列表（含消息数与最后消息摘要；无会话时自动创建默认会话）。
 *
 * `sortByUpdatedAt`：IPC handler 路径按 updatedAt 倒序（渲染层列表语义）；
 * `chatData` 门面沿袭原有未排序行为（干净目录迁移不做行为改写，
 * 其消费者按 id 查找，仅 mainContextProvider 的 `sessions[0]` 回退依赖文件序）。
 */
export async function listSessions(
  characterId: string,
  opts?: { sortByUpdatedAt?: boolean },
): Promise<SessionPreview[]> {
  return withSessionsLock(characterId, () => {
    // 迁移旧数据（NEW-M3：在锁内执行，避免与并发会话写操作竞态）
    migrateOldData(characterId)
    const sessions = loadSessions(characterId)

    // 如果没有会话，自动创建一个默认会话
    if (sessions.length === 0) {
      const defaultSession = createDefaultSession(characterId)
      sessions.push(defaultSession)
      saveSessions(characterId, sessions)
    }

    // 优化：只读 messages 文件统计 count 和 lastMessage
    // P2 修复：mtime+size 缓存复用，文件未变时不再全量字节扫描
    const previews = sessions.map(s => {
      const meta = computeMessageMetaCached(characterId, s.id)
      return {
        ...s,
        messageCount: meta.count,
        lastMessage: meta.lastMessage,
      } as SessionPreview
    })
    return opts?.sortByUpdatedAt ? previews.sort((a, b) => b.updatedAt - a.updatedAt) : previews
  })
}

export async function createSession(
  characterId: string,
  title?: string,
  personaId?: string | null,
  lorebookIds?: string[],
): Promise<ChatSession> {
  return withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const now = Date.now()
    // 未指定 personaId 时继承默认身份
    const effectivePersonaId = personaId !== undefined ? personaId : getDefaultPersonaId()
    const session: ChatSession = {
      id: nanoid(),
      characterId,
      title: title || `新对话 ${sessions.length + 1}`,
      createdAt: now,
      updatedAt: now,
      ...getDefaultMemoryConfig(characterId),
      memory: '',
      memoryUpdatedAt: 0,
      personaId: effectivePersonaId,
      lorebookIds,
      narrativeMode: getDefaultNarrativeMode(characterId),
    }
    sessions.push(session)
    saveSessions(characterId, sessions)
    log.info('会话已创建', { characterId, sessionId: session.id, title: session.title })
    return session
  })
}

export interface ForkSessionOptions {
  /** 可选自定义新分支标题；缺省基于源标题自动编号 */
  title?: string
  /** 可选分支备注 */
  branchNote?: string
  /** 可选分支色标 */
  branchColor?: BranchColor
  /** K2 记忆继承策略：'auto'（默认，仅分叉点 >= memoryLastMessageId 时继承，防剧透未来记忆）| 'inherit' | 'clear' */
  memoryPolicy?: 'auto' | 'inherit' | 'clear'
}

export interface ForkSessionResult {
  session: ChatSession
  messages: Message[]
  /** K2：因分叉点早于长记忆覆盖进度而自动清空了新分支长记忆 */
  memoryClearedDueToRewind?: boolean
}

function buildAutoBranchTitle(sourceTitle: string, existingSessions: ReadonlyArray<ChatSession>): string {
  const base = sourceTitle.replace(/\s*·\s*分支(?:\s*\d+)?$/, '').trim() || '对话'
  const existingTitles = new Set(existingSessions.map((s) => s.title))
  const first = `${base} · 分支`
  if (!existingTitles.has(first)) return first
  let seq = 2
  while (existingTitles.has(`${base} · 分支 ${seq}`)) seq++
  return `${base} · 分支 ${seq}`
}

/**
 * 原子创建剧情分支：
 * - 在源消息文件锁 + sessions 锁内一次性截断拷贝 0..branchIdx 消息；
 * - 为每条复制消息分配干净新 ID，保留 `originMessageId` 并重映射 `replyToId`；
 * - 继承父会话人设/世界书/叙事模式/篇幅/方向与记忆配置，并按 K2 防剧透策略决定是否继承长记忆摘要；
 * - 记录完整血缘字段供可视化分支树与气泡分支胶囊使用。
 */
export async function forkSession(
  characterId: string,
  sourceSessionId: string,
  branchMessageId: string,
  opts?: ForkSessionOptions,
): Promise<ForkSessionResult> {
  return withSessionFileLock(characterId, sourceSessionId, () =>
    withSessionsLock(characterId, () => {
      const sessions = loadSessions(characterId)
      const sourceSession = sessions.find((s) => s.id === sourceSessionId)
      if (!sourceSession) throw new Error('源会话不存在')

      const sourceMessages = readMessages(characterId, sourceSessionId)
      const branchIdx = sourceMessages.findIndex((m) => m.id === branchMessageId)
      if (branchIdx < 0) throw new Error('分叉消息不存在')

      const now = Date.now()
      const newSessionId = nanoid()
      const slice = sourceMessages.slice(0, branchIdx + 1)

      // 1. 预分配新消息 ID 并建立 oldId -> newId 映射表，供 replyToId / checkpoints / memoryLastMessageId 重映射
      const idMap = new Map<string, string>()
      for (const m of slice) {
        idMap.set(m.id, nanoid())
      }

      const copiedMessages: Message[] = slice.map((m) => {
        const nextId = idMap.get(m.id)!
        const copy: Message = {
          ...m,
          id: nextId,
          sessionId: newSessionId,
          characterId,
          isEditing: false,
          originMessageId: m.originMessageId ?? m.id,
        }
        if (m.replyToId) {
          const mappedReply = idMap.get(m.replyToId)
          if (mappedReply) copy.replyToId = mappedReply
          else delete copy.replyToId
        }
        // 新分支避免携带原会话的衍生方向/空间检查点归属
        delete copy.dialogueDirections
        delete copy.dialogueDirectionsGeneratedAt
        delete copy.dialogueDirectionsSource
        delete copy.spatialGenerationId
        return copy
      })

      // 2. K2 长记忆防剧透继承判定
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
          // auto：仅当 memoryLastMessageId 存在且处于 0..branchIdx 范围内时安全继承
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

      // 3. 保留位于 0..branchIdx 内的存档点并重映射 messageId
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
        : buildAutoBranchTitle(sourceSession.title, sessions)
      const branchNote = opts?.branchNote?.trim() ? opts.branchNote.trim().slice(0, 120) : undefined
      const branchColor = isBranchColor(opts?.branchColor) ? opts?.branchColor : undefined

      const newSession: ChatSession = {
        id: newSessionId,
        characterId,
        title,
        createdAt: now,
        updatedAt: now,
        memoryEnabled: sourceSession.memoryEnabled,
        memoryMode: sourceSession.memoryMode,
        autoMemoryInterval: sourceSession.autoMemoryInterval,
        memory: inheritMemory ? sourceSession.memory : '',
        memoryCurrentState: inheritMemory ? sourceSession.memoryCurrentState : '',
        memoryUpdatedAt: inheritMemory ? sourceSession.memoryUpdatedAt : 0,
        ...(inheritMemory && sourceSession.memoryFacts ? { memoryFacts: sourceSession.memoryFacts } : {}),
        ...(inheritMemory && sourceSession.memoryLastMessageId && idMap.has(sourceSession.memoryLastMessageId)
          ? { memoryLastMessageId: idMap.get(sourceSession.memoryLastMessageId)! }
          : { memoryLastMessageId: null }),
        ...(inheritMemory && typeof sourceSession.memoryVersion === 'number'
          ? { memoryVersion: sourceSession.memoryVersion }
          : { memoryVersion: 0 }),
        personaId: sourceSession.personaId,
        ...(sourceSession.lorebookIds !== undefined ? { lorebookIds: [...sourceSession.lorebookIds] } : {}),
        ...(sourceSession.narrativeMode !== undefined ? { narrativeMode: sourceSession.narrativeMode } : {}),
        ...(sourceSession.responseLengthMode !== undefined ? { responseLengthMode: sourceSession.responseLengthMode } : {}),
        ...(sourceSession.dialogueDirectionsEnabled !== undefined
          ? { dialogueDirectionsEnabled: sourceSession.dialogueDirectionsEnabled }
          : {}),
        parentSessionId: sourceSession.id,
        rootSessionId: sourceSession.rootSessionId ?? sourceSession.id,
        branchFromMessageId: branchMsg.id,
        branchFromOriginMessageId: branchMsg.originMessageId ?? branchMsg.id,
        branchFromIndex: branchIdx + 1,
        branchFromPreview: sanitizeBranchPreview(branchMsg.content, 60),
        ...(branchNote ? { branchNote } : {}),
        ...(branchColor ? { branchColor } : {}),
        ...(inheritedCheckpoints.length > 0 ? { checkpoints: inheritedCheckpoints } : {}),
      }

      // 4. 原子提交新消息文件与 sessions.json（经 commitThroughDomain）
      writeMessages(characterId, newSessionId, copiedMessages)
      messagesCacheSet(characterId, newSessionId, copiedMessages)
      sessions.push(newSession)
      saveSessions(characterId, sessions)

      log.info('分支会话已创建', {
        characterId,
        sourceSessionId,
        newSessionId,
        branchFromIndex: branchIdx + 1,
        copiedCount: copiedMessages.length,
        memoryClearedDueToRewind,
      })

      return {
        session: newSession,
        messages: copiedMessages,
        ...(memoryClearedDueToRewind ? { memoryClearedDueToRewind: true } : {}),
      }
    }),
  )
}

async function deleteSingleSessionFile(characterId: string, sessionId: string): Promise<void> {
  await prepareChatSessionDeletion({ characterId, sessionId })
  // R1 修复：删除消息文件前先获取消息文件锁（与 saveMessage/deleteMessage 锁序一致：
  // 消息锁 → sessions 锁），避免与并发写入竞态导致"删除后文件被重建/读到半删状态"
  await withSessionFileLock(characterId, sessionId, () => {
    const filePath = getSessionFile(characterId, sessionId)
    if (existsSync(filePath)) {
      // 阶段 2 S2-04：删除会话文件前先为其中每条消息写 tombstone（同一事务内删文件）
      const messages = readMessages(characterId, sessionId, true)
      commitThroughDomain({
        domain: 'message',
        entityType: 'message',
        puts: [],
        deletes: messages.map((m) => ({ entityId: m.id, parentId: sessionId })),
        files: [{ path: filePath, content: null }],
      })
    }
    // P-6：失效该会话的读取缓存
    messagesCacheInvalidate(characterId, sessionId)
  })
}

/** 收集目标会话的全部后代 ID（防环 BFS） */
function collectDescendantSessionIds(sessions: ReadonlyArray<ChatSession>, rootId: string): string[] {
  const childrenByParent = new Map<string, string[]>()
  for (const s of sessions) {
    if (!s.parentSessionId) continue
    const list = childrenByParent.get(s.parentSessionId)
    if (list) list.push(s.id)
    else childrenByParent.set(s.parentSessionId, [s.id])
  }
  const visited = new Set<string>([rootId])
  const queue = [rootId]
  const descendants: string[] = []
  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const childId of childrenByParent.get(cur) ?? []) {
      if (visited.has(childId)) continue
      visited.add(childId)
      descendants.push(childId)
      queue.push(childId)
    }
  }
  return descendants
}

/**
 * 删除会话：
 * - K4 默认安全策略（cascadeChildren=false）：只删当前会话，将其直接子分支自动重挂到祖先
 *   （或当被删会话本身是根时，将每个直接子分支提升为独立根并更新其子树 rootSessionId），保留分叉点文字摘要；
 * - cascadeChildren=true：级联清理整棵子树（叶先删，逐个写 tombstone）。
 */
export async function deleteSession(
  characterId: string,
  sessionId: string,
  opts?: { cascadeChildren?: boolean },
): Promise<void> {
  if (opts?.cascadeChildren) {
    const snapshot = await withSessionsLock(characterId, () => loadSessions(characterId))
    const descendants = collectDescendantSessionIds(snapshot, sessionId)
    // 叶子优先清理消息文件与空间绑定
    const toDelete = [...descendants.reverse(), sessionId]
    for (const id of toDelete) {
      await deleteSingleSessionFile(characterId, id)
    }
    const deleteSet = new Set(toDelete)
    return withSessionsLock(characterId, () => {
      const remaining = loadSessions(characterId).filter((s) => !deleteSet.has(s.id))
      saveSessions(characterId, remaining)
      log.info('会话及子分支已级联删除', { characterId, sessionId, count: toDelete.length })
    })
  }

  await deleteSingleSessionFile(characterId, sessionId)
  // 从 sessions.json 中移除并重挂直接子分支，防止断树
  return withSessionsLock(characterId, () => {
    const all = loadSessions(characterId)
    const target = all.find((s) => s.id === sessionId)
    const newParentId = target?.parentSessionId ?? null
    const remaining = all.filter((s) => s.id !== sessionId)

    const promotedRoots: string[] = []
    for (const s of remaining) {
      if (s.parentSessionId === sessionId) {
        s.parentSessionId = newParentId
        if (!newParentId) {
          s.rootSessionId = s.id
          promotedRoots.push(s.id)
        }
      }
    }
    // 提升为新根的子分支，同步刷新其全部后代的 rootSessionId
    for (const promotedRootId of promotedRoots) {
      const subIds = collectDescendantSessionIds(remaining, promotedRootId)
      const subSet = new Set(subIds)
      for (const s of remaining) {
        if (subSet.has(s.id)) s.rootSessionId = promotedRootId
      }
    }

    saveSessions(characterId, remaining)
    log.info('会话已删除', { characterId, sessionId, reparentedTo: newParentId })
  })
}

export async function renameSession(characterId: string, sessionId: string, title: string): Promise<void> {
  // F2 修复：会话不存在时必须报错。此前 `if (session)` 无 else，外部调用方会拿到“成功”却什么都没发生。
  if (typeof title !== 'string') throw new Error('参数无效：title 必须为字符串')
  return withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find(s => s.id === sessionId)
    if (!session) throw new Error('会话不存在')
    session.title = title
    session.titleRevision = (session.titleRevision ?? 0) + 1
    session.updatedAt = Date.now()
    saveSessions(characterId, sessions)
  })
}

/** 更新会话字段（白名单过滤；与旧 chatData.updateSession 同一路径） */
export async function updateSession(
  characterId: string,
  sessionId: string,
  updates: Partial<ChatSession>,
): Promise<ChatSession> {
  const clean = cleanSessionUpdates(updates)
  const updated = await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const idx = sessions.findIndex((s) => s.id === sessionId)
    if (idx === -1) throw new Error('会话不存在')
    sessions[idx] = mergeSessionUpdates(sessions[idx]!, clean)
    saveSessions(characterId, sessions)
    return sessions[idx]
  })
  notifyChatSpatialSourceChanged({ characterId, sessionId })
  return updated
}

export async function updateMemory(characterId: string, sessionId: string, memory: string): Promise<void> {
  await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find((s) => s.id === sessionId)
    if (session) {
      session.memory = memory
      session.memoryUpdatedAt = Date.now()
      session.updatedAt = Date.now()
      saveSessions(characterId, sessions)
    }
  })
}

export async function toggleMemory(characterId: string, sessionId: string, enabled: boolean): Promise<void> {
  await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find((s) => s.id === sessionId)
    if (session) {
      session.memoryEnabled = enabled
      session.updatedAt = Date.now()
      saveSessions(characterId, sessions)
    }
  })
}

export async function setMemoryMode(
  characterId: string,
  sessionId: string,
  mode: 'manual' | 'auto',
  interval?: number,
): Promise<void> {
  await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find((s) => s.id === sessionId)
    if (session) {
      session.memoryMode = mode
      if (interval !== undefined) session.autoMemoryInterval = interval
      session.updatedAt = Date.now()
      saveSessions(characterId, sessions)
    }
  })
}

export async function getMemoryHistory(
  characterId: string,
  sessionId: string,
  opts?: { limit?: number; offset?: number; status?: string },
): Promise<{ history: MemoryFactRecord[]; total: number }> {
  const limit = Math.min(Math.max(Number(opts?.limit) || 50, 1), 200)
  const offset = Math.max(Number(opts?.offset) || 0, 0)
  const status = typeof opts?.status === 'string' ? opts?.status : 'all'
  return withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find((s) => s.id === sessionId)
    if (!session) throw new Error('会话不存在')
    let history = session.memoryFactHistory ?? []
    if (status !== 'all') {
      history = history.filter((h) => h.status === status)
    }
    const total = history.length
    const sliced = history.slice(offset, offset + limit)
    return { history: sliced, total }
  })
}

/**
 * 清空对话（IPC handler 路径）：删除消息文件 + 同步重置 session 元数据
 * 修复 #48: 删除消息文件后，session 仍存在但 messageCount 应为 0。
 * 未指定 sessionId 时清空整个角色的全部对话。
 */
export async function clearChat(characterId: string, sessionId?: string): Promise<void> {
  if (sessionId) {
    // R1 修复：清空指定 session 前先获取消息文件锁（锁序与 saveMessage 一致），
    // 避免与并发写入竞态导致文件被重建或读到半删状态
    await withSessionFileLock(characterId, sessionId, () => {
      const filePath = getSessionFile(characterId, sessionId)
      if (existsSync(filePath)) {
        // 阶段 2 S2-04：清空对话同样要为消息写 tombstone
        const messages = readMessages(characterId, sessionId, true)
        commitThroughDomain({
          domain: 'message',
          entityType: 'message',
          puts: [],
          deletes: messages.map((m) => ({ entityId: m.id, parentId: sessionId })),
          files: [{ path: filePath, content: null }],
        })
      }
      // P-6：失效该会话的读取缓存
      messagesCacheInvalidate(characterId, sessionId)
    })
    // 重置 session 元数据
    return withSessionsLock(characterId, () => {
      const sessions = loadSessions(characterId)
      const session = sessions.find(s => s.id === sessionId)
      if (session) {
        session.updatedAt = Date.now()
        // 重置长记忆（清空对话时一并清除历史摘要）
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
        saveSessions(characterId, sessions)
      }
    })
  }
  // 清空整个角色的所有对话
  const dir = getChatDir(characterId)
  if (!existsSync(dir)) return
  // NEW-2 修复：先对目录下现有文件排队加锁（与 saveMessage/deleteMessage 等写操作互斥），
  // 再 rename 到临时目录后删除——rename 后新写入会重建目录，不会写入即将删除的目录
  const files = readdirSync(dir).map((f) => join(dir, f))
  await Promise.all(files.map((f) => withFileLock(f, () => {})))
  const trashDir = join(DIRS.chats(), `.deleting-${characterId}-${Date.now()}`)
  // sync-bypass-ok: 目录级回收站改名（不改变业务数据语义；实体 tombstone 由 journalTrashedChatData 记账）
  renameSync(dir, trashDir)
  // 阶段 2 S2-04：为回收站中的会话与消息写 tombstone，并删除对应文件
  journalTrashedChatData(characterId, trashDir)
  rmSync(trashDir, { recursive: true, force: true })
  // P-6：失效该角色的全部读取缓存
  messagesCacheInvalidate(characterId)
}

/** 空间事务恢复只修改绑定，保留其他会话更新。 */
export async function updateSpatialBindingIfMatches(
  characterId: string, sessionId: string,
  before: { worldId: string | null; runtimeId: string | null },
  after: { worldId: string | null; runtimeId: string | null },
): Promise<void> {
  await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find((item) => item.id === sessionId)
    if (!session) throw new Error('会话不存在')
    const worldId = session.spatialWorldId ?? null
    const runtimeId = session.spatialRuntimeId ?? null
    if (worldId === after.worldId && runtimeId === after.runtimeId) return
    if (worldId !== before.worldId || runtimeId !== before.runtimeId) throw new Error('空间绑定已改变，停止事务恢复')
    session.spatialWorldId = after.worldId
    session.spatialRuntimeId = after.runtimeId
    session.updatedAt = Date.now()
    saveSessions(characterId, sessions)
  })
}

/** 仅当磁盘中的 memoryVersion 仍等于 expectedVersion 时应用更新。 */
export async function attachSpatialAiSession(
  characterId: string, sessionId: string,
  expected: { worldId: string | null; runtimeId: string | null; aiSessionId: string | null }, aiSessionId: string,
): Promise<void> {
  await withSessionsLock(characterId, () => {
    const sessions = loadSessions(characterId)
    const session = sessions.find(item => item.id === sessionId)
    if (!session || (session.spatialWorldId ?? null) !== expected.worldId ||
      (session.spatialRuntimeId ?? null) !== expected.runtimeId || (session.spatialAiSessionId ?? null) !== expected.aiSessionId) {
      throw new Error('画板助手关联范围已改变')
    }
    session.spatialAiSessionId = aiSessionId
    saveSessions(characterId, sessions)
  })
}