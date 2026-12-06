// 阶段 4 · 系统与外部依赖旅程：本地状态可读 + 本地可验证能力真实执行 + **无环境时准确阻塞**
// 退出条件（方案 §9 阶段 4）：有环境时真实结果通过，无环境时准确阻塞并登记原因。
// 2026-11-21 能力完善：
//   - 新增本地可验证能力的真实执行：公告地址写读回、ComfyUI 工作流本地分析、窗口控制桥、UI 路由跳转。
import { createInvoker, createRecorder, finishSuite } from './index.mjs'

// 最小 ComfyUI API 格式工作流（文生图）：纯本地分析即可分类，不需要 ComfyUI 服务
const MINIMAL_COMFY_WORKFLOW = JSON.stringify({
  1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'qa-model.safetensors' } },
  2: { class_type: 'CLIPTextEncode', inputs: { text: 'qa positive', clip: ['1', 1] } },
  3: { class_type: 'CLIPTextEncode', inputs: { text: 'qa negative', clip: ['1', 1] } },
  4: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
  5: { class_type: 'KSampler', inputs: { seed: 0, steps: 20, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0] } },
  6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
  7: { class_type: 'SaveImage', inputs: { filename_prefix: 'qa', images: ['6', 0] } },
})

export const systemLifecycleSuite = {
  id: 'system.lifecycle',
  description: '系统/外部依赖：本地状态读取 + 本地能力真实执行 + 需要交互/需要环境的准确返回',

  async run({ request, sessionId, log = () => {} }) {
    const startedAt = new Date().toISOString()
    const recorder = createRecorder({ log })
    const invoke = createInvoker({ request, log })

    // ---- 本地可读状态：必须真实返回，不允许“假装阻塞” ----
    await recorder.step('更新器/MCP 本地状态可读', async () => {
      const updater = await invoke('updater.getState', [], { purpose: 'observe' })
      recorder.expect(typeof updater?.status === 'string', `updater.getState=${JSON.stringify(updater)}`)
      const servers = await invoke('mcp.listServers', [], { purpose: 'observe' })
      recorder.expect(Array.isArray(servers), `mcp.listServers=${typeof servers}`)
      const tools = await invoke('mcp.listTools', [], { purpose: 'observe' })
      recorder.expect(Array.isArray(tools), `mcp.listTools=${typeof tools}`)
      return `updater=${updater.status} mcp=${servers.length}/${tools.length}`
    })

    await recorder.step('媒体与字体本地状态可读', async () => {
      const ttsState = await invoke('tts.getState', [], { purpose: 'observe' })
      recorder.expect(['idle', 'speaking', 'paused'].includes(ttsState?.state), `tts.getState=${JSON.stringify(ttsState)}`)
      const workflows = await invoke('imageGen.listLocalComfyWorkflows', [], { purpose: 'observe' })
      recorder.expect(typeof workflows?.success === 'boolean', `listLocalComfyWorkflows=${JSON.stringify(workflows)?.slice(0, 60)}`)
      const fonts = await invoke('font.listFonts', [], { purpose: 'observe' })
      recorder.expect(Array.isArray(fonts), `font.listFonts=${typeof fonts}`)
      const indexStatus = await invoke('embedding.indexStatus', [[]], { purpose: 'observe' })
      recorder.expect(indexStatus && typeof indexStatus === 'object', `indexStatus=${typeof indexStatus}`)
      const announceUrl = await invoke('announcement.getServerUrl', [], { purpose: 'observe' })
      recorder.expect(typeof announceUrl === 'string', `getServerUrl=${typeof announceUrl}`)
      return `tts=${ttsState.state} workflows=${workflows.success} fonts=${fonts.length}`
    })

    // ---- 本地可验证能力：真实执行（2026-11-21 提升为 mapped 的动作） ----
    await recorder.step('公告服务器地址可写读回（纯本地持久化）', async () => {
      const original = await invoke('announcement.getServerUrl', [], { purpose: 'observe' })
      const probe = 'https://example.com/qingyu-qa'
      await invoke('announcement.setServerUrl', [probe])
      const readBack = await invoke('announcement.getServerUrl', [], { purpose: 'observe' })
      recorder.expect(readBack === probe, `读回=${readBack}，期望=${probe}`)
      // 恢复原值，避免污染隔离档案的后续旅程
      await invoke('announcement.setServerUrl', [original])
      const restored = await invoke('announcement.getServerUrl', [], { purpose: 'observe' })
      recorder.expect(restored === original, `恢复后=${restored}，期望=${original}`)
      return `${original} → ${probe} → 已恢复`
    })

    await recorder.step('ComfyUI 工作流本地分析（无需服务与网络）', async () => {
      const result = await invoke('imageGen.analyzeComfyWorkflow', [MINIMAL_COMFY_WORKFLOW], { purpose: 'observe' })
      recorder.expect(result?.success === true, `分析失败：${JSON.stringify(result)?.slice(0, 200)}`)
      recorder.expect(result.analysis?.kind === 'text-to-image', `kind=${result.analysis?.kind}（期望 text-to-image）`)
      recorder.expect(Array.isArray(result.analysis?.outputBindings) && result.analysis.outputBindings.length > 0, '缺少图片输出绑定')
      return `kind=${result.analysis.kind} outputs=${result.analysis.outputBindings.length} converted=${result.converted ?? '-'}`
    })

    await recorder.step('UI 通用能力：hash 路由跳转 + 主区文本读取', async () => {
      await invoke('ui.gotoRoute', ['#/help'])
      const text = await invoke('ui.readMainText', [])
      recorder.expect(String(text).includes('帮助'), `帮助页主区文本不含「帮助」：${String(text).slice(0, 80)}`)
      return `#/help 主区 ${String(text).replace(/\s+/g, ' ').slice(0, 40)}`
    })

    await recorder.step('窗口控制桥：最大化/还原/最小化/状态组合读', async () => {
      // 契约外 preload 桥 window.qingyuWindowControls（window 适配器）；close 不登记（窗口销毁归会话生命周期）
      const baseline = await invoke('window.state', [])
      recorder.expect(typeof baseline?.isMaximized === 'boolean', `state=${JSON.stringify(baseline)}`)
      await invoke('window.toggleMaximize', [])
      const flipped = await invoke('window.isMaximized', [])
      recorder.expect(flipped === !baseline.isMaximized, `最大化翻转失败：${baseline.isMaximized} → ${flipped}`)
      await invoke('window.toggleMaximize', [])
      const back = await invoke('window.isMaximized', [])
      recorder.expect(back === baseline.isMaximized, `还原失败：${back} ≠ ${baseline.isMaximized}`)
      // 最小化：OS 级窗口状态变为 minimized（真实核对，而不是只看调用成功）。
      // 注意：Windows 上 Electron 最小化不改变 visibilityState（原生遮挡计算默认关闭），
      // 因此用 window.state 的 windowState（CDP Browser.getWindowBounds）核对；状态变化异步，有界轮询。
      await invoke('window.minimize', [])
      let minimized = await invoke('window.state', [])
      for (let attempt = 0; attempt < 10 && minimized.windowState !== 'minimized'; attempt += 1) {
        await new Promise((done) => setTimeout(done, 200))
        minimized = await invoke('window.state', [])
      }
      recorder.expect(minimized.windowState === 'minimized', `最小化后 windowState=${minimized.windowState}（期望 minimized）`)
      // 还原：对最小化窗口 toggleMaximize 会先还原再最大化
      await invoke('window.toggleMaximize', [])
      let restored = await invoke('window.state', [])
      for (let attempt = 0; attempt < 10 && restored.windowState !== 'maximized'; attempt += 1) {
        await new Promise((done) => setTimeout(done, 200))
        restored = await invoke('window.state', [])
      }
      recorder.expect(restored.windowState === 'maximized' && restored.isMaximized === true, `还原后 state=${JSON.stringify(restored)}`)
      if (!baseline.isMaximized) {
        await invoke('window.toggleMaximize', [])
        const final = await invoke('window.isMaximized', [])
        recorder.expect(final === false, `未能回到基线状态：isMaximized=${final}`)
      }
      return `基线 maximized=${baseline.isMaximized} · 翻转/还原/最小化(windowState=minimized)/恢复(maximized) 全通过`
    })

    // ---- 需要原生对话框：必须返回 needs_interaction（退出码 4），不能笼统 blocked ----
    await recorder.step('需要原生对话框的动作返回 needs_interaction', async () => {
      const cases = [
        { action: 'font.selectFont', args: [] },
        { action: 'settings.exportBackup', args: [] },
        { action: 'character.importPng', args: [] },
        { action: 'lorebook.exportJson', args: ['qa-lb'] },
        { action: 'file.selectImage', args: [] },
      ]
      const results = []
      for (const item of cases) {
        const outcome = await request('invoke', { action: item.action, args: item.args })
        results.push(`${item.action}=${outcome.status}`)
        recorder.expect(outcome.status === 'needs_interaction', `${item.action} 返回 ${outcome.status}，期望 needs_interaction`)
        recorder.expect(outcome.error?.code === 'NEEDS_NATIVE_DIALOG', `${item.action} 错误码=${outcome.error?.code}`)
        recorder.expect(!outcome.invoked, `${item.action} 不应实际调用`)
      }
      return results.join(' ')
    })

    // ---- 需要模型/网络：必须返回 blocked 并说明环境要求（只用真正 pending 的动作） ----
    await recorder.step('需要模型/网络的动作返回 blocked 并给出环境原因', async () => {
      const cases = [
        { action: 'ai.testConnection', args: [{ provider: 'openai', apiKey: '', baseUrl: 'https://example.invalid', model: 'x' }] },
        { action: 'updater.check', args: [] },
        { action: 'ai.listModels', args: ['openai', 'https://example.invalid', ''] },
        { action: 'announcement.fetchList', args: [] },
        { action: 'character.reloadAvatar', args: ['qa-no-such-character'] },
      ]
      const results = []
      for (const item of cases) {
        const outcome = await request('invoke', { action: item.action, args: item.args })
        results.push(`${item.action}=${outcome.status}`)
        recorder.expect(outcome.status === 'blocked', `${item.action} 返回 ${outcome.status}，期望 blocked`)
        recorder.expect(outcome.error?.code === 'PENDING_ENVIRONMENT', `${item.action} 错误码=${outcome.error?.code}`)
        recorder.expect(String(outcome.error?.message ?? '').length > 10, `${item.action} 未说明环境原因`)
        recorder.expect(!outcome.invoked, `${item.action} 不应实际调用`)
      }
      return results.join(' ')
    })

    await recorder.step('阻塞与需要交互都写入了动作证据', async () => {
      // 只看本轮涉及的接口，避免把同会话内其它旅程的记录算进来（矩阵回归时会共用会话）
      const watched = [
        'font.selectFont', 'settings.exportBackup', 'character.importPng', 'lorebook.exportJson', 'file.selectImage',
        'ai.testConnection', 'updater.check', 'ai.listModels', 'announcement.fetchList', 'character.reloadAvatar',
      ]
      const evidence = await request('evidence')
      const mine = evidence.actions.filter((item) => watched.includes(item.action))
      const blocked = mine.filter((item) => item.status === 'blocked')
      const interaction = mine.filter((item) => item.status === 'needs_interaction')
      recorder.expect(blocked.length >= 5, `blocked 记录=${blocked.length}（期望 ≥5：网络 5）`)
      recorder.expect(interaction.length >= 5, `needs_interaction 记录=${interaction.length}`)
      recorder.expect(blocked.every((item) => item.error?.code === 'PENDING_ENVIRONMENT'), 'blocked 记录缺少环境原因')
      recorder.expect(interaction.every((item) => item.error?.code === 'NEEDS_NATIVE_DIALOG'), 'needs_interaction 记录缺少交互原因')
      return `blocked=${blocked.length} needs_interaction=${interaction.length}`
    })

    recorder.skip('真实媒体与外部服务（生图/TTS/更新/MCP 调用）', '需要可用的生图/更新服务器与真实外部工具；相关动作登记为 pending 并带原因，本轮只验证“准确阻塞”。TTS/生图的真实链路由 tts.lifecycle/comfyui.lifecycle 在有环境时验证')

    return finishSuite({
      request,
      suiteId: this.id,
      sessionId,
      startedAt,
      recorder,
      targets: { verified: 'local-status + local-capabilities + accurate-blocking' },
    })
  },
}