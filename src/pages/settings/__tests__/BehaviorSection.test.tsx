import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/defaults'
import { useCharacterStore } from '../../../store/useCharacterStore'
import { BehaviorSection } from '../BehaviorSection'

describe('BehaviorSection', () => {
  beforeEach(() => localStorage.clear())

  it('按使用场景分组展示并保持原设置交互', () => {
    const updateSettings = vi.fn()
    render(<BehaviorSection settings={getDefaultSettings()} updateSettings={updateSettings} />)

    expect(screen.getByText('对话体验')).toBeTruthy()
    expect(screen.getByText('角色表达')).toBeTruthy()
    expect(screen.getByText('封面效果')).toBeTruthy()
    expect(screen.queryByRole('switch', { name: '启用空间画布' })).toBeNull()
    expect(screen.queryByText('检测到旧版生成设置')).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: '流式输出' }))
    expect(updateSettings).toHaveBeenCalledWith({ streamOutput: false })

    fireEvent.change(screen.getByRole('combobox', { name: '翻译目标语言' }), { target: { value: 'English' } })
    expect(updateSettings).toHaveBeenCalledWith({ translationTargetLang: 'English' })

    fireEvent.click(screen.getByRole('button', { name: '封面毛玻璃 16px' }))
    expect(updateSettings).toHaveBeenCalledWith({ coverBlurStrength: 16 })
  })

  it('前端美化卡与状态面板设置及已信任脚本角色撤销生效', () => {
    useCharacterStore.setState({
      characters: [{ id: 'c-trusted', name: '苏晚' } as never],
    })
    const updateSettings = vi.fn()
    render(
      <BehaviorSection
        settings={{
          ...getDefaultSettings(),
          trustedWidgetCharacterIds: ['c-trusted'],
        }}
        updateSettings={updateSettings}
      />,
    )

    expect(screen.getByText('前端美化卡与状态面板')).toBeTruthy()

    // K3 默认关闭，点击后开启允许网络图片
    fireEvent.click(screen.getByRole('switch', { name: '允许前端卡加载网络图片' }))
    expect(updateSettings).toHaveBeenCalledWith({
      frontendCards: expect.objectContaining({ allowRemoteImages: true }),
    })

    // K4 活跃沙箱窗口切换
    fireEvent.change(screen.getByRole('combobox', { name: '活跃沙箱消息窗口' }), {
      target: { value: '5' },
    })
    expect(updateSettings).toHaveBeenCalledWith({
      frontendCards: expect.objectContaining({ maxActiveSandboxes: 5 }),
    })

    // 撤销已信任角色
    fireEvent.click(screen.getByRole('button', { name: '撤销信任 苏晚' }))
    expect(updateSettings).toHaveBeenCalledWith({
      trustedWidgetCharacterIds: [],
    })
  })
})
