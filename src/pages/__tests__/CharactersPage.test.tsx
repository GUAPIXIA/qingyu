import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CharactersPage } from '../CharactersPage'
import { useCharacterStore } from '../../store/useCharacterStore'
import { useSettingsStore } from '../../store/useSettingsStore'
import { useToastStore } from '../../store/useToastStore'
import { getDefaultSettings } from '../../../shared/defaults'
import type { Character } from '../../../shared/types'

function makeCharacter(id: string, name: string): Character {
  return {
    id, name, avatar: '', description: '', personality: '',
    scenario: '', firstMessage: '', exampleDialog: '', tags: [], lorebookId: null,
    creator: '', createdAt: 0, updatedAt: 0, alternateGreetings: [],
  }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/characters']}>
      <CharactersPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  // 界面选项（视图模式 / 排序等）已持久化到 localStorage，用例间需隔离
  localStorage.clear()
  useCharacterStore.setState({ characters: [], loaded: false, importError: null, importNotice: null, pendingAvatarId: null, importProgress: null, importingBatch: false, lorebookSuggestions: null, pendingLorebookCharacterId: null })
  useToastStore.setState({ toasts: [] })
  // UEX-P1-17：隔离冲突策略的 localStorage 持久化
  localStorage.removeItem('char-import-conflict')
  useSettingsStore.setState({
    settings: getDefaultSettings(),
    credentials: {},
    loaded: true,
    _saveTimer: null,
  })
})

describe('CharactersPage（UEX-P2-05 / UEX-P2-06）', () => {
  it('UEX-P2-05：未加载完成显示加载态，不闪现「还没有角色」空态', () => {
    useCharacterStore.setState({ characters: [], loaded: false })
    renderPage()
    expect(screen.getByText('正在加载角色…')).toBeInTheDocument()
    expect(screen.queryByText('还没有角色')).not.toBeInTheDocument()
  })

  it('UEX-P2-05：加载完成且确实无角色才显示空态', () => {
    useCharacterStore.setState({ characters: [], loaded: true })
    renderPage()
    expect(screen.getByText('还没有角色')).toBeInTheDocument()
    expect(screen.queryByText('正在加载角色…')).not.toBeInTheDocument()
  })

  it('UEX-P2-06：搜索无结果时提供「清空搜索」，点击后恢复列表', async () => {
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('搜索角色或标签...'), { target: { value: 'zzz' } })
    expect(await screen.findByText('未找到匹配的角色')).toBeInTheDocument()
    fireEvent.click(screen.getByText('清空搜索'))
    expect(await screen.findByText('艾莉娅')).toBeInTheDocument()
    expect(screen.queryByText('未找到匹配的角色')).not.toBeInTheDocument()
  })
})

describe('CharactersPage（UEX-P2-04 批量导入取消/防重入）', () => {
  it('进度中展示「取消导入」，点击后变「正在取消…」并禁用', async () => {
    const cancelMock = vi.fn().mockResolvedValue(undefined)
    ;(window.api.character as unknown as Record<string, unknown>).importBatchCancel = cancelMock
    useCharacterStore.setState({
      characters: [makeCharacter('c1', '艾莉娅')],
      loaded: true,
      importProgress: { current: 1, total: 5, fileName: 'a.png', status: 'processing' },
      importingBatch: true,
    })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '取消导入' }))
    expect(cancelMock).toHaveBeenCalledTimes(1)
    const cancelingBtn = await screen.findByRole('button', { name: '正在取消…' })
    expect(cancelingBtn).toBeDisabled()
  })

  it('进度期间导入按钮禁用（防重入），点击不触发导入', () => {
    const importBatchMock = vi.fn()
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = importBatchMock
    useCharacterStore.setState({
      characters: [makeCharacter('c1', '艾莉娅')],
      loaded: true,
      importProgress: { current: 1, total: 5, fileName: 'a.png', status: 'processing' },
    })
    renderPage()

    const importBtn = screen.getByRole('button', { name: '导入角色卡' })
    expect(importBtn).toBeDisabled()
    // PNG / JSON / 批量导入已收口为单一「导入角色卡」入口
    expect(screen.queryByRole('button', { name: 'PNG' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'JSON' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '批量导入' })).not.toBeInTheDocument()
    fireEvent.click(importBtn)
    expect(importBatchMock).not.toHaveBeenCalled()
  })

  it('取消结束后结果条展示「已取消」汇总与失败明细（不自动消失）', async () => {
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = vi.fn().mockResolvedValue({
      success: true,
      canceled: true,
      results: [{ name: '坏卡.png', success: false, error: '解析失败' }],
      total: 5,
      successCount: 1,
      failCount: 1,
      skippedCount: 3,
    })
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    ;(window.api.character as unknown as Record<string, unknown>).list = vi.fn().mockResolvedValue([makeCharacter('c1', '艾莉娅')])
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '导入角色卡' }))

    expect(await screen.findByText(/批量导入已取消/)).toBeInTheDocument()
    expect(screen.getByText(/未处理/)).toBeInTheDocument()
    expect(screen.getByText(/坏卡\.png/)).toBeInTheDocument()
  })
})

