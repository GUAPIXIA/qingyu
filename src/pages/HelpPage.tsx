import { useState, useEffect } from 'react'
import { cn } from '../lib/utils'
import { logError } from '../lib/logger'
import { usePersistentState } from '../lib/usePersistentState'
import {
  Settings,
  MessageSquare,
  Keyboard,
  HelpCircle,
  BookOpen,
  Info,
  ChevronDown,
  Zap,
  FileUp,
  Brain,
  Palette,
  Layers,
  GitBranch,
  Languages,
  ScrollText,
  Type,
  Wand2,
  Command,
  Volume2,
  ExternalLink,
  Github,
} from 'lucide-react'

type TabKey = 'guide' | 'faq'

const GITHUB_PROJECT_URL = 'https://github.com/GUAPIXIA/qingyu'

const tabs: { key: TabKey; label: string; icon: typeof BookOpen }[] = [
  { key: 'guide', label: '使用指南', icon: BookOpen },
  { key: 'faq', label: '常见问题', icon: HelpCircle },
]

const steps = [
  {
    icon: Settings,
    title: '配置 AI 连接',
    where: '设置页 → AI 服务',
    desc: '选择 AI 提供商（OpenAI 兼容 / Claude / Gemini / Ollama），填写 API Key 与 Base URL，选择模型后保存。支持 DeepSeek、Kimi、智创聚合等兼容接口；本地模型可用 Ollama（默认 http://localhost:11434）。',
  },
  {
    icon: FileUp,
    title: '导入或创建角色',
    where: '角色管理页 → 导入 / 新建',
    desc: '点击「导入角色卡」即可同时选择单张或多张 PNG / JSON 角色卡（也支持直接拖入页面），自动提取内嵌世界书与备用问候语；也可以使用「制作角色卡」向导从零生成角色设定。',
  },
  {
    icon: MessageSquare,
    title: '开始对话',
    where: '点击角色卡片进入',
    desc: '点击角色进入对话页。Enter 发送、Shift+Enter 换行、Esc 停止生成。同一角色支持多会话，随时切换、重命名或删除。',
  },
  {
    icon: Layers,
    title: '解锁进阶功能',
    where: '角色设置 / 世界书页 / 群聊页',
    desc: '为角色挂载世界书、启用长记忆、套用预设；或创建群聊，让多个角色同场互动、自由发言或指定发言。',
  },
  {
    icon: ScrollText,
    title: '备份数据',
    where: '设置页 → 数据管理',
    desc: '所有数据仅保存在本地。定期导出完整备份（含角色、对话、设置、世界书、预设），重装或迁移时一键导入恢复。',
  },
]

const shortcuts: { key: string; desc: string }[] = [
  { key: 'Enter', desc: '发送消息' },
  { key: 'Shift + Enter', desc: '换行' },
  { key: 'Esc', desc: '停止生成 / 关闭弹窗' },
  { key: 'Ctrl + N', desc: '新建对话' },
  { key: 'Ctrl + E', desc: '导出当前对话' },
  { key: 'Ctrl + /', desc: '打开命令面板' },
  { key: 'Ctrl + Shift + C', desc: '复制最后一条 AI 回复' },
  { key: 'Tab / ↑↓', desc: '输入框命令补全切换' },
]

