/**
 * LorebookPage 单元测试
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDefaultSettings } from '../../../shared/defaults'
import { useSettingsStore } from '../../store/useSettingsStore'

vi.mock('react-router-dom', () => ({
  useNavigate: vi.fn(() => vi.fn()),
}))

vi.mock('../../lib/logger', () => ({
  logError: vi.fn(),
}))

vi.mock('../../lib/utils', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}))

vi.mock('../../lib/safeOps', () => ({
  safeSave: vi.fn(async (fn: () => Promise<void>) => await fn()),
}))

Object.defineProperty(window, 'api', {
  value: {
    lorebook: {
      list: vi.fn(async () => []),
      save: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      importJson: vi.fn(async () => null),
      importJsonDetailed: vi.fn(async () => null),
      exportJson: vi.fn(async () => ({ ok: true })),
    },
    embedding: {
      indexStatus: vi.fn(async () => ({})),
      indexLorebook: vi.fn(async () => ({ ok: true })),
      cancelIndex: vi.fn(async () => ({ ok: true })),
      onIndexProgress: vi.fn(() => () => {}),
    },
  },
})

import { LorebookPage } from '../LorebookPage'

describe('LorebookPage', () => {
  beforeEach(() => {
    // 展开集合等界面选项已持久化到 localStorage，用例间需隔离
    localStorage.clear()
    vi.clearAllMocks()
    useSettingsStore.setState({ settings: getDefaultSettings() })
  })

  it('渲染页面标题', async () => {
    render(<LorebookPage />)
    await waitFor(() => expect(window.api.lorebook.list).toHaveBeenCalled())
    expect(screen.getByText('世界书')).toBeInTheDocument()
  })

  it('显示导入和新建按钮', async () => {
    render(<LorebookPage />)
    await waitFor(() => expect(window.api.lorebook.list).toHaveBeenCalled())
    const importButton = screen.getByRole('button', { name: /^导入$/ })
    const newButton = screen.getByRole('button', { name: /^新建$/ })
    expect(importButton).toHaveClass('btn-primary')
    expect(newButton).toHaveClass('btn-secondary')
    expect(importButton.compareDocumentPosition(newButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('圆圈感叹号可切换导入与映射向导说明', async () => {
    render(<LorebookPage />)
    await waitFor(() => expect(window.api.lorebook.list).toHaveBeenCalled())
    const importGroup = screen.getByRole('group', { name: '导入、映射向导与说明' })
    expect(within(importGroup).getByRole('button', { name: '导入' })).toBeInTheDocument()
    expect(within(importGroup).getByRole('button', { name: '映射向导' })).toBeInTheDocument()
    const helpButton = within(importGroup).getByRole('button', { name: '查看导入方式说明' })

    expect(helpButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/自动识别轻语、SillyTavern/)).not.toBeInTheDocument()

    fireEvent.click(helpButton)
    expect(helpButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/自动识别轻语、SillyTavern/)).toBeInTheDocument()
    expect(screen.getByText(/用于无法自动识别的自定义 JSON/)).toBeInTheDocument()

    fireEvent.click(helpButton)
    expect(helpButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/自动识别轻语、SillyTavern/)).not.toBeInTheDocument()
  })

  it('书级扫描深度允许配置为 0', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'depth-zero',
      name: '零深度世界书',
      description: '',
      enabled: true,
      scanDepth: 0,
      entries: [],
    }])
    render(<LorebookPage />)
    const input = await screen.findByDisplayValue('0')
    expect(input).toHaveAttribute('min', '0')
  })

  it('点击编辑条目时使用角色卡风格的模态窗口', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'book-with-entry',
      name: '王国设定',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [{
        id: 'entry-1',
        keywords: ['王城'],
        content: '王城位于大陆中央。',
        position: 'before_char',
        order: 100,
        probability: 100,
        enabled: true,
        matchMode: 'both',
      }],
    }])

    render(<LorebookPage />)
    await screen.findByText('王城位于大陆中央。')

    fireEvent.click(screen.getByTitle('编辑'))

    const dialog = screen.getByRole('dialog', { name: '编辑世界书条目' })
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveClass('max-w-5xl')
    expect(screen.getByRole('button', { name: '保存条目' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存条目' }))
    expect(screen.queryByRole('dialog', { name: '编辑世界书条目' })).not.toBeInTheDocument()
    await waitFor(() => expect(window.api.lorebook.save).toHaveBeenCalled())
  })

  it('零配置收敛：手动索引/批量语义入口退场，AI 辅助折叠，未索引书自动建立索引', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'auto-book',
      name: '自动索引世界书',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [
        { id: 'eligible', keywords: ['王城'], content: '王城设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'both' },
      ],
    }])
    vi.mocked(window.api.embedding.indexStatus).mockResolvedValue({
      'auto-book': { indexed: 0, model: '', updatedAt: 0, stale: 0 },
    })
    vi.mocked(window.api.embedding.indexLorebook).mockResolvedValue({ ok: true })

    render(<LorebookPage />)
    await screen.findByText('王城设定')
    expect(screen.queryByRole('button', { name: '生成语义索引' })).toBeNull()
    expect(screen.queryByRole('button', { name: /批量启用语义/ })).toBeNull()
    expect(screen.queryByRole('group', { name: '语义索引操作' })).toBeNull()
    expect(screen.getByText('AI 辅助')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成中文触发词' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'AI 扩词' })).toBeInTheDocument()
    // 显示回归：浮层必须自撑宽度（w-max）且菜单项不换行，避免被 summary 宽度挤成竖排字
    const menu = screen.getByText('AI 辅助').closest('details')!.querySelector('div.absolute')!
    expect(menu.className).toContain('w-max')
    expect(screen.getByRole('button', { name: '生成中文触发词' }).className).toContain('whitespace-nowrap')
    expect(screen.getByRole('button', { name: 'AI 扩词' }).className).toContain('whitespace-nowrap')
    await waitFor(() => expect(window.api.embedding.indexLorebook).toHaveBeenCalledWith(
      'auto-book',
      expect.objectContaining({ model: 'nomic-embed-text' }),
    ))
  })

  it('UEX-P1-22：新建保存失败时移除乐观新建的世界书并给出错误提示', async () => {
    vi.mocked(window.api.lorebook.save).mockRejectedValueOnce(new Error('磁盘写入失败'))
    render(<LorebookPage />)
    await waitFor(() => expect(window.api.lorebook.list).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /^新建$/ }))

    expect(await screen.findByRole('dialog', { name: '世界书保存失败' })).toBeInTheDocument()
    expect(screen.getByText('磁盘写入失败')).toBeInTheDocument()
    // 乐观新建项已从列表移除，回到空态
    expect(screen.getByText('还没有世界书')).toBeInTheDocument()
  })

  it('导入后展示 adapter 格式、置信度和兼容性摘要', async () => {
    vi.mocked(window.api.lorebook.importJsonDetailed).mockResolvedValueOnce({
      lorebook: {
        id: 'imported', name: '导入书', description: '', enabled: true, scanDepth: 4, entries: [],
      },
      detection: {
        adapterId: 'sillytavern.world-info', formatLabel: 'SillyTavern World Info',
        formatVersion: '2026-07', confidence: 97,
        reasons: ['entries 使用 ST 常见的 uid 键控对象'], conflicts: [],
      },
      report: {
        adapterId: 'sillytavern.world-info', formatLabel: 'SillyTavern World Info',
        formatVersion: '2026-07', status: 'preserved', issues: [],
        summary: { mapped: 0, preserved: 1, approximated: 0, dropped: 0, rejected: 0, warnings: 0, errors: 0 },
      },
    })
    render(<LorebookPage />)
    await waitFor(() => expect(window.api.lorebook.list).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /^导入$/ }))

    expect(await screen.findByRole('dialog', { name: '世界书导入报告' })).toBeInTheDocument()
    expect(screen.getByText(/SillyTavern World Info/)).toBeInTheDocument()
    expect(screen.getByText(/置信度 97%/)).toBeInTheDocument()
    expect(screen.getByText('已保留扩展字段')).toBeInTheDocument()
  })

  it('零配置收敛：纯关键词书不触发索引也不报错，被动提示仅关键词匹配', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'kw-book',
      name: '纯关键词世界书',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [
        { id: 'kw', keywords: ['王城'], content: '王城设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'keyword' },
      ],
    }])
    vi.mocked(window.api.embedding.indexStatus).mockResolvedValue({
      'kw-book': { indexed: 0, model: '', updatedAt: 0, stale: 0 },
    })

    render(<LorebookPage />)
    await screen.findByText('王城设定')
    expect(await screen.findByText('当前条目仅关键词匹配，智能匹配不参与')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(window.api.embedding.indexLorebook).not.toHaveBeenCalled()
    expect(screen.queryByText(/没有可索引的条目/)).toBeNull()
  })

  it('零配置收敛：v1 索引静默自动升级，状态行被动展示已索引数', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'upgrade-book',
      name: '升级世界书',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [
        { id: 'e1', keywords: ['王城'], content: '王城设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'both' },
      ],
    }])
    vi.mocked(window.api.embedding.indexStatus).mockResolvedValue({
      'upgrade-book': { indexed: 1, model: 'bge-small-zh@1.0.0', updatedAt: 1, stale: 2, upgradeRequired: true },
    })
    vi.mocked(window.api.embedding.indexLorebook).mockResolvedValue({ ok: true })

    render(<LorebookPage />)
    await screen.findByText('王城设定')
    expect(screen.queryByText(/索引格式需升级/)).toBeNull()
    expect(screen.queryByText(/条已过期/)).toBeNull()
    expect(screen.queryByText(/未索引/)).toBeNull()
    await waitFor(() => expect(window.api.embedding.indexLorebook).toHaveBeenCalledWith('upgrade-book', expect.any(Object)))
    expect(await screen.findByText(/智能匹配已就绪 · 已索引 1 条/)).toBeInTheDocument()
  })

  it('零配置收敛：索引期间仅「更新中」微状态，进度条与取消入口下沉高级', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'micro-book',
      name: '微状态世界书',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [
        { id: 'e1', keywords: ['王城'], content: '王城设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'both' },
      ],
    }])
    vi.mocked(window.api.embedding.indexStatus).mockResolvedValue({
      'micro-book': { indexed: 0, model: '', updatedAt: 0, stale: 0 },
    })
    let resolveIndex!: (result: { ok: boolean }) => void
    vi.mocked(window.api.embedding.indexLorebook).mockImplementationOnce(() => new Promise((resolve) => { resolveIndex = resolve }))

    render(<LorebookPage />)
    await screen.findByText('王城设定')
    await waitFor(() => expect(window.api.embedding.indexLorebook).toHaveBeenCalledTimes(1))
    expect(screen.getByText('更新中…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '取消索引' })).toBeNull()
    expect(screen.queryByRole('status', { name: '语义索引进度' })).toBeNull()
    await act(async () => { resolveIndex({ ok: true }) })
    await waitFor(() => expect(screen.queryByText('更新中…')).toBeNull())
  })

  it('零配置收敛：自动索引防重入，同一书+模型仅触发一次', async () => {
    vi.mocked(window.api.lorebook.list).mockResolvedValueOnce([{
      id: 'guard-book',
      name: '防重入世界书',
      description: '',
      enabled: true,
      scanDepth: 4,
      entries: [
        { id: 'e1', keywords: ['王城'], content: '王城设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'both' },
        { id: 'e2', keywords: ['森林'], content: '森林设定', position: 'before_char', order: 100, probability: 100, enabled: true, matchMode: 'both' },
      ],
    }])
    vi.mocked(window.api.embedding.indexStatus).mockResolvedValue({
      'guard-book': { indexed: 0, model: '', updatedAt: 0, stale: 0 },
    })
    let resolveIndex!: (result: { ok: boolean }) => void
    vi.mocked(window.api.embedding.indexLorebook).mockImplementationOnce(() => new Promise((resolve) => { resolveIndex = resolve }))

    render(<LorebookPage />)
    await screen.findByText('王城设定')
    await waitFor(() => expect(window.api.embedding.indexLorebook).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(window.api.embedding.indexLorebook).toHaveBeenCalledTimes(1)
    await act(async () => { resolveIndex({ ok: true }) })
  })
})