describe('CharactersPage（统一 PNG / JSON 导入与查重）', () => {
  it('同名冲突策略默认「另存副本」，切换「覆盖原卡」后透传给统一导入接口并记住选择', async () => {
    const importBatchMock = vi.fn().mockResolvedValue({
      success: true,
      total: 1,
      successCount: 0,
      failCount: 0,
      skippedIdentical: 1,
      results: [{ name: '艾莉娅', success: true, outcome: 'skippedIdentical', note: '已存在相同角色：艾莉娅' }],
    })
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = importBatchMock
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    const select = screen.getByRole('combobox', { name: '同名冲突时' }) as HTMLSelectElement
    expect(select).toHaveValue('copy')

    // store 的导入是异步落状态，用 act 包住点击避免 update 警告
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '导入角色卡' })) })
    expect(importBatchMock).toHaveBeenCalledWith('copy')

    fireEvent.change(select, { target: { value: 'overwrite' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '导入角色卡' })) })
    expect(importBatchMock).toHaveBeenLastCalledWith('overwrite')
    expect(localStorage.getItem('char-import-conflict')).toBe('overwrite')
  })

  it('空态页「导入角色卡」按钮同样走统一 PNG / JSON 导入接口', async () => {
    const importBatchMock = vi.fn().mockResolvedValue({ success: false, canceled: true })
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = importBatchMock
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    useCharacterStore.setState({ characters: [], loaded: true })
    renderPage()

    const importButtons = screen.getAllByRole('button', { name: '导入角色卡' })
    expect(importButtons.length).toBe(2) // 顶栏 + 空态引导
    await act(async () => { fireEvent.click(importButtons[1]) })
    expect(importBatchMock).toHaveBeenCalledWith('copy')
  })

  it('单张导入内容相同时提示「已存在相同角色：{name}」（不展示批量汇总条）', async () => {
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = vi.fn().mockResolvedValue({
      success: true,
      total: 1,
      successCount: 0,
      failCount: 0,
      skippedIdentical: 1,
      results: [{ name: '艾莉娅', success: true, outcome: 'skippedIdentical', note: '已存在相同角色：艾莉娅' }],
    })
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '导入角色卡' }))

    expect(await screen.findByText(/已存在相同角色：艾莉娅/)).toBeInTheDocument()
    expect(screen.queryByText(/批量导入完成/)).not.toBeInTheDocument()
  })

  it('单张导入失败时直接显示错误横幅，不显示批量汇总', async () => {
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = vi.fn().mockResolvedValue({
      success: true,
      total: 1,
      successCount: 0,
      failCount: 1,
      results: [{ name: 'bad.png', success: false, error: '该 PNG 文件不包含角色卡数据' }],
    })
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '导入角色卡' }))

    expect(await screen.findByText(/该 PNG 文件不包含角色卡数据/)).toBeInTheDocument()
    expect(screen.queryByText(/批量导入完成/)).not.toBeInTheDocument()
  })

  it('单张导入成功时弹出 toast 并在命中候选世界书时展示绑定推荐弹窗', async () => {
    const newChar = makeCharacter('c2', '蕾娜')
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = vi.fn().mockResolvedValue({
      success: true,
      total: 1,
      successCount: 1,
      failCount: 0,
      results: [{ name: '蕾娜', characterId: 'c2', success: true, outcome: 'imported', note: '已导入：蕾娜' }],
      lorebookSuggestions: [{ id: 'lb-1', name: '星界设定集', description: '世界观', entryCount: 12, score: 88 }],
    })
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    ;(window.api.character as unknown as Record<string, unknown>).list = vi.fn().mockResolvedValue([makeCharacter('c1', '艾莉娅'), newChar])
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '导入角色卡' }))

    expect(await screen.findByText('检测到相关世界书')).toBeInTheDocument()
    expect(screen.getByText('星界设定集')).toBeInTheDocument()
    expect(useToastStore.getState().toasts.some(t => t.title.includes('已导入角色「蕾娜」'))).toBe(true)
  })

  it('批量结果条区分「跳过 N 个相同 / 副本 M 个 / 覆盖 K 个」并展示查重与无封面提示', async () => {
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = vi.fn().mockResolvedValue({
      success: true,
      results: [
        { name: '艾莉娅', success: true, outcome: 'skippedIdentical', note: '已存在相同角色：艾莉娅' },
        { name: '贝拉（副本）', characterId: 'c-bella', success: true, needAvatar: true, outcome: 'copied', note: '已另存副本：贝拉（副本）' },
        { name: '卡莲', characterId: 'c-karen', success: true, outcome: 'overwritten', note: '已覆盖同名角色：卡莲' },
        { name: '新角色', characterId: 'c-new', success: true, outcome: 'imported', note: '已导入：新角色' },
      ],
      total: 4,
      successCount: 3,
      failCount: 0,
      skippedCount: 0,
      skippedIdentical: 1,
      copied: 1,
      overwritten: 1,
    })
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    ;(window.api.character as unknown as Record<string, unknown>).list = vi.fn().mockResolvedValue([makeCharacter('c1', '艾莉娅')])
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: '导入角色卡' }))

    expect(await screen.findByText(/批量导入完成/)).toBeInTheDocument()
    expect(screen.getByText(/跳过 1 个相同 \/ 副本 1 个 \/ 覆盖 1 个/)).toBeInTheDocument()
    expect(screen.getByText(/已存在相同角色：艾莉娅/)).toBeInTheDocument()
    expect(screen.getByText(/已覆盖同名角色：卡莲/)).toBeInTheDocument()
    expect(screen.getByText(/其中 1 个暂无封面/)).toBeInTheDocument()
    // 正常导入不进查重明细
    expect(screen.queryByText(/已导入：新角色/)).not.toBeInTheDocument()
  })
})

