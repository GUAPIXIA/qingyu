/**
 * SemanticRetrievalSection 单元测试（零配置收敛）：
 * 主视图仅一个开关 + 一行状态；其余下沉高级；失败状态行点击修复展开高级。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getDefaultSettings } from '../../../../shared/defaults'
import { useSettingsStore } from '../../../store/useSettingsStore'
import { LocalModelsSection } from '../LocalModelsSection'
import { SemanticRetrievalSection } from '../SemanticRetrievalSection'

const api = window.api.localModel

/** 订阅 store 的宿主，模拟 SettingsPage 的真实 props 流转 */
function Harness() {
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  return (
    <SemanticRetrievalSection
      settings={settings}
      updateSettings={updateSettings}
      embedTestBusy={false}
      embedTestResult={null}
      handleEmbedTest={() => {}}
    />
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  useSettingsStore.setState({ settings: getDefaultSettings(), loaded: true })
  vi.mocked(window.api.settings.save).mockResolvedValue(undefined)
  vi.mocked(api.catalog).mockResolvedValue([])
  vi.mocked(api.installed).mockResolvedValue([])
  vi.mocked(api.tasks).mockResolvedValue([])
  vi.mocked(api.storageUsage).mockResolvedValue({ modelBytes: 0, indexBytes: 0, stagingBytes: 0, totalBytes: 0 })
  vi.mocked(api.onProgress).mockReturnValue(() => {})
})

describe('SemanticRetrievalSection（零配置收敛）', () => {
  it('主视图仅一个开关 + 一行状态，高级默认收起', async () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { name: '智能匹配' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: '世界书智能匹配' })).toBeTruthy()
    expect(await screen.findByText('已就绪')).toBeTruthy()
    expect(screen.getByText('高级').closest('details')).not.toHaveAttribute('open')
  })

  it('关闭开关：enabled=false + lexical，状态行已关闭', async () => {
    render(<Harness />)
    fireEvent.click(await screen.findByRole('switch', { name: '世界书智能匹配' }))

    await waitFor(() => expect(useSettingsStore.getState().settings.semanticTrigger?.enabled).toBe(false))
    expect(useSettingsStore.getState().settings.localModels?.retrievalMode).toBe('lexical')
    expect(await screen.findByText('已关闭')).toBeTruthy()
  })

  it('开启开关：enabled=true + auto，无来源时词法兜底提示', async () => {
    useSettingsStore.setState({
      settings: { ...getDefaultSettings(), semanticTrigger: { ...getDefaultSettings().semanticTrigger!, enabled: false } },
    })
    render(<Harness />)
    fireEvent.click(await screen.findByRole('switch', { name: '世界书智能匹配' }))

    await waitFor(() => expect(useSettingsStore.getState().settings.semanticTrigger?.enabled).toBe(true))
    expect(useSettingsStore.getState().settings.localModels?.retrievalMode).toBe('auto')
    expect(await screen.findByText(/模型就绪后自动启用/)).toBeTruthy()
  })

  it('召回数量选择写入 maxResults', async () => {
    render(<Harness />)
    fireEvent.change(await screen.findByLabelText(/每轮最多参考几条世界书/), { target: { value: '7' } })
    await waitFor(() => expect(useSettingsStore.getState().settings.semanticTrigger?.maxResults).toBe(7))
  })

  it('准备失败时状态行组件异常 + 点击修复展开高级', async () => {
    useSettingsStore.setState({
      settings: { ...getDefaultSettings(), semanticTrigger: { ...getDefaultSettings().semanticTrigger!, provider: 'local' } },
    })
    vi.mocked(api.tasks).mockResolvedValue([{
      taskId: 't1', kind: 'install', modelId: 'bge-small-zh-v1.5', version: '1.0.0', state: 'failed',
      createdAt: 1, updatedAt: 2, downloadedBytes: 0, totalBytes: 100, resumable: true, error: '下载失败',
    }])
    render(<Harness />)
    expect(await screen.findByText('组件异常')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '点击修复' }))
    expect(screen.getByText('高级').closest('details')).toHaveAttribute('open')
  })

  it('本地来源未安装且无任务时状态行准备中', async () => {
    useSettingsStore.setState({
      settings: { ...getDefaultSettings(), semanticTrigger: { ...getDefaultSettings().semanticTrigger!, provider: 'local' } },
    })
    render(<Harness />)
    expect(await screen.findByText('准备中')).toBeTruthy()
  })

  it('高级内保留阈值自动校准说明与自动索引开关，旧手动控件退场', async () => {
    render(<Harness />)
    expect(screen.getByText('相似度阈值按模型评测值自动校准，无需手动调整。')).toBeTruthy()
    expect(screen.getByLabelText('保存世界书后自动更新匹配')).toBeTruthy()
    expect(screen.queryByLabelText('相似度阈值')).toBeNull()
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('LocalModelsSection 独立渲染仍可用（高级内嵌同源）', async () => {
    const settings = useSettingsStore.getState().settings
    render(<LocalModelsSection settings={settings} updateSettings={useSettingsStore.getState().updateSettings} />)
    expect(await screen.findByLabelText('保存世界书后自动更新匹配')).toBeTruthy()
  })
})