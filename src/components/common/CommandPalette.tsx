import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Copy,
  Download,
  MessageSquarePlus,
  Plus,
  Search,
  Square,
  Terminal,
  type LucideIcon,
} from 'lucide-react'
import { useChatStore } from '../../store/useChatStore'
import { useGroupChatStore } from '../../store/useGroupChatStore'
import { pushToast } from '../../store/useToastStore'
import { cn } from '../../lib/utils'
import { useOverlayRegistration } from '../../lib/overlayRegistry'
import { listCommands } from '../../commands/registry'
import { registerBuiltinCommands } from '../../commands/builtin'
import { SIDEBAR_NAV_ITEMS } from '../layout/Sidebar'

interface Command {
  /** 唯一 id，同时作为过滤匹配的补充文本 */
  id: string
  label: string
  desc?: string
  icon: LucideIcon
  action: () => void
  /** 分组标题（用于分隔线显示） */
  group?: string
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

/**
 * 全局命令面板（Ctrl+/ 唤起）。
 * 支持文本过滤、↑↓ 选择、Enter 执行、Esc/遮罩点击关闭。
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  // 修复 M13：显式登记弹层
  useOverlayRegistration(open)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)

  // 打开时重置状态并聚焦输入框
  useEffect(() => {
    if (open) {
      setQuery('')
      setSelectedIdx(0)
      // 等待面板挂载后聚焦
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  // 延迟派发事件：等待目标页面挂载并注册监听（如 ChatPage 的 new-chat 监听）
  const dispatchAfterNavigate = (path: string, eventName: string, detail?: Record<string, unknown>) => {
    navigate(path)
    // M12：双 rAF 等待路由挂载，避免 60ms 竞态丢事件
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent(eventName, detail ? { detail } : undefined))
      })
    })
  }

  // 命令面板与聊天输入框共用同一份斜杠命令注册表，避免两套清单漂移。
  registerBuiltinCommands()
  const slashCommands: Command[] = listCommands().map((cmd) => ({
    id: `slash-${cmd.name}`,
    label: `/${cmd.name}`,
    desc: `${cmd.description} · ${cmd.usage}`,
    icon: Terminal,
    group: '指令',
    action: () => {
      // UEX-P1-36：斜杠命令与 M12 对齐双 rAF 派发，替换原 60ms setTimeout 竞态
      dispatchAfterNavigate('/chat', 'shortcut:insert-command', { value: cmd.usage })
    },
  }))

  // 命令列表（直接构建，每次渲染闭包新鲜，无需 useMemo）
  const commands: Command[] = [
      {
        id: 'new-chat',
        label: '新建对话',
        desc: '为当前角色创建新会话',
        icon: MessageSquarePlus,
        group: '操作',
        action: () => dispatchAfterNavigate('/chat', 'shortcut:new-chat'),
      },
      {
        id: 'export-chat',
        label: '导出当前对话',
        desc: '导出为文件保存',
        icon: Download,
        group: '操作',
        action: () => dispatchAfterNavigate('/chat', 'shortcut:export-chat'),
      },
      {
        id: 'copy-last-ai',
        label: '复制最后一条 AI 回复',
        icon: Copy,
        group: '操作',
        action: () => dispatchAfterNavigate('/chat', 'shortcut:copy-last-ai'),
      },
      {
        id: 'stop-streaming',
        label: '停止生成',
        icon: Square,
        group: '操作',
        action: () => {
          useChatStore.getState().stopStreaming()
          useGroupChatStore.getState().stopStreaming()
        },
      },
      ...slashCommands,
      // 修复 M8：页面命令与侧栏导航共用 SIDEBAR_NAV_ITEMS 单一事实源，
      // 名称/图标不再两套清单漂移（聊天→对话、角色→角色卡、人设→身份、用量统计→用量、MCP 工具→MCP）
      ...SIDEBAR_NAV_ITEMS.map((item) => ({
        id: `page-${item.to.slice(1)}`,
        label: `前往：${item.label}`,
        icon: item.icon,
        group: '页面',
        action: () => navigate(item.to),
      })),
      { id: 'page-character-create', label: '前往：制作角色卡', icon: Plus, group: '页面', action: () => navigate('/character-create') },
  ]

  // 过滤：匹配 label / desc / id
  const q = query.trim().toLowerCase()
  const filtered = q
    ? commands.filter((c) => `${c.label} ${c.desc ?? ''} ${c.id}`.toLowerCase().includes(q))
    : commands

  // 过滤结果变化时重置选中项
  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  // 键盘选择可能越过当前滚动窗口；始终让高亮命令保持可见。
  useEffect(() => {
    if (!open || filtered.length === 0) return
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open, selectedIdx, filtered.length])

  const execute = (cmd: Command) => {
    onClose()
    cmd.action()
    // 修复 L2：跳转/插入类命令的结果本身可见，不再冗余弹「已执行」；
    // 仅无可见结果的动作（复制到剪贴板、空闲时停止生成）保留低噪提示
    if (cmd.id === 'copy-last-ai' || cmd.id === 'stop-streaming') {
      pushToast({ variant: 'info', title: `已执行：${cmd.label}`, durationMs: 2000, requestId: 'command-palette' })
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx((prev) => (prev + 1) % Math.max(filtered.length, 1))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx((prev) => (prev - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1))
      return
    }
    if (e.key === 'Enter' && filtered.length > 0) {
      e.preventDefault()
      execute(filtered[Math.min(selectedIdx, filtered.length - 1)])
    }
  }

  if (!open) return null

  // 按分组渲染（操作 / 页面）
  const groups = ['操作', '指令', '页面'] as const

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh] px-4">
      <div className="motion-overlay absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div className="motion-command-palette relative w-full max-w-lg bg-tavern-bg-card border border-tavern-border rounded-2xl shadow-2xl overflow-hidden">
        {/* 搜索框 */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-tavern-border-soft">
          <Search className="w-4 h-4 text-tavern-text-muted shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded={open}
            aria-controls="command-palette-list"
            aria-activedescendant={filtered[selectedIdx] ? `command-${filtered[selectedIdx].id}` : undefined}
            placeholder="搜索命令或输入页面名称…"
            className="flex-1 bg-transparent outline-none text-sm text-tavern-text placeholder:text-tavern-text-muted"
          />
          <kbd className="px-1.5 py-0.5 rounded text-[0.625rem] bg-tavern-bg-hover text-tavern-text-muted border border-tavern-border-soft shrink-0">Esc</kbd>
        </div>
        {/* 命令列表 */}
        <div id="command-palette-list" role="listbox" className="max-h-[45vh] overflow-y-auto py-1.5">
          {filtered.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-tavern-text-muted">没有匹配的命令</div>
          )}
          {groups.map((group) => {
            const items = filtered.filter((c) => c.group === group)
            if (items.length === 0) return null
            return (
              <div key={group}>
                <div className="px-4 pt-2 pb-1 text-[0.6875rem] font-medium text-tavern-text-muted">{group}</div>
                {items.map((cmd) => {
                  const idx = filtered.indexOf(cmd)
                  const selected = idx === selectedIdx
                  const Icon = cmd.icon
                  return (
                    <button
                      key={cmd.id}
                      id={`command-${cmd.id}`}
                      ref={selected ? selectedRef : undefined}
                      role="option"
                      aria-selected={selected}
                      onClick={() => execute(cmd)}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={cn(
                        'w-full flex items-center gap-3 px-4 py-2 text-left text-sm transition-colors',
                        selected ? 'bg-tavern-bg-hover text-tavern-text' : 'text-tavern-text-muted hover:text-tavern-text',
                      )}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="flex-1 truncate">{cmd.label}</span>
                      {cmd.desc && <span className="text-xs text-tavern-text-muted truncate">{cmd.desc}</span>}
                      {selected && <kbd className="px-1.5 py-0.5 rounded text-[0.625rem] bg-tavern-bg-hover text-tavern-text-muted border border-tavern-border-soft shrink-0">↵</kbd>}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