describe('CharactersPage（拖拽导入 PNG / JSON）', () => {
  it('拖入混合 PNG 与 JSON 文件时显示引导遮罩并透传路径列表导入', async () => {
    const importBatchMock = vi.fn().mockResolvedValue({
      success: true,
      total: 2,
      successCount: 2,
      failCount: 0,
      results: [
        { name: 'A', characterId: 'ca', success: true, outcome: 'imported' },
        { name: 'B', characterId: 'cb', success: true, outcome: 'imported' },
      ],
    })
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = importBatchMock
    ;(window.api.character as unknown as Record<string, unknown>).onImportProgress = vi.fn(() => () => {})
    ;(window.api.character as unknown as Record<string, unknown>).list = vi.fn().mockResolvedValue([makeCharacter('c1', '艾莉娅')])
    ;(window.api.file as unknown as Record<string, unknown>).getPathForFile = vi.fn((file: File) => `/cards/${file.name}`)
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    const { container } = renderPage()
    const root = container.firstElementChild as HTMLElement

    fireEvent.dragEnter(root, { dataTransfer: { types: ['Files'] } })
    expect(screen.getByTestId('character-drop-overlay')).toBeInTheDocument()
    expect(screen.getByText('松开即可导入角色卡')).toBeInTheDocument()

    const pngFile = new File(['png'], 'alpha.png', { type: 'image/png' })
    const jsonFile = new File(['{}'], 'beta.json', { type: 'application/json' })
    const txtFile = new File(['note'], 'readme.txt', { type: 'text/plain' })

    await act(async () => {
      fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [pngFile, jsonFile, txtFile] } })
    })

    expect(screen.queryByTestId('character-drop-overlay')).not.toBeInTheDocument()
    expect(importBatchMock).toHaveBeenCalledWith('copy', ['/cards/alpha.png', '/cards/beta.json'])
    expect(useToastStore.getState().toasts.some(t => t.title.includes('已忽略 1 个非 PNG / JSON 文件'))).toBe(true)
  })

  it('拖入全部不支持格式时给出错误提示且不发起导入', async () => {
    const importBatchMock = vi.fn()
    ;(window.api.character as unknown as Record<string, unknown>).importBatch = importBatchMock
    ;(window.api.file as unknown as Record<string, unknown>).getPathForFile = vi.fn((file: File) => `/tmp/${file.name}`)
    useCharacterStore.setState({ characters: [makeCharacter('c1', '艾莉娅')], loaded: true })
    const { container } = renderPage()
    const root = container.firstElementChild as HTMLElement

    const txtFile = new File(['note'], 'readme.txt', { type: 'text/plain' })
    await act(async () => {
      fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [txtFile] } })
    })

    expect(importBatchMock).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts.some(t => t.title.includes('仅支持导入 PNG 或 JSON 格式'))).toBe(true)
  })
})
