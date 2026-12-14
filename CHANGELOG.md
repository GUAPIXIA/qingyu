# 更新日志

## [Unreleased]

## [0.26.0] - 2026-12-14

### 优化（单聊与群聊心理描写前端渲染对齐）

- **共用心理描写折叠组件**：新增 `src/components/chat/ThoughtBlock.tsx`（`ThoughtBlock` 与 `MessageEmptyFallback`），单聊 `MessageBubble` 与群聊 `GroupChatMessage` 共用同一套 `<thought>` 折叠区块 UI、展开状态初始化（`autoExpandThought`）、可选中样式与无障碍标签。
- **纯思考隔离与译文清洗对齐**：统一处理 `extractThought` 的 `isFallback` 场景，流式仅输出 `<thought>` 或无正文消息不再把内心独白泄漏/重复渲染到正文区；群聊同步补齐 `useMemo` 解析缓存、译文残留 `<thought>` 剥离及流式光标占位。

### 优化（全端视觉对比度、无障碍交互与 Apple HIG 改进）

- **对比度与语义 Token 升级**：全面校准深/浅双主题与六套强调色下的弱化文字、主按钮、状态色及开关轨道对比度（满足 WCAG 4.5:1 文本与 3:1 非文本图形标准）；用户/旁白气泡收敛至语义变量（`--bubble-user-*` / `--bubble-narrator-*`）并保持内容层不透明；补充 `prefers-reduced-transparency`、`prefers-contrast` 与 `prefers-reduced-motion` 完整回退。
- **字体排版与响应式缩放**：将持久性小字地板统一提升至 `0.8125rem` 并将固定 `px` 迁移为 `rem`，完整跟随三档字号缩放；内置本地品牌字体 `ZCOOLKuaiLe-Regular.ttf`。
- **键盘可达与浮层体系收口**：新增 `overlayRegistry.ts`（显式弹层注册表，全局 Esc 与 CSS 类名彻底解耦）与 `usePopoverKeyboard.ts`（下拉/弹出面板方向键循环、Esc 关闭与焦点归还）；全面补齐消息操作栏 `focus-within` 揭示、快捷设置抽屉、聊天/群聊/设置/世界书/预设等页面的点击热区与 `aria-*` 语义。

### 优化（默认跟随系统主题与启动防闪烁）

- **默认主题跟随系统**：`shared/defaults.ts` 默认主题调整为 `system`，首次启动自动适配系统明暗模式。
- **冷启动背景色持久化**：主进程窗口状态（`electron/features/windowState.ts`、`windowControls.ts`、`main.ts`）记录上次解析的明暗主题并应用于启动窗口背景色，消除应用启动瞬间的明暗闪烁。

## [0.25.0] - 2026-12-10

### 新增（条目化 Prompt 编排器与 SillyTavern 现代预设双向兼容）

- **模块化 Prompt 编排模型**：新增 `shared/chat-core/promptComposer.ts` 与 `shared/stPresetAdapter.ts`，支持 `promptEntries[]` 条目化编排（独立开关、拖拽排序、指定 `system / user / assistant` 角色、相对顺序或 `in-chat @ depth` 深度插入）以及高频社区宏（`{{original}}`、`{{lastUserMessage}}`、`{{lastCharMessage}}`、`{{random::...}}`、`{{pick::...}}`、`{{roll:...}}` 等）。
- **ST 现代预设双向兼容与 Assistant Prefill**：完整兼容导入/导出 SillyTavern Chat Completion 现代预设 JSON（导入时默认将 `maxTokens` 置 `0` 以沿用轻语动态输出预算并提示原上限）；支持末尾回复预填（Assistant Prefill），并在 Claude / OpenAI / Gemini 适配器内提供扩展思考冲突前置剥离与 400 无感降级保护。
- **预设页与快捷设置接入**：新增 `PromptEntryList` / `PromptEntryEditor` / `PromptOrderPreviewModal`，支持条目开关、编辑与组装顺序实时预览；对话页「快捷设置」同步提供常用条目快捷开关。

### 新增（安全沙箱化前端美化卡与动态状态面板）

- **双轨状态与前端渲染**：新增 `shared/chat-core/statusWidget.ts`、`widgetExtractor.ts` 与 `widgetSandboxHtml.ts`：
  - **轨 A（原生动态状态面板）**：升级顶部悬浮 `StatusBar` 与 `NativeStatusCard`，结构化展示分组属性、进度条、标签与折叠详情；
  - **轨 B（严隔离前端美化卡）**：新增独立 `qingyu-widget://` 自定义协议 + 严格 CSP + 无同源 `sandbox="allow-scripts"` iframe（`SandboxWidgetFrame`），支持社区 HTML/CSS/可选 JS 前端卡渲染（含最高 `8000px` 自适应高度、角色级脚本信任授权、悬停极简控制胶囊与 TTS 朗读自动去噪）。
- **社区 ST 前端卡兼容**：支持解析 ST 角色卡 `extensions.regex_scripts` 展示层正则与开场白/回复内嵌 HTML 片段，流式输出阶段提供未闭合防抖占位，绝不改写本地原始消息文本。

### 新增（单聊与群聊可视化对话分支树）

- **零迁移会话即分支与原子分叉**：新增 `shared/chat-core/branchTree.ts` 及主进程原子 `chat:forkSession` / `group:forkSession`（为分支消息分配独立新 ID 并记录 `originMessageId` 稳定溯源、重映射 `replyToId`、支持防剧透长记忆智能继承，以及默认安全重挂 / 可选级联删除）。
- **极简自上而下 Git-Graph 垂直轨道**：新增 `BranchTreeModal`、`BranchRailCell` 与 `BranchCompareDrawer`，采用纯 SVG 自上而下垂直泳道轨道（主干固定左列、子支 45° 向下分出、当前激活轨迹高对比双层描边、默认持久化「仅当前树」筛选），支持任意消息一键分叉、气泡内 `⑂ N 个分支` 快捷切换胶囊及 LCA 最近公共祖先双支并排对比。
- **快捷设置与群聊对齐**：将分支树入口收敛至「快捷设置 → 对话操作」、会话下拉底部与快捷键 `Ctrl+Shift+B`，单聊与群聊体验完全对齐；移除易与分叉混淆的冗余「设为存档点」入口，同时优化快捷设置抽屉滚动与单层卡片分区视觉。

### 新增（角色局部正则、`promptOnly` 双轨正则与深度窗口）

- **三轨阶段分离**：扩展 `RegexRule.stage` 为 `text`（保存时改写原文）/ `markdown`（仅显示层渲染）/ `prompt`（仅发给 AI 前无损清洗），并支持 `characterId` 角色隔离、`minDepth / maxDepth` 深度窗口、`trimStrings` 与 `{{match}}`；ST 角色卡导入自动映射 `markdownOnly` 与 `promptOnly` 脚本。
- **单/群聊无损清洗与联动清理**：单聊 `contextBuilder.ts`、群聊 `groupChatContext.ts` 与「查看上下文」预览统一按倒序深度执行 `prompt` 轨正则，剥离旧楼层状态栏/提示块且绝不修改落盘原文；删除角色时主进程 `character:delete` 自动联动清理该角色专属正则。
- **正则管理页升级**：`RegexPage.tsx` 新增三轨阶段切换、角色作用范围选择、深度窗口配置与按指定深度实时预览测试。

### 新增（自动前缀缓存与精确 Token 纯计量看板）

- **零配置自动前缀缓存（Prompt Caching）**：默认开启（`settings.promptCachingEnabled !== false`，可在「设置 → 生成规划」或用量页顶栏一键切换）；Claude 与 OpenRouter Claude 适配器自动在 `system` 与稳定历史锚点注入 `cache_control: { type: 'ephemeral' }`，遇到不支持缓存断点的第三方中转站报 400 时在首包前自动剥离重试（零重复计费）。
- **全平台缓存命中解析与纯计量看板**：统一解析 Claude（`cache_read_input_tokens` / `cache_creation_input_tokens`）、OpenAI（`prompt_tokens_details.cached_tokens`）、DeepSeek（`prompt_cache_hit_tokens`）与 Gemini（`usageMetadata.cachedContentTokenCount`），在单聊、群聊与主进程任务链路完整落盘（100% 兼容历史纯字符记录）；升级 `UsagePage.tsx` 为纯计量看板，展示总 Token（输入/输出/推理）、前缀缓存命中率进度条、字符数、调用次数、`Token / 字符` 日趋势图切换及含精确 Token 列的 CSV 导出。

## [0.24.0] - 2026-12-06

### 新增（对话 API 代理配置、单连接覆盖与不可达自动回退直连）

- **全局与单连接双层代理配置**：新增 `shared/proxy.ts` 与 `Settings.chatProxyUrl` / `Settings.chatProxyFallbackDirect`、`ConnectionProfile.proxyMode`（`inherit` / `direct` / `custom`）及 `proxyUrl`；支持 `http://`、`https://`、`socks5://`（含 `socks5h://` 及用户名密码认证与日志脱敏），本地环回地址（`localhost` / `127.0.0.0/8` / `::1` / `0.0.0.0`）自动绕过代理直连。
- **主进程代理转发与安全前置回退**：新增 `electron/services/proxyFetch.ts`，接入全部对话适配器（OpenAI 兼容 / Claude / Gemini / Ollama）、`ai.ts`、`toolLoop.ts`、`preload.ts` 及聊天/群聊/测试连接/拉取模型/辅助调用；完整支持 SSE/NDJSON 实时流式输出、`gzip`/`deflate`/`br` 解压、3xx 重定向与 `AbortSignal` 取消。开启「代理不可达时自动回退直连」（默认开）时，仅在连接代理端口失败且请求尚未发往上游前自动回退直连，绝不在请求发出后重试，避免重复计费。
- **设置页与模型页 UI 对齐**：「设置 → 网络」重排为与「显示与行为」一致的等高双栏卡片（「对话 API 代理」与「封面下载代理」并列，含状态胶囊、实时格式校验与回退开关）；「模型 → 对话 API」连接表单新增 `跟随全局 / 强制直连 / 自定义代理` 切换，点击「测试连接」即时生效；通用 `Toggle` 补充 `shrink-0`。
- **契约与测试**：`AIAPI.listModels` 新增可选 `proxyUrl` 参数并刷新 PC Agent 目录与能力矩阵；新增 `shared/__tests__/proxy.test.ts` 与 `electron/services/__tests__/proxyFetch.test.ts`（含本地 Mock HTTP / CONNECT / SOCKS5 代理、流式中止、防重复计费与回退测试），并扩充 `chatConnection`、`ai`、`SettingsPage`、`ApiPage` 用例。

### 新增（主题切换圆形扩散动画）

- **圆形扩散过渡**：新增 `src/lib/themeTransition.ts`，接入原生 `document.startViewTransition`，对 `::view-transition-new(root)` 执行 `400ms` `ease-out` 的圆形 `clip-path` 展开动画（终点半径取圆心到视口四角的最大欧氏距离）；鼠标点击以点击位置为圆心，键盘触发以按钮中心为圆心；关闭默认交叉淡入淡出与 `plus-lighter` 混合，过渡期间通过 `html.theme-transitioning` 临时屏蔽元素 `transition` 避免局部滞后或重影。
- **双入口与状态保护**：顶部自绘标题栏（`WindowCaption`）与设置页外观模式（`AppearanceSection` / `OptionGroup`）统一复用该过渡逻辑；实际明暗结果未变化、系统开启 `prefers-reduced-motion: reduce` 或 API 不可用时直接切换；连续快速点击时立即跳过旧过渡并进入 `120ms` 冷却直接提交目标主题（配合实时 store 读取与看门狗兜底），避免连续重建快照引发合成器黑屏或 `unhandledrejection`。顺带补齐 `src/lib/preview.ts` 的 `sessionSync` 预览 mock。
- **测试**：新增 `src/lib/__tests__/themeTransition.test.ts`；`WindowCaption.test.tsx` 增补按钮标签切换与键盘触发扩散测试。

### 优化（桌面端标题栏、侧栏收起态及全站表单控件细节）

- **标题栏与侧栏收起态**：`WindowCaption` 左上角调整为「`18×18` 品牌图标 + `12px` 轻语」固定左对齐（`padding-left: 14px`），不随侧栏收起/展开跳动；`Sidebar` 收起态底部保持垂直排布并统一「设置 / 展开侧栏」为 `h-9` 与 `18px` 图标，增加底部留白（`pb-3.5`）避免状态绿点贴底堆积。
- **统一原生下拉展开样式**：在 `src/index.css` 基于 `appearance: base-select` 与 `::picker(select)` 统一定制全站 `<select>` 弹出面板（圆角卡片、主题高亮与 `✓` 标记、细线箭头旋转动效、明暗 `color-scheme` 修正并兼容 `appearance-none` 自定义箭头）。
- **页面细节打磨**：收紧设置页顶栏分区标签间距并隐藏横向滚动条（`900×600` 最小窗口完整平铺无截断），状态胶囊改用语义主题变量（`.status-pill--*`）；统一全站 `input[type='range']` 滑动条与 `input[type='checkbox']` 复选框样式；对齐角色管理页顶栏/筛选栏控件高度（`38px`）与 `rounded-lg` 圆角；全球滚动条收细为 `6px`；适当压深浅色模式下 6 套主题强调色以提升白底可读性。

### 变更（世界书智能匹配零配置收敛）

- **默认开启 + 内置默认模型**：`semanticTrigger.enabled` 默认 true；设置迁移 v5→v6 仅认 `lexical` 为显式关闭，其余旧配置一律开启并映射 auto（远程 embeddings 绑定原值保留）。安装包内置 bge-small-zh-v1.5 签名离线包（+24.5MB），首启主进程静默备齐，准备期间聊天词法兜底不阻塞。迁移用户首进设置页给一条可关闭提示「智能匹配已默认开启，可在设置中关闭」（一次性，显式关闭用户不提示）。
- **设置主视图收敛**：「智能匹配」卡仅一个开关 + 一行状态（已关闭/准备中/已就绪/组件异常+点击修复）；向量来源、本地模型管理、自动索引等下沉「高级」折叠；相似度阈值固定按模型评测值自动校准，手动滑杆退场。
- **世界书页全自动化**：手动「生成语义索引」「批量启用语义」弹窗、未索引/过期/格式升级三类警告与进度条/取消 UI 退场；改被动状态行（更新中…/智能匹配已就绪·已索引 N 条）；未索引书与 v1 索引首开静默自动建立/升级；纯关键词书被动提示「当前条目仅关键词匹配，智能匹配不参与」，不再报工程词错误；「生成中文触发词」「AI 扩词」归并「AI 辅助」折叠。
- **措辞收敛**：用户面统一「智能匹配/世界书智能匹配」，向量/嵌入/索引/提供方等工程词仅高级区露出。
- **测试**：改写 migration（v6 + v5→v6 用例含迁移提示标记）、ApiPage（含 A4 toast 一次性消费）、LorebookPage（零配置四用例）、SemanticRetrievalSection（八用例）；新增断网全新安装服务级 E2E（`zeroConfigOfflineE2E.test.ts`：内置包静默备齐→真实 ONNX 建索引→语义命中，断言零设置零网络）；tsc/lint/gates/contracts/docs-index 全绿。实施记录见 `docs/方案/语义检索零配置收敛实施方案-2026-11-24.md` §12。

### 修复（对话页角色切换器排序与角色卡页面不一致）

- **现象**：角色卡页面把排序切成「创建时间」后，对话页顶栏的角色切换下拉仍按「最近更新」排列——同一份角色列表在两个入口顺序不同，切换角色时找不到预期位置。
- **根因**：排序规则只写在 `CharactersPage` 内部；`ChatHeader` 的角色下拉直接遍历 store 里的 `characters`（置顶 + `updatedAt` 倒序），没有读取角色卡页面的排序偏好，因此用户改了排序只影响角色卡页面。
- **修复**：新增 `src/lib/characterOrder.ts` 抽出共用规则（置顶优先，其后 `updatedAt` / `createdAt` / `name`），排序键沿用角色卡页面持久化的 `characters-sort-key`；角色卡页面改为调用 `sortCharactersForDisplay()`，对话页角色切换器用 `readCharacterSortKey()` + 同一函数排序，两处顺序从此一致。
- **测试**：新增 `src/lib/__tests__/characterOrder.test.ts`（默认/脏值回退、置顶优先、三种排序键、不修改入参）；`ChatHeader.test.tsx` 增补「角色切换下拉沿用角色卡页面排序（置顶 + 持久化排序键）」用例。

## [0.23.0] - 2026-11-17

### 修复（角色卡毛玻璃开关导致卡片跳位）

- **现象**：角色卡页面点封面右上角的「毛玻璃」开关，卡片会跳到列表最前面（排序为「最近更新」时）并打乱其他卡的位置。
- **根因**：`patchCharacter` 本意是局部更新展示字段且不改 `updatedAt`，但主进程 `character:save` 处理器无条件执行 `character.updatedAt = Date.now()`，而 `updatedAt` 正是角色卡列表的排序键；落盘后主进程又广播 `characterChanged`，渲染层重新拉取列表并按新时间戳排序，于是卡片跳位。
- **修复**：`character:save` 新增可选参数 `options.touchUpdatedAt`（默认 `true`，保持原有行为），仅当显式传 `false` 时保留原 `updatedAt`；渲染层 `patchCharacter` 一律传 `{ touchUpdatedAt: false }`。毛玻璃开关因此不再改变顺序，同时也避免了封面 `?v=updatedAt` 版本戳变化引起的封面图重载闪烁。
- **测试**：`electron/ipc/__tests__/character.test.ts` 增补「传 `touchUpdatedAt: false` 保留原 `updatedAt`」「未传 options 仍更新时间戳」；`src/store/__tests__/useCharacterStore.test.ts` 增补 `patchCharacter` 用例（列表顺序不变、`updatedAt` 不刷新、落盘参数为 `touchUpdatedAt: false`）。
- **契约**：`CharacterAPI.save` 签名新增可选 `options`，`pnpm pc-agent:catalog` 已重新生成动作目录与能力矩阵。

### 修复（朗读跳过图片/音频等非文本内容）

- **问题**：消息正文可能夹带 markdown 图片、内嵌 `<audio>` / `<img>` 标签、base64 data URI 或裸链接；朗读会把 URL/标签/base64 一起送去 TTS，既读不出内容，也可能触发接口体积或内容限制（如 DeepSeek 64 KiB 请求体上限与内容审核）。
- **修复**：新增 `src/lib/ttsText.ts` 的 `sanitizeTtsText()`，朗读前统一清洗：移除 data URI、裸 URL、markdown 图片、HTML 标签、代码块与强调标记，链接保留文字，压缩空白（复用 `shared/chat-core` 的 `stripMarkdownNoise`）；原文与译文都走同一清洗。清洗后为空（纯图片/音频/代码消息）时不发起朗读，改为提示「这条消息没有可朗读的文字」。
- **测试**：新增 `src/lib/__tests__/ttsText.test.ts`（7 条：图片/音频/URL/代码/标点保留/纯媒体）；`MessageActionBar` 新增「朗读前剔除图片/音频/链接」与「仅有图片/音频的消息不发起朗读并提示」。

### 修复（朗读跟随译文显示）

- **问题**：消息朗读固定读 `message.content`，气泡切到译文后点朗读仍读原文（外语），与屏幕内容不一致。
- **修复**：`MessageActionBar` 新增 `translatedText` 入参，由 `MessageBubble` 按与 `displayContent` 相同的口径传入（内存翻译优先、持久化 `message.translation` 回退，含语言/来源校验）；显示译文时朗读译文，译文为空或仅含 thought 时回退原文，避免「点了没声音」；按钮标题同步为「朗读译文」。原文朗读仍遵循「朗读内心想法」设置。
- **测试**：`MessageActionBar` 新增「显示译文时朗读译文」用例；`MessageBubble` 新增「显示译文时朗读译文（TTS 与屏幕内容一致）」集成用例（切到译文后朗读请求的文本为译文）。

### 新增（DeepSeek TTS 提供商）

- **设置 → 模型 → TTS 新增「DeepSeek TTS」**：接入 DeepSeek 官方语音合成（`POST {baseUrl}/v1/tools/tts`，2026-11 随「全家桶应用 API」上线）。请求体只有 `text` + `voice_id`（没有 model / speed 字段），响应是未压缩 wav；音色仅 `stella`（海星·女）/ `tide`（暗潮·男），语种按文本自动识别；接口单次上限 10,000 计费字符（汉字算 2 字符）。默认端点 `https://api.deepseek.com`，兼容填写带 `/v1` 或整条端点。
- **消息朗读按句切分**：DeepSeek 走「逐句合成、顺序播放」——wav 未压缩（24 kHz/16-bit/单声道约 48 KB/s），整段合成首包慢，长回复单条 base64 可达数十 MB；切分后首句即可出声，暂停/继续作用于当前句，停止会中止整个队列。单句超过 180 字符时硬切；其余 provider 仍为整段合成。
- **契约**：`TTSModelConfig` / `TTSOptions` 的 provider 联合新增 `deepseek`；`tts:speak` 返回值新增可选 `audioMime`（DeepSeek 为 `audio/wav`，其余网络 provider 为 `audio/mp3`），渲染层按 MIME 播放，不再把 wav 当 mp3；`pnpm pc-agent:catalog` 已重新生成动作目录与能力矩阵。
- **测试**：新增 `src/lib/__tests__/ttsChunks.test.ts`（分句与硬切边界）、`src/components/chat/__tests__/MessageActionBar.test.tsx`（deepseek 接线：provider 参数、逐段请求、wav MIME、停止中止队列）与 `src/components/api/__tests__/TTSModelsSection.test.tsx`（设置项：默认端点/音色、无模型参数、测试连接走 deepseek）；`electron/ipc/__tests__/tts.test.ts` 补请求构造、baseUrl 归一化、截断、400/401、空音频与音色表。
- **验证**：`pnpm check` / `pnpm lint` / `pnpm build` / `check:pc-agent` / `check:contracts` / `check:forwarders` 通过，`pnpm test` 全绿；用无效 Key 实测 `POST /v1/tools/tts` 返回 401（路由存在、鉴权头格式正确），**完整合成未验证**（本机没有可用的 DeepSeek API Key），首次配置请在设置页点「测试连接」确认 Key、端点与音色。

### 新增（状态图标形变动画）

- **接入 morphicons**：新增 `src/components/common/MorphingIcon.tsx`（对 `morphicons/react` 的统一封装），状态对图标在原地切换时按弹簧物理做 SVG 路径形变，替代原来「两个 lucide 组件条件渲染」的硬切换；默认 `reducedMotion="user"`，系统开启「减弱动态效果」时退化为瞬时切换。图标数据从 `lucide` 包按需导入（`lucide-react` 组件不暴露 `IconNode`），其余图标继续用 `lucide-react`，仅新增两个 devDependency：`morphicons@2.0.2`、`lucide@0.511.0`（与 `lucide-react@0.511.x` 同源）。
- **已替换位置**：标题栏主题切换（Sun↔Moon）与最大化/还原（Square↔Copy）、消息朗读三态（Volume2↔Play↔Pause）、角色卡毛玻璃开关（Eye↔EyeOff）、对话 API / TTS / 视觉 / 生图页密钥显隐（Eye↔EyeOff）、TTS 试听（Play↔Square）、侧栏收起（PanelLeftClose↔PanelLeft）、折叠箭头（ChevronRight/Down/Up：正则分组、世界书条目、预设 AI 生成/高级参数、本地模型任务中心、设置页与身份页的分区卡片，后者由 CSS `rotate-180` 改为形变旋转）。
- **未替换（有意保留）**：单聊/群聊输入框的「发送↔停止」仍是两个独立按钮（底色、禁用语义、实心方块图标都不同，合并会改交互结构），不参与形变。
- **验证**：`pnpm check` / `pnpm lint`（0 error）/ `pnpm test` / `check:gates` / `check:docs-index` / `check:contracts` 全绿，`pnpm build` 通过；新增 `MorphingIcon` 用例覆盖渲染与瞬时切换。

### 优化（侧栏导航图标区分）

- **群聊图标**：侧栏「角色卡」与「群聊」原来是 `Users` / `UsersRound`，16px 下几乎同形；「群聊」改用 `MessagesSquare`（双气泡，与「对话」的单气泡构成「单聊 / 群聊」的常规对照），「角色卡」保留 `Users`。

### 变更（侧栏改为「常用常驻 + 更多收纳」）

