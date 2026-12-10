import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { BranchTreeModal, GroupBranchTreeModal } from '../branch/BranchTreeModal'
import { useChatStore } from '../../../store/useChatStore'
import { useGroupChatStore } from '../../../store/useGroupChatStore'
import { useCharacterStore } from '../../../store/useCharacterStore'
import type { Character, GroupChat, GroupMessage, GroupSession, Message, SessionPreview } from '../../../../shared/types'

const CHAR: Character = {
  id: 'c1',
  name: '苏晚',
  avatar: '',
  description: '',
  personality: '',
  scenario: '',
  firstMessage: '',
  exampleDialog: '',
  tags: [],
  lorebookId: null,
  alternateGreetings: [],
  creator: '',
  createdAt: 1,
  updatedAt: 1,
}

const SESSIONS: SessionPreview[] = [
  {
    id: 's-root',
    characterId: 'c1',
    title: '雾港主线',
    createdAt: 1000,
    updatedAt: 2000,
    memoryEnabled: false,
    memoryMode: 'manual',
    autoMemoryInterval: 10,
    memory: '',
    memoryUpdatedAt: 0,
    messageCount: 3,
    lastMessage: '雨点敲打窗玻璃。',
    checkpoints: [
      { id: 'cp1', messageId: 'm2', messageIndex: 2, label: '告白前', excerpt: '她抬眼望向你', createdAt: 1500 },
    ],
  },
  {
    id: 's-branch-a',
    characterId: 'c1',
    title: '分支 A · 坦白线',
    parentSessionId: 's-root',
    rootSessionId: 's-root',
    branchFromMessageId: 'm2',
    branchFromOriginMessageId: 'm2',
    branchFromIndex: 2,
    branchFromPreview: '她抬眼望向你',
    branchNote: 'HE 线',
    branchColor: 'emerald',
    createdAt: 2100,
    updatedAt: 3000,
    memoryEnabled: false,
    memoryMode: 'manual',
    autoMemoryInterval: 10,
    memory: '',
    memoryUpdatedAt: 0,
    messageCount: 4,
    lastMessage: '她微笑着握住你的手。',
  },
  {
    id: 's-branch-b',
    characterId: 'c1',
    title: '分支 B · 隐瞒线',
    parentSessionId: 's-root',
    rootSessionId: 's-root',
    branchFromMessageId: 'm2',
    branchFromOriginMessageId: 'm2',
    branchFromIndex: 2,
    branchFromPreview: '她抬眼望向你',
    createdAt: 2200,
    updatedAt: 2800,
    memoryEnabled: false,
    memoryMode: 'manual',
    autoMemoryInterval: 10,
    memory: '',
    memoryUpdatedAt: 0,
    messageCount: 3,
    lastMessage: '她转身走入雨幕。',
  },
]

const MSGS_A: Message[] = [
  { id: 'a1', originMessageId: 'm1', sessionId: 's-branch-a', characterId: 'c1', role: 'assistant', content: '开场', images: [], isEditing: false, timestamp: 1 },
  { id: 'a2', originMessageId: 'm2', sessionId: 's-branch-a', characterId: 'c1', role: 'assistant', content: '她抬眼望向你', images: [], isEditing: false, timestamp: 2 },
  { id: 'a3', sessionId: 's-branch-a', characterId: 'c1', role: 'user', content: '我决定坦白一切。', images: [], isEditing: false, timestamp: 3 },
]

const MSGS_B: Message[] = [
  { id: 'b1', originMessageId: 'm1', sessionId: 's-branch-b', characterId: 'c1', role: 'assistant', content: '开场', images: [], isEditing: false, timestamp: 1 },
  { id: 'b2', originMessageId: 'm2', sessionId: 's-branch-b', characterId: 'c1', role: 'assistant', content: '她抬眼望向你', images: [], isEditing: false, timestamp: 2 },
  { id: 'b3', sessionId: 's-branch-b', characterId: 'c1', role: 'user', content: '我把信藏进了风衣。', images: [], isEditing: false, timestamp: 3 },
]

