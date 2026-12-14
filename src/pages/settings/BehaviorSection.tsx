import type { ReactNode } from 'react'
import {
  Brain,
  Image as ImageIcon,
  Languages,
  LayoutTemplate,
  MessageSquareText,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { Toggle, SectionCard } from '../../components/common/SettingsShared'
import type { FrontendCardSettings, NarrativeMode, Settings } from '../../../shared/types'
import { NARRATIVE_MODE_OPTIONS, resolveNarrativeMode } from '../../../shared/narrativeMode'
import { resolveFrontendCardSettings } from '../../../shared/defaults'
import { useCharacterStore } from '../../store/useCharacterStore'

interface BehaviorSectionProps {
  settings: Settings
  updateSettings: (partial: Partial<Settings>) => void
}

interface BehaviorGroupProps {
  icon: ReactNode
  title: string
  description: string
  children: ReactNode
}

function BehaviorGroup({ icon, title, description, children }: BehaviorGroupProps) {
  return (
    <section className="overflow-hidden rounded-2xl border border-tavern-border-soft bg-tavern-bg-soft/35">
      <div className="flex items-start gap-3 border-b border-tavern-border-soft bg-tavern-bg-card/45 px-4 py-3.5">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-tavern-accent/15 bg-tavern-accent-soft text-tavern-accent">
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-tavern-text">{title}</h3>
          <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">{description}</p>
        </div>
      </div>
      <div className="divide-y divide-tavern-border-soft px-4">{children}</div>
    </section>
  )
}

function ToggleSetting({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    // 修复 L3：整行 label 可点击切换（button 为 labelable 元素，点击文本即触发）
    <label className="flex items-center justify-between gap-5 py-3.5 cursor-pointer">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-tavern-text">{label}</span>
        <span className="block mt-0.5 text-xs leading-relaxed text-tavern-text-muted">{description}</span>
      </span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </label>
  )
}

/** 显示与行为 */
export function BehaviorSection({ settings, updateSettings }: BehaviorSectionProps) {
  const narrativeMode = resolveNarrativeMode(settings.defaultNarrativeMode)
  const blurStrength = settings.coverBlurStrength ?? 8
  const frontendCards = resolveFrontendCardSettings(settings.frontendCards)
  const trustedCharacterIds = settings.trustedWidgetCharacterIds ?? []
  const characters = useCharacterStore((s) => s.characters)

  const updateFrontendCards = (partial: Partial<FrontendCardSettings>) => {
    updateSettings({
      frontendCards: {
        ...frontendCards,
        ...partial,
      },
    })
  }

  const revokeTrustedCharacter = (charId: string) => {
    updateSettings({
      trustedWidgetCharacterIds: trustedCharacterIds.filter((id) => id !== charId),
    })
  }

  return (
    <SectionCard title="显示与行为" icon={<Sliders className="h-4 w-4" />} storageKey="behavior">
      {/*
        两列布局按「内容高度」分列，而不是让三个分组在网格里自动流：
        原先 对话体验 / 角色表达 / 封面效果 依次排进 2 列网格时，封面效果会独占第二行左半格，
        右侧留下整块空白。这里左列放紧凑的 对话体验 + 封面效果，右列放纵向最长的 角色表达。
      */}
      <div className="mt-3 grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <BehaviorGroup
            icon={<MessageSquareText className="h-4 w-4" />}
            title="对话体验"
            description="控制回复呈现、阅读跟随和新会话的记忆习惯"
          >
            <ToggleSetting
              label="流式输出"
              description="生成时逐步显示回复，减少等待感"
              checked={settings.streamOutput}
              onChange={(streamOutput) => updateSettings({ streamOutput })}
            />
            <ToggleSetting
              label="自动滚动"
              description="回复生成期间自动跟随到最新内容"
              checked={settings.autoScroll}
              onChange={(autoScroll) => updateSettings({ autoScroll })}
            />
            <ToggleSetting
              label="新建对话默认开启长记忆"
              description="新建单聊和群聊时每 10 条自动总结；已有会话不受影响"
              checked={settings.defaultMemoryEnabled ?? false}
              onChange={(defaultMemoryEnabled) => updateSettings({ defaultMemoryEnabled })}
            />
          </BehaviorGroup>

          <BehaviorGroup
            icon={<ImageIcon className="h-4 w-4" />}
            title="封面效果"
            description="调整角色卡封面背景的景深和柔化程度"
          >
            <div className="py-3.5">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="cover-blur-strength" className="text-sm font-medium text-tavern-text">毛玻璃强度</label>
                <span className="rounded-md border border-tavern-border-soft bg-tavern-bg-card px-2 py-0.5 font-mono text-xs tabular-nums text-tavern-text-soft">
                  {blurStrength}px
                </span>
              </div>
              <input
                id="cover-blur-strength"
                type="range"
                min="0"
                max="30"
                step="1"
                value={blurStrength}
                onChange={(event) => updateSettings({ coverBlurStrength: Number(event.target.value) })}
                className="mt-3 w-full"
              />
              <div className="mt-3 grid grid-cols-4 gap-2">
                {[0, 8, 16, 24].map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`封面毛玻璃 ${value === 0 ? '关闭' : `${value}px`}`}
                    onClick={() => updateSettings({ coverBlurStrength: value })}
                    className={cn(
                      'rounded-lg border px-2 py-1 text-xs transition-colors',
                      blurStrength === value
                        ? 'border-tavern-accent/60 bg-tavern-accent-soft text-tavern-accent'
                        : 'border-tavern-border-soft bg-tavern-bg-card/45 text-tavern-text-muted hover:border-tavern-border hover:text-tavern-text',
                    )}
                  >
                    {value === 0 ? '关闭' : `${value}px`}
                  </button>
                ))}
              </div>
              <p className="mt-2.5 text-[0.6875rem] leading-relaxed text-tavern-text-muted">设为 0 时完全关闭封面模糊效果。</p>
            </div>
          </BehaviorGroup>
        </div>

        <BehaviorGroup
          icon={<Brain className="h-4 w-4" />}
          title="角色表达"
          description="设置新会话的叙事视角、内心想法和翻译方式"
        >
          <div className="py-3.5">
            <div className="mb-2.5">
              <p className="text-sm font-medium text-tavern-text">新对话默认叙事模式</p>
              <p className="mt-0.5 text-xs text-tavern-text-muted">只影响之后创建的单聊</p>
            </div>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="新对话默认叙事模式">
              {NARRATIVE_MODE_OPTIONS.map((option) => {
                const selected = narrativeMode === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-label={option.label}
                    aria-checked={selected}
                    onClick={() => updateSettings({ defaultNarrativeMode: option.value as NarrativeMode })}
                    className={cn(
                      'min-h-[76px] rounded-xl border px-3 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tavern-accent/50',
                      selected
                        ? 'border-tavern-accent/60 bg-tavern-accent-soft text-tavern-accent shadow-sm'
                        : 'border-tavern-border-soft bg-tavern-bg-card/45 text-tavern-text-soft hover:-translate-y-0.5 hover:border-tavern-border hover:bg-tavern-bg-hover/60',
                    )}
                  >
                    <span className="block text-xs font-semibold">{option.shortLabel}</span>
                    <span className="mt-1 block text-[0.625rem] leading-relaxed text-tavern-text-muted">{option.description}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <ToggleSetting
            label="内心想法默认展开"
            description="自动展开角色第一人称内心独白区域"
            checked={settings.autoExpandThought ?? false}
            onChange={(autoExpandThought) => updateSettings({ autoExpandThought })}
          />
          <ToggleSetting
            label="朗读内心想法"
            description="开启后，TTS 会连同角色内心独白一起朗读"
            checked={settings.ttsReadThought ?? false}
            onChange={(ttsReadThought) => updateSettings({ ttsReadThought })}
          />
          <div className="flex items-center justify-between gap-5 py-3.5">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-1.5 text-sm font-medium text-tavern-text">
                <Languages className="h-3.5 w-3.5 text-tavern-text-muted" />
                翻译目标语言
              </p>
              <p className="mt-0.5 text-xs text-tavern-text-muted">消息翻译功能默认使用的语言</p>
            </div>
            <select
              aria-label="翻译目标语言"
              value={settings.translationTargetLang || '中文'}
              onChange={(event) => updateSettings({ translationTargetLang: event.target.value })}
              className="input w-28 shrink-0 px-2 py-1.5 text-sm"
            >
              <option value="中文">中文</option>
              <option value="English">English</option>
              <option value="日本語">日本語</option>
              <option value="한국어">한국어</option>
              <option value="Français">Français</option>
              <option value="Deutsch">Deutsch</option>
              <option value="Español">Español</option>
              <option value="Русский">Русский</option>
            </select>
          </div>
        </BehaviorGroup>
      </div>

      {/* 前端美化卡与动态状态面板（双轨安全渲染） */}
      <div className="mt-4">
        <BehaviorGroup
          icon={<LayoutTemplate className="h-4 w-4" />}
          title="前端美化卡与状态面板"
          description="原生结构化动态状态卡零脚本自动渲染；社区 HTML/CSS 美化卡运行在零权限隔离沙箱中"
        >
          <ToggleSetting
            label="原生动态状态面板"
            description="自动解析 ```status / <status> 与行内状态语法，渲染主题适配的进度条、变化差值与快捷行动"
            checked={frontendCards.nativeStatusCardEnabled}
            onChange={(nativeStatusCardEnabled) => updateFrontendCards({ nativeStatusCardEnabled })}
          />
          <ToggleSetting
            label="社区 HTML/CSS 前端美化卡"
            description="在隔离沙箱中渲染消息内的 HTML/CSS 角色状态卡与精美排版块；含脚本卡片默认需按角色确认"
            checked={frontendCards.htmlCardEnabled}
            onChange={(htmlCardEnabled) => updateFrontendCards({ htmlCardEnabled })}
          />
          <ToggleSetting
            label="允许已信任角色的交互脚本卡片"
            description="关闭后所有 HTML 卡片仅允许以纯静态模式预览，禁止在沙箱内执行脚本"
            checked={frontendCards.allowSandboxedScripts}
            onChange={(allowSandboxedScripts) => updateFrontendCards({ allowSandboxedScripts })}
          />
          <ToggleSetting
            label="允许前端卡加载网络图片"
            description="默认仅允许本地内联 data: 图片以防止 IP / 像素追踪；开启后沙箱内允许加载 https 图片"
            checked={frontendCards.allowRemoteImages}
            onChange={(allowRemoteImages) => updateFrontendCards({ allowRemoteImages })}
          />
          <div className="flex items-center justify-between gap-5 py-3.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-tavern-text">活跃沙箱消息窗口</p>
              <p className="mt-0.5 text-xs text-tavern-text-muted">
                仅自动加载最近 N 条含前端美化卡的消息，更早的历史卡片自动折叠以节省内存（点击可展开）
              </p>
            </div>
            <select
              aria-label="活跃沙箱消息窗口"
              value={frontendCards.maxActiveSandboxes}
              onChange={(event) => updateFrontendCards({ maxActiveSandboxes: Number(event.target.value) })}
              className="input w-24 shrink-0 px-2 py-1.5 text-sm"
            >
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n} value={n}>{n} 条</option>
              ))}
            </select>
          </div>

          <div className="py-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="inline-flex items-center gap-1.5 text-sm font-medium text-tavern-text">
                  <ShieldCheck className="h-3.5 w-3.5 text-tavern-accent" />
                  已信任脚本前端卡的角色
                </p>
                <p className="mt-0.5 text-xs text-tavern-text-muted">
                  仅保存在本机设置中，不会随角色卡导入或导出传播
                </p>
              </div>
              {trustedCharacterIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateSettings({ trustedWidgetCharacterIds: [] })}
                  className="text-xs text-tavern-text-muted hover:text-tavern-danger transition-colors"
                >
                  全部撤销
                </button>
              )}
            </div>
            {trustedCharacterIds.length === 0 ? (
              <p className="text-xs text-tavern-text-muted/80">
                暂无已信任角色。首次遇到含交互脚本的社区卡片时，可在气泡内选择「仅本次运行」或「始终信任该角色」。
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {trustedCharacterIds.map((charId) => {
                  const char = characters.find((c) => c.id === charId)
                  const name = char?.name || charId
                  return (
                    <span
                      key={charId}
                      className="inline-flex items-center gap-1.5 rounded-full border border-tavern-border-soft bg-tavern-bg-card px-2.5 py-1 text-xs text-tavern-text-soft"
                    >
                      <span>{name}</span>
                      <button
                        type="button"
                        onClick={() => revokeTrustedCharacter(charId)}
                        aria-label={`撤销信任 ${name}`}
                        title={`撤销信任 ${name}`}
                        className="rounded-full p-0.5 text-tavern-text-muted hover:bg-tavern-danger/15 hover:text-tavern-danger transition-colors"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )
                })}
              </div>
            )}
          </div>
        </BehaviorGroup>
      </div>
    </SectionCard>
  )
}
