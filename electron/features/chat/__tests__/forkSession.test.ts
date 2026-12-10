import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdirSync, rmSync } from 'node:fs'

const TEST_ROOT = '/tmp/qingyu-fork-session-test'

vi.mock('electron', () => ({
  app: { getPath: () => TEST_ROOT },
}))

import { chatData } from '../chatData'
import { deleteSession, forkSession } from '../sessionUseCases'
import { messagesCacheInvalidate } from '../chatRepository'
import type { Message } from '../../../../shared/types'

function makeMsg(sessionId: string, id: string, role: 'user' | 'assistant', content: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    sessionId,
    characterId: 'char-branch',
    role,
    content,
    images: [],
    isEditing: false,
    timestamp: Date.now(),
    ...extra,
  }
}

beforeEach(() => {
  rmSync(TEST_ROOT, { recursive: true, force: true })
  mkdirSync(`${TEST_ROOT}/data/chats`, { recursive: true })
  messagesCacheInvalidate('char-branch')
})

afterEach(() => {
  messagesCacheInvalidate('char-branch')
  rmSync(TEST_ROOT, { recursive: true, force: true })
})

describe('forkSession & deleteSession（原子分支与 K2/K4 策略）', () => {
  it('原子分叉复制截止分叉点消息、分配独立 ID、重映射 replyToId 与 checkpoints 并继承配置', async () => {
    const root = await chatData.createSession('char-branch', '雾港主线', 'persona-1', ['lb-1'])
    await chatData.updateSession('char-branch', root.id, {
      narrativeMode: 'omniscient',
      dialogueDirectionsEnabled: true,
      checkpoints: [
        { id: 'cp-1', messageId: 'm1', messageIndex: 1, label: '开局点', excerpt: '开场', createdAt: 1 },
        { id: 'cp-3', messageId: 'm3', messageIndex: 3, label: '后文点', excerpt: '后文', createdAt: 2 },
      ],
    })

    chatData.saveMessage('char-branch', makeMsg(root.id, 'm1', 'assistant', '雨夜开场。'))
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm2', 'user', '我敲开了门。', { replyToId: 'm1' }))
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm3', 'assistant', '后面的剧情。'))

    const forked = await forkSession('char-branch', root.id, 'm2', {
      branchNote: '温和路线',
      branchColor: 'emerald',
    })

    expect(forked.messages).toHaveLength(2)
    // 不再出现 _b 拼接，全部为新 ID 且保留 originMessageId
    expect(forked.messages[0].id).not.toBe('m1')
    expect(forked.messages[0].id.endsWith('_b')).toBe(false)
    expect(forked.messages[0].originMessageId).toBe('m1')
    expect(forked.messages[1].originMessageId).toBe('m2')
    // replyToId 重映射到新分支里的第一条消息 ID
    expect(forked.messages[1].replyToId).toBe(forked.messages[0].id)

    expect(forked.session).toMatchObject({
      parentSessionId: root.id,
      rootSessionId: root.id,
      branchFromMessageId: 'm2',
      branchFromOriginMessageId: 'm2',
      branchFromIndex: 2,
      branchFromPreview: '我敲开了门。',
      branchNote: '温和路线',
      branchColor: 'emerald',
      personaId: 'persona-1',
      lorebookIds: ['lb-1'],
      narrativeMode: 'omniscient',
      dialogueDirectionsEnabled: true,
    })

    // 只保留 0..branchIdx 区间内的存档点并重映射 messageId，m3 之后的存档点不带入
    expect(forked.session.checkpoints).toHaveLength(1)
    expect(forked.session.checkpoints![0].label).toBe('开局点')
    expect(forked.session.checkpoints![0].messageId).toBe(forked.messages[0].id)
  })

  it('K2 防剧透智能长记忆：早于 memoryLastMessageId 分叉清空记忆，晚于等于则安全继承', async () => {
    const root = await chatData.createSession('char-branch', '长记忆主线')
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm1', 'assistant', '第1楼'))
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm2', 'user', '第2楼'))
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm3', 'assistant', '第3楼秘密揭晓'))

    await chatData.updateSession('char-branch', root.id, {
      memoryEnabled: true,
      memory: '秘密已在第3楼揭晓。',
      memoryLastMessageId: 'm3',
    })

    // 从第 1 楼回溯分叉（早于 m3）→ 自动清空长记忆避免剧透
    const rewind = await forkSession('char-branch', root.id, 'm1')
    expect(rewind.memoryClearedDueToRewind).toBe(true)
    expect(rewind.session.memory).toBe('')
    expect(rewind.session.memoryLastMessageId).toBeNull()

    // 从第 3 楼分叉（>= m3）→ 安全继承长记忆并重映射 memoryLastMessageId
    const safe = await forkSession('char-branch', root.id, 'm3')
    expect(safe.memoryClearedDueToRewind).toBeUndefined()
    expect(safe.session.memory).toBe('秘密已在第3楼揭晓。')
    expect(safe.session.memoryLastMessageId).toBe(safe.messages[2].id)
  })

  it('K4 安全删除：默认仅删当前分支并自动重挂子分支；cascadeChildren=true 级联清理子树', async () => {
    const root = await chatData.createSession('char-branch', '根线')
    chatData.saveMessage('char-branch', makeMsg(root.id, 'm1', 'assistant', '开场'))

    const mid = await forkSession('char-branch', root.id, 'm1', { title: '中间支' })
    const leaf = await forkSession('char-branch', mid.session.id, mid.messages[0].id, { title: '孙分支' })

    // 默认删除中间支 → 孙分支自动重挂到 root，不丢失
    await deleteSession('char-branch', mid.session.id)
    const afterMidDelete = await chatData.listSessions('char-branch')
    expect(afterMidDelete.map((s) => s.id).sort()).toEqual([root.id, leaf.session.id].sort())
    const reparentedLeaf = afterMidDelete.find((s) => s.id === leaf.session.id)!
    expect(reparentedLeaf.parentSessionId).toBe(root.id)
    expect(reparentedLeaf.branchFromPreview).toBe('开场')

    // 显式级联删除 root → root 与其子孙全部清理
    await deleteSession('char-branch', root.id, { cascadeChildren: true })
    const afterCascade = await chatData.listSessions('char-branch')
    // listSessions 无会话时会自动建一个新默认会话，因此不包含 root 与 leaf
    expect(afterCascade.some((s) => s.id === root.id || s.id === leaf.session.id)).toBe(false)
  })
})
