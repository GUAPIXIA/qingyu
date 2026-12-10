import type { AIAdapter, GateFieldProbe } from './types'

/** Claude API 版本号，更新时只需改此处 */
const ANTHROPIC_API_VERSION = '2023-06-01'
import {
  createVendorThinkingStreamFilter,
  deleteGateField,
  isCacheControlRejectionError,
  matchRejectedGateField,
  nonNegativeInt,
  stripVendorThinking,
} from './types'
import { normalizeFinishReason } from '../../../shared/generationObservation'
import { clampGateBudgetForBody, type GateProbeSignal } from '../../../shared/reasoningGate'
import { sanitizeApiKey } from '../../utils/pathGuard'
import { toClaudeContent, imageErrorHint, isPrefillRejectionError } from './vision'
import { openCodeHeaders } from './opencodeHeaders'
import { proxyFetch } from '../proxyFetch'

export const claudeAdapter: AIAdapter = {
  async chat(params, onChunk, signal, onUsage) {
    const { baseUrl, apiKey, model, temperature, topP, maxTokens, stream } = params
    const url = `${baseUrl.replace(/\/$/, '')}/v1/messages`

    // 检测末尾是否为显式 Assistant Prefill
    const nonSystemInputs = params.messages.filter((m) => m.role !== 'system')
    const lastNonSystemInput = nonSystemInputs[nonSystemInputs.length - 1]
    const hasTrailingPrefill = Boolean(lastNonSystemInput?.role === 'assistant' && lastNonSystemInput.isPrefill)
    let prefillDropped = false

    // Vision：带图片的消息转换为 content 数组（base64 image source），同时剥离内部元数据字段
    const messages = toClaudeContent(params.messages)

    // Claude 要求 system 单独传
    const systemMsg = messages.find((m) => m.role === 'system')
    const chatMessages = messages.filter((m) => m.role !== 'system')

    // 末尾 prefill 裁剪尾部空白，防止 Anthropic 报 400
    if (hasTrailingPrefill && chatMessages.length > 0) {
      const tail = chatMessages[chatMessages.length - 1]
      if (tail.role === 'assistant' && typeof tail.content === 'string') {
        tail.content = tail.content.replace(/\s+$/, '')
      }
    }

    const dropTrailingPrefill = () => {
      if (prefillDropped || !hasTrailingPrefill || chatMessages.length === 0) return false
      if (chatMessages[chatMessages.length - 1]?.role !== 'assistant') return false
      chatMessages.pop()
      if (chatMessages.length === 0 || chatMessages[chatMessages.length - 1]?.role === 'assistant') {
        chatMessages.push({ role: 'user', content: '[Continue]' })
      }
      prefillDropped = true
      return true
    }

    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      // Anthropic 的 temperature 上限为 1；跨提供商预设可配置到 2，
      // 在适配器边界归一化，避免创意预设直接触发 400。
      temperature: Math.min(1, Math.max(0, temperature)),
      top_p: topP,
      messages: chatMessages,
      stream,
    }
    const plainSystemContent = typeof systemMsg?.content === 'string' ? systemMsg.content : undefined
    if (systemMsg) body.system = systemMsg.content

    // Prompt Caching（前缀缓存）：对系统提示词与倒数第二条稳定历史消息打 ephemeral 缓存断点。
    // 不支持的第三方中转站若报 400，会在首包前自动剥离重试（零重复计费）。
    let cacheControlApplied = false
    const convertedCacheMsgOriginals = new Map<Record<string, unknown>, string>()
    if (params.promptCaching === true) {
      if (plainSystemContent && plainSystemContent.length > 0) {
        body.system = [{ type: 'text', text: plainSystemContent, cache_control: { type: 'ephemeral' } }]
        cacheControlApplied = true
      }
      const nonPrefillCount = hasTrailingPrefill ? chatMessages.length - 1 : chatMessages.length
      if (nonPrefillCount >= 2) {
        const anchorMsg = chatMessages[nonPrefillCount - 2] as Record<string, unknown> | undefined
        if (anchorMsg) {
          if (typeof anchorMsg.content === 'string' && anchorMsg.content.length > 0) {
            convertedCacheMsgOriginals.set(anchorMsg, anchorMsg.content)
            anchorMsg.content = [{ type: 'text', text: anchorMsg.content, cache_control: { type: 'ephemeral' } }]
            cacheControlApplied = true
          } else if (Array.isArray(anchorMsg.content) && anchorMsg.content.length > 0) {
            const lastBlock = anchorMsg.content[anchorMsg.content.length - 1]
            if (lastBlock && typeof lastBlock === 'object') {
              ;(lastBlock as Record<string, unknown>).cache_control = { type: 'ephemeral' }
              cacheControlApplied = true
            }
          }
        }
      }
    }

    const stripCacheControl = (): boolean => {
      if (!cacheControlApplied) return false
      if (plainSystemContent !== undefined && Array.isArray(body.system)) {
        body.system = plainSystemContent
      }
      for (const msg of chatMessages as Array<Record<string, unknown>>) {
        const original = convertedCacheMsgOriginals.get(msg)
        if (original !== undefined) {
          msg.content = original
        } else if (Array.isArray(msg.content)) {
          for (const block of msg.content) {
            if (block && typeof block === 'object' && 'cache_control' in block) {
              delete (block as Record<string, unknown>).cache_control
            }
          }
        }
      }
      convertedCacheMsgOriginals.clear()
      cacheControlApplied = false
      return true
    }

    // C-03 修复：转换 OpenAI 格式 tools 为 Claude 格式
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools.map(t => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
      }))
      // BUG-13 修复：tool_choice 转换
      if (params.toolChoice) {
        if (typeof params.toolChoice === 'string') {
          if (params.toolChoice === 'none') {
            // Claude 不支持 'none'：移除 tools 字段等价于禁用工具调用
            delete body.tools
          } else {
            body.tool_choice = params.toolChoice === 'required' ? { type: 'any' } : { type: 'auto' }
          }
        } else if (params.toolChoice.function?.name) {
          // 对象格式但 name 为空时不发送 tool_choice（避免 { type: 'tool', name: '' } 报错）
          body.tool_choice = { type: 'tool', name: params.toolChoice.function.name }
        }
      }
    }

    // Claude 3.7 / Claude 4 扩展思考支持
    const lowerModel = model.toLowerCase()
    const supportsThinking = (lowerModel.includes('claude-3-7') || lowerModel.includes('claude-4') ||
      lowerModel.includes('claude-3.7')) && !lowerModel.includes('haiku')
    const maxTok = maxTokens

    // 阶段8（§4.3）：统一门控指令决定是否启用扩展思考与预算值。
    // 预算型 knob 不得吞掉正文最小空间（clampGateBudgetForBody）；
    // off 档不下发 thinking（Claude 无显式 disable 字段，省略即关闭）。
    const gate = params.reasoningGate
    const gateSignal: GateProbeSignal | undefined = gate ? { knob: gate.knob } : undefined
    const gateProbes: GateFieldProbe[] = []
    if (gate) {
      if (gate.knob === 'thinking-budget' && supportsThinking && gate.level !== 'off') {
        const budget = clampGateBudgetForBody(gate.tokens ?? 0, maxTok)
        if (budget > 0) {
          body.thinking = { type: 'enabled', budget_tokens: budget }
          // 启用思考时 temperature 必须为 1；top_p 会与 temperature=1 冲突触发 400，一并移除
          body.temperature = 1
          delete body.top_p
          // Anthropic 扩展思考不支持末尾 Assistant Prefill（必然 400）：前置安全剥离并标记 prefillDropped
          dropTrailingPrefill()
          gateProbes.push({
            path: ['thinking'],
            knob: 'thinking-budget',
            isRejected: (text) => /thinking|budget_tokens/i.test(text),
          })
        }
      }
    }

    const routingHeaders = openCodeHeaders(baseUrl, params)
    const sendRequest = () => proxyFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        // API 版本（可定期更新）
        'anthropic-version': ANTHROPIC_API_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        ...routingHeaders,
      },
      body: JSON.stringify(body),
      signal,
    }, params.proxyUrl)

    let response = await sendRequest()
    let retriedGate = false
    let retriedPrefill = false
    let retriedCache = false
    while (!response.ok) {
      const errText = await response.text()
      // 阶段8（§4.3）：400 明确指向 thinking/budget_tokens → 去参重发一次并记录拒绝
      const rejected = !retriedGate
        ? matchRejectedGateField({ status: response.status, errText, probes: gateProbes })
        : null
      if (rejected) {
        retriedGate = true
        deleteGateField(body, rejected.path)
        if (gateSignal) gateSignal.knobAccepted = false
        response = await sendRequest()
        continue
      }
      // 400 明确拒绝 cache_control / 分块 system → 剥离缓存标记无感降级重发一次
      if (!retriedCache && isCacheControlRejectionError(response.status, errText) && stripCacheControl()) {
        retriedCache = true
        response = await sendRequest()
        continue
      }
      // 400 明确拒绝末尾 Assistant Prefill → 剥离 prefill 重发一次（首包前，不重复计费）
      if (!retriedPrefill && isPrefillRejectionError(response.status, errText) && dropTrailingPrefill()) {
        retriedPrefill = true
        response = await sendRequest()
        continue
      }
      throw new Error(`Claude API 错误 ${response.status}: ${sanitizeApiKey(errText)}${imageErrorHint(params.messages)}`)
    }

    if (!stream) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await response.json()
      // Claude 返回 content 数组，可能有 thinking / text / tool_use 三种类型。
      // thinking 是供应商推理，不属于角色的 <thought> 心理描写，必须丢弃。
      const parts = data.content ?? []
      let text = ''
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawToolCalls: any[] = []
      for (const part of parts) {
        if (part.type === 'text') text += part.text
        else if (part.type === 'tool_use') {
          rawToolCalls.push({
            id: part.id,
            type: 'function',
            function: { name: part.name, arguments: JSON.stringify(part.input) },
          })
        }
      }
      const content = stripVendorThinking(text)
      onChunk(content)
      const cacheReadTokens = nonNegativeInt(data.usage?.cache_read_input_tokens)
      const cacheWriteTokens = nonNegativeInt(data.usage?.cache_creation_input_tokens)
      const uncachedInput = nonNegativeInt(data.usage?.input_tokens) ?? 0
      const usage = data.usage
        ? {
            // Anthropic 的 input_tokens 不含缓存读写；此处统一汇总为总输入 token，与 OpenAI/Gemini/DeepSeek 对齐
            promptTokens: uncachedInput + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0),
            completionTokens: nonNegativeInt(data.usage.output_tokens) ?? 0,
            ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
            ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
          }
        : undefined
      if (usage && onUsage) {
        onUsage({ ...usage, totalTokens: usage.promptTokens + usage.completionTokens })
      }
      // 阶段3契约：stop_reason（end_turn/max_tokens/tool_use/refusal）随 AICompletion 返回
      const finishReason = normalizeFinishReason(data.stop_reason)
      // C-03 修复：如有 tool_use，附加标记供 toolLoop 解析
      if (rawToolCalls.length > 0) {
        return {
          text: content + '[TOOL_CALL:' + JSON.stringify(rawToolCalls) + ']',
          finishReason: 'tool_calls',
          usage,
          ...(gateSignal ? { gateProbe: gateSignal } : {}),
          ...(prefillDropped ? { prefillDropped: true } : {}),
        }
      }
      return {
        text: content,
        finishReason,
        usage,
        ...(gateSignal ? { gateProbe: gateSignal } : {}),
        ...(prefillDropped ? { prefillDropped: true } : {}),
      }
    }

    const reader = response.body?.getReader()
    if (!reader) throw new Error('无法读取响应流')
    const decoder = new TextDecoder()
    let fullText = ''
    let buffer = ''
    const visibleTextFilter = createVendorThinkingStreamFilter()
    let claudeUncachedInputTokens = 0
    let claudeCacheReadTokens: number | undefined
    let claudeCacheWriteTokens: number | undefined
    let claudeOutputTokens = 0
    let streamStopReason: string | null = null
    // C-03 修复：收集流式 tool_use delta
    const streamedToolCalls = new Map<number, { id: string; type: string; function: { name: string; arguments: string } }>()

    const buildStreamUsage = () => {
      const promptTokens = claudeUncachedInputTokens + (claudeCacheReadTokens ?? 0) + (claudeCacheWriteTokens ?? 0)
      return {
        promptTokens,
        completionTokens: claudeOutputTokens,
        ...(claudeCacheReadTokens !== undefined ? { cacheReadTokens: claudeCacheReadTokens } : {}),
        ...(claudeCacheWriteTokens !== undefined ? { cacheWriteTokens: claudeCacheWriteTokens } : {}),
      }
    }

    // BUG-29：解析单个 SSE 事件（多 data: 行已合并为 data）
    // 合并后的多行 JSON 解析失败时，回退逐行解析以兼容仅用 \n 分隔的非标准服务器
    const processClaudeEvent = (rawData: string) => {
      const data = rawData.trim()
      if (!data) return
      const handleParsed = (parsed: ReturnType<typeof JSON.parse>) => {
        // message_start 事件含 input_tokens 与缓存读写计数
        if (parsed.type === 'message_start' && parsed.message?.usage) {
          claudeUncachedInputTokens = nonNegativeInt(parsed.message.usage.input_tokens) ?? 0
          const cr = nonNegativeInt(parsed.message.usage.cache_read_input_tokens)
          const cw = nonNegativeInt(parsed.message.usage.cache_creation_input_tokens)
          if (cr !== undefined) claudeCacheReadTokens = cr
          if (cw !== undefined) claudeCacheWriteTokens = cw
        }
        // thinking 块是供应商内部推理，忽略；tool_use 块照常收集。
        else if (parsed.type === 'content_block_start') {
          if (parsed.content_block?.type === 'tool_use') {
            const idx = parsed.index ?? 0
            streamedToolCalls.set(idx, {
              id: parsed.content_block.id || '',
              type: 'function',
              function: { name: parsed.content_block.name || '', arguments: '' },
            })
          }
        } else if (parsed.type === 'content_block_delta') {
          // thinking_delta 是供应商内部推理，不能进入角色消息。
          // 阶段8（§4.6）：off 档仍出现 thinking_delta → 记录该端点无有效关闭手段。
          if (parsed.delta?.type === 'thinking_delta') {
            if (gate?.level === 'off' && gateSignal) gateSignal.disableIgnored = true
          } else if (parsed.delta?.type === 'text_delta' && parsed.delta.text) {
            const visible = visibleTextFilter.push(parsed.delta.text)
            if (visible) {
              fullText += visible
              onChunk(visible)
            }
          }
          // C-03 修复：tool_use input_json delta
          else if (parsed.delta?.type === 'input_json_delta' && parsed.delta.partial_json) {
            const idx = parsed.index ?? 0
            const existing = streamedToolCalls.get(idx)
            if (existing) existing.function.arguments += parsed.delta.partial_json
          }
        }
        // message_delta 事件含 output_tokens 与 stop_reason，是最后一个事件
        else if (parsed.type === 'message_delta' && parsed.usage) {
          claudeOutputTokens = nonNegativeInt(parsed.usage.output_tokens) ?? claudeOutputTokens
          const deltaInput = nonNegativeInt(parsed.usage.input_tokens)
          const deltaCr = nonNegativeInt(parsed.usage.cache_read_input_tokens)
          const deltaCw = nonNegativeInt(parsed.usage.cache_creation_input_tokens)
          if (deltaInput !== undefined) claudeUncachedInputTokens = deltaInput
          if (deltaCr !== undefined) claudeCacheReadTokens = deltaCr
          if (deltaCw !== undefined) claudeCacheWriteTokens = deltaCw
          if (parsed.delta?.stop_reason) streamStopReason = parsed.delta.stop_reason
          if (onUsage) {
            const snapshot = buildStreamUsage()
            onUsage({
              ...snapshot,
              totalTokens: snapshot.promptTokens + snapshot.completionTokens,
            })
          }
        }
      }
      try {
        handleParsed(JSON.parse(data))
      } catch {
        for (const line of data.split('\n')) {
          try { handleParsed(JSON.parse(line)) } catch { /* 忽略 */ }
        }
      }
    }

    try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      // BUG-29 修复：按 SSE 事件（空行分隔）解析，事件内多行 data: 合并后再解析；
      // 合并失败时回退逐行解析，兼容仅用 \n 分隔的非标准服务器
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop() ?? ''
      for (const event of events) {
        const dataLines = event.split(/\r?\n/).filter(l => l.trim().startsWith('data:'))
        if (dataLines.length === 0) continue
        processClaudeEvent(dataLines.map(l => l.trim().slice(5).trim()).join('\n'))
      }
    }
    // 处理剩余 buffer
    if (buffer.trim()) {
      const dataLines = buffer.split(/\r?\n/).filter(l => l.trim().startsWith('data:'))
      if (dataLines.length > 0) {
        processClaudeEvent(dataLines.map(l => l.trim().slice(5).trim()).join('\n'))
      }
    }
    const trailingVisible = visibleTextFilter.flush()
    if (trailingVisible) {
      fullText += trailingVisible
      onChunk(trailingVisible)
    }
    } finally {
      try { reader.releaseLock() } catch { /* ignore */ }
    }
    // 阶段3契约：stop_reason 随 AICompletion 返回
    const finishReason = normalizeFinishReason(streamStopReason)
    const builtUsage = buildStreamUsage()
    const usage = builtUsage.completionTokens > 0 || builtUsage.promptTokens > 0
      ? builtUsage
      : undefined
    // C-03 修复：如有 tool_use，附加标记供 toolLoop 解析
    if (streamedToolCalls.size > 0) {
      const toolCallsArray = Array.from(streamedToolCalls.values())
      return {
        text: stripVendorThinking(fullText) + '[TOOL_CALL:' + JSON.stringify(toolCallsArray) + ']',
        finishReason: 'tool_calls',
        usage,
        ...(gateSignal ? { gateProbe: gateSignal } : {}),
        ...(prefillDropped ? { prefillDropped: true } : {}),
      }
    }
    return {
      text: stripVendorThinking(fullText),
      finishReason,
      usage,
      ...(gateSignal ? { gateProbe: gateSignal } : {}),
      ...(prefillDropped ? { prefillDropped: true } : {}),
    }
  },

  async listModels(baseUrl, apiKey, proxyUrl) {
    const url = `${baseUrl.replace(/\/$/, '')}/v1/models`
    const response = await proxyFetch(url, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_API_VERSION,
        ...openCodeHeaders(baseUrl),
      },
    }, proxyUrl)
    if (!response.ok) throw new Error(`获取模型列表失败: ${response.status}`)
    const data = (await response.json()) as { data?: { id: string }[] }
    return (data.data ?? []).map((m: { id: string }) => m.id)
  },

  async testConnection(baseUrl, apiKey, proxyUrl) {
    try {
      await this.listModels(baseUrl, apiKey, proxyUrl)
      return true
    } catch {
      return false
    }
  },
}