- **信息架构**：移除「核心 / 资源 / 服务 / 系统」四个可折叠分组（4 行分组标题 + 14 个同权入口是"看着乱"的主因），改为三段常驻 + 一个溢出浮层：
  - 会话：对话、群聊；
  - 资料：身份、角色卡、世界书、预设（角色卡移到世界书上方）；
  - 服务：模型；
  - 更多浮层：快捷回复、正则、MCP、用量、公告、帮助——点击或 Enter 打开，Escape / 点击空白 / 导航滚动 / 切页 / 收起侧栏时自动关闭，打开后焦点落在首个入口；
  - 底部（展开态）：**设置 / 帮助 / 公告** 三个图标按钮并排（无文字，悬停有 title），四个按钮同排均布、收起贴右（与导航右边缘对齐，宽度收窄时间距同步收紧）；下方单独一行显示连接状态（绿点 + 当前**模型名**，未连接显示「未连接」，新版本红点保留在设置图标上）。
  - 底部（收起态）：不追加帮助 / 公告，仍为「设置 → 展开 → 连接状态点」竖排；帮助 / 公告在该状态下回落到「更多」浮层（展开态浮层只保留快捷回复 / 正则 / MCP / 用量，避免重复入口）。
- **视觉**：展开宽度 224px → **160px**（收起态 64px 不变）；入口左内距 8 → 16px、行高 34 → 38px、图标与文字间距 10 → 12px（留白比例参考抖音 Web 侧栏：图标中心约在面板宽度的 1/5 处）；导航顶部留白 10 → 20px（与窗框拉开距离）；激活态从「色条 + 卡片底 + ring + shadow」四个信号收敛为「白底 + 左侧 2px 强调条 + 图标强调色」；分区之间只用 1px 发丝线，不再有分组标题与折叠箭头；收起态为 40px 图标轨（底部自上而下：设置 / 展开 / 连接状态点），同样可打开「更多」浮层。
- **测试**：`Sidebar.test.tsx` 重写为新结构（当前项高亮、更多浮层展开/导航/Escape/收起态可达、状态行模型名、版本红点、画板保存门禁），`pnpm check` / `pnpm lint` / `pnpm test` 全绿。

### 优化（设置页改为横向分区标签，去掉第二列目录）

- **布局**：设置页原先在主侧栏右边还有一列 176px 的竖排分区目录（软件更新 / 模型 / 外观 / 行为 / 生成规划 / 网络 / 数据管理），与主侧栏叠成「两层竖排导航」；改为「标题 + 横向分区标签」合并为一排的顶栏（省掉一整行），内容区直接使用整幅宽度，窄窗口下标签栏可横向滚动。
- **细节**：当前分区随内容滚动高亮（重写 scroll-spy：取「已滚过容器顶部的最后一个分区」，较原「顶部 80–200px 窗口」更稳定），高亮标签会自动滚入标签栏可视区；标签沿用图标 + 13px 文字 + accent-soft 激活底色。
- **测试**：`SettingsPage.test.tsx` 17 条保持全绿（导航仍为 `role="navigation"` + 「设置分区」label，首个入口仍是「软件更新」，`settings-updater` 仍是内容区第一个分区）。

### 修复（侧栏收起状态重启后被重置）

- **问题**：点击「收起侧栏」后状态只存在内存（`useUIStore.sidebarCollapsed` 初始值写死为 `false`），切页没问题，但重启应用后又变回展开。
- **修复**：收起状态读写 `localStorage['sidebar-collapsed']`（与群聊列表收起的既有做法一致）；`toggleSidebar` / `setSidebarCollapsed` 都会落盘，启动时按上次选择初始化。
- **测试**：新增 `src/store/__tests__/useUIStore.test.ts` 5 条（toggle/set 写入、重新初始化后恢复、无记录时默认展开、群聊列表持久化键互不影响）。

### 新增（界面选项持久化：重启后保持上次选择）

- **通用能力**：新增 [`src/lib/usePersistentState.ts`](src/lib/usePersistentState.ts)（`usePersistentState` / `usePersistentSet`，落 localStorage，支持枚举脏值校验、集合过滤与数量上限），界面偏好统一走这个 hook，不再逐处手写 localStorage。
- **主窗口**：新增 `electron/features/windowState.ts`，退出时保存窗口尺寸 / 位置 / 最大化，启动时恢复；显示器变化导致坐标出界时回落默认尺寸（避免窗口开在屏幕外），并做最小尺寸收敛与损坏文件兜底。
- **页面选项**：角色卡页视图（网格/列表）与排序方式、API 页子标签（对话 API / TTS / 生图 / 识图 / 语义检索）、帮助页标签与展开的 FAQ、设置页当前分区（再次进入自动滚回上次位置）。
- **展开 / 筛选状态**：世界书条目展开、MCP 卡片展开、正则分组折叠、会话切换器排序、记忆面板历史筛选、世界书调试筛选。
- **清理**：删除 `useUIStore` 中未被任何组件使用的 `contextPanelOpen / toggleContextPanel / setContextPanelOpen` 死代码。
- **测试**：新增 `usePersistentState.test.tsx`（7 条）、`windowState.test.ts`（6 条）与 ApiPage / HelpPage 的「重启后仍停在原标签」用例；受影响页面测试补 `localStorage.clear()` 隔离。全量 `pnpm test` 312 文件 / 3947 条通过。

### 修复（设置页「显示与行为」两列留白）

- **问题**：「显示与行为」里的三个分组（对话体验 / 角色表达 / 封面效果）在 `xl` 两列网格里按 DOM 顺序自动排布，「封面效果」落到第二行左半格，右侧留下整块空白，卡片底部明显不平衡（设置页内容区改为全宽后更明显）。
- **修复**：改为显式两列——左列放紧凑的「对话体验 + 封面效果」，右列放纵向最长的「角色表达」，消除半行空白；窄屏（单列）顺序为 对话体验 → 封面效果 → 角色表达。

### 修复（「下一步方向」在长记忆改写世界状态后消失、自动生成静默失败）

- **现象**：开启「下一步方向」后，回复刚出来时三个方向卡片正常，几秒后整块消失（消息正文一个字都没变）；有时自动生成失败既没有卡片、也没有任何提示。
- **根因**：方向来源指纹把整段消息列表与会话易变字段（`memoryCurrentState` / `narrativeMode` / `personaId`）一并纳入。后台自动长记忆在回复后几秒改写世界状态，渲染层 `matchesFeatureSource` 随即失配、卡片整块消失；主进程 `commitFeatureResult` 在锁内用磁盘数据复核同一指纹，长记忆先落盘时方向提交被判失效，自动链路静默丢结果。
- **修复**：来源指纹收敛为「产生它的那条消息」（`message` 模式，只看该消息自身）；会话级变化（叙事模式 / 世界状态 / 身份）不再让方向失效，改为静默换一批（`refreshSingleDialogueDirections` / `refreshGroupDialogueDirections`）——旧方向在新结果到达前保持可见，失败也不清空、不闪空。
- **失败可见与手动重试**：自动链路失败弹出「下一步方向生成失败」提示；最新一条可操作回复下新增「生成方向」按钮（单聊气泡内、群聊消息内同款），不依赖卡片已存在，点它即可补生成。
- **世界状态刷新**：单聊改世界状态、群聊改世界状态、自动长记忆（单聊 `runMemorySummary` / 群聊长记忆总结）落盘后，世界状态变化即触发静默换一批。
- **结束原因收紧**：只有 `length` / `content_filter` / `tool_calls` / `cancelled` / `network_error` 才丢弃方向结果；`unknown`（服务端未返回 `finish_reason`，部分 OpenAI 兼容实现如此）不再一律丢弃，修复这类连接永远生成不出方向。
- **附带**：`withoutDirections` 换方向时同时清掉 `dialogueDirectionsSource`，不留旧来源。
- **测试**：新增 `src/store/__tests__/dialogueDirectionsResilience.test.ts`、`src/store/__tests__/sessionWorldStateDirectionRefresh.test.ts`；`MessageBubble` / `GroupChatMessage` 补「生成方向」入口用例。

### 修复（英文撇号被对白渲染改写成引号）

- **问题**：`remark-roleplay` 为识别对白把 CJK 引号统一归一化成 ASCII 双引号，但随后把归一化后的文本写回了 AST，导致英文里的 `I've` / `you'll` 渲染成 `I"ve` / `you"ll`，引号配对也随之错位。
- **修复**：归一化只用于「检测」对白区间，输出仍按原文索引切片；`'` 不再参与归一化。
- **测试**：`remark-roleplay.test.tsx` 补「英文撇号原样输出」用例。

### 变更（对话页状态条不再常驻世界书）

- **变更**：对话页顶部状态条原先列出所有勾选生效的世界书，属于「上下文配置」而非对话内容，常驻会挤占正文首屏，也和输入区快捷设置里的世界书勾选重复；一并去掉 `lorebook.list()` 这次 IPC 与全量列表解析。状态条现在只展示从 AI 回复里解析出的状态项，没有状态项时不占位。
- **测试**：新增 `src/components/chat/__tests__/StatusBar.test.tsx`（状态项解析、无状态项不渲染）。

### 修复（续写结果结构未闭合）

- **问题**：续写模型常在台词中途停笔，留下未闭合的引号 / 括号 / 书名号或奇数星号（如 `…清了清嗓子说：“那就来吧。`），而完整性判定只看句末标点，这类文本会被当作完整句写回输入框。
- **修复**：复用 shared `closeDanglingMarks()` 做确定性闭合兜底——按缺口补闭合符，末尾只剩开符号时删掉开符号（不补空标记对），幂等；`useChatInputState` 在写回前统一调用。
- **测试**：shared `textMetrics.test.ts` 补 7 条闭合用例，`useChatInputState.test.ts` 补「续写结果补齐未闭合引号」。

### 优化（角色卡小卡片标签行）

- **问题**：8 列超宽布局下小卡只有约 168px，底部「时间 + 标签」挤成一行，标签被压缩到只剩「ca…」这类碎片，长标签折行还会把同排卡片撑得高低不齐。
- **修复**：小卡固定单行、首个标签保宽其余截断，标签数 1 → 2；用容器查询（`@container`）按卡片实际宽度切换——窄于 185px 只显示 1 个标签，剩余计数同步为 `+N`；小卡去掉时间行（空间留给标签），中/大卡保持原样。

## [0.22.0] - 2026-11-04

### 变更（无边框窗口与新样式）

- **无边框窗口**：Windows 下隐藏原生标题栏与窗口按钮，新增 30px 自绘小标题栏（应用窗口图标、深浅色主题切换、最小化/最大化/关闭；最大化/还原图标随窗口状态同步，全屏自动隐藏；非 Windows 保持原生标题栏，浏览器预览不渲染）。
- **悬浮顶栏与输入区**：对话/群聊顶栏改为居中悬浮胶囊，输入区与消息列同宽；两者两侧背景透明，对话内容可从下方滚过，首条消息从胶囊下方开始、末条消息可滚到输入区上方，不再被整条底色遮挡。
- **顶栏控件统一**：角色与身份切换器头像/字号一致，全部控件统一 36px 高并对齐中线；叙事模式与画板改为纯图标（不再随宽度显示文字）；字符数垂直居中。
- **侧栏**：移除品牌/UP 主/版本信息块，导航直接从分组开始；分组标题放大提亮；收起态图标菜单贴顶；新版本提示改为「设置」入口小红点。
- **群聊列表**：收起状态持久化，切换页面或重启应用后保持上次选择。
- **快捷设置面板**：分区标题、字号与控件尺度统一放大（说明文字 10/11px → 11.5/12px、正文 12px → 13px，图标按钮/开关/操作按钮加大），修复变量色透明度类失效导致的默认灰边框与透明背景，危险按钮、分区卡片配色恢复一致。
- **输入体验**：输入胶囊聚焦态改为灰色柔光描边；发送按钮标题补充「Enter」快捷键提示。
- **群聊与单聊能力对齐**：群聊会话自动标题、开场白支持角色卡备选开场白（详见下方「变更（群聊与单聊能力对齐）」）。

### 修复（顶栏叙事模式切换器选中态蓝色描边）

- **问题**：单聊顶栏叙事模式切换器的选中按钮带有一圈浅蓝色描边/阴影（`ring-tavern-accent/35` 属于「变量色 + 不透明度」写法，Tailwind 不会生成该色值，`ring-1` 回退成默认蓝色 `rgb(59 130 246 / .5)`）。
- **修复**：选中态移除 ring 与 shadow-sm，仅保留强调色浅底与图标着色；`focus-visible` 描边改用 `color-mix` 生成的强调色，深浅色主题下均不再出现蓝色。群聊叙事模式切换器同步处理。

### 修复（群聊单发言者归属与供应商控制标记）

- **共享子模块升级**（`shared` 指针更新）：群聊单发言者模式新增前缀/分段治理（`extractSpeakerSegments` / `stripLeadingSpeakerPrefix`），剥离模型仿写的【角色名】前缀、丢弃串场成员段；新增供应商标记清洗（`<ds_safety>`、`<budget:…>`、`@@…@@`、`[[…]]` 等）与「只有 thought / 安全判定 / 模型规划」时的失败判定，主仓 `messageFinalizer` 已消费对应共享 API。

### 新增（群聊初始化 AI 前置设定）

- **共同场景前置设定**：群聊可让 AI 阅读全体成员角色卡，找出时间/地点/世界规则等初始环境冲突，生成一段群聊级「共同场景」；仅用户点击才发起，结果可编辑、可重新生成、可清除；字段随群聊保存（`GroupChat.groupPreamble`，群级、PC 本地数据）。
- **每轮上下文注入**：共同场景在 `group.systemPrompt` 之后、成员卡之前注入每轮群聊系统提示，并声明「用户手写 System Prompt > 共同场景 > 角色卡场景」优先级；与 `scenarioInjectionMode` 正交，有画板位置关系时地点/时间以画板为准；字段为空时不注入（输出与旧版本逐字一致）。
- **开场二选一**：初始化后可选「系统开场」（AI 依据共同场景生成一段旁白，确认后以 narrator 消息作为第一条消息插入）或「默认开场」（沿用现有角色卡开场白选择）；系统开场失败可重试或改选默认开场。
- **入口与设置**：空状态「统一初始环境（AI）」、开场白弹窗内入口、设置面板「群聊前置设定」区块（失焦保存/清除/成员变化提示/空会话用系统开场开始）；入口均为手动，不自动弹；无 API 时禁用生成并提示配置。
- **共享逻辑**：`shared/groupInitPreamble.ts` 负责提示词构建/解析/清洗/长度校验；`group_init`/`group_opening` 登记任务预算（正文体量默认 700/900）与生成入口冻结清单。
- **验证**：`pnpm check` / `pnpm lint`（0 error）/ `pnpm test`（303 文件、3889 passed / 4 skipped）/ `check:docs-index` / `check:contracts` / `check:boundaries` 全绿；chat-core 与群聊上下文 golden 保持绿。真实模型首轮环境一致性对照与实机走查列入运行期观察（见[实施报告](docs/报告/群聊初始化AI前置设定实施报告-2026-11-02.md)）。

### 修复（群聊消息变量占位符未展开）

- **群聊开场白**：插入前按「会话人设 → 默认人设 → 全局用户名」与角色名替换 `{{user}}`/`{{char}}`（与单聊 `insertGreetingMessage` 同口径），开场白选择器预览同步展开；修复角色卡自带占位符被原样落库并显示的问题。
- **系统开场旁白**：生成预览与落库前替换 `{{user}}`（及 `{{char}}` 成员名拼接），消息正文不再出现占位符；`__narrator__` 消息在群聊历史上下文中按「旁白」归属，不再被标注/注入「未知角色」。
- **历史数据兜底**：旧数据中已落库的占位符消息在显示时按当前群聊用户上下文展开（不重写数据库），两个已知历史消息即时恢复正常显示。
- **验证**：新增共享/聊天/插入/显示兜底测试；`pnpm check` / `pnpm lint` / `pnpm test` 全绿。

### 变更（群聊与单聊能力对齐：自动标题 / 备选开场白）

- **群聊会话自动标题**：群聊一轮回复收尾且用户消息达到 4 条后，按单聊同口径异步生成 2–8 字会话标题（沿用设置「自动标题」开关）；仅默认标题（`默认会话` / `新对话 N`）且未生成过时触发，用户手动改名的标题不会被覆盖；提交经 `group:commitFeatureResult` 校验 `expectedTitle` 与来源后写 `title/titleGenerated/titleRevision`，失败静默、不阻塞对话。
- **群聊开场白支持备选开场白**：角色卡 `alternateGreetings`（含译文）纳入群聊开场白选择器，与单聊口径一致；`groupOnlyGreetings` 仍优先；空会话自动弹窗与空状态入口同步识别备选开场白，修复“角色卡只有备选开场白时群聊没有开场白可选”。
- **验证**：新增群聊标题 runner（含阈值/防重/来源校验）、开场白来源解析、选择器与页面用例；`pnpm check` / `pnpm lint`（0 error）/ `pnpm test`（306 文件、3910 passed / 4 skipped）全绿。

## [0.21.0] - 2026-11-01

### 修复（输入续写：四档长度控制与用户视角）

- **问题（单角色 100 轮实测暴露）**：①严格落档率仅 58%（短句 96% / 小段 76% / 展开 40% / 长篇 20%），展开与长篇系统性写不到下限；②11% 的回合因「长度修复后仍不合格」被放弃、只保留原输入；③16% 的续写替角色行动/说话（沉浸式下应只写用户侧）。
- **提示词**（`shared/chat-core/aiInputHelper.ts`）：续写长度指令加入硬性下限（未达到下限前不得收尾）、分段配额（展开每段约 90–140 字、长篇每段约 110–160 字），并把「自然完成即收尾」改为「达到下限后才允许收尾」；长度修复指令给出缺口字数并要求至少写到下限。
- **补足链路**（`src/components/chat/useChatInputState.ts`）：先接缝去重再补足，避免补足结果被接缝裁剪到下限以下；新增「近下限补足」——完整但低于下限时，用 assistant 预填 + 继续指令最多补写三次，超过上限时按句边界收束，必要时二次压缩；修复失败但原文可用时保留原文交给补足，补足后仍不完整才保留原输入并提示。
- **用户视角守卫**（`shared/chat-core/aiInputHelper.ts` + `useChatInputState.ts`）：续写提示词显式加入「只写用户自己的动作、对白、观察和感受，不得以角色名或她/他为主语展开角色行为」；新增 `detectCharacterVoiceViolation` / `buildVoiceRepairInstruction` / `stripCharacterVoiceSentences`，沉浸式续写检测到越权时以低温最多重写两次，仍越权则按句删除角色侧叙述兜底。
- **实测（修复后，同口径 100 回合 / deepseek-v4.1-flash）**：四档严格落档 **100% / 100% / 100% / 100%**（各 25/25，综合 100%），放弃 **0** 次、替角色行动 **0** 次、截断 **0** 次；修复前基线为 58%、11 次、16 次。补写共 32 次、视角重写 0 次；续写平均耗时 3.0 / 4.0 / 6.6 / 11.6 s（档位越高越慢，含补写调用）。
- **验证**：`pnpm check`、`pnpm exec eslint`（改动文件）、`pnpm exec vitest run`（`aiInputHelper` / `useChatInputState` 87 项、chat-core golden 34 项）全绿；chat-core golden fixture 已按新提示词/修复文案重新生成。

### 变更（PC／安卓解绑 · 第一批：工程外围）

- **分支策略落定**：新建 `android-compat` 分支冻结解绑前的完整安卓兼容状态（含跨端同步链路）；`main` 开始移除对安卓端的兼容。第一批只处理工程外围（子模块／CI／版本线／公告服务／联验脚本／文档与矩阵），跨端同步链路（`electron/bridge`、配对与同步中心、`relay-server`）作为第二批单独提交；`clientKind` 等跨端契约类型位于 shared 子模块仓，另行处置。
- **子模块解绑**：移除 `android` 子模块与 `.gitmodules` 条目；本地 `android/` 目录保留为 `qingyu-android` 独立仓工作区并加入 `.gitignore`（不再进入 `git status`）。
- **CI**：删除 `ci.yml` 的 Android 作业（单测／lint／assembleDebug）与 `release.yml` 的 APK 发布作业；版本单源门禁改为只校验 PC `package.json` 与 `CHANGELOG.md`。
- **版本线**：`scripts/version.mjs` 收敛为 PC 单端（删除 Android TOML／README／CHANGELOG 读写、`android` 命令与 `--sync-android`），`package.json` 删除 `version:android`。
- **公告服务**：`/api/version` 与后台版本面板不再包含 `androidVersion`／`androidChangelog`／`androidDownloadUrl`，`app_config` 默认值不再写入 `android_*`（存量库历史行保留但不读写）。
- **联验脚本**：删除 MuMu／ADB 相关脚本（`mumu-*.cjs`、`diag-lan-inject.cjs`、`lan-mumu-e2e.ts`、`lan-hold.ts`）、parity 矩阵生成器（`refresh-parity-matrix.mjs`、`_gen-parity-md.mjs`）与已无清单文档的 `s9-07-legacy-purge-check.mjs`；`regenerate-roleplay-fixture.ts` 不再跨仓写 android 副本；`g2-progress.ts` 删除 `--android-ok`；`clean.ps1` 移除 Gradle 产物条目。
- **文档**：移除安卓独立客户端方案族（阶段 0–9 执行文档与 S9-* 清单）、13 份 `Android独立客户端重构阶段*` 报告、阶段 2–9 验收报告、能力矩阵三件套、ADR-001／002／007、`规范/模拟器环境-备忘录.md` 与 2 份 compose 阶段收口（phase0／phase3）；仓库拓扑文档重写为[「PC + shared」双仓](docs/架构/仓库拓扑-PC与Shared双仓-2026-10-14.md)，同步修正文档索引与失效链接。历史归档、`报告/LAN联调取证-*` 与降级为历史参考的[安卓重构总方案](docs/方案/安卓独立客户端与主动同步重构总方案-2026-09-16.md)保留。

### 变更（PC／安卓解绑 · 第二批：跨端同步链路）

- **桥接层移除**：删除 `electron/bridge/`（安卓伴侣端 REST/WS 桥接、`/sync/v1` 路由、配对与 mDNS 服务身份）；主进程不再注册 bridge／syncLan／syncCenter IPC，preload 不再暴露 `bridge`／`syncLan`／`syncCenter`，设置页「同步中心」分区（QR 配对、授权窗、冲突与设备管理）整体退场。
- **同步链路模块**：删除 `electron/ipc/{syncCenter,syncLan}.ts`、`electron/domain/{syncLanAuth,firstSyncPlan,serverTransport,syncSummary,upgradePrecheck}.ts` 及其单测；设置变更总线删除 `android:<deviceId>` 来源标记（原为桥接层防回环），只保留 PC 本地保存来源。
- **relay-server 退场**：删除 `relay-server/` 整包（HTTPS/WSS 中转、Postgres 迁移与 RLS 跨租户门禁）及其 pnpm workspace 条目、CI `relay-lint-and-unit` 作业与锁文件条目。
- **依赖收敛**：移除仅桥接层使用的 `bonjour-service`／`express`／`express-rate-limit`／`qrcode`／`ws` 与对应 `@types/*`（`pnpm-lock.yaml` 同步刷新）。
- **文档**：ADR-005／006／009／010 与 `报告/LAN联调取证-*`、`报告/MuMu真机LAN联调取证-*` 退场；ADR 索引（现行 4 条：003／004／008／011）、文档索引、推送／更新／门禁规范与仓库结构表同步。
- **边界说明**：`shared` 子模块内的跨端契约（`ExposedAPI.bridge/syncLan/syncCenter`、`sync-core`／`sync-crypto`、`clientKind`）与 `tools/gen-sync-crypto-fixtures.ts` 属 shared 独立仓范围，本次未改动；PC 内核写路径（`syncDomainService`／`syncMeta`／`syncHealth`／`deviceIdentity`）与 `/sync/v1` 之外的本地同步域行为保持不变。

验证：pnpm check / lint（0 error）/ test（含覆盖率门禁）/ check:gates / check:contracts / check:docs-index / check:pc-agent 全绿；公告服务测试通过；`pnpm install --frozen-lockfile` 与 CI 工作流 YAML 解析通过

### 变更（PC 端移除费用提醒）

- 移除设置「生成规划」的「费用提醒」开关卡片与 `WalletCards` 图标；固定区保留思考强度／连续性保护／自动补全结尾。
- 移除快捷设置「回复长度」中的预算提醒分支（原「本轮回复预算较充足…」文案）；**硬上限安全校验 `riskMessage` 与默认篇幅文案保持不变**。
- 移除 settings 迁移中的 `costReminderEnabled` 归一化及对应测试断言，PC 代码不再读写该字段。
- 边界：`costReminderEnabled` 仍声明于 `shared/types.ts` 并在 `shared/defaults.ts` 默认为 `true`（shared 子模块属独立仓，本次未改动），新建设置文件中仍会带该键但已无读取方；如需彻底清理需在 shared 仓提交并 bump 子模块指针。
- 文档：[PC 生成入口冻结清单](docs/方案/PC生成入口冻结清单-2026-09-13.md) 同步（费用提醒条目退场）。

