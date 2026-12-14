import { useMemo, useState } from 'react'
import { Bot, Settings, Sparkles, User } from 'lucide-react'
import type { Character, Preset } from '../../../shared/types'
import { buildContextMessagesFromData } from '../../../shared/chat-core/contextBuilder'
import { syncBuildData } from '../../context/rendererContextProvider'
import { useCharacterStore } from '../../store/useCharacterStore'
import { countChars, formatCharCount } from '../../utils/charCounter'
import { cn } from '../../lib/utils'
import { Modal } from '../common/Modal'

interface PromptOrderPreviewModalProps {
  open: boolean
  onClose: () => void
  preset: Preset
}

const FALLBACK_PREVIEW_CHAR: Character = {
  id: '__preview-char__',
  name: '示例角色',
  avatar: '',
  description: '（示例角色描述，实际对话时会替换为选中角色卡）',
  personality: '温和、敏锐',
  scenario: '安静的午后书店',
  firstMessage: '欢迎光临，今天想找什么书？',
  exampleDialog: '示例角色：“请坐，茶刚泡好。”',
  tags: [],
  lorebookId: null,
  creator: '',
  createdAt: 0,
  updatedAt: 0,
  alternateGreetings: [],
}

const ROLE_CONFIG = {
  system: { icon: Settings, label: 'System', color: 'text-tavern-accent', bg: 'bg-tavern-accent-soft' },
  user: { icon: User, label: 'User', color: 'text-tavern-user', bg: 'bg-tavern-user/10' },
  assistant: { icon: Bot, label: 'Assistant', color: 'text-tavern-assistant', bg: 'bg-tavern-assistant/10' },
}

export function PromptOrderPreviewModal({ open, onClose, preset }: PromptOrderPreviewModalProps) {
  const characters = useCharacterStore((s) => s.characters)
  const currentCharacter = useCharacterStore((s) => s.currentCharacter)
  const [selectedCharId, setSelectedCharId] = useState<string>('')

  const activeChar = useMemo(() => {
    if (selectedCharId) {
      return characters.find((c) => c.id === selectedCharId) ?? currentCharacter ?? characters[0] ?? FALLBACK_PREVIEW_CHAR
    }
    return currentCharacter ?? characters[0] ?? FALLBACK_PREVIEW_CHAR
  }, [characters, currentCharacter, selectedCharId])

  const preview = useMemo(() => {
    if (!open) return null
    try {
      const data = syncBuildData(activeChar, preset)
      if (data.chat.messages.length === 0) {
        data.chat = {
          ...data.chat,
          messages: [
            {
              id: 'preview-m1',
              sessionId: 'preview',
              characterId: activeChar.id,
              role: 'assistant',
              content: activeChar.firstMessage || '你好，欢迎来到这里。',
              images: [],
              isEditing: false,
              timestamp: 1,
            },
            {
              id: 'preview-m2',
              sessionId: 'preview',
              characterId: activeChar.id,
              role: 'user',
              content: '（示例用户消息）我轻轻推开门走进房间。',
              images: [],
              isEditing: false,
              timestamp: 2,
            },
          ],
        }
      }
      return { ok: true as const, result: buildContextMessagesFromData(data, { lorebookDiagnosticsMode: 'preview' }) }
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    }
  }, [open, activeChar, preset])

  const messages = preview?.ok ? preview.result.messages : []
  const totalChars = messages.reduce((sum, m) => sum + countChars(m.content).total, 0)

  return (
    <Modal open={open} onClose={onClose} title={`编排顺序预览 · ${preset.name}`} width="xl">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-tavern-border-soft bg-tavern-bg-soft p-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-tavern-text-muted">模拟角色：</span>
            {characters.length > 0 ? (
              <select
                className="select text-xs py-1"
                value={activeChar.id}
                onChange={(e) => setSelectedCharId(e.target.value)}
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            ) : (
              <span className="text-tavern-text-soft">{activeChar.name}</span>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3 text-tavern-text-soft">
            <span>共 {messages.length} 条消息</span>
            <span>总字符 <strong className="text-tavern-accent">{formatCharCount(totalChars)}</strong></span>
          </div>
        </div>

        {preview && !preview.ok ? (
          <p role="alert" className="text-xs text-tavern-danger p-3 rounded-lg border border-tavern-danger/40">
            预览构建失败：{preview.error}
          </p>
        ) : (
          <div className="max-h-[58vh] space-y-2 overflow-y-auto pr-1">
            {messages.map((message, index) => {
              const config = ROLE_CONFIG[message.role]
              const Icon = config.icon
              return (
                <div key={index} className="overflow-hidden rounded-lg border border-tavern-border-soft">
                  <div className={cn('flex items-center gap-2 px-3 py-1.5 text-xs font-medium', config.bg, config.color)}>
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{config.label}</span>
                    {message.debugSource?.label && (
                      <span className="px-1.5 py-0.5 rounded bg-tavern-bg-card/80 text-tavern-text-soft text-[0.6875rem] font-normal">
                        {message.debugSource.label}
                      </span>
                    )}
                    {message.isPrefill && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-500 text-[0.6875rem] font-normal">
                        <Sparkles className="w-3 h-3" />
                        回复预填
                      </span>
                    )}
                    <span className="ml-auto text-tavern-text-muted font-normal">
                      {formatCharCount(countChars(message.content).total)} 字符
                    </span>
                  </div>
                  <div className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 text-xs text-tavern-text-soft">
                    {message.content}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
