import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '../../../store/useToastStore'
import { CommandPalette } from '../CommandPalette'

describe('CommandPalette', () => {
  const scrollIntoView = vi.fn()

  beforeEach(() => {
    scrollIntoView.mockClear()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
  })

  it('展示全部操作、斜杠指令和页面命令', () => {
    render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)

    expect(screen.getAllByRole('option')).toHaveLength(33)
    expect(screen.getByRole('option', { name: /新建对话/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: /\/clear/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: /\/imagine/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: /\/summary/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: /前往：设置/ })).toBeTruthy()
  })

  it('方向键移动选择时把高亮命令滚入可视区', () => {
    render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
    scrollIntoView.mockClear()

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowUp' })

    expect(screen.getByRole('combobox').getAttribute('aria-activedescendant')).toBe('command-page-character-create')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  it('修复 L2：跳转类命令结果可见不弹提示，无可见结果的动作保留低噪提示', () => {
    render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
    useToastStore.getState().dismissAll()

    // 新建对话会跳转页面，结果本身可见 → 不再弹「已执行」
    fireEvent.click(screen.getByRole('option', { name: /新建对话/ }))
    expect(useToastStore.getState().toasts.some((t) => t.title === '已执行：新建对话')).toBe(false)

    // 复制到剪贴板无可见结果 → 保留提示
    fireEvent.click(screen.getByRole('option', { name: /复制最后一条 AI 回复/ }))
    expect(useToastStore.getState().toasts.some((t) => t.title === '已执行：复制最后一条 AI 回复')).toBe(true)
  })
})
