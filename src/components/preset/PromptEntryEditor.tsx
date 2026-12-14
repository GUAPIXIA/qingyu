import type {
  PromptEntry,
  PromptEntryRole,
  PromptGenerationTrigger,
  PromptInjectionPosition,
} from '../../../shared/types'
import { cn } from '../../lib/utils'

interface PromptEntryEditorProps {
  entry: PromptEntry
  onChange: (next: PromptEntry) => void
}

const TRIGGER_OPTIONS: ReadonlyArray<{ value: PromptGenerationTrigger; label: string }> = [
  { value: 'normal', label: '常规对话' },
  { value: 'regenerate', label: '重生成' },
  { value: 'swipe', label: 'Swipe' },
  { value: 'continue', label: '续写' },
  { value: 'impersonate', label: '帮我续写' },
  { value: 'quiet', label: '静默辅助' },
]

const QUICK_MACROS: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: '角色名', snippet: '{{char}}' },
  { label: '用户名', snippet: '{{user}}' },
  { label: '注释', snippet: '{{// 在此写注释，不会发给模型}}' },
  { label: '设变量', snippet: '{{setvar::key::value}}' },
  { label: '读变量', snippet: '{{getvar::key}}' },
  { label: '去空行', snippet: '{{trim}}' },
]

export function PromptEntryEditor({ entry, onChange }: PromptEntryEditorProps) {
  const activeTriggers = entry.injectionTrigger ?? []

  const toggleTrigger = (trigger: PromptGenerationTrigger) => {
    const next = activeTriggers.includes(trigger)
      ? activeTriggers.filter((t) => t !== trigger)
      : [...activeTriggers, trigger]
    onChange({
      ...entry,
      injectionTrigger: next.length > 0 ? next : undefined,
    })
  }

  const handlePositionChange = (position: PromptInjectionPosition) => {
    if (position === 'in_chat') {
      onChange({
        ...entry,
        injectionPosition: 'in_chat',
        injectionDepth: entry.injectionDepth ?? 4,
        injectionOrder: entry.injectionOrder ?? 100,
      })
    } else {
      const next = { ...entry, injectionPosition: 'relative' as const }
      delete next.injectionDepth
      delete next.injectionOrder
      onChange(next)
    }
  }

  const insertMacro = (snippet: string) => {
    onChange({
      ...entry,
      content: entry.content ? `${entry.content}${snippet}` : snippet,
    })
  }

  return (
    <div className="mt-2 pt-3 border-t border-tavern-border-soft space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="label text-xs">条目名称</label>
          <input
            className="input text-xs"
            aria-label="条目名称"
            value={entry.name}
            onChange={(e) => onChange({ ...entry, name: e.target.value })}
          />
        </div>
        <div>
          <label className="label text-xs">消息角色</label>
          <select
            className="select text-xs"
            aria-label="消息角色"
            value={entry.role}
            onChange={(e) => onChange({ ...entry, role: e.target.value as PromptEntryRole })}
          >
            <option value="system">System（系统）</option>
            <option value="user">User（用户）</option>
            <option value="assistant">Assistant（助手）</option>
          </select>
        </div>
        <div>
          <label className="label text-xs">注入位置</label>
          <select
            className="select text-xs"
            aria-label="注入位置"
            value={entry.injectionPosition}
            onChange={(e) => handlePositionChange(e.target.value as PromptInjectionPosition)}
          >
            <option value="relative">随列表相对顺序</option>
            <option value="in_chat">插入历史对话内部（@深度）</option>
          </select>
        </div>
      </div>

      {entry.injectionPosition === 'in_chat' && (
        <div className="grid grid-cols-2 gap-3 rounded-lg bg-tavern-bg-soft/80 border border-tavern-border-soft p-2.5">
          <div>
            <label className="label text-xs">插入深度（0 = 最新消息之后）</label>
            <input
              type="number"
              min={0}
              max={999}
              className="input text-xs"
              aria-label="插入深度"
              value={entry.injectionDepth ?? 4}
              onChange={(e) => onChange({ ...entry, injectionDepth: Math.max(0, Math.min(999, Number(e.target.value) || 0)) })}
            />
          </div>
          <div>
            <label className="label text-xs">同深度权重（升序，默认 100）</label>
            <input
              type="number"
              className="input text-xs"
              aria-label="同深度权重"
              value={entry.injectionOrder ?? 100}
              onChange={(e) => onChange({ ...entry, injectionOrder: Number(e.target.value) || 0 })}
            />
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="label text-xs mb-0">提示词内容</label>
          <div className="flex flex-wrap gap-1">
            {QUICK_MACROS.map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() => insertMacro(m.snippet)}
                className="px-1.5 py-0.5 rounded text-[0.6875rem] bg-tavern-bg-hover text-tavern-text-muted hover:text-tavern-accent transition-colors"
                title={`插入 ${m.snippet}`}
              >
                +{m.label}
              </button>
            ))}
          </div>
        </div>
        <textarea
          className="textarea min-h-[96px] text-xs font-mono leading-relaxed"
          aria-label="提示词内容"
          placeholder="输入提示词模板，支持 {{user}}、{{char}}、{{// 注释}} 与 {{setvar::k::v}} / {{getvar::k}}..."
          value={entry.content}
          onChange={(e) => onChange({ ...entry, content: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.6875rem] text-tavern-text-muted mr-1">触发时机（不选 = 全部生效）：</span>
          {TRIGGER_OPTIONS.map((opt) => {
            const active = activeTriggers.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleTrigger(opt.value)}
                className={cn(
                  'px-2 py-0.5 rounded-md text-[0.6875rem] border transition-colors',
                  active
                    ? 'border-tavern-accent bg-tavern-accent-soft text-tavern-accent'
                    : 'border-tavern-border-soft text-tavern-text-muted hover:border-tavern-border',
                )}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-tavern-text-soft">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={entry.quickToggle === true}
              onChange={(e) => onChange({ ...entry, quickToggle: e.target.checked || undefined })}
            />
            <span>置顶到聊天快捷开关</span>
          </label>
          {(entry.id === 'main' || entry.id === 'jailbreak' || entry.forbidOverrides) && (
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={entry.forbidOverrides === true}
                onChange={(e) => onChange({ ...entry, forbidOverrides: e.target.checked || undefined })}
              />
              <span>禁止角色卡覆盖此条目（forbid_overrides）</span>
            </label>
          )}
        </div>
      </div>
    </div>
  )
}
