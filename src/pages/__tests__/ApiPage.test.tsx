import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getDefaultSettings } from '../../../shared/defaults'
import type { ConnectionProfile } from '../../../shared/types'
import { useSettingsStore } from '../../store/useSettingsStore'
import { useToastStore } from '../../store/useToastStore'
import { ApiPage } from '../ApiPage'

describe('模型页面', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    useSettingsStore.setState({
      settings: getDefaultSettings(),
      credentials: {},
      loaded: true,
      _saveTimer: null,
    })
    vi.mocked(window.api.localModel.catalog).mockResolvedValue([])
    vi.mocked(window.api.localModel.installed).mockResolvedValue([])
    vi.mocked(window.api.localModel.tasks).mockResolvedValue([])
    vi.mocked(window.api.localModel.storageUsage).mockResolvedValue({ modelBytes: 0, indexBytes: 0, stagingBytes: 0, totalBytes: 0 })
    vi.mocked(window.api.localModel.onProgress).mockReturnValue(() => {})
    useToastStore.setState({ toasts: [] })
  })

  it('使用模型标题并提供语义检索页签', async () => {
    render(<ApiPage />)

    expect(screen.getByRole('heading', { name: '模型' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '智能匹配' }))
    expect(await screen.findByRole('heading', { name: '智能匹配' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: '世界书智能匹配' })).toBeTruthy()
  })

  it('添加连接未填写名称时点击保存会显示校验提示', () => {
    render(<ApiPage />)

    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    const saveButton = screen.getByRole('button', { name: '保存' })

    expect(saveButton).not.toBeDisabled()
    fireEvent.click(saveButton)

    expect(screen.getByRole('alert')).toHaveTextContent('请填写连接名称')
    expect(window.api.settings.save).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText('连接名称（如：我的DeepSeek）'), {
      target: { value: '测试连接' },
    })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(saveButton)
    expect(useSettingsStore.getState().settings.connectionProfiles[0].name).toBe('测试连接')
  })

  it('UEX-P1-24：保存成功有就地反馈', () => {
    render(<ApiPage />)

    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    fireEvent.change(screen.getByPlaceholderText('连接名称（如：我的DeepSeek）'), {
      target: { value: '新连接' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(useToastStore.getState().toasts.map((t) => t.title)).toContain('连接已创建')
  })

  it('UEX-P1-25：编辑有未保存修改时切换目标先经确认', async () => {
    const p1: ConnectionProfile = {
      id: 'p1', name: '连接一', provider: 'openai',
      baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '', maxContext: 131072,
    }
    const p2: ConnectionProfile = {
      id: 'p2', name: '连接二', provider: 'openai',
      baseUrl: 'https://api.deepseek.com', model: '', apiKey: '', maxContext: 131072,
    }
    useSettingsStore.setState({
      settings: { ...getDefaultSettings(), connectionProfiles: [p1, p2], activeProfileId: 'p1' },
    })
    render(<ApiPage />)

    // 打开连接一编辑并修改名称（未保存）
    fireEvent.click(screen.getByText('连接一'))
    fireEvent.change(screen.getByPlaceholderText('连接名称（如：我的DeepSeek）'), {
      target: { value: '改名了' },
    })

    // 切换到连接二：应先弹出放弃修改确认
    fireEvent.click(screen.getByText('连接二'))
    expect(await screen.findByText('放弃未保存的修改？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '放弃修改' }))
    expect((screen.getByPlaceholderText('连接名称（如：我的DeepSeek）') as HTMLInputElement).value).toBe('连接二')
    // 原连接一未被修改
    expect(useSettingsStore.getState().settings.connectionProfiles[0].name).toBe('连接一')
  })

  it('记住上次停留的子标签，重新挂载后仍停在语义检索标签', async () => {
    const semanticTab = () => screen.getAllByRole('button', { name: '智能匹配' })[0]
    const first = render(<ApiPage />)
    fireEvent.click(semanticTab())
    expect(await screen.findByRole('heading', { name: '智能匹配' })).toBeTruthy()
    expect(localStorage.getItem('api-active-tab')).toBe('"semantic"')
    first.unmount()

    render(<ApiPage />)
    expect(await screen.findByRole('heading', { name: '智能匹配' })).toBeTruthy()
    expect(semanticTab().className).toContain('text-tavern-accent')
  })

  it('A4：迁移后首进设置页给可关闭 toast，并消费一次性标记', async () => {
    useSettingsStore.setState({
      settings: { ...getDefaultSettings(), semanticConvergenceNoticePending: true },
    })
    const first = render(<ApiPage />)
    await waitFor(() => expect(useToastStore.getState().toasts.some((t) => t.title === '智能匹配已默认开启')).toBe(true))
    const toast = useToastStore.getState().toasts.find((t) => t.title === '智能匹配已默认开启')
    expect(toast?.description).toBe('可在设置中关闭')
    expect(useSettingsStore.getState().settings.semanticConvergenceNoticePending).toBe(false)
    first.unmount()

    render(<ApiPage />)
    expect(useToastStore.getState().toasts.filter((t) => t.title === '智能匹配已默认开启')).toHaveLength(1)
  })

  it('A4：全新安装与显式关闭用户不弹默认开启 toast', () => {
    render(<ApiPage />)
    expect(useToastStore.getState().toasts.some((t) => t.title === '智能匹配已默认开启')).toBe(false)
  })

  it('单条对话连接支持跟随全局 / 强制直连 / 自定义代理并透传给测试连接', async () => {
    const p1: ConnectionProfile = {
      id: 'p1', name: 'OpenAI 连接', provider: 'openai',
      baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'sk-test', maxContext: 131072,
    }
    useSettingsStore.setState({
      settings: {
        ...getDefaultSettings(),
        chatProxyUrl: 'http://127.0.0.1:7890',
        connectionProfiles: [p1],
        activeProfileId: 'p1',
      },
    })
    vi.mocked(window.api.ai.testConnection).mockResolvedValue({ success: true, models: ['gpt-4o'] })
    render(<ApiPage />)

    // 展开编辑
    fireEvent.click(screen.getByText('OpenAI 连接'))
    expect(screen.getByText(/将使用全局对话 API 代理：http:\/\/127\.0\.0\.1:7890/)).toBeTruthy()

    // 默认跟随全局 → 测试连接应透传全局代理
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => expect(window.api.ai.testConnection).toHaveBeenCalledWith(expect.objectContaining({
      proxyUrl: 'http://127.0.0.1:7890',
    })))

    // 切换到强制直连 → 测试连接应透传 ''
    fireEvent.click(screen.getByRole('button', { name: '强制直连' }))
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => expect(window.api.ai.testConnection).toHaveBeenLastCalledWith(expect.objectContaining({
      proxyUrl: '',
    })))

    // 切换到自定义代理并输入 socks5 地址 → 测试连接与保存应生效
    fireEvent.click(screen.getByRole('button', { name: '自定义代理' }))
    fireEvent.change(screen.getByLabelText('自定义代理地址'), {
      target: { value: 'socks5://127.0.0.1:1080' },
    })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    await waitFor(() => expect(window.api.ai.testConnection).toHaveBeenLastCalledWith(expect.objectContaining({
      proxyUrl: 'socks5://127.0.0.1:1080',
    })))

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    const saved = useSettingsStore.getState().settings.connectionProfiles[0]
    expect(saved.proxyMode).toBe('custom')
    expect(saved.proxyUrl).toBe('socks5://127.0.0.1:1080')
  })
})