const features = [
  {
    icon: Layers,
    title: '多会话支持',
    desc: '同一角色可创建多个对话会话，支持切换、重命名、删除。每个会话独立保存消息记录。',
  },
  {
    icon: GitBranch,
    title: '对话分支',
    desc: '从任意消息创建新会话分支，保留该消息之前的历史。适合探索不同的对话发展方向。',
  },
  {
    icon: Brain,
    title: '长记忆功能',
    desc: '可开启长期记忆，手动或自动（每 N 条消息）由 AI 总结对话历史，并自动注入到新对话的上下文中。',
  },
  {
    icon: Languages,
    title: 'AI 翻译',
    desc: '角色卡编辑器内置 AI 翻译按钮，一键将英文角色卡翻译为中文，逐字段翻译并显示进度。',
  },
  {
    icon: ScrollText,
    title: '心理描写展示',
    desc: '<thought> 只表示当前角色用“我”表达的内心独白，会以独立折叠区块展示；模型自身的推理不会显示。',
  },
  {
    icon: Palette,
    title: '主题切换',
    desc: '支持深色/浅色/跟随系统三种主题模式，以及琥珀金、翡翠绿、深海蓝、玫瑰粉等多种主题色。',
  },
  {
    icon: Type,
    title: '字体自定义',
    desc: '对话页面支持自定义字体，内置 6 种常用字体（Arial、微软雅黑、宋体、黑体、楷体），也可上传 TTF/OTF 字体文件。设置页选择后即时生效，所有历史消息同步更新。',
  },
  {
    icon: MessageSquare,
    title: '群聊引用回复',
    desc: '群聊中 hover 任意消息点击回复按钮即可引用回复。发送后气泡顶部显示引用块，支持 @角色名 高亮显示和发送状态指示。',
  },
  {
    icon: BookOpen,
    title: '世界书（Lorebook）',
    desc: '根据对话关键词自动注入背景设定的动态知识库。角色卡可内嵌世界书，也可在世界书页独立创建与管理，支持分组、排序与嵌套。',
  },
  {
    icon: Wand2,
    title: '正则替换',
    desc: '输入/输出消息的正则规则引擎：文本清洗、语气统一、内容过滤。支持多阶段应用（text/markdown）与停止字符串。',
  },
  {
    icon: Zap,
    title: '快捷回复',
    desc: '预置常用消息模板。输入框输入 / 唤起命令列表，选择后自动插入模板内容，支持变量替换，适合常用指令与场景描述。',
  },
  {
    icon: Volume2,
    title: 'TTS 朗读',
    desc: 'AI 回复支持朗读，可选系统语音、Edge、OpenAI TTS 三种后端。对话页 hover 消息点击喇叭按钮即可播放。',
  },
  {
    icon: Command,
    title: '命令面板',
    desc: 'Ctrl+/ 打开命令面板，快速执行新建对话、导出当前对话、跳转页面等常用操作。',
  },
]

const faqs: { q: string; a: string }[] = [
  {
    q: '如何配置 API？',
    a: '进入"设置"页面，选择 AI 提供商（OpenAI 兼容 / Claude / Gemini / Ollama），填写对应的 API Key 与 Base URL（如需自定义），选择模型后保存即可。支持 DeepSeek、Kimi、智创聚合等兼容 OpenAI 接口的服务。',
  },
  {
    q: '如何导入角色卡？',
    a: '在「角色管理」页面点击「导入角色卡」按钮，选择单个或多个 PNG / JSON 文件即可自动识别导入；也可以直接将 PNG / JSON 角色卡文件拖入角色管理页面。支持 V1/V2/V3 角色卡格式。',
  },
  {
    q: '支持哪些 AI 模型？',
    a: '支持 OpenAI（GPT 系列）、Anthropic Claude、Google Gemini 以及本地 Ollama 模型。任何兼容 OpenAI Chat Completions 接口的服务均可通过自定义 Base URL 接入。',
  },
  {
    q: '数据存储在哪里？',
    a: '所有角色、对话、设置、世界书、预设均保存在本地 Electron 用户数据目录中（AppData/Roaming/light-tavern/）。数据完全本地化，不会被上传到任何服务器。API Key 使用系统级别加密存储。',
  },
  {
    q: '如何备份和迁移数据？',
    a: '在设置 → 数据管理页中可导出/导入完整备份（含角色、对话、设置、世界书、预设）。也可以单独导出角色卡为 PNG/JSON 格式进行分享。',
  },
  {
    q: '角色卡版本兼容情况如何？',
    a: '完全兼容 SillyTavern Character Card V1、V2、V3 格式。导入时自动提取内嵌世界书（character_book）、处理备用问候语（alternate_greetings）等字段。',
  },
  {
    q: '什么是世界书（Lorebook）？',
    a: '世界书是动态注入的角色设定增强系统。根据对话内容中出现的关键词，自动将对应的世界书条目注入到 AI 的上下文中，让 AI 在不同情境下获取更准确的背景知识。',
  },
  {
    q: '对话记忆是如何工作的？',
    a: '开启长记忆后，系统会定期（手动或自动）调用 AI 对对话历史进行总结，生成的摘要会作为"对话历史摘要"注入到后续对话的 system prompt 中，帮助 AI 在长对话中保持一致性。',
  },
  {
    q: '如何配置本地 Ollama 模型？',
    a: '在 ollama.com 下载并安装 Ollama，运行 ollama pull <模型名>（如 qwen2.5:7b）拉取模型。然后在设置页选择"Ollama"提供商，Base URL 填 http://localhost:11434，模型名填你拉取的模型名称即可。',
  },
  {
    q: 'API Key 是否安全？',
    a: 'API Key 使用系统级加密（safeStorage）存储于本地，不会明文写入配置文件，也不会被上传到任何服务器；导出备份时会自动剥离 API Key。',
  },
  {
    q: '什么是预设（Preset）？',
    a: '预设是一组可复用的生成参数方案（温度、Top-P、上下文长度、提示词等）。可在设置中创建预设并分配给角色，同一角色可快速切换不同预设体验不同生成风格。',
  },
  {
    q: '对话出错时如何排查？',
    a: '对话页会直接显示错误信息（连接失败、超时、配额不足等）。常见排查：确认 API Key 有效且额度充足、检查 Base URL 是否可达；使用本地模型时确认 Ollama 已启动并已拉取模型。',
  },
  {
    q: '什么是快捷回复？',
    a: '快捷回复是预置的消息模板。在输入框输入 / 可唤起命令列表，选择后自动插入模板内容，支持变量替换，适合常用指令、动作描写等重复内容。',
  },
]