验证：pnpm check / lint（0 error）/ test（296 文件 3780 用例，0 失败）/ check:gates / check:contracts / check:docs-index / check:pc-agent 全绿

### 修复（依赖安全：CI 审计门禁转绿 + spatial-board CI 修复）

- **修复前** `pnpm audit --registry=https://registry.npmjs.org`：4 critical / 56 high / 31 moderate / 3 low（94 项）；**修复后**：0 critical / 1 high（登记豁免）/ 2 moderate。
- **直接依赖**：`electron` `^43.4.0 → ^43.8.0`（沙箱不继承、协议处理器跨源读、preload 代码缓存投毒 3 条 high）；`adm-zip` `^0.6.0 → ^0.6.1`（解压炸弹绕过、保留 SUID/SGID 提权等 4 条 high，备份导入入口）；`vitest`／`@vitest/coverage-v8` `^3.2.7 → ^4.1.12`（vitest 4 不再依赖 tinypool，消除 2 条 critical RCE）。
- **传递依赖**（`pnpm-workspace.yaml` overrides 统一抬升，全部同大版本内）：`sharp` 0.35.5、`js-yaml` 4.3.2、`proxy-addr` 2.0.8、`shell-quote` 1.11.0、`fast-uri` 3.1.8、`@xmldom/xmldom` 0.8.15／0.9.12、`axios` 1.20.0、`undici` 6.28.1、`joi` 17.13.8、`browserslist` 4.28.7、`source-map-js` 1.2.2、`http-cache-semantics` 4.3.0、`brace-expansion` 1.1.21／2.1.7／5.0.12、`ejs` 3.1.10、`qs` 6.16.0、`ip-address` 10.7.1、`postcss` 8.5.23。
- **登记豁免／保留**：`braces<=3.0.3`（GHSA-vfj7-8cjw-p6xm）写入 `auditConfig.ignoreGhsas`——npm 官方最新仅 3.0.3（公告要求的 3.0.4 未发布），仅 dev 构建链 `tailwindcss > chokidar` 使用、无运行时暴露面，上游发版后应移除；`sprintf-js`、`postcss-selector-parser`（需跨大版本 6→7）保留为 moderate。
- **spatial-board CI 修复**：该工作流 `npm test` 在 Linux CI 必然失败（`TS2307 node:fs`／`TS2304 __dirname`）——根因是 `spatial-board` 未声明 `@types/node`，本地靠父目录 `node_modules/@types` 兜住、CI 只在该目录 `npm ci` 故缺失；已补 `@types/node` 并刷新其 `package-lock.json`。
- **测试框架适配**：`electron/ipc/__tests__/tts.test.ts` 的用例内 `vi.unmock` 提升到文件级（vitest 4 告警、vitest 5 起报错）。
- 验证：`pnpm check`／`lint`（0 error）／`test:coverage`（296 文件 3780 用例，vitest 4）／`build`／`electron-build`／各门禁／公告服务测试全绿；`pnpm install --frozen-lockfile` 通过；**本地复现 CI 两条审计命令（critical 与 high）均 exit 0**。

### 变更（清理：一次性排障脚本 / 无引用依赖 / 文档对齐）

- **删除 11 个一次性排障文件**：`tools/debug-{aad,b64,cross,cross2,entity,gcm,gcm2,gcm3,gcm4,gcm-tag}.ts` 与 `tools/gcm-vector.json`。它们是 2026-09 跨端同步加密（AES-256-GCM／ECDH／AAD／Base64 差异）的排障材料，只打印诊断信息、无测试与构建消费者，且其排障对象已随 2026-10-14「移除安卓端兼容」第二批整体退场；处置依据与取回方式见 [tools/README.md](tools/README.md)（归档方案 C03 登记的「登记用途 → 验证消费者 → 归档或清理」，本次按清理执行，跨端契约样本仍在 shared 仓，文件可从 git 历史取回）。
- **移除 2 个无引用依赖**：`rehype-raw`（原始 HTML 渲染已按 XSS 修复刻意移除，README 却仍宣称启用）、`@testing-library/user-event`（全仓 0 引用）。
- **纠正审计启发式的两处误判（经核证保留，未删）**：`@xyflow/react` 是根 vite **多入口构建** `spatial-board/index.html` 的必需依赖（CI 的 build-windows 作业在无 board node_modules 的情况下正是靠它构建成功）；`babel-plugin-react-dev-locator` 由 `vite.config.ts` 以 Babel 插件名 `'react-dev-locator'` 字符串引用（`QINGYU_DEV_LOCATOR=1` 时启用），源码里搜不到包名并非未使用。
- **文档对齐**：README 技术栈的 Markdown 行不再宣称 `rehype-raw`，并注明原始 HTML 不渲染；目录树删除已退场的 `electron/bridge/`，`domain/` 描述改为「逐域写入口、事务、恢复与写路径收口」；[server/.env.example](server/.env.example) 补登记 4 个此前只出现在代码里的变量（`DB_DATA_DIR`／`DB_PATH`／`UPDATES_DIR`／`TRUST_PROXY`）及其默认值。
- **去悬挂 TODO**：`electron/chat/compaction.ts` 中自 0.12.1 挂到 0.20.0 的 `TODO(0.12.1)` 改写为显式「已知限制」说明（终态任务记录可能先于引用它的消息被保留期清理；若要收口需先为 messages 建 `generationTaskId` 索引）。

验证：pnpm check / lint（0 error）/ test（296 文件 3780 用例，0 失败）/ build / electron-build / check:gates / contracts / docs-index / pc-agent 全绿；`pnpm install --frozen-lockfile` 通过

## [0.20.0] - 2026-10-05

### 新增