describe('BranchTreeModal（Git-Graph 垂直轨道分支视图与双支对比）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    useChatStore.setState({
      sessions: SESSIONS,
      currentSessionId: 's-branch-a',
      messages: MSGS_A,
    })
    vi.mocked(window.api.chat.listMessages).mockImplementation(async (_cid, sid) => {
      if (sid === 's-branch-a') return MSGS_A
      if (sid === 's-branch-b') return MSGS_B
      return MSGS_A.slice(0, 2)
    })
  })

  it('渲染真实 SVG 垂直轨道、所有分支与存档点，点击分支一键切换且点击存档点直跳楼层', async () => {
    const switchSpy = vi.fn().mockResolvedValue(undefined)
    const jumpSpy = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    useChatStore.setState({ switchSession: switchSpy, jumpToMessage: jumpSpy })

    const { container } = render(
      <BranchTreeModal
        open={true}
        onClose={onClose}
        character={CHAR}
        onCreateNewTimeline={vi.fn()}
      />,
    )

    expect(screen.getByText('苏晚 · 剧情分支树')).toBeTruthy()
    expect(screen.getByText(/1 条时间线 · 3 个对话分支 · 1 个存档点/)).toBeTruthy()
    expect(screen.getByText('雾港主线')).toBeTruthy()
    expect(screen.getByText('分支 A · 坦白线')).toBeTruthy()
    expect(screen.getByText('HE 线')).toBeTruthy()
    expect(screen.getByText('告白前')).toBeTruthy()

    // 确认真实 SVG 轨道节点与 45° 汇入折线已渲染
    const svgs = container.querySelectorAll('svg[aria-hidden="true"]')
    expect(svgs.length).toBeGreaterThanOrEqual(4)
    expect(container.querySelectorAll('svg path').length).toBeGreaterThanOrEqual(2)

    // 点击存档点行直接跳转到 s-root 的 m2 消息
    fireEvent.click(screen.getByText('告白前'))
    await waitFor(() => {
      expect(jumpSpy).toHaveBeenCalledWith(CHAR, 's-root', 'm2')
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('一步点击对比按钮自动与当前分支打开双支对照抽屉', async () => {
    render(
      <BranchTreeModal
        open={true}
        onClose={vi.fn()}
        character={CHAR}
        onCreateNewTimeline={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '对比分支 分支 B · 隐瞒线' }))

    await waitFor(() => {
      expect(screen.getByText('双支剧情对比')).toBeTruthy()
      expect(screen.getByText(/共同历史前 2 楼/)).toBeTruthy()
      expect(screen.getByText('我决定坦白一切。')).toBeTruthy()
      expect(screen.getByText('我把信藏进了风衣。')).toBeTruthy()
    })
  })

  it('K4 安全删除确认弹窗：删除有子分支的父节点时默认不级联，支持显式勾选级联', async () => {
    const deleteSpy = vi.fn().mockResolvedValue(undefined)
    useChatStore.setState({ deleteSession: deleteSpy })

    render(
      <BranchTreeModal
        open={true}
        onClose={vi.fn()}
        character={CHAR}
        onCreateNewTimeline={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '删除分支 雾港主线' }))
    expect(screen.getByText(/默认仅删除当前分支/)).toBeTruthy()

    // 勾选级联删除后按钮文案变化并传递 cascadeChildren: true
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /确认删除共 3 条分支/ }))

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('c1', 's-root', { cascadeChildren: true })
    })
  })

  it('多时间线默认仅展示当前树，且切换「全部」后持久化记住选择', () => {
    const otherRoot: SessionPreview = {
      id: 's-other-root',
      characterId: 'c1',
      title: '另一平行宇宙',
      createdAt: 500,
      updatedAt: 1200,
      memoryEnabled: false,
      memoryMode: 'manual',
      autoMemoryInterval: 10,
      memory: '',
      memoryUpdatedAt: 0,
      messageCount: 2,
      lastMessage: '完全不同的开局',
    }
    useChatStore.setState({
      sessions: [...SESSIONS, otherRoot],
      currentSessionId: 's-branch-a',
    })

    const { unmount } = render(
      <BranchTreeModal
        open={true}
        onClose={vi.fn()}
        character={CHAR}
        onCreateNewTimeline={vi.fn()}
      />,
    )

    // 默认「仅当前树」：不展示另一条独立时间线
    expect(screen.queryByText('另一平行宇宙')).toBeNull()

    // 切换到「全部」后可见并持久化到 localStorage
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    expect(screen.getByText('另一平行宇宙')).toBeTruthy()
    expect(window.localStorage.getItem('qingyu.branchTree.scope')).toBe('all')

    // 重新挂载仍记住「全部」
    unmount()
    render(
      <BranchTreeModal
        open={true}
        onClose={vi.fn()}
        character={CHAR}
        onCreateNewTimeline={vi.fn()}
      />,
    )
    expect(screen.getByText('另一平行宇宙')).toBeTruthy()
  })
})

