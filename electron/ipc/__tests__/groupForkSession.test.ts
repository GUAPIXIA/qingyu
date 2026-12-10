import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdirSync, rmSync } from 'node:fs'

const TEST_ROOT = '/tmp/qingyu-group-fork-session-test'

vi.mock('electron', () => ({
  app: { getPath: () => TEST_ROOT },
}))

import { groupData } from '../group'
import type { GroupMessage } from '../../../shared/types'

function makeGroupMsg(
  id: string,
  characterId: string,
  content: string,
  timestamp: number,
  extra: Partial<GroupMessage> = {},
): GroupMessage {
  return {
    id,
    groupId: 'grp-branch',
    characterId,
    content,
    images: [],
    timestamp,
    round: 1,
    ...extra,
  }
}

beforeEach(() => {
  rmSync(TEST_ROOT, { recursive: true, force: true })
  mkdirSync(`${TEST_ROOT}/data/groups`, { recursive: true })
})

afterEach(() => {
  rmSync(TEST_ROOT, { recursive: true, force: true })
})

describe('groupData.forkSession & deleteSession（群聊原子分支与 K2/K4 策略）', () => {
  it('原子分叉复制截止分叉点消息、分配独立 ID、重映射 replyToId 与 checkpoints 并继承群会话配置', async () => {
    const root = await groupData.createSession('grp-branch')
    await groupData.updateSession('grp-branch', root.id, {
      title: '雾港茶话会',
      personaId: 'persona-1',
      narrativeMode: 'omniscient',
      dialogueDirectionsEnabled: true,
      checkpoints: [
        { id: 'cp-1', messageId: 'gm1', messageIndex: 1, label: '聚会开场', excerpt: '开场', createdAt: 1 },
        { id: 'cp-3', messageId: 'gm3', messageIndex: 3, label: '后文点', excerpt: '后文', createdAt: 2 },
      ],
    })

    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm1', 'char-a', '大家到齐了吗？', 1000))
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm2', '__user__', '我刚推门进来。', 2000, { replyToId: 'gm1' }))
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm3', 'char-b', '后面的剧情。', 3000))

    const forked = await groupData.forkSession('grp-branch', root.id, 'gm2', {
      branchNote: '隐藏身份线',
      branchColor: 'ocean',
    })

    expect(forked.messages).toHaveLength(2)
    expect(forked.messages[0].id).not.toBe('gm1')
    expect(forked.messages[0].originMessageId).toBe('gm1')
    expect(forked.messages[1].originMessageId).toBe('gm2')
    expect(forked.messages[1].replyToId).toBe(forked.messages[0].id)

    expect(forked.session).toMatchObject({
      groupId: 'grp-branch',
      parentSessionId: root.id,
      rootSessionId: root.id,
      branchFromMessageId: 'gm2',
      branchFromOriginMessageId: 'gm2',
      branchFromIndex: 2,
      branchNote: '隐藏身份线',
      branchColor: 'ocean',
      personaId: 'persona-1',
      narrativeMode: 'omniscient',
      dialogueDirectionsEnabled: true,
      messageCount: 2,
    })
    // 仅保留 0..branchIdx 区间内的存档点，且 messageId 已重映射
    expect(forked.session.checkpoints).toHaveLength(1)
    expect(forked.session.checkpoints![0].label).toBe('聚会开场')
    expect(forked.session.checkpoints![0].messageId).toBe(forked.messages[0].id)
  })

  it('K2 防剧透智能继承：回溯到长记忆覆盖点之前自动清空新分支长记忆，之后则安全继承', async () => {
    const root = await groupData.createSession('grp-branch')
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm1', 'char-a', '开场', 1000))
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm2', '__user__', '中段', 2000))
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm3', 'char-b', '结局揭晓真凶', 3000))

    await groupData.updateSession('grp-branch', root.id, {
      memoryEnabled: true,
      memory: '真凶已在第 3 楼暴露',
      memoryLastMessageId: 'gm3',
    })

    // 回溯到第 2 楼：早于 gm3，清空防剧透
    const rewound = await groupData.forkSession('grp-branch', root.id, 'gm2')
    expect(rewound.memoryClearedDueToRewind).toBe(true)
    expect(rewound.session.memory).toBe('')
    expect(rewound.session.memoryLastMessageId).toBeNull()

    // 从第 3 楼分叉：覆盖 gm3，安全继承并重映射 memoryLastMessageId
    const forward = await groupData.forkSession('grp-branch', root.id, 'gm3')
    expect(forward.memoryClearedDueToRewind).toBeUndefined()
    expect(forward.session.memory).toBe('真凶已在第 3 楼暴露')
    expect(forward.session.memoryLastMessageId).toBe(forward.messages[2].id)
  })

  it('K4 删除策略：默认安全重挂子分支，cascadeChildren=true 时级联删除子树', async () => {
    const root = await groupData.createSession('grp-branch')
    groupData.appendMessage('grp-branch', root.id, makeGroupMsg('gm1', 'char-a', '开场', 1000))

    const child = await groupData.forkSession('grp-branch', root.id, 'gm1', { title: '支线 1' })
    const grandChild = await groupData.forkSession('grp-branch', child.session.id, child.messages[0].id, {
      title: '孙支线 1-1',
    })

    // 默认安全删除 child：grandChild 重挂回 root
    await groupData.deleteSession('grp-branch', child.session.id)
    const afterSafeDelete = await groupData.listSessions('grp-branch')
    expect(afterSafeDelete.map((s) => s.id)).toEqual([root.id, grandChild.session.id])
    expect(afterSafeDelete.find((s) => s.id === grandChild.session.id)?.parentSessionId).toBe(root.id)

    // 级联删除 root：连同 grandChild 一并删除
    await groupData.deleteSession('grp-branch', root.id, { cascadeChildren: true })
    const remaining = groupData.readSessions('grp-branch')
    expect(remaining).toHaveLength(0)
  })
})