- **外部 Agent 调用/测试工具包（`tools/pc-agent`）**：让终端 CLI 与外部 MCP 都能真实驱动、测试轻语 PC 功能。动作目录以 `shared/ipc-api.ts` 为单一真源（254 个契约成员登记齐全、`unregistered=0`），Session Host 常驻持有 Playwright/Electron 句柄并经 Windows 命名管道服务，CLI 与 MCP 共用同一执行路径（双入口逐项等价）。内置 19 条测试旅程（单聊/角色/群聊/世界书/预设/用量/日志/正则/快捷回复/画板 iframe/真实本地向量模型与取消路径/环境探测等），配套 `pnpm check:pc-agent` 契约漂移门禁（CI 独立步骤）与生成式能力矩阵。
- **真实模型与真实生图/语音验证**：本地向量模型（推理、异步索引、语义检索与**取消索引**）、小米 MiMo `mimo-v2.6-pro` 真实生成（终态/用量/消息归属/事件分页/**取消生成**）、ComfyUI 真实出图、edge TTS 真实合成，均已跑通并留证。
- **导出/导入支持显式路径（免系统对话框）**：角色卡（JSON/PNG/封面/批量）、世界书、预设、快捷回复、备份（zip/json）的导出与导入新增可选路径参数（导出 `targetPath`、导入 `sourcePath`）；**传入路径时不弹系统对话框**，直接读写该路径，供外部 Agent / 自动化端到端调用。不传路径时行为完全不变（仍弹对话框，保持原有交互）。`exportCover` 与 `preset/quickReply` 导出现在同样回传 `path`。`file.selectImage` 与 `font.select` **故意不提供路径参数**——它们是「仅允许读取对话框选择过的路径」的白名单闸门，加参数会打开任意文件读取面。
- **TTS 新增小米 MiMo 提供商**：设置 → API → TTS 新增「小米 MiMo TTS」提供商，可直接用小米 MiMo 语音合成朗读。与既有 OpenAI 兼容 TTS 不同，小米走 `POST {baseUrl}/chat/completions`（文本在 `messages[role=assistant].content`，音频参数在 `audio:{format,voice}`，音频数据在响应 `choices[0].message.audio.data`），因此实现为独立适配器而不是复用 `/audio/speech`。内置 9 个官方音色（`mimo_default`、冰糖、茉莉、苏打、白桦、Mia、Chloe、Milo、Dean），默认端点 `https://api.xiaomimimo.com/v1`、默认模型 `mimo-v2.5-tts`；「测试连接」改为真实合成一句短语音（同时验证 Key、端点与音色）。消息朗读、试听、音色下拉与配置列表标签均已接入该提供商。参考[小米 MiMo TTS 接口文档](https://mimo.mi.com/static/docs/api/audio/tts.md)。

### 修复

- **外部 IPC 写入的设置不再被渲染层旧值覆盖（F1）**：应用退出前无条件 `flushSettings()`，会把渲染层内存里的旧设置整份写回磁盘，覆盖由外部 Agent 经 IPC 写入的更新（实测 `theme=light` 在重启后被改回 `dark`）。现引入本地脏标记 `_dirty`：只有用户操作产生的改动才在退出前写盘，落盘成功后清除。
- **外部 IPC 写入的数据不再要求重启才能看到（F3）**：主进程侧的写入（外部 Agent / 导入）此前不触发任何界面刷新。现新增 `character:changed` / `settings:changed` 广播（与既有 `session:updated` 同一套机制），并在会话新建/改名/删除后广播；渲染层订阅后重新拉取角色、会话与设置（设置在本地有未保存改动时不重载，避免与 F1 竞争）。
- **消息缺字段不再击穿整页（F4）**：不完整消息（缺 `timestamp`/`images`/`isEditing`）会让 `date-fns.format(undefined)` 抛 `RangeError: Invalid time value`，触发整页「页面渲染异常」。现双层加固：写入边界补齐三个字段，格式化入口（`formatTime`/`formatDateTime`/`formatRelativeTime` 与书签调试面板）对无效时间戳一律降级为空串。
- **重命名不存在的会话不再静默成功（F2）**：`renameSession` 此前 `if (session)` 无 else，外部调用方会拿到“成功”却什么都没发生。现与 `updateSession` 一致地抛「会话不存在」，并对非字符串标题报参数错误。
- **会话切换器下拉项可被可靠定位与点击（F5）**：下拉项与触发器同为 `button` 且名称都可能是当前会话标题，无障碍与自动化都无法区分；且条目名称带 `(N条)` 后缀，按标题精确匹配必然失败（实测真实鼠标序列下点击超时）。现面板加 `role="menu"` + 名称、条目改 `role="menuitem"` 并用 `aria-label` 提供干净标题（条数后缀标记 `aria-hidden`），当前项带 `aria-current`。
- **Edge TTS 配置不再被静默改写成系统语音**：`loadSettings` 每次加载都会把已有 TTS 模型的 `provider: 'edge'` 无条件改写为 `'system'`，而 `edge` 在 3.2-A 之后已是正式提供商（设置界面可选、`edgeSpeak` 有实现与测试、消息朗读按 edge 分支播放），因此用户配好的 Edge TTS 会在下次启动后被改写、并随任意一次保存落盘。现改为只在**旧单字段** `ttsProvider: 'edge'`（3.2-A 时代 `edge` 仅作系统引擎占位值）时迁移为 `system`，已有模型数组不再改写；历史数据的一次性迁移仍由主进程版本化迁移链负责。

## [0.18.0] - 2026-09-20

### 新增

- **PC 界面动效体系统一**：新增 `--motion-fast` / `--motion-base` / `--motion-slow` 三档时长与标准、出场、弹性三组缓动曲线，按钮、弹层、侧栏、页签与本地模型任务中心改用 GPU 友好的过渡属性（只过渡颜色、背景、边框、透明度与位移），短反馈更快、面板稍缓，减少界面切换的生硬感。

- **世界书语义索引收口**：世界书条目按「标题 + 别名 + 摘要 + 正文」构造稳定检索文档并分块向量化，禁用条目、常驻条目与仅关键词模式不进入索引；条目保存后自动比对语义字段变化、统一失效旧向量并调度重建（不再以远程索引是否存在作为是否失效的前置条件）。语义阈值判定（自动 / 手动）下沉为两端共享的纯逻辑（`shared/chat-core/embeddingPolicy`），桌面设置页与 Android 使用同一套阈值决策。

- **发送前语义预取并行化**：单聊发送前的世界书语义命中与记忆事实检索改为并行发起（两者互不依赖），不再把两次嵌入往返串行压在主请求之前。

- **跨端共享导出与候选语义**：会话导出（Markdown / JSON）与消息候选（swipe）语义提取为 `shared/chat-core` 纯逻辑，PC 与 Android 以同一份生产实现作为黄金 fixture 的 oracle，避免两端导出文件内容与消息数量、顺序出现差异。

- **PC 动态上下文 W10 设置、预设迁移与诊断**：默认回复长度移入对话快捷设置；设置中心“生成规划”保留思考强度、连续性保护、自动补全结尾与费用提醒，高级区提供按连接启用的输入/输出能力覆盖、能力来源/置信度、门控探测重置、分类用量及最后一轮 reasoning/body 计划与实际对照。快捷设置删除重复的只读采样区、最大 Token 档位/输入框及完整端点展示，输出硬上限集中到预设高级参数；行为设置对正常数据不再显示“新版管线”说明，只在检测到 legacy 数据时提供一次性恢复入口。诊断 IPC 不暴露 API Key、完整端点、requestId、正文或磁盘路径。settings 唯一迁移链升至 v4：`maxTokens=0` 保持自动，用户正数硬上限完整保留，只有内置旧快捷值映射篇幅偏好，旧 `maxContext` 默认只能收紧、显式启用能力覆盖后才可放大，旧世界书比例仅留迁移记录；legacy 与 8192 通用安全阀继续保留。详见 [W10 实施报告](./docs/报告/PC端动态上下文W10设置预设迁移与诊断实施报告-2026-09-14.md)。

- **生成链路重构前遗留清理·C 线（提示词与观测基线）**：① 主对话「本轮回应范围」补连续性约束——不得与最近对话的既有事实、已完成动作或已说过的信息矛盾或重复（`buildMainChatOutputPrompt`，对应 S10 单聊连续性 3/11 问题）；② 群聊点名/轮询人称表述澄清——对白必须是该角色自己的第一人称、动作/神态可用第三人称叙述（`shared/groupChatPrompt` 与 `buildGroupNarrativeModePrompt` 群聊叙事边界），评测 focus 与结构化判据同步，消除「全篇第一人称」歧义；③ thought 评测口径与 `thoughtContract.ts` 强契约对齐——每轮缺失或多组 `<thought>` 由 warn 改为 fail，LLM 评审 `thought_ok` 同步「缺失视为 false」；④ 基线口径冻结：`shared/generationBaseline.ts` 固化 G2「500 次有效生成」分母（主对话 + 供应商有响应，排除 aux/后台任务/error），`scripts/generation-baseline.ts` 扩展 terminationCause/attempts/token 分位与 provider×model×task 分组报告。真实模型复测（C1 三用例 / C3 出现率）待模型额度后执行。

- **方案文档：推理门控与降级闭环（对话输出弹性约束·阶段8，待实施）**：针对真实使用中残留的「推理已占满模型输出硬上限」失败模式，新增[阶段8方案](./docs/方案/对话输出弹性约束阶段8推理门控与降级闭环方案-2026-09-13.md)——把现行"猜测式推理余量"改为四个机制：① 统一 `ReasoningGate` 档位（off/low/standard/full）翻译为各供应商的推理控制参数（`thinking:disabled` / `reasoning_effort` / `budget_tokens` / `thinkingConfig`），让推理上限由服务端强制执行；② (provider+model) 级运行时能力探测与持久化（参数 400 降级表、聚合端静默忽略 disable 的流级标记、未知模型出现 reasoning 即自动建档）；③ 流式提前中止——正文未出现且推理越过观测线即止损，不再等满输出上限；④ 空正文降档重试闭环——仅在可见正文为空时自动降一档重试至多一次，有正文的 `length` 仍走既有收尾器。同时修复现状缺口：`recentReasoningTokens` P90 估计从未接线（contextBuilder 未传参）、Gemini 未下发任何 thinkingConfig、o 系硬编码 `'medium'`、Claude `maxTok/3` 比例猜测。本期仅方案与索引落档，未改动代码。

- **统一异常终止链路与跨端收口（对话输出弹性约束·阶段7.1–7.3）**：① 新增应用层终止原因 `GenerationTerminationCause` 与统一终止结果（`shared/types.ts` / `shared/generationTermination.ts`），与供应商 `finishReason` 分离、互不覆盖；`finalizeGenerationTerminalResult` 成为所有异常终止的唯一收口入口——桌面单聊空闲超时与普通 `ai:error`、群聊点名/轮询/自由发言错误、Bridge partial error 的半截正文一律先经统一最终处理管线（稳定边界收束）才允许保存，错误与超时提示只写 `generationError`/`generationNotice`（`⚠️` 文案写进正文的旧行为全面移除），无可用正文一律不创建空 AI 消息；新增 `requestId + terminalState` 一次性终止状态机（含 `claimUserStop` / `claimGroupUserStop`）：迟到 chunk/done/error 全部忽略、同一 requestId 最多落盘一次，用户停止保留已显示正文，停止字符串命中不再误标“已停止生成”。② thought 角色第一人称心理语义固化为唯一共享来源 `shared/thoughtContract.ts`（单聊与群聊上下文共同消费，禁止模型推理/规则分析/上下文复述）；新增 PC/Android 共享语义分块契约 `shared/fixtures/roleplay-blocks.json`（31 样本）与 Kotlin 等价移植 `RoleplayBlocks.kt`，两端测试读取同一 fixture 逐条比对；Android 单聊与群聊气泡正式按 `contentRenderMode='blocks'` 渲染语义分块（@提及高亮保留），旧消息安全回退 Markdown。③ 后台结构化生成接入 `BackgroundGenerationProfile`（memory / compression / title / direction）：压缩与标题触顶或结构残缺时丢弃结果且不破坏原数据、方向保持一次“只补结构”短修复、长记忆摘要与事实提案分别判断完整性；观测记录新增 `taskType` 与 `terminationCause`（默认不落正文与提示词）；自动补尾只对 `provider_length` 开放且每条消息至多一次，补尾期间用户停止立即取消并保留稳定前缀，同一模型连续失败两次本次会话关闭自动补尾。详见[阶段7实施报告](./docs/报告/对话输出弹性约束阶段7实施报告-2026-09-13.md)。

- **S10 真实模型复测（thought 修复后）**：评测脚本新增 `group`（点名 / 轮询 / 自由发言）与 `stream`（流式推理隔离）批次、S10 检查项（thought 第一人称与无计划/规则复述、供应商推理隔离、全局叙事第三人称）、按模型名选择适配器并适配阶段3 `AICompletion` 契约；按复测清单用 `deepseek/deepseek-v4-pro` 实测单聊 5+5、群聊 3×5、流式 2、续写 4×2 与 14 项确定性检查——四项新增检查全部通过（thought 出现即合规 3/3、推理在 chunk/正文/TTS/记忆上下文 0 泄漏、旁白第三人称 5/5、群聊结构 15/15）。同时发现：低用户硬上限 + 推理共享模型会整轮空响应（`riskNotice` 已计算但无界面消费）、thought 出现率降至 3/28、单聊连续性 3/11 与续写 2/8 属模型质量问题。详见 [S10 真实模型复测报告](./docs/报告/S10真实模型复测报告-2026-09-12.md)。

- **用户篇幅意图与场景系数接入（S5）**：新增 `detectUserLengthIntent`（只识别“简短回答 / 一句话 / 详细说说 / 展开讲”等明确词组，普通叙述不误触发）与 `resolveSceneFactor`（首轮开场 1.15、明确转场 1.25、短问句 0.85，其余 1），接入 `resolveChatRequestPlan`——本轮软区间与请求预算随用户意图/场景同步变化（“一句话回答”优先于会话的“展开”设置），`ResponsePolicy.source` 新增 `user`；识别结果写入阶段0观测（`responseIntent` / `sceneFactor`）便于核对误判。
- **Android 消费结构化收尾状态（S6）**：移动端 Message / GroupMessage DTO 新增 `generationNotice` / `generationError` / `contentRenderMode`（缺省 null，兼容旧 PC 返回与旧缓存），Room 缓存升到 v7（仅 ALTER `cached_messages` 三列，outbox 与 task_cursors 不动）；单聊与群聊气泡下方按 PC 同义文案展示“⚠️ 生成中断：… / ℹ️ …”，超时与收尾状态在两端语义一致；Bridge 落盘时同步写入收尾提示字段。语义分块在移动端明确降级为 Markdown 兼容渲染（渲染文本一致，仅样式差异），字段先落库保证跨端协议一致。
- **群聊语义分块支持 @提及高亮（S7）**：把提及识别抽成 `splitMentionSegments` 纯文本分段（长名优先，正则特殊字符按字面量处理），Markdown AST 插件与 blocks 渲染路径共用同一规则，新消息与旧消息的提及显示一致，且不恢复原始 HTML 注入。

- **灰度开关与契约清理（对话输出弹性约束·阶段六）**：设置页新增「生成管线」开关（`Settings.generationPipeline`，默认 unified）——legacy 一键回退旧链路：预设 `maxTokens` 直用、注入旧【正文排版协议】、跳过收尾器与补尾、新消息不标记语义分块并恢复说话人前缀补齐；回退不删除任何新设置与会话数据。旧链路的固定 8192 特判与旧格式协议已在前序阶段删除，本阶段移除失效的 `ChatParams.allowTruncatedOutput` 字段（length 不再抛错后无消费方）及其全部调用点；评测脚本新增 `v-pipeline-flag` 用例（unified/legacy 预算与标记断言），文档索引新增实施报告。

- **群聊与 Bridge 收尾对齐（对话输出弹性约束·阶段四）**：群聊三条生成链路（点名/轮询/自由发言）与 Bridge 单聊生成全部接入与桌面单聊相同的结构化完成事件与 shared 收尾器——结束原因随完成事件透传，残缺正文回退稳定句界、必要时至多一次短补尾；错误分支与单聊 R2 对齐（正文保留在 content、失败原因记 `generationError`，不再把 ⚠️ 拼进正文；超时保留稳定前缀）；收尾提示走中性 `generationNotice` 展示。所有入口的结束状态与收尾行为一致，正文后处理不再有各端复制的实现。

- **语义分块渲染（对话输出弹性约束·阶段五）**：新增 `src/utils/roleplayBlocks.ts` 确定性分块——纯引号行为对白（可带说话人前缀，单字角色名不误判）、整段 `*动作*` 剥离星号归叙述、引号与叙述混写行归 mixed 保持原文、`<thought>` 归思考；气泡按语义块以 CSS 呈现样式（叙述沿用动作段斜体弱化样式），不再依赖模型手写星号与说话人前缀。新落盘消息标记 `contentRenderMode: 'blocks'`，旧消息缺省继续走 Markdown 渲染，不做批量迁移；单聊、群聊与 Bridge 的新正文停止调用 `normalizeRoleplayDialoguePrefixes`（该函数保留为旧内容兼容工具）；`Message.content` 继续保存可复制的原始正文，分块仅在渲染时即时计算。

- **结构化完成事件与统一收尾（对话输出弹性约束·阶段三）**：适配器契约升级为返回 `AICompletion`（正文 + finishReason + usage），`finish_reason=length` 不再抛错而是作为完成状态下发——`ai:done` 事件携带结构化元数据（新增 `onComplete` 回调，旧 `onDone` 兼容保留），桌面单聊所有结束路径（正常/触顶/网络中断保留正文）统一进入 `shared/assistantOutputFinalizer` 收尾器：stop 且结构完整直接接受；length 恰好完整不提示；尾部残缺回退到最后稳定句界并剥离未闭合引号/星号/`<thought>`；稳定正文过短或无边界时自动发起一次短补尾（仅末段上下文，复用重叠去重合并后复检，失败则保留稳定前缀）。网络中断但已有正文时主进程降级为 `network_error` 完成结果，正文不再整条丢失。收尾状态区分展示：中性提示（已在完整句处收束/已自动补全结尾/已停止生成）走新增的 `generationNotice`，失败提示（生成中断，已保留完整部分）继续走 `generationError`。

- **语义回合约束取代机械排版协议（对话输出弹性约束·阶段二）**：主对话提示词以「本轮回应范围」+「正文结构」两段语义规则，取代旧「正文排版协议」的固定 2–6 段、每轮必有对白、动作必加星号、对白必带角色名等机械要求——只完成一个自然互动回合（最多推进一个主要事件，展开档最多两个），推进到需要用户回应的位置即停止，接近篇幅上限时停止引入新信息并完成当前句；篇幅数字由阶段一的 ResponsePolicy 按模式/会话节奏动态给出（软目标，不为凑字数重复），短回应可以只有一个段落。展示样式不再要求模型手写，为阶段五语义块渲染铺路。

- **生成基线观测（对话输出弹性约束·阶段0）**：每次 AI 请求在主进程落一条 JSONL 观测记录（`data/diagnostics/generation-observations.jsonl`，超 5MB 自动轮转），包含模型、来源（单聊/群聊/桥接/辅助）、篇幅模式与硬保护线、正文可见字符、completion/reasoning token、结束原因、尝试次数与格式闭合诊断（引号/星号/`<thought>`），正文只落尾部采样不落全文；取不到 reasoning token 的上游记 `unknown` 不填 0。四家适配器在完成或抛错前透出归一化结束原因（OpenAI `finish_reason`、Claude `stop_reason`、Gemini `finishReason`、Ollama `done_reason`），OpenAI/Gemini 同时解析 reasoning token 计数；`chatWithRetry` 汇总为完成/触顶/用户停止/错误四类终局，取消请求携带原因（用户停止/看门狗超时/停止字符串）供区分。新增基线分析脚本 `scripts/generation-baseline.ts`：输出 P50/P90 正文长度、触顶率及"正文过长 vs 推理占满"细分、未闭合格式率、用户手动继续率与观测完整性。阶段0记录为离线观测，不改变任何请求行为与界面表现。

- **回复篇幅与请求预算解耦（对话输出弹性约束·阶段一）**：新增 `ResponseLengthMode`（自动/简短/适中/展开）与 `ResponsePolicy`（字符软区间 + 硬保护线），预设增加 `responseLengthHint`、会话预留 `responseLengthMode` 字段；新增模型能力档案（`shared/modelOutputProfile`），正文预算与推理余量分别估算后合并为请求上限，移除 DeepSeek V4 固定 8192 下限——"适中"回合在该模型上通常请求约 4000–5000 Token 而非固定上限，短/适中/展开正文目标不同但推理余量保持充足；上下文输出预留与实际请求 `max_tokens` 改为同一次计算结果（单聊、Bridge、预设测试生成共用），用户在高级设置中的输出硬上限始终生效，低于推理所需时在预算明细中给出风险提示；内置预设全部迁移到篇幅提示，`maxTokens` 语义改为"模型输出硬上限"，预设编辑器新增"回复篇幅"选择。

- **下一步方向跟随叙事模式与待办状态**：方向视角改为跟随当前会话模式（点选后以该模式发送），切换模式后只为最新一条已有方向的消息重新生成，旧方向在新结果到达前保持可见；用户发送消息后自动清空上一轮方向（含持久化与在途请求取消），避免旧方向既不再是“下一步”又污染新一轮输入。
- **下一步方向（阶段 C：群聊与跨端）**：群聊仅在自动接力结束、轮到用户时生成 3 个方向，中间轮次不产生无效请求；群聊消息气泡下方展示方向卡片，点选回填群聊输入框，草稿非空时先确认，仅最新一条可换一批。桥接端新增方向生成服务与 `POST /sessions/:sid/messages/:mid/directions` 接口，回复落盘后按会话开关异步补齐方向；Android 端新增方向卡片（点选回填、覆盖确认、换一批、失败提示）并读取会话开关。
- **续写长度稳定化（阶段 B）**：续写长度改为“本次新增内容”语义，四档给出可验收的字数区间（短句 20–60 字 / 小段 80–180 / 展开 220–420 / 长篇 500–900）与结构目标，输出预算同步调整为 128 / 384 / 768 / 1536 token；生成后做长度校验，截断或明显偏短时补足、明显超长时压缩，越界修复最多一次，修复失败保留原输入并给出反馈。剧情变化温度收窄为 0.45–0.75，档位文案改为「延续 / 波澜 / 转折 / 剧变」，长度档位改为「短句 / 小段 / 展开 / 长篇」；续写设置面板移除隐形滑块，只保留分段按钮。
- **下一步方向（阶段 A）**：以会话级「下一步方向」取代「游戏主持格式」。AI 回复完成后由独立轻量请求生成 3 个方向（稳妥 / 探索 / 冒险），以气泡外的卡片展示；点选只回填输入框，不自动发送，草稿非空时先内联确认；支持「换一批」。方向随消息持久化，重生成、Swipe、编辑正文或删除消息时失效，会话切换与消息删除会取消在途请求。开关位于对话快捷设置（单聊与群聊共用入口），主回复提示词不再注入「【判定】」与「【可选行动】」；旧会话的 `gameMasterMode` 在兼容期内映射为新字段。
- **生图构图与角色入镜控制**：重做 `/imagine` 生图选项，新增「剧情瞬间 / 对方近景 / 对方全身 / 互动构图 / 环境空镜」画面重点，以及「不出现 / 仅轮廓 / 半透明 / 第一人称」我方入镜方式；生成提示词会优先描述对方角色的神态、视线、姿势、动作、手部、穿着状态与材质，并结合镜头、光线和最近剧情组织画面。
- **角色封面导出图片**：角色卡「更多 → 导出」菜单新增「封面图片」，按封面真实格式（PNG/JPG/WebP 等）弹出保存对话框导出为独立图片文件。

### 修复

- **低输出硬上限导致推理模型整轮空响应**：预设 `maxTokens=0` 改为“自动预算”，内置与新建预设默认不再施加用户硬上限；单聊、群聊与 Bridge 共用“正文预算 + 推理余量”请求上限。保留用户正数硬上限的严格语义，但当其低于推理余量加最小可用正文空间时，在设置界面警告并在发送前拦截，不再用盲目重试浪费请求；若上游仍返回 `length + reasoning≈completion + 空正文`，显示可操作的“推理已占满模型输出硬上限”错误并单独记录观测分类。
- **统一收尾顺序（S1）**：新增共享管线 `runGeneratedReplyPipeline`（供应商推理清理 → output 正则 → 停止字符串 → shared 收尾器 → 至多一次短补尾），桌面单聊、群聊三模式、消息续写与 Bridge 的 sendMessage / regenerate 全部走同一入口，正则每条消息只执行一次；Bridge regenerate 此前完全跳过正则与停止字符串、用户停止（cancelled）可能被收尾器改写正文，两者均已对齐；无稳定边界时按收尾器契约补尾，失败不保存半句。同时恢复 `streamGroupAI`（点名 / 轮询）丢失的 AI 请求派发——该回归会让群聊除自由发言外完全不发起生成。
- **群聊超时统一收尾（S2）**：初始超时与收到 chunk 后的续期超时、点名 / 轮询 / 自由发言三种模式全部走 `handleGroupStreamTimeout`——部分正文经统一管线收尾后停在稳定句界，错误原因只写 `generationError`（不再把“⚠️ 请求超时”拼进正文，也不会进入复制 / TTS / 上下文 / 记忆摘要）；无稳定边界时不落盘半句；手动停止改用 `generationNotice: '已停止生成'`。
- **长记忆输出预算动态化（S3）**：单聊与群聊长记忆不再固定 6144 / 2048（取代 R1 中的固定值说明），改为按模型能力档案计算请求上限（正文约 2500 字 + 推理余量），非推理模型不再无条件请求 8192；`finishReason=length` 且事实提案被截断时明确记录“摘要已保存、事实未更新”，不再静默当作完整成功。
- **续写接缝去重统一（S4）**：新增 `trimContinuationSeam`（4 字直接去重，3 字仅在词 / 标点边界或完整短语重复时去重，“你的 / 他的”等 2 字短语不受影响），消息「继续生成」、输入框续写与 Bridge AI 续写三处统一调用，3–7 字复读不再漏裁；自动补尾继续使用更保守的默认阈值 8。
- **测试噪声与临时文件（S9）**：测试环境 `nanoid` mock 改为自增序列，消除固定 ID 触发的消息 ID 冲突告警；删除临时调试用例与脚本，保留并归档评测辅助脚本。
- **辅助链路截断整单失败（R1）**：`ChatParams` 新增 `allowTruncatedOutput`，生图提示词、长记忆总结、AI 生成预设等解析器自身可容错的辅助调用在 `finish_reason=length` 时返回已产出正文而非抛错（主对话缺省仍报错，含流式 tool_calls 场景行为不变）；生图输出预算提到 2560/2048、长记忆总结提到 6144（实测推理峰值 3669），为正文留足空间。
- **主对话截断/失败内容不落盘无提示（R2）**：流式失败且已有分片时，正文保留并落盘，失败原因记入 `Message.generationError` 在气泡下方展示提示行（不写入 content，不污染后续上下文）；无分片时维持 ⚠️ 占位。
- **生图提示词混入模型元信息（R3）**：解析器拒收自我纠错开头与任意尖括号标记；多行候选从首个结果行截取并剥掉行首残缺片段（如 `<prong>`）；tags 风格结果缺质量前缀时确定性补齐 `best quality, masterpiece, highres`。
- **用户输入续写末尾复读（R5）**：`trimContinuationOverlap` 支持自定义阈值，输入续写路径以 4 字阈值做确定性去重兜底（实测复读样本仅 4–5 字，原 8 字阈值裁不掉）；AI 消息续写路径保持默认 8 不变。
- **对白前缀重复说话人（R4）**：后处理跳过已含角色名的引号行，不再产生 `苏晚：“我没应。”苏晚顿了顿，…` 这类重复人名。
- **方向 label 短于下限触发重试（R6）**：输出要求补充正例与后果说明（不足 6 字如“关窗守屋”会判非法并重试），减少整组作废的重试开销。
- **输入框续写提示“未返回有效的中文正文”**：实机探针定位到真实成因是三条叠加——推理内容与正文共享输出预算、聚合端点忽略 `thinking: disabled`（实测仍返回 reasoning，占 167–3479 token）、模型频繁不加 `<continuation>` 标签。预算偏紧时推理吃光预算导致正文为空；未加标签时解析层又会把完整可用正文整体丢弃（实测失败样本的正文本身完整通顺，仅缺标签）。修复：长度只由提示词的字数指令与生成后校验控制，输出上限统一提到 8192 作失控兜底（覆盖较长推理 + 最大档正文）；标签降级为可选信封，缺失时回退使用标签内或全文内容并剥离元说明，无标签路径要求中文字符不少于英文以挡住英文分析；失败提示区分“没有返回正文 / 没写完 / 非中文正文”。
- **下一步方向卡片可读性与布局**：提高浅色、深色主题及背景图片上的文字和边框对比度，将「换一批」移至卡片右上角并收紧整体高度；同步修正深色模式顶栏按钮状态，其中世界状态按钮激活时不再出现突兀白边。
- **对话输出混入内部分析**：精简上下文思考要求，并在主回复禁用推理输出；即使兼容接口仍返回推理字段，也只展示最终正文，避免写作计划、规则复述或草稿挤占正文，恢复连贯的叙事排版。
- **对话翻译偶发空结果**：翻译请求不再让隐藏推理占用正文预算，并提高 DeepSeek V4 翻译的最低输出空间；单聊、群聊与移动桥接端统一处理，降低长消息翻译返回空内容的概率。
- **生图自定义描述与「仅轮廓」模式**：点击「自定义描述」后会将焦点和光标正确移到输入框末尾；「仅轮廓」改为受控的近景肩部边缘构图，禁止生成第二个完整人物，并在提示词不合格时自动重试，避免我方角色抢占主体。
- **角色卡封面加载失败重加载按钮不出现**：导入时原始图片 URL 的识别范围与下载逻辑对齐，补齐 `cover` / `thumbnail` / `portrait` 等社区卡常见字段；此前仅识别 `avatar` / `image` / `image_url`，导致这些卡片封面下载失败后编辑器不显示「重新加载封面」按钮。

### 变更

- **跨平台黄金基线（工程）**：新增 shared 黄金用例与跨语言 fixture（chat-core / content-io / sync-payload），并把世界书预算分配、评分等内部函数导出为公开入口，使 Android 侧能以生产实现本身作为 oracle 逐字节对齐。同步落地《PC端算法逻辑优化审查报告》与《开发环境与门禁-备忘录-2026-09-18》（含仓库结构、两端门禁命令与跨语言 fixture 机制），并更新文档索引。

- **对话样式统一与收敛（三端）**：解决同一会话内消息观感漂移（有无说话人名、叙述黑体/斜体随机、引号剥留不一致）与视觉过载。① 解析单一真源——blocks 路径与 Markdown 兼容路径共用 `roleplayBlocks` 同一套行级规则（`remark-roleplay` 重写为逐行分类：整行「名字：“对白”」/整行纯引号 → 对白块，其余行内处理），说话人前缀从 1–4 字放宽到 1–8 字并新增叙述式前缀排除（代词/助词/动作动词命中即按 mixed 处理，"她轻声说道：/苏晚推开门："不再误标角色，"绿色外星人：/美洛拉："正确识别），共享 fixture 扩至 37 样本并新增 `scripts/regenerate-roleplay-fixture.ts` 重算工具；② 三色收敛——对白正文改回气泡主文字色（区分由左竖线与名字承担）、说话人名与色点统一强调色、行内引号与行内动作去底色 chip、叙述统一灰色不斜体（中文斜体渲染质量差）；③ 对白块去卡片化——移除背景渐变/阴影/圆角，改为「左竖线 + 文本」引用形态，匿名对白（模型未写名字）与带名对白同结构仅缺名字行，mixed 段行内引号按 `splitQuoteSegments` 染色（补齐旧注释宣称但未实现的行为）；④ 消息级降噪——字符数 chip 默认关闭（`showTokenCount: false`，与 settings 快照 fixture 对齐，快捷设置可开）。Android 同步镜像：`RoleplayBlocks.kt` 规则对齐、`RoleplayBlockList`/`Markdown` 对白块改竖线形态、`MarkdownParser.splitDialogueParagraph` 改行级分类（对白块只认 ""「」，ASCII 引号仅行内染色）。
- **冗余结构清理批次①（死代码删除，见[冗余结构审查报告](./docs/报告/冗余结构审查报告-2026-09-13.md)）**：删除零调用方的 `electron/chat/postProcessor.ts` 整模块、`fitMemoryBudget`、`MAIN_CHAT_MAX_TOKENS_LIMIT` 兼容再导出、`lorebook:importJson` 旧 IPC 通道（含 `autoPickAmbiguous` 参数）与 `setActiveProvider`/`Settings.activeProvider` 旧单选体系；迁移器改为全键透传补默认（从 defaults 移出的旧字段不再被静默丢弃）。Android 侧删除 `OutboxDao` 9 个 + `TaskCursorDao` 2 个死 DAO 方法、`createGroupSession`/`renameGroupSession` 整条零调用链与 `GroupSessionDto`、18 条无引用字符串、废弃字段 `imageGenSize`。
- **冗余结构清理批次②（行为收敛）**：① `<thought>` 剥离统一——新增 `shared/thoughtMarkup.stripAllThinking` 作为辅助链路（翻译/摘要/标题/角色卡/生图提示词/TTS/世界书关键词）唯一清洗入口，替换 22 处只删已闭合块的内联正则（现覆盖未闭合尾部与 `think/thinking`，修复 TTS 与渲染口径漂移）；② Bridge 群聊翻译并入 `chatService.translateGroup`——与单聊共用动态预算（`translationMaxTokens`）、可取消注册与 `reasoningMode:'disabled'`，替换旧内联实现的硬编码预算与不可取消；标准翻译 system prompt 三处副本下沉 `shared/translationPrompt`；③ 群聊成员概览与点名/轮询【对话规则】下沉 `shared/groupChatPrompt`（free 模式保留两端有意差异）；④ 新会话默认长记忆决策表三份实现（renderer / ipc chat / ipc group）下沉 `shared/defaultMemory` 唯一来源，`autoMemoryInterval: 10` 魔数收口；⑤ 旧 `onDone` 回调轨道删除——10 个消费方全部迁移到结构化 `onComplete`，preload / ipc-api 只保留一条完成通道。
- **冗余结构清理批次③（死写路径与零读取镜像字段）**：`chat:updateSession` / `group:updateSession` 白名单移除 `gameMasterMode`（渲染层零写方；桥接端旧客户端兼容映射保持不动）；Android 删除零读取协议镜像字段（`SessionPreview.{narrativeMode,gameMasterMode,memoryCurrentState}`、`GroupChat` 六个未消费字段、`GroupSession.{createdAt,updatedAt,narrativeMode,gameMasterMode,memoryCurrentState,personaId}`、`Message/GroupMessage.generationKind`、`mentionedCharacterIds`×2、`Character.{creator,createdAt}`、`MemoryDto.memoryCurrentState`），由 `ignoreUnknownKeys` 容忍 PC 继续下发；更正「移动端仅 Markdown 渲染」的过时注释（blocks 渲染阶段7 已上线）。

## [0.17.2] - 2026-09-10

### 新增

- **单聊双叙事模式（阶段一）**：新增“代入式角色扮演”和“全局叙事”两种会话级模式；支持全局及角色默认值、对话顶栏即时切换、身份页自定义全局叙事规则、上下文统一提示词注入与上下文预览。旧会话保持代入模式，模式及规则切换只影响后续回复。
- **群聊双叙事模式（阶段二）**：群聊顶栏新增会话级“代入/全局”切换，群聊设置可指定新会话默认值；点名、轮询、自由发言与叙事视角保持正交。桌面群聊、桥接 AI 回复和长记忆摘要统一使用共享模式规则，Android 可同步默认模式与全局叙事规则。
- **全局叙事体验增强（阶段三）**：消息记录创建或生成时的叙事模式；单聊/群聊顶栏增加世界状态面板，可编辑当前局势、查看活跃事实，并按会话选择游戏主持式判定与行动选项。自由群聊中的判定标题不再被误拆为角色消息。
- **输入续写强度**：续写按钮新增强度弹出面板（4 档滑块：轻微润色 / 平稳延续 / 主动推动 / 强力推动），同时映射提示词的推进幅度与篇幅和采样参数（temperature 0.45–0.85、maxTokens 512–1280）。为全局设置，默认“主动推动”档与之前行为完全一致；桥接端与 Android 端本轮不受影响。
- **ComfyUI 本地工作流导入**：生图配置支持直接读取 ComfyUI Desktop 已保存的画布工作流，无需手工导出 API 格式；导入时自动推断尺寸、步数、CFG、采样器、调度器与模型作为表单初值。`/imagine` 增加自然语言与标签两种提示词风格，按配置与工作流指纹自动判断。

### 修复

- **对话续写身份与上下文**：修复续写助手构造了最近对话却只向模型发送首尾两条消息的问题；输入框续写会按当前会话区分全局旁白与代入角色，全局模式改为生成 1–3 句简洁剧情推动并降低默认输出预算，全局旁白不再被用户身份过滤器误删；空结果或请求失败会显示可见反馈；回复气泡续写则继承原消息的叙事身份，即使之后切换模式也不会串台；推理模型仅返回思考块时不再被清洗成空内容。
- **全局叙事消息归属（阶段 A）**：桌面单聊与群聊中，我方全局叙事消息改用右侧旁白标识和中性气泡，对方回复恢复所选角色或实际群聊成员身份；新发送的我方消息固化当时的叙事模式，切换模式不再重绘历史消息。
- **每日字符用量口径**：用量页“今日”改为用户时区的自然日，“7天/30天”按完整自然日计算；按天聚合不再固定使用 UTC，每日表格与趋势图恢复正确的日期顺序。
- **夜间用量趋势可读性**：提高每日日期轴与低用量柱在深色主题下的对比度，加入参考网格、峰值标识及悬停数值提示。

### 变更

- 收敛本地工具产物与备份目录的忽略规则，`pnpm lint` 不再扫描仓库外的本地备份目录。

## [0.17.1] - 2026-09-09

### 变更

- 将桌面端仓库根目录迁移至 `D:\Code\qingyu`，并同步更新开发文档与启动路径。
- 更新 README 程序截图，展示模型管理、角色创建、设置中心与帮助中心的当前界面。

### 修复

- 修复添加模型连接时未填写连接名称仍可继续保存、且没有校验提示的问题。

## [0.17.0] - 2026-09-01

### 新增

- **局域网 / Relay 双通道**：PC 可在不开放入站端口的情况下通过 HTTPS/WSS Relay 连接 Android，与原 LAN Bridge 独立启停。
- **Relay 服务 0.1.0**：新增 Ed25519 Access Token、轮换 Refresh Token、一次性配对票据、租户 RLS、设备吊销、在线 RPC 网关和 Docker 部署骨架。

### 变更

- Bridge 生成业务改为共享 `MobileFacade` / `BridgeRuntime`，LAN 与 Relay 复用同一业务实现和取消注册表。
- PC 设置页将局域网连接与服务器连接整合为统一的“双通道连接”面板，并为服务器地址预填 `https://cjbtj.xyz`。
- Android 连接页同时提供“局域网连接”和“服务器连接”，服务器地址默认使用 `https://cjbtj.xyz`，旧连接记录自动按 LAN 读取。
- README 将更新日志前移至项目简介下方，并把仓库结构调整到界面截图之后。

### 修复

- 修复创建 Relay 配对码时无请求体的 JSON POST 未发送 `Content-Type`，导致服务器返回 400 的问题。
- Android 翻译结果现在直接替代消息正文，并在翻译期间显示明确的处理中状态。

## [0.16.8] - 2026-08-31

### 新增

- **Windows 防火墙排查指引**：PC“设置 → 手机连接”移除自动修改防火墙的按钮，改为提示前往“设置 → 隐私与安全性 → 防火墙与网络保护”手动检查专用/公用网络防火墙，并明确提醒关闭防火墙的安全风险。

### 变更

- **桌面与 Android 独立版本**：PC 版本定为 0.16.8，Android 版本独立为 0.2.0；版本门禁分别校验 Android Gradle、README 与 Android 更新日志，不再强制两端版本号相同。

### 修复

- **Android 局域网连接探测**：兼容性探测移至 IO 线程，修复手机浏览器能访问 PC 接口、但 Android App 在进入配对前即连接失败的问题
- **真机连接可靠性**：Android 扫描含多个局域网地址的二维码时逐个探测并自动选择可达端点，不再因第一个网卡地址不可用而直接失败。
- **连接错误提示**：Android 配对失败会区分断网、超时、端口不可达、DNS、TLS、服务不匹配、配对码失效、审批超时与请求过频，并给出对应处理建议。

### Android 0.2.0 摘要

- 修复发送消息在对方回复后暂时消失、重新打开对话才恢复的问题。
- 对话页时间与操作栏合并为一排，“回到最新”改为淡色半透明；收紧顶栏、消息操作区和输入区，为正文留出更多空间。
- 增加状态栏安全区，修复真机系统图标与应用顶栏重叠；聊天底栏明确消费 IME inset，使输入框在 edge-to-edge 真机窗口中随软键盘上移。
- 全局会话名称改为“角色名-对话名”，并移除摘要中重复显示的角色名。

## [0.16.6] - 2026-08-29

> 本版本为安卓端（伴侣端 App）优化专项，对齐实施文档阶段 A–D；PC 端配套变更集中在移动桥接层（设置同步快照端点、WS 广播、配对二维码 v2、mDNS 发现字段）。

### 新增

- **安卓已配对启动直达**：冷启动先经本地快照启动决策——已配对用户直达会话区，不再闪现配对页；活跃 PC 丢失时进入设备选择页（不自动代选），配对令牌损坏时标记“需要修复连接”且不删除数据；通知点击回会话（deep link）仅在启动决策完成后消费，未配对时不会被误跳。
- **安卓连接协调与诊断（阶段 B）**：连接状态机统一由协调器收敛——指数退避自动重连（0–30s ±20% 抖动）、断网监听去抖后自动探测恢复、候选端点并发探测并优先上次成功地址、最近 100 次连接尝试环形指标（JSON-lines 私有目录）；设置页新增“连接诊断”卡片。REST/WS/图片/朗读共享同一网络栈，WS 按 generation+deviceId 隔离并发连接，A/B PC 快切不串台。新增 47 项单测。
- **PC 设置同步 v2（阶段 C）**：PC 新增 `GET/PATCH /api/v1/settings/snapshot`（移动端 15 字段白名单、revision 乐观锁、409 冲突返回 PC 当前值、applied/rejectedFields）与 `settings:updated` WS 广播（本机来源防回环）；安卓侧快照/补丁仓库（v2/legacy 能力协商、按 deviceId 隔离缓存、断线失败不排队、切机清内存）、逐行四态同步 UI（保存中/已同步/失败重试/冲突对比）、滑块合并与“仅本机”分组；安卓容器已接线共享仓库与 WS 事件分发。
- **配对二维码 v2（阶段 D）**：二维码载荷升级 version:2（serverId、能力集、一次性配对码与 5 分钟过期、多端点），PC UI 默认 v2 并保留“旧版兼容”输出；安卓扫码接入双格式纯解析（逐项校验，失败收敛 Invalid）；mDNS TXT 增补 serverId/apiVersion 等发现字段。

### 变更

- **版本单源门禁**：`scripts/version.mjs` 扩展 `status/android/release`，以 PC package.json 为唯一权威同步 Android versionName/versionCode（严格单调递增）与 README/CHANGELOG 版本行，CI 挂一致性校验（当前 0.16.6 / build 7）。
- **安卓端点规范化与明文策略**：IPv4 私网/CGNAT/localhost、IPv6 回环/ULA/link-local（zone id 编码）与 `.local` 端点统一规范化（IPv6 URL 自动加方括号），公网地址拒绝明文 HTTP 构造；重定向拦截器拒绝跨安全级跳转并剥离跨主机 Bearer。
- **安卓通知权限延迟申请**：移除启动即申请 POST_NOTIFICATIONS；改为在设置页开启“任务通知”时先用途说明再申请，永久拒绝提供“前往系统设置”入口，首次后台生成给一次性非阻塞提示；系统权限与 App 内开关统一门控投递。

### 修复

- **安卓主题选择**：主题/字体/间距切换改用统一的底部选择面板，选择立即生效并持久化，冷启动后保持（此前选择项失效不生效）。

## [0.16.5] - 2026-08-29

### 变更

- **模型入口统一**：原“API 设置”更名为“模型”，并新增“语义检索”页签，统一管理对话、TTS、生图、识图、远程 embeddings、本地向量模型和索引；通用设置页移除独立语义检索区块，只保留“模型”页面跳转入口。
- **作者注释归属收敛**：移除设置页的全局作者注释及其运行时回退；作者注释仅作为角色卡信息保留，单聊读取当前角色卡配置，群聊不再注入隐藏的全局作者注释。
- **世界书批量启用语义匹配**：世界书工具栏新增“批量启用语义”，可将当前书中已启用、正文非空的“仅关键词”条目统一改为“关键词 + 语义”；确认框预览影响数量，保留原关键词并跳过禁用、空正文及已有语义条目。确认后先等待世界书保存成功，再自动生成语义索引。
- **语义检索策略统一**：以“自动 / 本地模型 / 远程 embeddings / 仅词法”作为唯一总策略；向量来源、召回参数、模型安装卸载与索引任务统一在“模型”页面管理。策略切换会同步底层 provider 与启用状态，缺少模型或连接档案时拒绝产生半配置；用户人设注入规则移至身份页面，与身份内容统一管理。
- **本地语义模型存储位置**：开发环境下载到项目的 `models/embedding`，正式版下载到轻语可执行文件所在安装目录下的 `models/embedding`；模型中心与安装确认框显示实际路径。语义索引仍保存在用户数据目录，开发模型目录被明确排除在安装包之外。

### 修复

- **设置分区折叠状态**：设置页各分区会在本机保存展开或折叠偏好，离开并重新打开设置页或重启应用后不再恢复默认展开状态。
- **Windows 本地模型下载稳定性**：下载进度状态改为限频落盘，任务 JSON、`.part` 文件以及在线/离线 staging 目录提交遇到 `EPERM` / `EACCES` / `EBUSY` 瞬时占用时进行有限退避重试；Vite 不再监听开发模型目录。失败但可续传的任务显示“继续下载 / 放弃任务”，已完整校验的 staging 文件直接复用，不再误导用户或重复下载。

## [0.16.3] - 2026-08-27

### 新增

- **世界书导入统一归一化**：独立世界书与角色卡内嵌 `character_book` 共用同一导入层，兼容轻语原生、SillyTavern、CCv2/CCv3 与 `lorebook_v3`；统一映射关键词、二级过滤、正则、注入位置、概率、递归、包含组、角色/生成类型过滤及定时效果等字段。
- **世界书触发调试面板**：上下文预览新增“世界书触发”页签，单聊与群聊均可对照上一轮真实发送和当前稳定模拟；展示条目从资格过滤、关键词/语义匹配、包含组仲裁、概率判定到书级/全局预算裁剪的完整轨迹，并提供评分构成、命中词频、实际扫描文本、注入位置与 token 用量筛选明细。条目编辑器新增单条目触发沙盒，可输入对话、生成类型、角色名称和标签快速验证关键词、正则、二级过滤与概率条件。真实轨迹仅保存在当前会话内存中，不写入会话文件。

### 变更

- **无语义索引时的世界书触发增强**：关键词与正则触发不再依赖向量索引，支持条目级扫描深度（包括 `scanDepth: 0`）、递归延迟、包含组权重/优先级/评分仲裁及 `ignoreBudget`；语义候选与关键词候选统一应用附加条件。
- **世界书定时效果会话化**：`sticky`、`cooldown`、`delay` 按消息轮次生效，并在单聊与群聊会话中分别持久化；历史回退或条目编辑后自动失效，续写与重新生成会传递对应的生成类型。

### 修复

- **世界书兼容与触发边界修正**：兼容 SillyTavern/CC 的数字型深度注入角色；常驻与黏性条目不再被二级关键词误过滤；多本世界书分别遵循书级扫描深度并允许设为 `0`；忽略已禁用或已删除条目的过期语义命中；恢复无语义结果时的词面相关度排序；重新生成会正确使用 `regenerate` 触发类型。

## [0.16.2] - 2026-08-27

### 变更

- **软件更新入口与自动检查**：每次程序启动后首次进入设置页自动检查服务器与 GitHub，返回设置页时复用主进程会话结果，避免重复请求；检查完成后无论是否存在更高版本，服务器和 GitHub 版本卡片均直接作为下载入口，并在下方保留夸克备用地址，去除重复的手动下载卡片。

## [0.16.1] - 2026-08-26

### 新增

- **世界书超限内容压缩（summary 优先 + AI 兜底）**：条件/细节段预算不足时不再直接丢弃低分条目——按相关度依次尝试全文与手写摘要；无摘要的条目在发送后按注入位置/深度分组，由 AI 异步压缩（非流式调用，不阻断发送），按“条目 key + 内容哈希”缓存到会话，下一轮同一集合再被丢弃时以原位置注入缓存摘要（条目编辑后哈希变化，缓存天然失效；缓存按 LRU 保留 10 条）。压缩目标按各组原始 token 占比分配，返回摘要超过目标时拒绝缓存；相同并发请求自动合并。无 API 连接、调用失败或压缩目标过小时静默降级为直接裁剪。常驻段与已注入条目不参与压缩。条目编辑器新增“摘要”输入框。单聊与群聊共用同一压缩管线，会话缓存各自持久化、互不串扰。
- **群聊身份与角色主动接话**：群聊顶栏新增会话级用户身份切换，身份随群聊会话持久化且不会影响其他会话；输入区可直接点击任意群成员，让该角色依据当前上下文立即回复。
- **标准格式预设兼容导入**：支持从文件名自动补齐预设名称，并映射 `main_prompt`、`jailbreak_prompt`、`top_p`、`frequency_penalty`、`presence_penalty` 等常用蛇形字段；无法应用的采样参数会在导入结果中明确提示，不再静默丢失。

### 变更

- **群聊交互与快捷设置重构**：发言方式收敛为指定成员、按顺序和 AI 自选三种紧凑模式，移除重复设置入口；快捷设置对齐单聊，可直接切换连接、模型、预设、世界书与常用显示选项。
- **单聊与群聊消息布局统一**：群聊消息气泡、对白匹配样式和消息滚动列对齐单聊；消息宽度作为最大宽度生效，用户短消息保持右侧紧凑显示，长消息达到设置上限后自动换行。

### 修复

- **群聊会话定位**：进入群聊时恢复最后使用的会话并定位到最新消息，消息滚动条与对话列保持同一位置。
- **群聊思考内容解析**：统一处理 `<thought>` / `<thinking>` 及孤立结束标签，避免模型推理正文泄漏、结束标签残留或错误吞掉最终回复；折叠展示行为与单聊一致。

## [0.16.0] - 2026-08-26

### 新增

- **世界书条目优先级分层**：条目编辑器新增「优先级」选择（常驻 / 条件 / 细节），列表以标签区分。常驻条目无需关键词即每轮注入（仍受启用与概率控制，内容参与递归触发）；细节条目仅使用剩余预算。预算改为瀑布式分配：常驻段硬上限 40%，常驻+条件累计上限 90%（仅本轮有细节条目触发时才预留），旧世界书（全为条件）可用满预算、行为不变。单聊与群聊统一走新裁剪入口，日志按段输出丢弃数，常驻条目超限截断时告警。
- **世界书相关度评分排序**：条件/细节段条目按统一评分降序注入（同分按顺序号升序），评分 = 关键词命中率（条目内归一化）+ 语义相似度 + 实体命中 + 近因加权（权重 0.35/0.35/0.15/0.15）。语义触发预取不再丢弃相似度分数；实体来自受控词表（条目关键词 ∪ 角色名与标签 ∪ 群成员名）与最近扫描文本的交集，零误报。最近 5 轮触发过的条目获得近因加权，触发记录按会话环形缓冲持久化（单聊与群聊各自记录互不串扰），旧会话无记录时加权为 0。

### 变更

- **更新体验简化**：移除用户镜像源配置，改为官方服务器与 GitHub `latest.yml` 并行检查并分别显示版本，自动更新固定走 GitHub；未发现新版时隐藏手动下载区。左上角公告版本点击后定位到「设置 → 软件更新」，GitHub 项目地址移至「帮助 → 关于」。
- **发布与上传规范**：新增管理员发版文档，统一版本号、CHANGELOG、Git Tag、GitHub Release、服务器安装包与 `latest.yml` 上传顺序、公告后台同步、验收及回滚流程；README 同步更新当前版本、在线更新机制和维护文档入口。

### 修复

- **世界书复审可靠性**：语义命中保留 score/key 并以当前条目元数据校正优先级、位置和摘要，常驻条目不再占用语义 topK；语义缓存键纳入服务商、地址、模型、阈值和返回数量，模型不匹配的向量索引不再参与检索；recency 在无触发轮次也会推进，单聊与群聊的只读上下文预览不再写入会话或遗留压缩任务；显式 scanDepth 小于默认值时不再被抬高。

- **世界书语义命中丢弃计数**：语义候选与关键词触发条目内容重复被去重跳过时，此前被误计入丢弃数，现仅统计因预算不足实际丢弃的条目。
- **群聊世界书扫描深度**：多本世界书取最大扫描深度时 reduce 初始值误用固定 10，用户调小的配置（如 2/4）被静默抬回 10，导致条目过度触发；现仅在无有效配置时回退默认值（与单聊 H-16 修复对齐）。

## [0.15.1] - 2026-08-25

### 新增

- **在线更新**：集成 `electron-updater` 双通道更新（自托管镜像源优先、GitHub Releases 兜底），设置页将「软件更新」置顶，支持检查、下载进度、重启安装、镜像源配置，并提供服务器、GitHub 与夸克网盘三种手动下载入口；NSIS 开启增量更新（blockMap）；推送 `v*` 标签自动构建并发版到 GitHub Releases；公告服务端新增 `/update` 静态托管目录用于镜像分发。

### 修复

- **在线更新可靠性与安全性**：区分“无更新”和检查失败，开发模式不再误报最新；版本判断改用 `electron-updater` 标准 SemVer 结果；正式版默认使用官方 HTTPS 镜像并强制安全协议，镜像保存失败显示原因；发布工作流新增版本一致性、类型、Lint 与全量测试门禁。

## [0.14.0] - 2026-08-25

### 新增

- **ComfyUI 文生图兼容**：生图模型新增 `ComfyUI` 后端，支持本地 `8188` 服务、远程代理鉴权、内置基础文生图工作流和自定义 API 工作流 JSON；可自动映射提示词、负面提示词、尺寸、随机种子、步数、CFG、采样器、调度器与 Checkpoint，并通过队列、历史和图片接口完成生成结果回收。
- **新对话默认长记忆**：设置页“显示与行为”新增“新建对话默认开启长记忆”，开启后新建单聊与群聊默认使用自动模式，每 10 条消息总结一次；已有会话不受影响，角色卡自身的长记忆配置仍优先。
- **关键事实手动维护**：长记忆面板允许添加纯文本事实，并支持行内编辑纯文本或“主体 / 属性 / 内容”结构化事实；结构化事实编辑时保留 ID、重要性、置信度与来源记录，单聊和群聊均可持久化。

### 变更

- **长记忆面板重构**：面板改为分区式记忆控制台，直接展示启用状态、手动/自动模式、6/10/20/30 条快捷间隔、对话统计、当前摘要、关键事实和历史归档；增加窗口内滚动、空状态、回复中禁用提示、`Esc` 关闭与无障碍状态属性。
- **快捷设置图标统一**：关闭、刷新模型、连接测试、搜索清除、世界书增删和说明按钮统一尺寸、边框、悬停、危险色与焦点样式，并补齐 `aria-label` / `title`。
- **预设列表扁平化**：取消预设分组、折叠状态和编辑页分组字段，所有预设直接在统一网格中展示。
- **用户身份语义简化**：移除身份页“当前 vs 默认”提示及“当前”状态，身份卡点击直接进入编辑，仅保留对新会话有明确作用的“默认”标记。
- **角色卡主操作精简**：“开始对话”改为仅显示图标，保留悬停标题与无障碍名称。
- **对话分支命名调整**：新分支继承原会话标题并追加“· 分支”，不再截取消息正文作为分支名称。

### 修复

- **手动事实的语义检索一致性**：添加或编辑关键事实后递增记忆版本、清除旧事实向量和语义命中缓存；向量版本不一致时安全回退完整事实注入，避免继续检索到修改前的内容。
- **长记忆并发与检索正确性**：单聊、群聊的摘要提交、手动事实编辑和消息派生记忆失效改为主进程版本条件写入，过期结果不再覆盖新数据；群聊等待落盘后才更新界面，保存失败会明确提示。
- **长记忆事实维护**：事实达到 30 条后按重要性、置信度与更新时间淘汰，保留新事实；历史归档限制为最近 200 条，兼容旧数据缺失作用域及“本会话/本群聊”等模型表述，并把事实来源关联到实际证据消息。
- **长记忆预算与漂移**：摘要输入预算根据模型上下文、提示词开销和输出预留动态计算；超长单条消息保留首尾后安全推进游标；时间线改为最多 8 条稳定事件，降低反复递归摘要造成的信息漂移。
- **事实语义分数透传**：向量检索返回真实相似度并贯穿单聊、群聊排序和上下文预算，不再为所有命中项写死相同分数；置信度正式参与事实保留与注入排序。

## [0.13.0] - 2026-08-25

### 新增

- **Backup V2 全量备份**：`zip` 容器 + `manifest.json`（版本/应用版本/时间/数量/哈希/未包含项）+ `sha256` 逐文件校验 + `safeId` 路径遍历防护 + 原子写入与快照回滚；覆盖 `settings`/`characters`（含头像/封面）/`lorebooks`/`presets`/`personas`/`regex`/`quickReplies`/`mcp`/`usage`/`chats`/`groups` 全量，敏感 `apiKey` 默认剥离并在结果页明示；兼容 `V1 JSON` 导入；新增 `scripts/verify-backup.mjs`（`--self-test` 导出→清空→导入哈希比对）。
- **群聊默认选中**：进入群聊页自动恢复上次选中，无则选中第一个，消除空状态多余点击；`localStorage:group-last-selected` 持久化。
- **身份搜索与导入导出**：身份页新增搜索（名称/描述/性格）、`导入/导出 JSON`（合并去重）、`当前 vs 默认` 区分说明。
- **世界书搜索**：左栏书级搜索（名称/描述）、右栏条目搜索（关键词/内容）+ 无匹配提示。
- **公告未读与刷新**：未读蓝点（`localStorage:announcement-read`）、手动刷新、最后更新时间、离线缓存徽章（`WifiOff`）。
- **独立预览模式**：`window.api` 缺失时注入 `typed mock`（`src/lib/preview.ts`），`?preview=1` 顶部横幅，避免 `Vite` 直开白屏，支撑前端独立预览与视觉回归。

### 修复

- **F-02/F-03 导入反馈**：`settings:exportBackup/importBackup` 返回 `{status:'canceled'|'success'}` 结构化结果，取消不再误报成功；导入后全量重载 `settings/character/persona/group` Store。
- **F-04 MCP SSE**：表单禁用 `SSE` 选项并标注“暂未支持”。
- **角色卡导入兼容性（`tags` 脏格式）**：部分社区卡 `tags` 为字符串导致 `visibleTags.map is not a function` 白屏，现已在导入归一化、落盘自愈、前端三层兜底，已入库脏数据自动修复。
- **弹窗可访问性**：`Modal` 补 `role=dialog/aria-modal/aria-labelledby`、焦点圈定、初始焦点、焦点恢复、`body overflow` 锁定。
- **用量与备份文案**：用量页明确“字符统计（精确 Token 开发中）”，备份说明与 README 同步为 V2 全量口径。
- **页面返回一致性**：用量页移除同级返回箭头（`BarChart3` 标题）。

### 变更

- **F-05/MCP/备份文案与导流**：`H0` 先改文案止损，`S1` 再落地代码，避免误导。
- **角色卡导入改为严格校验**：`tags`/`alternate_greetings`/`group_only_greetings` 必须为 `string[]`，`description` 等必须为字符串，否则拒绝导入并提示字段；历史脏数据仍由 `normalizeStoredTags` 兜底。
- **侧栏分组**：14 个平级入口重构为核心/资源/服务/系统四分组，默认仅核心展开，保证 `900×600` 下核心入口无需滚动；`localStorage:sidebar-groups-collapsed` 记忆。
- **聊天页收敛**：顶部收敛为 `Token + 更多` 下拉（上下文/快捷设置/背景/生图历史/导出/清空），正文限宽 `780px` 提升阅读舒适度。
- **角色卡常驻主操作**：网格卡常驻“开始对话”胶囊按钮，其余收进 `⋯` 菜单，删除危险色分隔。
- **设置页分区**：左侧目录（API/外观/行为/手机连接/语义/网络/数据管理）+ 滚动高亮 + 顶栏保存状态（保存中/已保存）。
- **Tooltip**：`group-hover` 升级为 `group-hover + group-focus-within`，补 `role=tooltip` 与 `focus-visible`。

## [0.12.1] - 2026-08-20

### 对话与记忆修复

- 修复新对话链路双写导致的消息重影和 beta 流式显示异常。
- 完成长记忆分层预算、历史归档、游标感知检查点重算与群聊检查点同步。
- 语义触发改为复用已有 AI 连接档案，避免重复配置。

### 跨端与仓库维护

- Android 伴侣端更新至 `0.1.5`（build 6），补充通知、草稿、错误处理、搜索和安全存储等能力。
- Android、Server 重新整合进统一仓库，补齐开发脚本与版本管理规范。
- Release 同时提供 Windows 安装程序与 Android 可安装 APK。

## [0.12.0] - 2026-08-20

### 0.12.0 正式

- **单一执行内核**：桌面/安卓单聊经同一 `ChatOrchestrator`，`BridgeChatService` 仅薄适配
- **持久任务**：`requestId` 持久幂等，切页/断线可恢复，`interrupted` 可重试
- **事件可重放**：`sequence` + `补拉` + `resync`，`termina` 唯一
- `api/v2` 冻结，`v1` 兼容两个小版本，`chatEngineV2` 默认开启可回滚
- `127文件/1140用例` 全绿，`check/lint` 0，`coverage` 88%+（阈值 90 接近，`0.12.1` 补齐）

## [0.12.0-rc.1] - 2026-08-20

### 冻结

- `api/v2` 契约冻结，`Bridge v2` 默认开启，`v1` 保留两个小版本
- 真实 `ModelPort` 接入 `services/ai`，`ContextService` 透传 `apiKey/baseUrl`
- `useChatStore` `beta` 默认走 `Orchestrator`，`127文件/1140用例` 全绿，`lint 0`

## [0.12.0-beta.1] - 2026-08-20

### 灰度

- `chatEngineV2` 默认开启（`V12-11` flag 隔离，`alpha` 默认关 → `beta` 默认开），桌面 `send/cancel` 走 `Orchestrator`，旧 `streamController` 保留作回滚
- `Bridge v2` 默认开启，`api/v1` 保留兼容
- 测试模型统一 `deepseek-v4-flash`

## [0.12.0-alpha.3] - 2026-08-20

### 覆盖率补齐

- `orchestrator` 68% → 89% / `taskRoutes` 58% → 88% / `chatTasks` 44% → 88%（新增 5 项覆盖单测，`122文件/1130用例`）
- 阈值 90 接近，`beta` 前补齐剩余 2%

## [0.12.0-alpha.2] - 2026-08-20

### 架构（V12-01~13 核心闭环）

- **V12-01** 双链路差异冻结 + Golden 36 组（input/output/stop/lorebook/semantic/vision/swipe/continue/memory/cancel）
- **V12-02** 共享契约 `shared/chat-core`（ChatCommand/TaskSnapshot/DomainError/capabilities）
- **V12-03/04** `TaskStore` 原子快照 + `requestId` 持久幂等 + `EventLog` 分页 + 24h 压缩/7天200保留
- **V12-05** `SessionLock` FIFO + `TaskManager` 状态机（9 态）+ `TASK_CONFLICT`/`cancel` 幂等
- **V12-06** `ChatOrchestrator` 19 步主流程 + `FakeModelPort` 4 行为（多 chunk/首包失败/流中失败）
- **V12-07** `ContextService`/`PostProcessor`/`VisionRouter` 统一上下文与视觉
- **V12-08** `MCP PermissionGate` L0-L3 + `waiting_approval` 超时拒绝 + `toolGate` 4 项单测

### 协议与联调（V12-09~14）

- **V12-09** `Bridge v2`：`POST /api/v2/sessions/:id/tasks` 幂等 202 + `GET /tasks/:id/events` 补拉 + `task:subscribe` 定向 WS，`v1` 兼容保留
- **V12-10** `Desktop IPC`：`chatTask:start/get/listBySession/eventsAfter/cancel/retry` + `chatTask:event` 窄接口
- **V12-11** `chatTaskStore` flag 隔离（提交命令+消费事件+切页 `eventsAfter` 恢复）
- **V12-12** `regenerate` 追加 swipe / `continue` 新气泡 / `retry` 仅重试 AI
- **V12-13** `reconciler` 启动扫描 `interrupted`/`PERSISTENCE_FAILED`/`recovered`
- **V12-14** `adb 127.0.0.1:16416 V2364A` 探活，`com.qingyu.companion v0.1.3` 已装，PC `v2` 就绪（安卓待 `0.1.4`）

### 工程门禁（V12-15）

- `pnpm check/lint/test:coverage` 全绿（`119文件/1123用例`，`lint` 0 errors）

## [0.11.28] - 2026-08-19

### PC 对话修复

- 修复未配置 AI 连接时，选择角色并开始对话仍被欢迎页拦截、无法进入角色聊天界面的问题。
- 修复 OpenCode Go 无需 API Key 且连接测试成功时，侧栏与聊天输入区仍误报“未连接”的问题。

### Bridge 安全热修

- 配对不再允许使用已知 fingerprint 静默续签；首次及重新配对均要求一次性配对码与 PC 人工确认。
- Bridge JWT 只写入 Electron `safeStorage`；发现旧明文副本时删除并轮换密钥，旧 Token 全部失效。
- 设备令牌加入 `tokenVersion`，吊销后 REST、WS、静态媒体和 TTS 立即拒绝；已有 WS 会被主动断开。
- WebSocket 长期 Token 从 URL query 移至 Upgrade `Authorization` Header；Android 公网地址强制 HTTPS/WSS。
- `/static` 头像、封面、单聊及群聊图片统一 Bearer 鉴权并使用私有缓存；Android Coil 自动携带当前设备令牌。

### MCP 与工程门禁

- MCP 工具加入 L0～L3 风险分级；敏感读取、外部写入和本机变更调用必须经主进程逐次确认。
- `McpManager.startServer()` 在每次启动前重新校验持久配置，MCP 子进程仅继承最小环境变量。
- 历史安全 PoC 从默认回归集隔离，新增阻止 fingerprint 重放、明文密钥、未授权媒体和 WS Token URL 的安全回归。
- 修复全部 ESLint Error，排除发布产物，清理 React `act(...)` 测试警告。

### Android Bridge 与功能完善

- 对话分支、群聊 TTS、代码块语法着色及旧网卡地址自动恢复。
- Android 单测、APK 构建和模拟器联调同步通过。

## [0.11.27] - 2026-08-18

### 代码质量修复与测试覆盖提升

**Bug 修复（P0-P2）**
- **H-1/H-2/H-3**：群聊/单聊控制器写操作添加错误处理（safeSave/safeFire），消息保存失败时不再静默丢数据
- **H-4**：双层 ErrorBoundary（路由层 + 消息级），单页/单消息崩溃不再拖垮全局
- **H-5**：McpPage/QuickRepliesPage/UsagePage 改用 Promise.allSettled 容错
- **M-1**：WS 双向心跳检测 + pong 超时（60s）+ 连接上限（10）
- **M-3**：角色列表 N+1 查询改为 existsSync 文件存在性检查
- **M-4**：replaceVariables 跨层导入修复（electron/ 不再 import src/）
- **M-5**：CSP connect-src 去除 http:/ws: 仅保留 https:/wss:
- **M-6**：5 处 setTimeout 未在 useEffect 中取消的问题清理
- **M-9**：退出流程 MCP 关闭超时添加 warn 日志
- **L-6**：server/info 版本号改为 app.getVersion() 动态读取
- **L-7**：Claude API 版本号提取为 ANTHROPIC_API_VERSION 常量
- **L-8**：isRetryableError 正则预编译为模块级常量

**仓库管理**
- 清理 android/ 和 server/ 路径追踪（独立仓库，不在桌面端仓库中追踪）
- README 更新仓库结构说明

**测试覆盖**
- 新增 19 个测试文件，53 个测试用例
- 覆盖率：34.49% → 39.06%（+4.57%）
- 新增模块：electron/ipc（7 个 handler）、src/hooks（2 个 hook）、src/pages（7 个页面）、streamController 深度测试、ai 重试逻辑测试

---

## [0.11.26] - 2026-08-18

### 长记忆可靠性与跨端体验

- **增量分层记忆**：按消息游标只总结未处理窗口，保留少量重叠上下文；上下文注入当前状态、时间线与高价值事实，降低重复总结和 token 消耗。
- **结构化事实生命周期**：模型仅产出无 ID 的事实提案，服务端按实体、关系和作用域匹配；支持覆盖、清除、历史归档、冲突处理与旧格式兼容。
- **容错与可观测性**：事实解析失败不会阻断摘要和游标推进；加入失败计数、退避重试及日志，避免单次模型输出异常反复触发总结。
- **安卓伴侣端协同**：兼容结构化长期记忆事实，并完成对话列表预览、消息排版与紧凑交互的移动端优化。
- **仓库管理**：安卓伴侣端和公告服务端重新纳入同一仓库，统一发布与版本追踪；敏感配置、运行时数据库和构建产物仍保持忽略。

---

## [0.11.25] - 2026-08-17

### 依赖升级 + 代码质量修复

**依赖升级**
- Electron 32.0.0 → 43.4.0（修复 EOL 版本安全问题，Chromium 152 + Node.js 24）

**TypeScript 编译修复**
- bridge/ttsHandler.ts: 添加缺失的 restoreSecrets 导入（H-5 补完）
- bridge/routes.ts: pairingCode 类型安全处理（string | undefined → string）

**ESLint 修复（17 项 → 0 项）**
- 清理未使用的导入：ipcMain、readRules、QuickReply、ContextSettingsSnapshot、Preset 等
- remark-audio.ts: 添加 AudioNode 接口替代 any 类型
- ESLint 配置: 测试文件添加 argsIgnorePattern、vitest.config.js 解析修复

**公告服务端**
- 安装缺失的 jsonwebtoken 依赖

---

## [0.11.24] - 2026-08-15

### 项目逻辑错误审查修复（P0/High/Medium 全量）+ 多端协同

**P0**
- CR-1 三处输入框 IME 组合输入判断（中文选词不再误发送）
- CR-2 桥接层 chatService 落盘后再取快照（AI 上下文含本条用户消息）

**High（18 项）**
- H-1 tiktoken 加载判断；H-2 Claude thinking 参数钳制 + 移除 top_p（默认配置不再 400）
- H-3 封面下载『首个成功者胜』竞速；H-4/H-5 restoreSecrets 遗漏；H-6 生图凭据键与解密
- H-7 封面命名对齐（/static/covers 不再 404）；H-8 单聊图片 data: 前缀兼容
- H-9 快捷回复数据源统一；H-10 幂等缓存 TTL；H-11 群聊 isStreaming 前置
- H-12/H-13 角色卡 AI 生成取消逻辑；H-14 群聊 preamble 保留；H-15 编辑态刷新
- H-16 世界书 scanDepth 无托底；H-17 安卓 WS 重连 target 校验；H-18 服务端 sanitize XSS 修复

**Medium 关键项（28 项）**：记忆重复总结、空占位残留、删会话取消流式、翻译防重续期、上下文空消息过滤、轮询恢复、宏传参、渲染期副作用、正则原文匹配、applied 计数、文件锁、mDNS 串行化、缓存清理、req.body 防护、原子写入等

**多端协同**
- 配对码可选（IP+端口+PC 人工确认）；快捷回复 Map 类型修正
- 消息内嵌 `<audio>` 渲染（PC 原生播放器 / 安卓 ExoPlayer）
- 安卓：Markdown 链接可点击、任务列表、会话过滤、UI 缩放设置、全局密度调优
- 公告服务器：管理后台 UI 重设计（v1.0.3）、Docker Node 22 兼容（v1.0.1）、多端版本管理（v1.0.2）

**Bridge 安全修复（发版补录）**
- 文件服务接口鉴权补齐（配对设备无凭据不再可访问静态资源，H1 回归测试）
- 配对指纹令牌回收 + JWT 密钥校验 + WS 令牌查询参数泄露收敛（M1/M2/M3 回归测试）
- 版本号同步：`package.json` 0.11.23 → 0.11.24

---

## [0.11.23] - 2026-08-13

### P-8 大文件拆分 + 消息读取缓存 + 流式累积器收口

- **大文件拆分（P-8）**：五个超大文件按职责拆出独立模块，合计净删约 2100 行重复/内联代码
  - `charCard.ts` → `charCardPng.ts`（PNG tEXt/iTXt chunk 读写、CRC32、MIME 嗅探）+ `charCardDownload.ts`（封面下载：keep-alive 连接复用、代理 CONNECT 隧道、SSRF 前置校验 + 重定向复验、直连/代理竞速）
  - `useChatInputState.ts` → `aiInputHelper.ts`（续写/润色纯逻辑：用户视角剥离、续写上下文构造、依赖注入式 AI 请求）+ `commandContext.ts`（斜杠命令 → store 操作映射集中收口，每次调用取最新快照避免陈旧闭包）
  - `ChatPage.tsx` → `ChatGreetingPickerModal.tsx`（开场白选择弹窗）+ `ChatWelcomeGuide.tsx`（首次使用三步引导）
  - `LorebookPage.tsx` → `src/pages/lorebook/`（条目编辑器、常量、展示组件）
  - `McpPage.tsx` → `src/pages/mcp/`（服务器表单弹窗、测试面板、类型定义）
- **消息读取缓存（P-6）**：`electron/ipc/chat.ts` readMessages 全量解析结果 LRU 缓存（容量 30），长会话切换不再重复读盘 + JSON.parse + 排序；append/delete/clear/deleteSession 全部写入路径同步更新或失效缓存
- **流式 chunk 累积器**：新增 `chunkAccumulator.ts`，背景流式任务（翻译等）统一收口节流 flush + 空闲超时中止 + 显式 dispose/flushNow，消除 timer 泄漏
- **lint 盲区补齐**：eslint 新增 server 端 CommonJS 生产代码与测试文件规则覆盖（此前无任何规则）；ignores 补充 dist-electron / coverage / .reasonix
- **测试扩展**：新增 aiInputHelper / chatConstants / chatContext / chunkAccumulator / contextShared 测试，IPC chat、toolLoop、store 相关测试同步更新
- **杂项**：vite esbuild 静默 duplicate-object-key 警告（Trae inspector 重复注入属性导致终端刷屏）；`.gitignore` 忽略 `.reasonix/` 本地工具数据；移除过期文档（CODE_WIKI / 优化路线图 / 功能状态 / 对话优化方案）与 `.claude/settings.json`；新增《项目全面审查报告》文档

---

## [0.11.22] - 2026-08-06

### 帮助页新用户指引完善

- **新手入门**：原"快速上手"4 步升级为 5 步完整路径（配置 AI 连接 → 导入或创建角色 → 开始对话 → 解锁进阶功能 → 备份数据），每步标注操作入口位置（如"设置页 → AI 服务"）
- **关于卡片**新增新手提示条：指引完成前 3 步即可开始体验
- **核心功能**扩充 5 项：世界书（Lorebook）、正则替换、快捷回复、TTS 朗读、命令面板（8 → 13 项）
- **快捷键**扩充：补全全局快捷键（Ctrl+N 新建对话 / Ctrl+E 导出 / Ctrl+/ 命令面板 / Ctrl+Shift+C 复制最后一条 AI 回复）与输入框命令补全（Tab/↑↓）
- **常见问题**新增 5 条新手问题：Ollama 本地模型配置、API Key 安全、预设（Preset）说明、对话错误排查、快捷回复
- 新增 `HelpPage.test.tsx` 渲染测试 3 例（新手入门/快捷键/FAQ 断言）

---

## [0.11.21] - 2026-08-06

### MessageBubble 操作栏拆分 + 双轨正则收敛

- **MessageActionBar 组件**：MessageBubble 三处操作栏（纯图 system / 用户 / AI）收敛为单一组件 `src/components/chat/MessageActionBar.tsx`——TTS 播放、翻译切换、分支、复制、AI 重新生成（preset/lorebook 上下文）、重新生图逻辑自治于组件；MessageBubble 从 729 行降至约 580 行，行为与原实现等价（chat 相关测试 105/105 通过）
- **双轨增量共享**：`utils/regex.ts` 新增 `applyOutputRegexRules`（output 两阶段：text + markdown），单聊 `applyRegex` 与群聊本地包装收敛为同一函数，消除重复实现（正则/群聊/单聊测试 61/61 通过）
- 剩余待排期：单聊/群聊完整合并（3-5 天，独立排期）

---

## [0.11.20] - 2026-08-06

### useChatStore 拆分 + 双轨合并评估

- **useChatStore 拆分**：三个生成类方法（regenerate/continue/swipe，233 行）提取至 `src/store/chatGeneration.ts`（set/get 闭包模式），store 从 1017 行降至约 784 行，行为不变（相关测试 21/21 通过）
- **评估结论（记录）**：单聊/群聊双轨合并——差异点占比约 40%，完整合并 3-5 天且核心路径风险高，建议先做增量共享（上下文构建/正则清洗/记忆压缩逐项收敛），完整合并独立排期；MessageBubble 操作栏拆分因状态交织列为专项

---

## [0.11.19] - 2026-08-06

### IPC 契约常量化 + 错误日志去重 + 注册器收口

- **IPC 事件通道常量化**：新建 `shared/ipc-channels.ts`（5 个事件通道常量），preload 订阅与主进程广播（ai:chunk/done/error/usage、character:importProgress 共 23 处）全部改用常量，消除三处硬编码漂移
- **错误日志去重**：safeHandle 不再自行 catch，统一由 main.ts 全局包装记录（此前同一异常记两次日志）
- **注册器收口**：17 个 IPC 注册器集中为清单数组统一注册，新增模块不易遗漏
- **主进程产物瘦身**：esbuild 构建关闭 sourcemap（生产 asar 不再携带 .map）
- 评估结论（未改动）：迁移双轨为主进程文件 schema 与渲染进程业务结构分层，不建议合并；tiktoken（22.5MB）替换需基准验证

---

## [0.11.18] - 2026-08-06

### server 测试落地 + 群聊批量保存 + 页面订阅优化

**测试（server 路由测试真正执行）**

- `server/app` 纳入 pnpm workspace：express 等依赖统一安装，测试不再 `skipIf` 静默跳过（此前 CI 假绿，server 路由覆盖率 0%）
- `db.js` 支持 `DB_PATH` 环境变量（测试用 `:memory:` 隔离，不污染真实数据库）；新增测试 setup 提供强密码与 JWT_SECRET
- 修复测试认证：真实签发带 issuer/audience 的 JWT（N20 校验兼容；发现 vi.mock 对 CJS require 链无效）
- better-sqlite3 升级 v12 并配置 npmmirror 预构建镜像（本机无 VS 编译工具链的替代方案）
- server 测试从 14 跳过 → **5 文件 28 测试全部执行通过**

**性能**

- 群聊新增 `group:saveMessagesBatch` 批量保存接口：自由发言拆分/流式收尾多条消息从 N 次 IPC+文件全量重写降为 1 次（含 preload/类型/单元测试更新）
- `GroupChatPage` 拆分为 23 个选择性订阅（此前全量订阅，群聊流式/轮询时整页重渲染）
- 群聊轮询间隔下限 500ms（防误配 0 导致忙轮询）
- `validatedPaths` 对话框路径登记用后即删（防长期累积）

---

## [0.11.17] - 2026-08-06

### 打包体积优化 + IPC 死代码清理 + 群聊轮询减负

**打包**

- 生产构建不再产出 sourcemap（此前 'hidden' 生成 5MB+ .map 文件）；dist 从约 7MB 降至 1.25MB
- `react-dev-locator` 仅开发模式注入（生产移除源码位置信息）
- 14 个非首屏页面路由懒加载（React.lazy + Suspense），主包从约 2MB 单 bundle 拆为 865KB + 14 个按需 chunk

**IPC 契约**

- 移除无人消费的 `ai:toolCall` / `ai:toolResult` 事件广播（契约漂移清理；工具调用保留日志，UI 展示功能接线时恢复）

**性能**

- 群聊轮询不再每 2s 全量持久化群组文件（`currentSpeakerIndex` 改为纯运行时状态，群组文件仅在创建/编辑时保存）

---

## [0.11.16] - 2026-08-06

### 凭据加密存储 + 渲染/IO 性能优化 + CI 覆盖率门禁

**安全**

- **API Key 不再明文落盘 settings.json**（H1）：保存时提取到 safeStorage 加密凭据库（profile/TTS/生图/识图四组模型），settings.json 只存非敏感字段；读取时回填；备份导出/导入均剥离（旧明文备份导入时自动迁移进 safeStorage）；新增 4 项单元测试
- **服务端弱密码防护**（H2）：db.js 管理员创建时拒绝 14 种常见弱密码（含默认 changeme123 与示例占位符），命中即拒绝启动；server/.env 示例密码改为占位符强制配置强密码

**性能**

- **流式渲染热路径**（P1）：ChatPage 拆分为 10 个选择性订阅（此前全量订阅整 store，50ms flush 每秒 20 次整树协调）；字符统计按消息 id 增量缓存（流式时只重算正在生成的消息）；StatusBar 状态解析改 useMemo
- **listSessions 元数据缓存**（P2）：消息文件 mtime+size 未变时复用统计结果，不再每次全量字节扫描（上限 1000 条自动淘汰）
- **修复 lastMessage 提取 bug**：消息文件以 `\n` 结尾时取到空行导致会话列表最后消息恒为空——改为取倒数第二行

**工程化**

- **CI 覆盖率门禁生效**（E1）：test job 改用 `pnpm test:coverage`（vitest.config.ts 的 thresholds 此前从未在 CI 执行）
- **ipc/chat.ts 核心逻辑补测**（E3）：computeMessageMetaCached 新增 6 项测试（统计/缓存命中/变更失效/删除/会话隔离），全量 852 测试通过

---

## [0.11.15] - 2026-08-06

### 安全与健壮性修复 26 项（项目审查报告全部问题修复）+ 公告列表瘦身

**安全（高危）**

- **IPv4-mapped IPv6 SSRF 绕过**（`pathGuard.ts`）：`::ffff:127.0.0.1` 等映射地址此前不匹配任何黑名单规则，可直达本机/内网/云元数据——提取最后 32 位转 IPv4 后按 IPv4 规则递归校验
- **MCP 任意命令执行桥**（`mcp/manager.ts`）：`mcp:addServer/updateServer` 曾接受任意 `command/args/env` 直接 spawn——新增解释器黑名单（cmd/powershell/bash/node/python 等）、内联执行参数拒绝（`-c`/`/c`/`-e` 等）、含路径必须绝对、危险环境变量（`NODE_OPTIONS`/`LD_PRELOAD` 等）与长度限制
- **公告下载重定向 SSRF + 无大小限制**（`announcement.ts`）：`httpGet` 入口与每次重定向重新 `isSafeUrl` 校验，限制重定向 5 次、响应体 5MB
- **会话删除竞态**（`chat.ts`/`group.ts` 4 处）：单会话删除/清空先取消息文件锁再删（锁序与写入路径一致，消除"删除后文件被重建"竞态）

**安全（中低危）**

- `font:save` 复用 `validatedPaths` 对话框 token（仅接受 `font:select` 登记的路径，防任意文件读取）
- 公告/版本写入口校验：PUT 公告复用长度限制（title≤200/content≤100000）、PUT version 的 changelog≤50000 与 downloadUrl 必须 http/https、PUT null 视为未提供（`COALESCE` 保留原值）
- 登录参数长度限制（username≤64/password≤128）+ JWT 绑定 `issuer/audience`
- `TRUST_PROXY` 环境变量（反代部署时登录限流正确取客户端 IP，默认关闭保持直连行为）
- 公开公告列表不再返回 content 全文（详情按需获取，客户端离线降级提示）
- 分页 page 上限 100000（防 SQLite int64 溢出）、错误中间件按 `err.status` 分级（坏 JSON 返回 400）

**健壮性**

- AI/生图请求超时：toolLoop AI 请求 120s（超时 abort 内部请求）、SD/OpenAI 生图 120s、单聊翻译 30s 空闲超时（超时 cancelChat）
- 竞态修复：向量缓存写路径走 LRU、usage 并发写加锁、MCP startServer 并发去重、封面下载竞速胜出后 abort 输家、`firstMessage` 分支不覆盖用户已发消息、流式失败也执行 pendingCompression、`lorebook:delete` 清理向量索引、deleteCurrentSession 会话存在性校验
- 输入限制：readImageBase64 20MB、importBackup 100MB、Markdown 导出统一转义（含 `![` 图片注入防护）、readJsonAsync 损坏日志
- 修复均附单元测试（pathGuard +1 / manager +10 / announcement +6 / markdown +4，全量 842 通过）

---

## [0.11.14] - 2026-08-05

### 依赖安全修复（漏洞 63 → 29，critical 清零）+ CI 审计门禁 + 路线图校准

**依赖安全**

- **全量依赖审计**（首次，官方 npm registry）：发现 **63 个漏洞（25 high / 3 critical）**，集中在三条链：vitest 2.1.0、electron-builder 24、electron 31
- **升级 vitest 2.1 → 3.2.7**（含 @vitest/coverage-v8）：修复测试框架漏洞链（-20 漏洞）；全量 821 测试在 vitest 3 下全部通过
- **升级 electron 31 → 32.0**：修复 Electron 运行时漏洞（-14）；electron 二进制下载改用 npmmirror 镜像（`electron_mirror`），并修复 `pnpm-workspace.yaml` 中 `allowBuilds` 的占位文本错误（此前 electron 构建脚本被忽略、二进制从未下载）
- **升级 electron-builder 24 → 26.15.3**：构建链漏洞部分修复
- **剩余 29 个**（14 high）均为 electron-builder 构建链的传递依赖（tar / ini / brace-expansion 等），仅影响打包工具不影响运行时，待上游修复

**CI 门禁**

- ci.yml 新增 **依赖审计步骤**（`pnpm audit --audit-level=critical`，官方源）：critical 已清零，回归即红；high 存量在注释中记录原因

**文档校准**

- **优化路线图 v1.1**：现状快照表与总览表此前停留在 v0.11.0（大量已完成项标注 ❌/⬜）——重写为 v0.11.13 真实状态（快捷回复/作者注释/RAG/上下文模板/tiktoken/宏系统等已全部完成），各阶段章节与版本规划表补充状态标注；执行追踪表本就准确，保留为权威依据
- README 版本徽章 0.11.10 → 0.11.14（此前已滞后 4 个版本）

---

## [0.11.13] - 2026-08-05

### 角色卡模块测试补全（95%+ 覆盖）+ 草稿封面降级修复 + act 警告清理

**测试补全（+71 用例，全量 821 通过）**

- **store action 全链路**（28 例）：AI 扩展成功/失败/取消/思考块剥离/chat 抛异常兜底；单字段帮我写（用户输入/截断/空结果）；备选开场白（主消息/自动扩容/差异化提示）；生图（SD/DALL-E 降级/未配置/失败）；保存（兜底命名/裁剪降级/失败不跳转）；草稿持久化（写入/恢复/损坏数据/reset）
- **页面与组件交互**（42 例）：向导三步切换/回退/草稿恢复弹窗/离开确认；帮我写面板展开/收起/Ctrl+Enter/生成中态/主消息面板；标签与备选开场白增删改；封面 Tab 切换/风格预设/尺寸负面词/生成中 loading/文件上传/拖拽上传/无配置引导；预览保存成功跳转/失败错误条
- **角色卡模块覆盖率**：语句 **95.3%**（工具层 97.5%+，页面容器 98.5%，步骤条 100%），全项目语句 25% → 29.1%

**修复**

- **草稿恢复封面降级**：恢复的草稿封面是 192×256 压缩缩略图，直接保存会把低清图作为正式封面落盘——新增 `coverIsThumb` 标记，保存时拦截并提示回到封面页重新上传/生成；CoverStep 增加缩略图警示条；重新上传/生成后自动清除标记
- **restoreDraft 数组字段兜底**：旧版本/手写草稿缺失 tags/alternateGreetings 等字段时恢复即崩溃——补 `Array.isArray` 兜底
- **CoverStep 错误提示条**：生图失败等错误此前在封面页不可见，补上错误展示与关闭

**测试基建**

- **act 警告清理**：全项目 React act 警告从 100+ 降至 3（仅剩跨测试文件 zustand 串扰，单文件执行为 0）；setup.ts 补 quickReply mock + afterEach 微任务多轮冲刷；ChatInput/SettingsPage/useChatInputState 测试补 render 冲刷；ChatPage 的 Virtuoso mock 改 forwardRef 消除 ref 警告
- **仓库清理**：`lint*.json` 审查临时产物（约 1.5MB）移出版本库并加入 .gitignore

---

## [0.11.12] - 2026-08-05

### 制作角色卡向导（三步流程）+ AI 辅助创作 + 多项修复

**制作角色卡（新页面 `/character-create`）**

- **三步向导**：概念设定 → 封面制作 → 预览保存；步骤指示器支持回退，高级设置（默认记忆 / 作者注释 / 创作者备注）并入 Step 1 底部可选区块
- **AI 一句话扩展**：输入简短概念（如「赛博朋克世界的女黑客」），流式生成完整角色设定（名称/描述/性格/场景/首条消息/对话示例/标签）；生成中可停止；返回文本容错解析（代码块包裹 / 前后杂文 / 截断 JSON 部分恢复）
- **单字段「帮我写」**：每个字段可展开输入面板，填入想法或草稿后 AI 据此生成/修改（Ctrl+Enter 快速生成，留空则自主创作）
- **首条消息 + 备选开场白**：主消息外可添加多条备选开场白，每条可独立编辑/删除/「帮我写」；AI 生成备选时自动携带已有开场白列表，要求风格差异化避免重复（与角色卡编辑器同一 `alternateGreetings` 字段）
- **封面制作**：上传（拖拽/点击）或 AI 生成（提示词自动构建 + 风格预设 + 尺寸选择 + SD 负面词）；DALL-E 1024² 自动前端裁为 3:4；无生图配置时引导去 API 页；保存时从封面裁剪 1:1 头像（上/中/下位置可调）
- **草稿持久化**：防抖 500ms 自动保存草稿（文本字段 + 封面缩略图，完整图片不落 localStorage 防爆配额）；刷新/重进可恢复，离开时有确认
- **输出清理**：AI 回复中的思考块（`<thought>` / `<thinking>` / `<reasoning>`）与元语言引导句（「好的，这是为你生成的内容：」）自动剥离；tags 支持 JSON 数组输出
- **入口**：角色管理页顶部新增「制作角色卡」主按钮

**修复**

- **最大更新深度溢出**：`CoverStep` 的 selector 直接调用 `getActiveImageGen()` 每次返回新对象，违反 useSyncExternalStore 快照稳定性导致无限重渲染——改为订阅稳定字段 + useMemo
- **草稿未随编辑保存**：防抖持久化原只依赖步骤变化，字段编辑不触发——补上 draft/封面/头像位置依赖
- **textarea resize 手柄样式**：原双斜线手柄依赖 `::-webkit-resizer::after` 伪元素绝对定位（无定位上下文导致错乱），重写为纯 background 渐变，颜色跟随主题变量自动适配浅色/深色

**测试**：新增 47 例（AI 输出容错解析与清理、提示词构建、头像裁剪、开场白差异化提示），全量 **750 通过**（58 文件）

---

## [0.11.11] - 2026-08-05

### 安全加固（纵深防御）+ 世界书导入推荐 + 文件原子写入

**安全加固**

- **页面内导航防护**：`will-navigate` 仅允许应用自身 URL（dev: vite 服务；prod: 本地 index.html），AI 消息/角色卡中的 Markdown 链接点击不再能把主窗口导航到外部站点，一律拦截并转系统浏览器打开
- **生产环境 CSP 注入**：本地 file:// 页面无响应头，通过 `webRequest.onHeadersReceived` 注入 CSP（`script-src 'self'` / `object-src 'none'` / `base-uri 'none'` / `frame-ancestors 'none'` 等），HTML 注入即使发生也有脚本执行兜底限制
- **公告 HTML 消毒**：新增服务端纵深防御层 `sanitize.js`（白名单标签 + 黑名单属性/协议，杀伤性过滤），公告接口全量接入
- **链接安全渲染**：新增 `MarkdownLink` 组件——仅 http/https 渲染为可点击链接，`javascript:` / `data:` / `file:` 等危险协议降级为纯文本；消息气泡 / 群聊消息 / 公告页接入
- **防任意文件读取**：`file:readImageBase64` 仅允许 dialog 登记过的路径 + 文件存在二次确认，不再凭扩展名放行
- **公告参数校验**：`page` / `pageSize` / `id` 均做类型与范围校验（防 URL 参数注入与超长请求）
- **会话字段白名单**：`chat:updateSession` 仅允许更新 10 个常规字段（title/memory/memoryEnabled 等），防注入 `id` / `characterId` 等关键字段；标题限长 200 字符
- **日志脱敏**：IPC 异常日志经 `sanitizeApiKey` 过滤，API Key 不再出现在日志中；移除 index.html 内联脚本以配合 CSP

**世界书导入推荐（修复问题 32）**

- **匹配算法重写**（`lorebookMatcher.ts`）：原实现按空格分词对中文完全失效——改为 CJK 感知词提取（英文/数字按边界分词，中文短段整段、长段拆 bigram）；加权计分（角色 name + tags 为高权重精确信号，description 等为宽信号）
- **规模兜底**：世界书超 100 本或单文件超限时跳过匹配，防极端大库导入卡顿
- **显式确认绑定**：导入角色卡后弹出「检测到相关世界书」Modal，按匹配度展示候选，用户确认后才绑定（替代旧的静默自动绑定）；新增 `bindLorebook` IPC 与 `LorebookSuggestion` 类型

**稳定性与其它**

- **配置文件原子写入**：群聊 / 人设 / 正则的配置写入改为 `临时文件 + rename` 原子替换，进程中断不再产生半截 JSON
- **向量兜底修正**：embedding 结果缺失时补零向量沿用批次已知维度（原实现可能产生维度不一致导致下游点积错乱）
- **用量统计兜底**：usage 记录 model 缺失时置为 `unknown`，不再出现空值行
- **类型加固**：各模型适配器 / imageGen / tokenizer / preload 的 tsc 类型修正
- **测试**：新增 lorebookMatcher 11 例 + sanitize 10 例；全量测试 **703 通过**（55 文件）

---

## [0.11.10] - 2026-08-02

### OpenCode Go 订阅接入 + API 协议类型精简 + 角色卡编辑器布局优化

- **角色卡编辑器布局优化**：编辑弹窗从 `max-w-2xl` 加宽至 `max-w-5xl`；内容改为双栏布局（左：头像/名字/标签/描述/性格；右：场景与提示/对话开场/扩展与示例），滚动距离减半
- **字段卡片化**：15 个字段块（含备选开场白/作者注释/长记忆等）全部改为独立圆角面板（`.field-card`），字段间边界清晰；分组标题升级为 accent 标签样式
- **双栏内容重排**：短字段（场景设定/预设世界书绑定/创作者/聊天背景）移入左栏「场景与绑定 / 其他」分组；「扩展与示例」5 个块（对话后指令/作者注释/长记忆/群聊开场白/对话示例）并入左栏「其他」分组；右栏聚焦核心内容（角色描述/系统提示词/首条消息/备选开场白），两栏高度更均衡
- **去除“高级选项”折叠**：所有字段直接平铺展示，减少一次点击、信息一目了然

- **协议类型精简**：协议按钮从 11 个减为 4 个真协议（OpenAI 兼容 / Anthropic / Gemini / Ollama）。DeepSeek、Groq、硅基流动、OpenRouter、OpenCode Go 等服务商本就是 OpenAI 兼容协议，归入「快速填入」由 Base URL 区分，不再重复占用协议按钮
- **本地服务归并**：vLLM / LM Studio / TabbyAPI 统一走 OpenAI 兼容协议，本地地址（localhost / 127.0.0.1 / 0.0.0.0 / ::1）自动免 API Key（新增 `isLocalUrl` 判定，覆盖全部连接检查点）；旧配置自动兼容，无需迁移
- **OpenAI 兼容说明**：选中该协议时提示覆盖的服务商与本地服务，选完用快速填入一键配置
- **新增 OpenCode Go 快速填入预设**：API 设置 → 快速填入一键填入 Base URL `https://opencode.ai/zen/go/v1` + 推荐模型 `glm-5.2`（低价订阅，OpenAI 兼容协议）
- **DeepSeek 地址修正**：按官方文档将快速填入/默认配置的 Base URL 从 `https://api.deepseek.com/v1` 改为官方标准写法 `https://api.deepseek.com`（两者均可用，已验证）
- **协议兼容全量实测**：OpenCode Go 共 24 个模型逐一实测（模拟项目完整请求参数），**18 个完全兼容**（含官方标注 Anthropic 端点的 MiniMax M3 / Qwen3.7 Max 等）；`kimi-k3` 采样参数受限（temperature 仅 1、top_p 仅 0.95），已在适配器自动修正；`gpt-5.6-luna`（仅 /responses）、`mimo-v2-pro`/`mimo-v2-omni`（已弃用）、`grok-4.5`/`hy3-preview`（上游未就绪）不可用，已在模型列表置灰并标注原因
- **快速填入增强**：预设支持可选推荐模型字段，模型为空时自动填入（OpenCode Go → glm-5.2）
- **翻译不再覆盖原卡信息**：整卡/单字段翻译首条消息时不再直接覆盖 `firstMessage` 原文，与其余字段一致统一存入 `translatedContent`（原文永保，双语对照）；新增 `translatedContent.alternateGreetings` 存备选开场白译文（索引对齐，未翻译项回退原文）
- **译文优先链路打通**：对话注入（新建会话首条消息）、开场白选择面板、角色详情、卡片预览均优先展示译文，未翻译回退原文
- **编辑器译文对照**：首条消息/备选开场白新增译文对照块与清除按钮；删除备选开场白时同步清理对应译文保持索引对齐

---

## [0.11.9] - 2026-08-01

### TTS 扩展（3.2-B）：Edge TTS

- **Edge TTS 引擎**：微软免费在线语音（`node-edge-tts` 纯 JS WebSocket 协议，无原生依赖、无需 API Key），合成 mp3 返回渲染进程播放
- **14 种常用音色**：中文 8（晓晓/晓伊/云希/云健/云扬/云夏 + 东北晓北/陕西晓妮）+ 台湾/香港/美音/日语/韩语
- TTS 配置 UI 新增 Edge TTS 提供商与音色下拉；Edge 与 OpenAI 同走 mp3 base64 播放（暂停/恢复/停止/自动结束）
- 长文本截断 3000 字符、30s 超时、临时文件自动清理
- 新增 2 个引擎测试，全量测试 383 → 385 通过

---

## [0.11.8] - 2026-08-01

### TTS 扩展（3.2-A）：OpenAI 兼容 TTS

- **新增 OpenAI TTS 引擎**：复用现有连接配置，`POST {baseUrl}/audio/speech` 生成 mp3，渲染进程播放——音质显著优于系统语音
- **provider 重构**：`system`（Windows 系统语音，原引擎）/ `openai`（新引擎）；存量 `edge` 值自动迁移为 `system`（旧字段名实为系统语音，现已正名）
- **TTS 模型配置 UI**：OpenAI 音色预设下拉（alloy / nova / onyx / echo / fable 等 10 种）、默认模型 tts-1、Base URL / API Key 配置、测试连接
- **播放控制**：OpenAI 引擎支持暂停/恢复/停止，播放结束自动复位；长文本截断 4000 字符、请求超时 60s
- 新增 6 个引擎测试（请求构造/斜杠兼容/无 key/截断/错误），全量测试 377 → 383 通过

---

## [0.11.7] - 2026-08-01

### 预设管理优化（第三批：智能与测试）

- **AI 生成预设**：描述需求（如“冷傲女王系，回复简短带刺”）→ AI 流式生成 System Prompt / Jailbreak / 参数建议，一键填入表单（结构化解析 `parsePresetGeneration`）
- **预设测试器**：编辑器中用当前预设参数（System Prompt + Jailbreak + 温度/TopP/最大 Token）对样例输入跑真实流式生成，显示参数与输出，可停止/复制，不保存到对话
- 新增 7 个解析器测试，全量测试 370 → 377 通过

---

## [0.11.6] - 2026-08-01

### 预设管理优化（第二批：参数增强）

- **预设级示例对话模式**：预设可覆盖全局的 `exampleDialogMode`（跟随全局 / 每轮 / 仅首轮 / 关闭），优先级：预设 > 全局
- **采样参数快捷模板**：创意 / 平衡 / 稳定 一键应用（温度 + TopP + 频率/存在惩罚组合）
- **Token 预算预览**：编辑预设时实时显示 System Prompt / Jailbreak / 合计的 token 估算
- 新增 4 个预设级 exampleDialogMode 集成测试，全量测试 366 → 370 通过

---

## [0.11.5] - 2026-08-01

### 预设管理优化（第一批：数据闭环）

- **导出 JSON**：预设卡片新增导出按钮（`preset:exportJson`，内置/自定义均可导出，保存对话框）
- **一键复制**：基于任意预设（含内置）创建可编辑副本，无需手抄字段
- **分组管理**：预设新增 `group` 字段，列表按组折叠展示（组名/数量/折叠），编辑器分组输入带已有组名补全；未分组归入「未分组」

---

## [0.11.4] - 2026-08-01

### 对话优化 P1

- **上下文上限预警**：buildContext 记录实际用量，聊天页显示预警条（≥85% 琥珀 / ≥100% 红色），提供「立即总结」「清理历史」直达操作
- **会话标题自动生成**：新会话第 4 条用户消息后 AI 生成 2-8 字标题并持久化（`titleGenerated` 防重复，`Settings.autoTitle` 可关）
- **单聊引用回复**：消息 hover 引用按钮 → 输入框引用条 → 发送携带 `replyToId`；气泡内显示被引用消息摘要（可点击再引用），与群聊交互一致

---

## [0.11.3] - 2026-08-01

### 对话优化 P0-1：上下文溢出压缩

- 历史被裁剪（超上下文预算）时，不再直接丢弃：本轮结束后异步用 AI 将早期内容压缩为 3-5 句摘要，存会话（`compressedSummary` + `compressedRange` 防重复压缩）
- 后续构建上下文时，摘要注入历史段最前（【早期对话压缩摘要】，keepSeparate），保留人物/地点/目标/事件/约定
- 触发阈值：被裁剪历史 ≥ 2000 token（`Settings.contextCompression` 可调/可关）
- 编辑/删除/清空消息时压缩缓存自动失效
- 单聊/群聊一致

### 对话优化 P0-2：记忆事实向量检索注入

- 记忆总结保存关键事实后，异步向量化（复用嵌入服务）存会话 `factsVectors`
- 生成前对最近 20 条消息嵌入，与会话事实余弦比对 topK（≤3，阈值可配），**仅注入与当前对话相关的事实**
- 回退：未启用嵌入 / 无向量 / 检索失败时全量注入（行为不变）
- IPC 新增 `embedding:embedFacts` / `embedding:searchFacts`
- 单聊/群聊一致

### 测试

- 新增 8 个集成测试（压缩注入/范围/开关 4 + 事实语义注入/回退 4），全量测试 358 → 366 通过

---

## [0.11.2] - 2026-07-31

### 快捷回复（Quick Reply）

- **全局 + 角色级**：快捷回复支持全局（所有角色可用）与角色专属（绑定角色）两级配置
- **三种动作**：发送文本（宏展开）/ 切换预设 / 触发斜杠命令
- **sendWithAI 开关**：发送后触发 AI 回复，或仅插入消息不触发
- **键盘快捷键**：Ctrl+1..9 触发对应快捷回复（配置面板设置）
- **聊天输入区按钮栏**：输入框上方横向展示（含快捷键角标），点击即发
- **配置页**（快捷回复）：分组管理 + 编辑 Modal + 导入/导出 JSON（合并式导入）

### 宏系统

- **内置宏 10 个**：{{time}} / {{date}} / {{datetime}} / {{random:A|B}} / {{newline}} / {{group}} / {{lastMessage}} / {{lastUserMessage}} / {{char}} / {{user}} / {{original}} / {{id}}
- **宏注册表**（`registerMacro` / `unregisterMacro` / `listMacros`）：各功能模块可注册自定义宏（为扩展系统铺路）
- **全链路展开**：快捷回复、预设（systemPrompt/jailbreak）、世界书条目、用户人设、作者注释在上下文构建时统一展开；未注册宏原样保留
- **编辑器宏插入提示**：快捷回复配置页提供宏 chips 一键插入（含示例说明）
- 新增 27 个测试（宏展开 19 + 快捷回复合并/快捷键 8），全量测试 331 → 358 通过

---

## [0.11.0] - 2026-07-31

### API 提供商扩展

- **新增 4 个提供商**：
  - OpenRouter：路由聚合，一个 key 访问全模型（默认 `https://openrouter.ai/api/v1`，API 页提供快速预设）
  - vLLM：本地推理服务（默认 `http://localhost:8000/v1`）
  - LM Studio：本地推理（默认 `http://localhost:1234/v1`）
  - TabbyAPI：exllamav2 本地推理（默认 `http://localhost:5000/v1`）
  - 均为 OpenAI 兼容协议，复用 openai 适配器（请求构造/流式/工具调用/模型列表全部生效），未来需要特化（如 vLLM extra_body）时替换为独立实现即可
- **适配器注册表**（`registerAdapter` / `unregisterAdapter` / `getAdapter`）：自定义 provider 优先于内置，未知 provider 回退 OpenAI 兼容——为阶段 4 扩展系统铺路
- **本地提供商统一判断**（`isLocalProvider`）：ollama / vllm / lmstudio / tabby 视为无需 API Key 即可连接，12 处连接判断（isConnected / 发送前校验 / 角色卡翻译等）统一收敛
- **UI**：API 页提供商选择列表 + PROVIDER_INFO 描述 + OpenRouter 快速预设；默认 providers 配置补全
- 新增 5 个注册表/请求构造测试，全量测试 326 → 331 通过

### 版本号对齐

- package.json / README badge 从 0.8.9 **对齐至 0.11.0**：0.9.0~0.11.0 的功能版本此前均已在 CHANGELOG 记录但 package.json 未同步递增，现统一对齐（应用内版本显示经 `app.getVersion()` 自动跟随）

---

## [0.10.2] - 2026-07-31

### 作者视角 / 用户视角增强

- **用户人设注入规则可配置**（`personaInjection`）：
  - 开关：关闭后不注入人设（仅保留 {{user}} 变量替换）
  - 位置：system = 拼入系统提示词（默认）/ separate = 独立 system 消息（keepSeparate，避免被合并）
  - 字段：描述 / 性格可分别开关（用户名始终注入）
  - 单聊/群聊上下文构建统一应用；人设文本支持 {{char}} 变量替换
  - 设置页新增「用户人设注入」配置卡片
- **群聊自由发言视角切换**：free 模式下输入区新增发言人选择器（用户 / 群成员），选择成员后发送的内容以该角色身份插入消息（不触发 AI 回复），便于推动剧情与模拟角色发言
- 新增 7 个 buildContext 人设注入集成测试（开关/位置/字段/空字段），全量测试 319 → 326 通过

---

## [0.9.5] - 2026-07-31

### 正则系统增强

- **触发器（triggerPattern）**：规则可配置触发条件正则，文本匹配才执行（如仅对含粗体标记的消息生效）；支持独立触发标志（默认 i）
- **停止字符串（stopStrings）**：output 规则可配置停止字符串，流式生成中命中立即截断并提前终止请求（省 token）；同时作为输出后处理兜底（覆盖非流式场景）。单聊/群聊流式链路统一接入
- **处理阶段（stage）**：text = 直接作用于输入/输出文本（默认）；markdown = 仅输出、在 text 规则之后链式应用（渲染层修复，如星号转义）
- **分组管理（group）**：规则按用途分组（翻译修复 / 格式清理 / 越狱清理…），RegexPage 按组折叠展示、组名自动补全
- **预览测试增强**：支持「全规则运行」（按 scope + 两阶段链路应用所有启用规则，显示应用/命中统计）与「仅当前规则」两种模式
- **引擎抽取**（`src/utils/regex.ts`）：safeRegExp（ReDoS 防护）/ ruleMatchesScope / ruleMatchesStage / ruleTriggers / applyRuleOnce / applyRegexRules / findStopIndex / truncateAtStop / collectStopStrings 全部纯函数，单聊/群聊输入输出路径统一复用
- 新增 29 个引擎测试，全量测试 290 → 319 通过

---

## [0.9.4] - 2026-07-31

### 语义触发（向量 RAG）

- **嵌入服务适配器**（`electron/services/embedding.ts`）：Ollama `/api/embed` + OpenAI 兼容 `/embeddings` 两种后端，自动分批（32 条/批）/超长截断/超时，零原生依赖
- **向量索引持久化**（`electron/services/vectorStore.ts`）：每世界书一个 JSON 索引（`data/vectors/`），L2 归一化存储（余弦 = 点积），带内存缓存与删除清理
- **余弦检索**（`src/utils/vector.ts`）：cosineSimilarity / l2Normalize / topKSimilar（阈值过滤 + 降序截取）纯函数
- **条目匹配模式 `matchMode`**：keyword（仅关键词/正则）/ semantic（仅语义）/ both（默认，兼容旧数据）；纯语义条目自动跳过关键词匹配
- **语义命中与关键词合并**（`mergeSemanticHits`）：关键词命中的条目优先保留，语义命中按 order 升序填充剩余预算；相同内容自动去重
- **单聊/群聊统一接入**：发送/重新生成/续写前异步预取语义命中（`_semanticLoreHits` 缓存），任何失败静默降级为纯关键词触发；会话切换时清理缓存
- **UI**：设置页新增「语义触发」配置区（提供商/Base URL/模型/API Key/相似度阈值/最大注入数 + 测试连接）；世界书页新增「生成语义索引」按钮、索引状态展示与条目匹配模式选择
- **验收场景**：世界书条目内容向量化后，“猫娘”可语义触发含“猫咪”的条目（无需关键词命中）

### 长记忆升级（摘要 + 关键事实）

- **结构化抽取**：总结提示词升级为输出「【摘要】+【事实】」双段格式，`parseMemoryResult` 解析（去编号/剥离 thought 标签/格式兜底），事实上限 30 条
- **跨轮合并更新**：每次总结传入之前的事实，模型保留仍有效的、更新已变化的、删除被推翻的、补充新事实；事实按会话持久化（`memoryFacts`，单聊/群聊同步）
- **注入预算裁剪**（`fitMemoryBudget`）：摘要占预算 60%（超限尾部截断），事实按顺序填满剩余预算；记忆总预算 = min(800, 上下文预算 × 10%)
- **角色级默认开启**：角色卡新增 defaultMemoryEnabled / defaultMemoryMode / defaultMemoryInterval，新建会话自动继承（会话内可单独覆盖）
- **UI**：MemoryPanel 新增关键事实预览；角色编辑器新增长记忆默认配置区

### 测试与质量

- 新增 55 个测试：向量工具 16 + 语义合并/触发 9 + 嵌入适配器 15 + 记忆解析/预算 15
- 全量测试 235 → 290 通过；tsc 类型检查 + electron esbuild 编译通过

---

## [0.9.3] - 2026-07-31

### 上下文模板（Context Templates）

- **内置模板补全**：ChatML / Qwen / DeepSeek（统一 ChatML 格式）、Alpaca、Gemma、Llama 2/3、Mistral、Phi-3、Command R
- **模板真实生效**：修复模板系统半成品问题——此前 instructTemplate 传给 ChatParams 后无任何 adapter 消费（仅 appendAssistantPrefix 生效）。现 Ollama 适配器在模板模式下改用 /api/generate 纯文本接口 + 模板包装 + options.stop 停止序列
- **预设级模板选择**：预设新增 contextTemplate 字段，编辑 UI 提供内置模板下拉；优先级：预设指定 > profile 自动推断 > 不启用
- **单聊/群聊统一**：buildContext / sendMessage / 群聊上下文 均使用 resolveEffectiveTemplate 解析
- **applyInstructTemplate 纯函数**：消息数组 → 模板包装文本 + 停止序列
- 新增 15 个测试（模板解析 12 + Ollama generate 路径 3），全量 235 通过

---

## [0.9.2] - 2026-07-31

### 作者注释（Author's Note）

- **两级配置**：全局级（设置页）+ 角色级（角色编辑器覆盖全局）
- **三档注入位置**：top（系统提示后）/ middle（历史消息中按深度）/ bottom（最新消息前）
- **深度语义对齐 ST**：depth 0 = 最新消息之前，depth 1 = 倒数第二条之前（查证 ST populationInjectionPrompts 源码确认：倒序数组 splice(i)）
- **keepSeparate 机制**：修复 mergeConsecutiveMessages 把注入的 system 消息合并进相邻消息的问题（同时修复 at_depth 世界书深度注入被合并的潜在 bug）
- **预算纳入**：AN token 计入上下文预算（历史裁剪前预留）
- **变量替换**：支持 {{char}} / {{user}}
- 新增 8 个 buildContext 集成测试（位置/覆盖/关闭/变量替换）

---

## [0.9.1] - 2026-07-31

### 世界书深度对齐（at_depth + 统一触发引擎）

- **插入位置补全 4 档**：before_char / after_char / at_depth / at_end，at_depth 支持按深度在历史消息段内注入独立 system 消息（ST depth 语义：0 = 对话末尾）
- **抽取 `triggerLorebooks()` 共享纯函数**（`src/utils/lorebook.ts`），消除单聊/群聊 150+ 行重复触发代码
- **递归扫描、概率骰子、预算裁剪、位置分发** 全部纳入统一入口，单聊/群聊复用
- **导入兼容**：角色卡内嵌世界书 + ST 世界书 JSON 均支持 at_depth / position 数字映射（0-3）
- **LorebookPage UI** 新增 at_depth 位置选项 + depth 输入框（position='at_depth' 时显示）
- **新增 8 个 triggerLorebooks 纯函数测试**：关键词触发 + 分发、深度保留、递归、概率跳过、禁用过滤、变量替换、预算裁剪、正则

---

## [0.9.0] - 2026-07-31

### 新功能

- **功能状态表（docs/功能状态.md）**：
  - 建立功能宣称与代码实现的一致性审计文档，全部功能按 已实现/部分实现/未实现 三态标注
  - 修正 README 5 处失实宣称：世界书匹配模式（无向量/LLM）、TTS 提供商（实为 Windows 系统语音）、ComfyUI（未实现）、斜杠命令数（14 非 16+）、主题色（6 非 9 种）
  - 修正 TTS 模型配置 UI 误导标签（"Edge TTS" → "系统语音"，实为 System.Speech）

- **CI 流水线（.github/workflows/ci.yml）**：
  - test job：pnpm 安装 → tsc 类型检查 → vitest 全量测试 → esbuild 主进程编译验证
  - lint job：存量 152 个历史错误暂允许失败（continue-on-error），修复后收紧
  - build-windows job：main 分支推送自动构建 NSIS 安装包并上传 artifact

- **核心路径测试（AI 适配层）**：
  - OpenAI / Claude / Gemini / Ollama 四适配器 19 个测试：请求构造、非流式/流式响应解析、SSE 跨 chunk 边界、reasoning 标签包装、tool_calls delta 收集、推理模型参数剔除、非 2xx 错误传播
  - 群聊 mention 提取 4 个测试：@点名记录、无点名不记录、部分名不误匹配、多成员点名
  - IPC safeHandle 4 个测试：正常透传、错误 rethrow、非 Error 值处理
  - 全量测试 167 → 193 个

### Token 精确计数（tiktoken 接入）

- 接入 tiktoken 1.0.22 真实分词器，支持 o200k_base / cl100k_base / p50k_base / r50k_base / gpt2 五种编码
- gpt-4o / gpt-4.1 / o1 / o3 / o4 / gpt-5 等 OpenAI 模型走 tiktoken 官方模型表精确匹配
- Claude / Gemini / DeepSeek / Qwen / Llama / Mistral 等非 OpenAI 模型使用 token 效率相近的编码近似（cl100k_base / o200k_base）
- 编码实例缓存：避免每次计数都创建/释放分词器实例
- 未知模型自动回退启发式估算，不抛错
- 加载失败时自动降级启发式并写入日志
- 对比启发式估算：中文 RP 段落误差从 21% 降至 0，英文长文本从 30% 降至 0
- 打包产物已包含 wasm + 全部 BPE 编码文件，离线可用

---

## [0.8.9] - 2026-07-29

### 新功能

- **字体自定义功能**：
  - 新增对话字体选择功能，支持 6 种内置字体（系统默认、Arial、微软雅黑、宋体、黑体、楷体），每种字体均带预览效果
  - 支持用户上传自定义字体文件（TTF/OTF 格式），字体文件存储在本地用户数据目录，上传时校验文件格式（magic number）和大小限制（10MB）
  - 字体变更通过 CSS `font-display: swap` 异步加载，避免页面卡顿；切换后所有对话历史记录实时生效
  - 设置页新增字体管理区域：上传、预览、应用、删除自定义字体
- **群聊引用回复**：
  - 群聊消息支持引用回复，hover 消息显示回复按钮，点击后输入框显示引用预览条
  - 发送消息时引用块显示在气泡顶部，含被引用消息的角色名和内容预览
- **群聊 @提及高亮**：
  - 用户消息中 @角色名 自动检测并以高亮样式显示（accent 色背景 + 圆角）
  - 基于群成员名动态匹配，避免误匹配邮箱/URL 中的 @ 符号
- **群聊用户消息发送状态**：
  - 用户消息发送时显示「发送中」旋转图标，AI 回复完成后变为「已发送」勾选图标
- **群聊消息气泡不透明度调节**：
  - 群聊设置面板新增「气泡不透明度」滑块（0%-100%），支持拖动实时预览、松手保存
  - 角色气泡通过 `color-mix` 动态混合背景色与透明度，配合聊天背景使用效果更佳
  - 用户气泡保持固定样式不受影响
- **单元测试框架**：
  - 引入 Vitest + @testing-library/react + jsdom 测试框架
  - 编写 128 个单元测试，覆盖核心工具函数（对话解析器、消息后处理、默认值）、设置 Store、群聊 Store 和群聊消息组件

### 改进功能

- **群聊消息 UI 全面对齐单聊**：
  - 布局重构：新增 `mx-auto` 居中容器，使用 `settings.messageWidth` 限制最大宽度，消息不再紧贴左边缘
  - 头像升级：添加渐变背景（`bg-gradient-to-br`）和环形光效（`ring-2`），与单聊 MessageBubble 风格统一
  - 名称行升级：字号从 `text-[10px]` 提升至 `text-xs`，名称使用 `font-medium text-tavern-text-soft`，时间和发送状态移至头部行
  - 气泡升级：内边距从 `px-4 py-2.5` 增大为 `px-5 py-3.5`，添加阴影，支持 `settings.bubbleStyle` 圆角设置
  - 用户气泡使用与单聊相同的暖色渐变（`from-amber-100 to-orange-50`），角色气泡保留彩色左边框 + `shadow-sm`
  - 消息间距改用 `settings.messageSpacing` 内联样式
  - 新增 `.mention-highlight` 和 `.reply-quote` CSS 样式类
- **群聊背景层 z-index 修复**：
  - 背景层添加 `z-0`，顶栏/消息区/输入区/成员栏添加 `relative z-10`，修复聊天背景遮盖菜单栏的问题
- **角色卡页面性能优化**：
  - `CharacterCard` 包裹 `React.memo`，配合 `useCallback` 稳定回调引用，避免父组件重渲染时所有卡片跟着重渲染
  - 搜索输入使用 `useDeferredValue` 防抖，输入时不再逐字符触发全量过滤
  - 封面图片添加 `loading="lazy"` 懒加载，视口外图片延迟加载减少初始解码压力
  - `CharacterCard` 的 store 订阅从全量解构改为 4 个独立选择器，避免导入进度等无关状态变更触发卡片重渲染
  - 尺寸配置对象 `SIZE_CONFIG` 从组件内部提取为模块级常量，减少每次渲染的对象创建
- **群聊默认预设**：
  - 新建群聊默认应用「默认通用」内置预设，无需手动在设置面板中选择
- **群聊上下文与世界书引用优化**：
  - 世界书扫描文本加入角色名前缀（`【角色名】内容`），以角色名为关键词的世界书条目现在可被正确触发
  - 后历史指令（`postHistoryInstructions`）纳入 token 预算裁剪计算，避免裁剪后注入导致实际上下文超出 `maxContext`

### 已知问题

- 自定义字体仅当前设备可用，不随角色卡导出（与现有纯本地存储策略一致）
- 内置字体（SimSun/SimHei/KaiTi）依赖系统已安装，若用户系统未安装则浏览器自动 fallback

---

## [0.8.8] - 2026-07-28

### 改进功能

- **预设上下文长度跟随模型**：所有内置预设的 `maxContext` 改为 0（跟随模型默认），不再硬编码 8192/16384 限制模型实际能力。用户选 GPT-4o 即可用 128K 上下文，选 Claude 即可用 200K，预设不再拖模型后腿
- **越狱预设输出长度提升**：越狱-温和/标准/强力的 `maxTokens` 从 1024 提升到 2048，修复 Claude 思考模型（thinking budget = max(1024, maxTokens/3)）下思考预算吃满全部输出额度导致实际回复为空的问题
- **快捷设置自定义 Token 输入**：快捷设置面板的最大 Token 除 4 个固定档位按钮外，新增自定义数字输入框，支持输入任意值
- **快捷设置字体放大**：快捷设置面板内所有文字字号统一调大（原 9px/10px/11px 提升至 11px/12px），改善可读性
- **角色卡页面全面优化**：
  - **卡片尺寸可调**：搜索栏新增小/中/大三档尺寸切换，小卡 1:1 方形紧凑排列（一屏 ~20 张），中卡 3:4 竖卡（一屏 ~12 张），大卡 2:3 宽卡展示更多信息；尺寸偏好自动记忆
  - **卡片信息增强**：新增性格特征碎片标签（柔和圆角色彩）、场景设定预览（斜体一行）、创作者名称（@作者名）；卡片信息密度翻倍，所有字段随尺寸自适应显示
  - **角色详情面板**：点击卡片任意位置打开右侧滑出只读详情面板，分区展示角色全部设定（基本信息/标签/角色设定/对话设定/高级设定/绑定设置），无需进入编辑模式即可浏览
  - **首条消息预览**：卡片信息区展示首条消息原文/翻译（替代原先难以辨认的角色描述），中/大卡显示 2 行，悬浮封面也可预览
  - **排序功能**：搜索栏新增排序下拉，支持按最近更新/创建时间/名称排序
  - **首条消息一键翻译**：卡片左下角新增翻译按钮，无需打开编辑器即可翻译首条消息；支持多张卡片同时翻译，互不阻塞

### Bug 修复

- **继续续写功能无效**：修复"继续续写"按钮未向 AI 传达续写意图的问题。原先仅创建新气泡走普通生成流程，AI 无法感知续写需求导致内容不连贯。现新增续写指令注入上下文末尾，并将原消息内容作为 `preContent` 传入流式输出，新气泡完整显示"原内容 + 续写内容"
- **预设 maxContext 被强制覆盖**：修复 `getActiveProfile()` 中 `profile.maxContext || 8192` 导致预设的 maxContext 永远不生效的问题（profile 始终返回 >= 8192 覆盖了预设值），现已改为 `|| 0` 让 0 表示"跟随模型"
- **Token 用量显示不准确**：修复 ChatHeader 和 ChatInput 中 maxContext 为 0 时显示硬编码 8192 的问题，改为根据当前模型动态推断默认上下文长度
- **侧边栏无法滚动**：修复字体设置过大时侧边栏导航项溢出但无法滚动的问题，导航区域添加 `overflow-y-auto`
- **对话解析器正则全面重构 (B-07/B-08)**：
  - **粗体文本误渲染为黑点**：修复 AI 输出 `**粗体**` 时解析器误将 `*粗体*` 匹配为动作、残留外层两个 `*`在 CJK 字体下显示为黑色实心点的问题。新增 `**...**`、`***...***`、`__...__`、`___...___`、`~~...~~` markdown 语法保护
  - **反引号破坏行内代码**：移除反引号`\`...\``→双引号的强制转换，该转换会将 markdown 行内代码误转为"对话"样式；改为直接保护行内代码
  - **动作内容支持内含 `*`**：动作正则从 `[^*]+` 改为 `[\s\S]+?` 非贪婪匹配，`*does *this* too*`可正确整体解析为动作
  - **说话人名 Unicode 扩展**：支持带重音拉丁字母（José）、西里尔字母（俄语）、数字（Player1）、连字符（AI-chan）等角色名
  - **新增单引号对话支持**：`Speaker: 'text'`和`Speaker：'text'`可正确识别为对话
  - **英文缩写保护**：`don't`、`can't`、`it's` 等不再被单引号对话正则误匹配
  - **中文引号全面覆盖**：新增 CJK 双引号`〝〞`(U+301D/E)、直角引号变体`﹁﹃﹂﹄`(U+FE41-44)归一化；修复中文弯引号`""`(U+201C/D)此前未生效的问题
  - **多 thought 块提取**：GroupChatMessage 改用 `while+exec` 循环提取全部思考块，与 MessageBubble 行为一致
  - **冗余 thought 剥离**：MessageBubble 非翻译场景不再对已剥离文本重复执行 thought 标签处理
  - **占位符健壮性**：占位符标记从空字节`\x00`改为 Unicode 私用区字符，避免渲染管道破坏；restore 改为循环替换以处理嵌套保护
  - **快速预检优化**：新增预检正则，不含任何对话/动作标记字符时直接返回纯文本，跳过后续 10+ 步保护与解析

---

## [0.8.7] - 2026-07-27

### 新增功能

- **快捷设置模型列表**：对话快捷设置的模型选项不再需要手动输入，自动从当前 API Profile 的 `/models` 端点拉取可用模型列表；支持搜索过滤、刷新列表，获取失败时自动降级为文本输入框

### Bug 修复

- **文字大小调整无效**：修复设置中的字体大小档位（小/中/大/自定义）对所有使用 Tailwind `text-*` 类的文字完全无效的问题。根因是 `--font-size-base` CSS 变量只设到了 `body`，但 `rem` 单位读取的是 `<html>` 的 `font-size`，现已同步设置
- **新建 API 保存不正确**：修复已有 API Profile 后新建保存时的多个问题 — 新建表单填写中误触已有 Profile 卡片会静默覆盖表单数据；上下文长度输入未触发 blur 直接保存时使用旧值；`resetForm()` 不重置 `editingId` 导致状态耦合脆弱；`addProfile` 两步 `set()` 冗余简化为单步

---

## [0.8.6] - 2026-07-23

### Bug 修复

- **世界书 SillyTavern 格式导入**：修复 SillyTavern 世界书 JSON 导入失败问题。`entries` 字段为对象时自动转为数组，`position` 字段支持数字值 `0/1/2` 映射
- **翻译/总结/生图 `\<thought\>` 标签残留**：单聊翻译、群聊翻译、长记忆总结、图片提示词翻译、世界书翻译（流式）、AI 续写/润色 共 6 处均添加 `\<thought\>` 标签清理，思考模型不再将内部推理混入输出

### 改进功能

- **续写用户视角保障**：AI 续写功能强化 prompt 指令（明确用户名/角色名/严格约束），新增后处理 `ensureUserPerspective` 自动剥离角色视角内容
- **自动滚动修复**：修复流式输出时自动滚动中断问题，`userScrolledUpRef` 状态追踪逻辑重写，用户向上滚动暂停、回到底部自动恢复
- **用量统计增强**：分组显示优化（按角色显示角色名、按对话显示角色名）；汇总卡片新增总费用和平均费用；表格新增费用列；按天分组时显示日趋势柱状图；API 调用后自动刷新数据

---

## [0.8.5] - 2026-07-22

### 新增功能

- **多套越狱预设**：内置预设从 3 个扩展到 10 个，含温和/标准/强力三级越狱、NSFW 成人向、剧情驱动、纯爱甜宠等风格，用户可按模型灵活选择
- **预设与世界书绑定角色**：每个角色可绑定专属预设和世界书，切换角色时自动激活；修改设置时自动保存回角色绑定；角色编辑器中可直接配置
- **封面毛玻璃效果**：角色卡片封面悬停显示隐藏按钮，点击切换毛玻璃模糊；模糊强度可在设置中调节（0-30px）
- **编辑器 textarea 高度记忆**：角色编辑器中所有可拖拽调整大小的输入框记住高度，关闭后重新打开自动恢复
- **纯图片消息居中布局**：系统生图消息取消头像和气泡，图片居中显示，简洁直观
- **内心想法默认展开**：设置新增选项，可让消息中的心理描写区域默认展开
- **打开对话自动滚到底部**：加载大量历史消息时自动滚动到最新位置

### Bug 修复

- **`<thinking>` 标签兼容**：DeepSeek-R1 等模型原生的 `<thinking>` 标签现在正确识别为思考内容，不再直接显示或导致空消息
- **Unicode 引号匹配**：对话解析器支持弯引号 `""`、直角引号 `「」` 等变体，角色扮演中的对话不再因引号类型而丢失特殊样式
- **深色模式文字适配**：侧边栏品牌名、版本号从硬编码黑色改为主题色变量
- **角色切换预设/世界书泄漏**：切换角色时完全替换为新角色的绑定设置，不再混入旧角色残留
- **字符卡片按钮对比度**：编辑/导出按钮在深色封面上改为白色背景，清晰可见
- **CSS @import 顺序修复**：字体导入移到 `@tailwind` 之前，消除终端警告
- **入场动画只播一次**：消息气泡的淡入动画不再因虚拟滚动重新播放

### 界面优化

- **Token 用量简化**：顶栏只显示已用 token 数，hover 查看详情
- **用户气泡深色模式**：背景不透明度从 20% 提升到 70%，实体感明显
- **生图历史移至顶栏**：从输入框旁移到页面顶部快捷设置旁，输入区更干净
- **空消息兜底**：模型误把全部内容放入 `<thought>` 标签时，自动回退显示思考内容而非「空消息」

---

## [0.8.4] - 2026-07-21

### Bug 修复
- **命令别名冲突**：修复 `/plan` 和 `/preset` 共用别名 `p` 导致的冲突，preset 改用 `ps`
- **角色切换竞态**：修复 `selectCharacter` 快速切换角色时的竞态条件（版本号防竞态 + `.catch()`）
- **TTS 命令队列**：引入 Promise 队列串行化 TTS 命令，消除 stdout 监听器并发竞态
- **TTS 监听器泄漏**：`ensureProcess()` 中 init 监听器 resolve/超时后立即移除，防止累积
- **LorebookPage 监听器泄漏**：添加 `activeRequestIdsRef` + useEffect cleanup，组件卸载时自动取消 AI 请求
- **MCP 客户端监听器泄漏**：`cleanup()` 中 kill 前调用 `removeAllListeners()` 清理所有监听器
- **toolLoop 死代码复活**：重写工具调用循环，OpenAI 适配器解析 `tool_calls` 并附加 `[TOOL_CALL:json]` 标记，IPC handler 集成 `chatWithTools`
- **Promise rejection 处理**：useChatStore 6 处、useSettingsStore 21 处 fire-and-forget 调用统一加 `.catch(() => {})`
- **webContents.send 防御**：新建 `safeSend()` 工具函数，ai.ts 9 处 + character.ts 8 处统一替换
- **推理模型误判**：`includes('o1')` 改为词边界正则 `/\bo[134](?:-mini)?\b/`，不再误匹配 `gpt-3.5-turbo-1106`
- **currentSpeakerIndex 负数**：删除唯一成员时 `Math.max(0, ...)` 确保不为负
- **系统主题实时监听**：system 模式下 `matchMedia.addEventListener('change')` 实时跟随系统深浅色
- **before-quit 超时保护**：`Promise.race` 包裹 MCP shutdownAll + 3 秒超时，防止应用卡死
- **数据写入原子性**：`writeJson` 改用 temp 文件 + `renameSync`，防止崩溃时数据损坏
- **消息保存重复读取**：`updateMessage` 返回 isNew 布尔值，消除 saveMessage 中的重复 readMessages

### 性能优化
- **消息列表加速**：`listSessions` 改用行数统计获取 messageCount，不再全量解析 JSON
- **翻译节流**：`translateMessage` onChunk 添加 50ms 节流定时器，避免高频 re-render
- **设置保存防抖**：`updateSettings` 改用 300ms debounce 定时器，消除 IPC 洪水
- **背景滑块防抖**：滑块拖动时仅更新本地状态，mouseup 时才持久化
- **Thought 解析缓存**：MessageBubble 的 thought 解析改用 `useMemo`，依赖 `message.content`
- **tokenizer 缓存**：tiktoken 实例模块级缓存，避免每次调用都 require
- **日志文件大小缓存**：`cachedLogSize` 写入时累加，仅超阈值时 statSync 校准
- **数据库索引**：announcements 表添加复合索引 `idx_ann_pub_pin_created` 加速列表查询
- **textarea 高度计算**：ChatInput 和 GroupChatInput 用 `requestAnimationFrame` 避免同步 reflow

### 服务端
- **数据库索引**：添加 `CREATE INDEX idx_ann_pub_pin_created ON announcements(published, pinned DESC, created_at DESC)`
- **版本号更新**：默认版本号更新为 0.8.4

---

## [0.8.3] - 2026-07-21

### 新增功能
- **在线版本检测**：服务端新增 `/api/version` 端点，管理员可在后台设置最新版本号和更新日志；客户端启动时自动检测，侧边栏版本号旁红点提示新版本
- **版本管理后台**：管理员可在公告管理页面配置最新版本号、更新日志内容和下载地址
- **HelpPage 动态版本号**：帮助页面版本号改为动态获取，不再硬编码

### 优化
- **公告服务器加固**：`app_config` 表存储全局配置，版本 API 公开可读、管理员可写

---

## [0.8.2] - 2026-07-21

### 安全加固（阶段 1）
- **服务端安全**：移除 JWT 弱密钥硬编码，要求 `JWT_SECRET` 环境变量（≥32 字符）；移除 admin/admin123 默认密码，要求 `ADMIN_PASSWORD` 环境变量
- **防暴力破解**：登录接口增加 IP 级别速率限制（每分钟 5 次，锁定 15 分钟）
- **HTTP 安全头**：集成 Helmet 中间件，配置 CORS 白名单（`ALLOWED_ORIGINS`）
- **容器安全**：Dockerfile 改用 `node` 非 root 用户运行；新增 `.dockerignore` 排除敏感文件
- **IPC 安全强化**：
  - 封装 `safeId()` 校验所有 IPC handler 的 ID 参数（防止路径穿越）
  - `file:readImageBase64` 限制文件扩展名为图片格式
  - MCP 客户端禁用 `shell: true`（防止命令注入）
  - `shell.openExternal` 限制 URL 为 `http(s)://`
  - 启用 Electron `sandbox: true`
- **API Key 安全**：Gemini API Key 从 URL query 迁移到 `x-goog-api-key` header；错误消息脱敏
- **SSRF 防护**：下载封面/头像时禁止访问内网 IP、localhost、云元数据端点
- **SafeStorage**：不支持加密时拒绝保存 API Key（不再明文回退）

### Bug 修复（阶段 2）
- **群聊停止流式**：修复 `stopStreaming` 无法取消实际 AI 请求（先保存 `requestId` 再 cleanup）
- **群聊错误恢复**：修复 `unbindError` 丢失累积流式内容（先保存 `accumulated` 再 cleanup）
- **群聊轮询持久化**：`currentSpeakerIndex` 现在正确保存到 store 和磁盘
- **群聊轮询定时器**：轮询 `setTimeout` handle 保存为 `pollingTimer`，切换/删除群聊时自动清理
- **群聊流式更新**：`flushStream` 现在同步更新 `messages` 数组中的占位消息，用户可实时看到流式进度
- **世界书导入**：修复 SillyTavern 世界书 `enabled` 字段语义反转（`disable: true` 现在正确映射为 `enabled: false`）
- **流式重试**：流式请求失败不再重试（防止已发送 chunks 重复拼接）
- **群聊翻译安全**：`translateMessage` 改用 IPC 通道 `window.api.ai.chat()` 替代直接 `fetch()`，不再暴露 API Key
- **草稿公告**：管理后台新增 `/api/announcements/admin` 接口，草稿公告现在可见可编辑

### 优化
- **封面加载失败**：角色卡封面图加载失败时显示破碎图标 + 角色名首字母 + 点击进入编辑替换
- **背景图加载失败**：聊天背景图加载失败时静默降级，不影响页面渲染

### 性能优化与重构（阶段 3）
- **React.memo 优化**：`MessageBubble` 和 `GroupChatMessage` 组件使用 `React.memo` 包裹，避免无关状态变化导致的重渲染
- **共享组件抽取**：提取 `MarkdownImage` 公共组件，消除 `MessageBubble` 和 `GroupChatMessage` 中的图片错误处理重复代码
- **Reader 资源泄漏修复**：OpenAI / Claude / Gemini / Ollama 适配器的流式响应 `ReadableStream` reader 增加 `try/finally` 确保 `releaseLock()` 释放
- **IPC 监听器泄漏修复**：`ChatInput` 和 `CharacterEditor` 组件增加活跃请求追踪，卸载时自动取消未完成的 AI 请求并解绑 IPC 监听器

---

## [0.8.1] - 2026-07-21

### 新增功能
- **群聊系统**：支持三种对话模式（点名 @mention、轮询 polling、自由发言 free），多角色群聊消息渲染，成员栏实时状态
- **图片生成**：SD WebUI / ComfyUI 集成，AI 对话中 `/imagine` 命令生图，自动提取提示词，支持多种图像尺寸
- **角色卡翻译（无破坏）**：新增 `translatedContent` 字段存储译文，UI 显示翻译内容，AI 上下文保持原文，不影响对话质量
- **封面作为聊天背景**：支持将角色封面设为半透明聊天背景（40% 不透明度、4px 模糊），功能开关在设置中
- **群聊开场白选择器**：重构为模态弹窗，按角色分组展示多角色多开场白，支持自定义主题色
- **图片加载重试**：消息中的在线图片（附件和 Markdown 内嵌）加载失败时显示重试按钮，点击重新加载
- **输入框滚动条优化**：改为 overlay 渐显模式，hover/focus 时从透明淡入

### 问题修复
- **群聊删除按钮**：修复删除按钮不可见的问题，始终显示删除入口
- **群聊删除确认弹窗**：修复 `onCancel` → `onClose` prop 名称错误，修复确认弹窗无法取消的问题
- **React Hooks 规则**：修复 `useMemo` 在条件返回之后定义导致 "Rendered more hooks" 崩溃的问题

### 优化
- **UI 简化**：移除侧边栏顶部"轻语 AI 角色扮演"Logo 和图标，保留侧边栏高度不变
- **帮助页面**："关于"信息移至使用指南顶部，方便查看版本和应用信息
- **SD WebUI 生图**：自动检测中文提示词并通过 AI 翻译为英文，提升生图质量

---

## [0.1.0] - 2026-07-18 (初始版本)

### 核心功能
- **多 AI 后端支持**：OpenAI 兼容 / Claude / Gemini / Ollama，自定义 Base URL
- **角色卡管理**：V1/V2/V3 角色卡导入（PNG/JSON）、创建、编辑、导出，批量导入
- **对话系统**：多会话管理、对话分支（从任意消息创建新分支）、消息编辑与删除、消息回退
- **长记忆**：手动/自动 AI 总结对话历史，基于 token 预算自动注入上下文
- **世界书（Lorebook）**：关键词触发动态注入角色设定，常量/向量索引/LLM 三种匹配模式
- **预设管理**：对话预设、正则预设可切换
- **TTS 语音合成**：多 TTS 后端配置（Edge TTS、Fish Audio 等），每条消息独立播报
- **图片显示**：AI 生图集成、放大预览、消息附件图片
- **主题系统**：深色/浅色/跟随系统，琥珀金/翡翠绿/深海蓝/玫瑰粉等 8+ 主题色
- **对话翻译**：消息级中英互译，Markdown 格式保留
- **心理描写展示**：`<thought>` 标签内容折叠显示
- **数据管理**：完整备份/恢复（含角色、对话、设置、世界书），角色卡导入/导出
- **API 用量统计**：Token 消耗记录与可视化
- **MCP 工具集成**：Maven 版本查询、Everything 文件搜索等