export function HelpPage() {
  const [tab, setTab] = usePersistentState<TabKey>('help-active-tab', 'guide', {
    validate: (value): value is TabKey => value === 'guide' || value === 'faq',
  })
  const [openFaq, setOpenFaq] = usePersistentState<number | null>('help-open-faq', 0, {
    validate: (value): value is number | null => value === null || typeof value === 'number',
  })
  const [appVersion, setAppVersion] = useState('')

  useEffect(() => {
    window.api.app.getVersion().then(v => setAppVersion(v)).catch((e) => logError('HelpPage:getVersion', e))
  }, [])

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* 顶栏 + Tab 导航 */}
      <header className="flex items-center justify-between px-4 h-14 border-b border-tavern-border-soft bg-tavern-bg-soft shrink-0">
        <div className="flex items-center gap-4">
          <h1 className="font-display text-lg font-bold">帮助</h1>
          <nav className="flex items-center gap-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
                  tab === t.key
                    ? 'bg-tavern-accent-soft text-tavern-accent'
                    : 'text-tavern-text-muted hover:text-tavern-text hover:bg-tavern-bg-hover'
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto p-4">

          {/* ==================== Tab: 使用指南 ==================== */}
          {tab === 'guide' && (
            <div className="space-y-4">
              {/* 关于 */}
              <section className="card p-5">
                <h2 className="font-medium flex items-center gap-2 mb-4">
                  <Info className="w-4 h-4 text-tavern-accent" />
                  关于
                </h2>
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-12 h-12 rounded-xl bg-tavern-accent-soft flex items-center justify-center text-tavern-accent">
                    <Zap className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="font-display text-lg font-bold">轻语</div>
                    <div className="text-xs text-tavern-text-muted">版本 v{appVersion || '...'}</div>
                  </div>
                </div>
                <p className="text-sm text-tavern-text-soft leading-relaxed mb-3">
                  基于 SillyTavern 理念的 AI 角色扮演桌面客户端，专注于本地化、轻量级、开箱即用的角色扮演体验。
                  支持多种 AI 后端、角色卡导入与管理、多会话、长记忆、世界书等丰富功能。
                </p>
                <div className="flex flex-wrap gap-4 text-xs text-tavern-text-muted">
                  <span>角色卡格式：V1 / V2 / V3 兼容</span>
                  <span>数据存储：纯本地，无云端上传</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    window.api.app.openExternal(GITHUB_PROJECT_URL).catch((error) => logError('HelpPage:openGithub', error))
                  }}
                  className="mt-3 flex w-full items-center gap-2.5 rounded-lg border border-tavern-border-soft bg-tavern-bg-soft/60 px-3 py-2 text-left transition-colors hover:border-tavern-accent/40 hover:bg-tavern-accent-soft/45"
                >
                  <Github className="h-4 w-4 shrink-0 text-tavern-accent" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-tavern-text">GitHub 项目地址</span>
                    <span className="block truncate text-xs text-tavern-text-muted">{GITHUB_PROJECT_URL}</span>
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-tavern-text-muted" aria-hidden />
                </button>
                <div className="mt-3 px-3 py-2 rounded-lg bg-tavern-accent-soft/60 border border-tavern-accent/20 text-xs text-tavern-text-soft leading-relaxed">
                  💡 第一次使用？按下方"新手入门"完成前 3 步（配置连接 → 导入角色 → 开始对话）即可开始体验。
                </div>
              </section>

              {/* 新手入门 */}
              <section className="card p-5">
                <h2 className="font-medium flex items-center gap-2 mb-1">
                  <BookOpen className="w-4 h-4 text-tavern-accent" />
                  新手入门
                </h2>
                <p className="text-xs text-tavern-text-muted mb-3">按顺序完成以下步骤，即可从零开始使用轻语。</p>
                <div className="space-y-0">
                  {steps.map((step, idx) => {
                    const Icon = step.icon
                    return (
                      <div key={idx} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <div className="w-7 h-7 rounded-full bg-tavern-accent-soft text-tavern-accent flex items-center justify-center font-bold text-xs shrink-0">
                            {idx + 1}
                          </div>
                          {idx < steps.length - 1 && (
                            <div className="w-px flex-1 bg-tavern-border-soft my-0.5" />
                          )}
                        </div>
                        <div className="flex gap-2.5 pb-3.5">
                          <div className="w-8 h-8 rounded-lg bg-tavern-bg-hover flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4 text-tavern-accent" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="font-medium text-sm text-tavern-text">{step.title}</div>
                              {step.where && (
                                <span className="text-[0.625rem] px-1.5 py-0.5 rounded bg-tavern-accent-soft text-tavern-accent font-medium">
                                  {step.where}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-tavern-text-muted mt-0.5 leading-relaxed">
                              {step.desc}
                            </p>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>

              {/* 核心功能 */}
              <section className="card p-5">
                <h2 className="font-medium flex items-center gap-2 mb-4">
                  <Zap className="w-4 h-4 text-tavern-accent" />
                  核心功能
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {features.map((f, idx) => {
                    const Icon = f.icon
                    return (
                      <div key={idx} className="p-3 rounded-lg bg-tavern-bg-soft border border-tavern-border-soft">
                        <div className="flex items-center gap-1.5 mb-1">
                          <Icon className="w-3.5 h-3.5 text-tavern-accent" />
                          <span className="text-xs font-medium text-tavern-text">{f.title}</span>
                        </div>
                        <p className="text-[0.6875rem] text-tavern-text-muted leading-relaxed">{f.desc}</p>
                      </div>
                    )
                  })}
                </div>
              </section>

              {/* 快捷键 */}
              <section className="card p-5">
                <h2 className="font-medium flex items-center gap-2 mb-3">
                  <Keyboard className="w-4 h-4 text-tavern-accent" />
                  快捷键
                </h2>
                <div className="flex flex-wrap gap-3">
                  {shortcuts.map((s, idx) => (
                    <div key={idx} className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-tavern-bg-soft">
                      <kbd className="px-2 py-0.5 rounded bg-tavern-bg-hover text-tavern-accent text-xs font-mono">
                        {s.key}
                      </kbd>
                      <span className="text-xs text-tavern-text-soft">{s.desc}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* ==================== Tab: 常见问题 ==================== */}
          {tab === 'faq' && (
            <section className="card p-5">
              <h2 className="font-medium flex items-center gap-2 mb-4">
                <HelpCircle className="w-4 h-4 text-tavern-accent" />
                常见问题
              </h2>
              <div className="space-y-2">
                {faqs.map((f, idx) => {
                  const isOpen = openFaq === idx
                  return (
                    <div
                      key={idx}
                      className="rounded-lg border border-tavern-border-soft overflow-hidden"
                    >
                      {/* 修复 M9：手风琴补 aria-expanded/aria-controls，读屏可感知展开状态 */}
                      <button
                        onClick={() => setOpenFaq(isOpen ? null : idx)}
                        aria-expanded={isOpen}
                        aria-controls={`faq-panel-${idx}`}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-tavern-bg-hover transition-colors"
                      >
                        <span className="text-sm font-medium text-tavern-text">{f.q}</span>
                        <ChevronDown
                          className={cn(
                            'w-4 h-4 text-tavern-text-muted transition-transform shrink-0',
                            isOpen && 'rotate-180'
                          )}
                        />
                      </button>
                      {isOpen && (
                        <div id={`faq-panel-${idx}`} role="region" aria-label={f.q} className="px-3 pb-3 text-sm text-tavern-text-muted leading-relaxed">
                          {f.a}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