describe('GroupBranchTreeModal（群聊垂直轨道分支树与双支对比）', () => {
  const GROUP: GroupChat = {
    id: 'g1',
    name: '雾港侦探团',
    memberIds: ['c1'],
    chatMode: 'free',
    autoMode: false,
    systemPrompt: '',
    maxRounds: 3,
    speakerInterval: 1000,
    presetId: null,
    lorebookIds: [],
    currentSpeakerIndex: 0,
    createdAt: 1,
    updatedAt: 1,
  }

  const GROUP_SESSIONS: GroupSession[] = [
    {
      id: 'gs-root',
      groupId: 'g1',
      title: '茶话会主线',
      messageCount: 3,
      createdAt: 1000,
      updatedAt: 2000,
      checkpoints: [
        { id: 'gcp1', messageId: 'gm2', messageIndex: 2, label: '线索汇总', excerpt: '铜钥匙出现', createdAt: 1500 },
      ],
    },
    {
      id: 'gs-b1',
      groupId: 'g1',
      title: '茶话会 · 分支 1',
      parentSessionId: 'gs-root',
      rootSessionId: 'gs-root',
      branchFromMessageId: 'gm2',
      branchFromOriginMessageId: 'gm2',
      branchFromIndex: 2,
      branchFromPreview: '铜钥匙出现',
      messageCount: 3,
      createdAt: 2100,
      updatedAt: 3000,
    },
  ]

  const G_MSGS_ROOT: GroupMessage[] = [
    { id: 'gm1', originMessageId: 'gm1', groupId: 'g1', characterId: 'c1', content: '大家坐下吧', images: [], timestamp: 1, round: 1 },
    { id: 'gm2', originMessageId: 'gm2', groupId: 'g1', characterId: '__user__', content: '我掏出铜钥匙', images: [], timestamp: 2, round: 1 },
    { id: 'gm3', groupId: 'g1', characterId: 'c1', content: '主线后续调查', images: [], timestamp: 3, round: 1 },
  ]

  const G_MSGS_B1: GroupMessage[] = [
    { id: 'gb1', originMessageId: 'gm1', groupId: 'g1', characterId: 'c1', content: '大家坐下吧', images: [], timestamp: 1, round: 1 },
    { id: 'gb2', originMessageId: 'gm2', groupId: 'g1', characterId: '__user__', content: '我掏出铜钥匙', images: [], timestamp: 2, round: 1 },
    { id: 'gb3', groupId: 'g1', characterId: 'c1', content: '支线秘密潜入', images: [], timestamp: 3, round: 1 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    useCharacterStore.setState({ characters: [CHAR] })
    useGroupChatStore.setState({
      currentGroup: GROUP,
      sessions: GROUP_SESSIONS,
      currentSessionId: 'gs-b1',
      messages: G_MSGS_B1,
    })
    vi.mocked(window.api.group.listMessages).mockImplementation(async (_gid, sid) => {
      if (sid === 'gs-b1') return G_MSGS_B1
      return G_MSGS_ROOT
    })
  })

  it('渲染群聊轨道、存档点跳楼与按成员名称展示的双支剧情对比', async () => {
    const jumpSpy = vi.fn().mockResolvedValue(undefined)
    useGroupChatStore.setState({ jumpToMessage: jumpSpy })

    render(
      <GroupBranchTreeModal
        open={true}
        onClose={vi.fn()}
        group={GROUP}
        onCreateNewTimeline={vi.fn()}
      />,
    )

    expect(screen.getByText('雾港侦探团 · 剧情分支树')).toBeTruthy()
    expect(screen.getByText('茶话会主线')).toBeTruthy()
    expect(screen.getByText('茶话会 · 分支 1')).toBeTruthy()
    expect(screen.getByText('线索汇总')).toBeTruthy()

    // 一步对比并解析群聊角色名（苏晚）
    fireEvent.click(screen.getByRole('button', { name: '对比分支 茶话会主线' }))
    await waitFor(() => {
      expect(screen.getByText('双支剧情对比')).toBeTruthy()
      expect(screen.getByText('主线后续调查')).toBeTruthy()
      expect(screen.getByText('支线秘密潜入')).toBeTruthy()
      expect(screen.getAllByText('苏晚').length).toBeGreaterThanOrEqual(2)
    })

    // 点击存档点跳转至 gs-root 的 gm2
    fireEvent.click(screen.getByText('线索汇总'))
    await waitFor(() => {
      expect(jumpSpy).toHaveBeenCalledWith('g1', 'gs-root', 'gm2')
    })
  })
})
