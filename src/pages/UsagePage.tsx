import { useState, useEffect, useCallback, useMemo } from 'react'
import { BarChart3, Trash2, Download, Hash, Type, Cpu, Zap } from 'lucide-react'
import { cn } from '../lib/utils'
import { useOverlayRegistration } from '../lib/overlayRegistry'
import { formatCharCount } from '../utils/charCounter'
import { resolveUsageTimeZone, startOfUsageDay } from '../../shared/usageDate'
import { useSettingsStore } from '../store/useSettingsStore'
import type { AggregatedUsage, UsageSummary } from '../../shared/types'

type GroupBy = 'character' | 'session' | 'day' | 'model'
type TimeRange = 'today' | '7d' | '30d' | 'all'
type ChartMetric = 'tokens' | 'chars'
const MAX_DAILY_CHART_ITEMS = 30

/** 格式化 Token 数量（950 / 1.25K / 128.4K / 2.50M） */
function formatTokenCount(tokens: number): string {
  const n = Math.max(0, Math.round(tokens || 0))
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`
  return n.toLocaleString()
}

export function UsagePage() {
  const settings = useSettingsStore((state) => state.settings)
  const updateSettings = useSettingsStore((state) => state.updateSettings)
  const timeZone = resolveUsageTimeZone(settings.timezone)
  const promptCachingEnabled = settings.promptCachingEnabled !== false

  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [records, setRecords] = useState<AggregatedUsage[]>([])
  const [groupBy, setGroupBy] = useState<GroupBy>('day')
  const [timeRange, setTimeRange] = useState<TimeRange>('all')
  const [chartMetricOverride, setChartMetricOverride] = useState<ChartMetric | null>(null)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  // 修复 M13：显式登记弹层
  useOverlayRegistration(showClearConfirm)
  const [loadError, setLoadError] = useState<string | null>(null)
  // 分组 key -> 显示名称映射
  const [keyNameMap, setKeyNameMap] = useState<Record<string, string>>({})

  // 按时间范围与分组维度加载数据
  const loadData = useCallback(async () => {
    setLoadError(null)
    const now = Date.now()
    const ranges: Record<TimeRange, number | undefined> = {
      today: startOfUsageDay(now, timeZone),
      '7d': startOfUsageDay(now, timeZone, -6),
      '30d': startOfUsageDay(now, timeZone, -29),
      all: undefined,
    }
    const startTs = ranges[timeRange]
    const filter = startTs ? { startTs } : {}
    const [summaryR, recordsR] = await Promise.allSettled([
      window.api.usage.summary(filter),
      window.api.usage.aggregate(filter, groupBy, timeZone),
    ])
    if (summaryR.status === 'fulfilled') setSummary(summaryR.value)
    if (recordsR.status === 'fulfilled') setRecords(recordsR.value)
    if (summaryR.status === 'rejected' || recordsR.status === 'rejected') {
      setLoadError('部分用量数据加载失败')
    }

    // 解析分组 key 为可读名称
    const nameMap: Record<string, string> = {}
    if (groupBy === 'character') {
      const characters = await window.api.character.list()
      for (const c of characters) {
        nameMap[c.id] = c.name
      }
      nameMap['__free__'] = '群聊自由模式'
    } else if (groupBy === 'session') {
      // UEX-P2 补1：「按对话」标签优先取会话标题（单聊/群聊会话列表），取不到再回退角色名
      const characters = await window.api.character.list()
      const charMap = new Map(characters.map((c) => [c.id, c.name]))
      // aggregate 只返回 key=session 的数据，需查询原始记录反查 characterId
      const rawRecords = await window.api.usage.query(filter)
      const sessionCharMap = new Map<string, string>()
      for (const rec of rawRecords) {
        if (!sessionCharMap.has(rec.sessionId)) {
          sessionCharMap.set(rec.sessionId, charMap.get(rec.characterId) ?? rec.characterId)
        }
      }
      // 会话标题索引：单聊按角色查会话，群聊按群查会话
      const sessionTitleMap = new Map<string, string>()
      const collectTitles = (list: Array<{ id: string; title: string }>) => {
        for (const s of list) {
          if (s.title) sessionTitleMap.set(s.id, s.title)
        }
      }
      const charIds = [...new Set(rawRecords.map((r) => r.characterId).filter((id) => charMap.has(id)))]
      const groups = await window.api.group.list().catch(() => [])
      await Promise.all([
        ...charIds.map((id) => window.api.chat.listSessions(id).then(collectTitles).catch(() => {})),
        ...groups.map((g) => window.api.group.listSessions(g.id).then(collectTitles).catch(() => {})),
      ])
      for (const rec of (recordsR.status === 'fulfilled' ? recordsR.value : [])) {
        const label = sessionTitleMap.get(rec.key) || sessionCharMap.get(rec.key) || ''
        nameMap[rec.key] = label || rec.key
      }
    }
    setKeyNameMap(nameMap)
  }, [groupBy, timeRange, timeZone])

  useEffect(() => {
    loadData()
  }, [loadData])

  // 实时刷新：监听 AI 调用完成事件
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      // 延迟 200ms 等待记录写入完成
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => loadData(), 200)
    }
    const unbindUsage = window.api.ai.onUsage?.(refresh)
    const unbindDone = window.api.ai.onComplete(() => refresh())
    return () => {
      if (timer) clearTimeout(timer)
      if (typeof unbindUsage === 'function') unbindUsage()
      if (typeof unbindDone === 'function') unbindDone()
    }
  }, [loadData])

  const handleClear = async () => {
    await window.api.usage.clear()
    setShowClearConfirm(false)
    loadData()
  }

  /** 解析分组 key 为显示名称 */
  const resolveKeyName = (key: string) => keyNameMap[key] ?? key

  // 汇总 Token 与前缀缓存命中率
  const summaryPromptTokens = summary?.promptTokens ?? 0
  const summaryCompletionTokens = summary?.completionTokens ?? 0
  const summaryTotalTokens = summary?.totalTokens ?? (summaryPromptTokens + summaryCompletionTokens)
  const summaryCacheReadTokens = summary?.cacheReadTokens ?? 0
  const summaryCacheWriteTokens = summary?.cacheWriteTokens ?? 0
  const summaryReasoningTokens = summary?.reasoningTokens ?? 0
  const summaryTokenCount = summary?.tokenRecordCount ?? (summaryTotalTokens > 0 ? (summary?.count ?? 0) : 0)
  const hasTokenData = summaryTokenCount > 0 || records.some((r) => (r.totalTokens ?? 0) > 0 || (r.tokenRecordCount ?? 0) > 0)
  const cacheHitRate = summaryPromptTokens > 0 ? (summaryCacheReadTokens / summaryPromptTokens) * 100 : 0

  // 导出为 CSV（含 BOM 以兼容 Excel 中文显示）
  const handleExportCsv = () => {
    const headers = [
      '分组',
      '输入Token',
      '缓存命中Token',
      '缓存写入Token',
      '输出Token',
      '推理Token',
      '输入字符',
      '输出字符',
      '总字符',
      '调用次数',
    ]
    const rows = records.map((r) => [
      resolveKeyName(r.key),
      r.promptTokens ?? 0,
      r.cacheReadTokens ?? 0,
      r.cacheWriteTokens ?? 0,
      r.completionTokens ?? 0,
      r.reasoningTokens ?? 0,
      r.inputChars,
      r.outputChars,
      r.totalChars,
      r.count,
    ])
    const csv = [headers, ...rows].map((row) => row.join(',')).join('\n')
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `usage-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const groupByOptions: Array<{ value: GroupBy; label: string }> = [
    { value: 'day', label: '按天' },
    { value: 'character', label: '按角色' },
    { value: 'session', label: '按对话' },
    { value: 'model', label: '按模型' },
  ]

  const timeRangeOptions: Array<{ value: TimeRange; label: string }> = [
    { value: 'today', label: '今日' },
    { value: '7d', label: '7天' },
    { value: '30d', label: '30天' },
    { value: 'all', label: '全部' },
  ]

  // 图表指标：存在精确 Token 时默认展示 Token（可切换字符）；全旧字符数据时自动回退字符
  const activeChartMetric: ChartMetric = chartMetricOverride ?? (hasTokenData ? 'tokens' : 'chars')

  // 日趋势图表数据：按天聚合按日期倒序返回，图表取最近 30 天再按时间正序展示
  const dailyData = useMemo(
    () => (groupBy === 'day' ? records.slice(0, MAX_DAILY_CHART_ITEMS).reverse() : []),
    [groupBy, records],
  )

  const dailySeries = useMemo(() => {
    return dailyData.map((d) => {
      const tokens = d.totalTokens ?? ((d.promptTokens ?? 0) + (d.completionTokens ?? 0))
      const value = activeChartMetric === 'tokens' ? tokens : d.totalChars
      return { record: d, value, tokens }
    })
  }, [dailyData, activeChartMetric])

  const maxDailyValue = dailySeries.length > 0 ? Math.max(...dailySeries.map((item) => item.value)) : 0

  // X 轴刻度抽稀：最多约 8 个日期标签（保留首尾日期、中间等距抽稀），避免窄柱下标签截断
  const axisLabelIndices = (() => {
    const count = dailyData.length
    const indices = new Set<number>()
    if (count === 0) return indices
    indices.add(0)
    const step = Math.max(1, Math.ceil(count / 8))
    for (let index = step; index < count - 1; index += step) {
      if (count - 1 - index >= step * 0.5) indices.add(index)
    }
    if (count > 1) indices.add(count - 1)
    return indices
  })()

  const formatMetricValue = (val: number) =>
    activeChartMetric === 'tokens'
      ? `${formatTokenCount(val)} Token`
      : `${formatCharCount(val)} 字符`

  return (
    <div className="h-full flex flex-col">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-tavern-border">
        <div className="flex items-center gap-3">
          <BarChart3 className="w-5 h-5 text-tavern-accent" aria-hidden />
          <div>
            <h1 className="text-lg font-medium">用量统计</h1>
            <p className="text-xs text-tavern-text-muted">精确 Token、前缀缓存命中与字符计量（兼容历史字符记录）</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={promptCachingEnabled}
            onClick={() => updateSettings({ promptCachingEnabled: !promptCachingEnabled })}
            title="长对话自动复用系统设定与历史前缀，减少重复输入 Token 消耗；不支持的中转会自动无感降级"
            className={cn(
              'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
              promptCachingEnabled
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
                : 'border-tavern-border-soft bg-tavern-bg-soft text-tavern-text-muted hover:text-tavern-text',
            )}
          >
            <Zap className="w-3.5 h-3.5" />
            前缀缓存：{promptCachingEnabled ? '已开启' : '已关闭'}
          </button>
          <button onClick={handleExportCsv} className="btn-ghost flex items-center gap-1.5 text-sm">
            <Download className="w-4 h-4" /> 导出 CSV
          </button>
          <button onClick={() => setShowClearConfirm(true)} className="btn-ghost flex items-center gap-1.5 text-sm text-tavern-danger">
            <Trash2 className="w-4 h-4" /> 清空
          </button>
        </div>
      </div>

      {loadError && (
        <div className="mx-6 mt-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm dark:bg-amber-900/30 dark:border-amber-700 dark:text-amber-200">
          ⚠️ {loadError}
        </div>
      )}

      {/* 内容 */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* 汇总 KPI 卡片（4 宫格纯计量） */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {/* 1. 精确 Token 用量 */}
          <div className="bg-tavern-bg-soft rounded-xl p-4 border border-tavern-border-soft">
            <div className="flex items-center justify-between gap-2 text-tavern-text-muted text-xs mb-2">
              <span className="flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-tavern-accent" /> 总 Token
              </span>
              {!hasTokenData && (summary?.totalChars ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[0.625rem] leading-none dark:bg-amber-900/30 dark:text-amber-300">
                  仅历史字符
                </span>
              )}
            </div>
            <div className="text-2xl font-semibold tabular-nums">
              {summary && summaryTotalTokens > 0 ? formatTokenCount(summaryTotalTokens) : '-'}
            </div>
            <div className="text-xs text-tavern-text-muted mt-1">
              {summaryTotalTokens > 0 ? (
                <>
                  输入 {formatTokenCount(summaryPromptTokens)} · 输出 {formatTokenCount(summaryCompletionTokens)}
                  {summaryReasoningTokens > 0 && ` · 推理 ${formatTokenCount(summaryReasoningTokens)}`}
                </>
              ) : (
                '新对话返回精确 Token 后自动计量'
              )}
            </div>
          </div>

          {/* 2. 前缀缓存命中 */}
          <div className="bg-tavern-bg-soft rounded-xl p-4 border border-tavern-border-soft">
            <div className="flex items-center justify-between gap-2 text-tavern-text-muted text-xs mb-2">
              <span className="flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-emerald-500" /> 前缀缓存命中
              </span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[0.625rem] font-medium',
                  promptCachingEnabled
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-tavern-bg-hover text-tavern-text-muted',
                )}
              >
                {promptCachingEnabled ? '自动开启' : '已关闭'}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">
                {summaryPromptTokens > 0 ? `${cacheHitRate.toFixed(1)}%` : '-'}
              </span>
              {summaryCacheReadTokens > 0 && (
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatTokenCount(summaryCacheReadTokens)} 命中
                </span>
              )}
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-tavern-border-soft/70">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, cacheHitRate))}%` }}
              />
            </div>
            <div className="text-[0.6875rem] text-tavern-text-muted mt-1">
              {summaryCacheWriteTokens > 0
                ? `缓存写入 ${formatTokenCount(summaryCacheWriteTokens)} Token`
                : '长对话自动复用前缀减少重复输入'}
            </div>
          </div>

          {/* 3. 总字符数 */}
          <div className="bg-tavern-bg-soft rounded-xl p-4 border border-tavern-border-soft">
            <div className="flex items-center gap-1.5 text-tavern-text-muted text-xs mb-2">
              <Type className="w-4 h-4" /> 总字符数
            </div>
            <div className="text-2xl font-semibold tabular-nums">
              {summary ? formatCharCount(summary.totalChars) : '-'}
            </div>
            <div className="text-xs text-tavern-text-muted mt-1">
              输入 {summary ? formatCharCount(summary.totalInput) : '-'} · 输出 {summary ? formatCharCount(summary.totalOutput) : '-'}
            </div>
          </div>

          {/* 4. 调用次数 */}
          <div className="bg-tavern-bg-soft rounded-xl p-4 border border-tavern-border-soft">
            <div className="flex items-center gap-1.5 text-tavern-text-muted text-xs mb-2">
              <Hash className="w-4 h-4" /> 调用次数
            </div>
            <div className="text-2xl font-semibold tabular-nums">
              {summary ? summary.count : '-'}
            </div>
            <div className="text-xs text-tavern-text-muted mt-1">
              {summaryTokenCount > 0 && summary && summaryTokenCount < summary.count
                ? `含 ${summaryTokenCount} 次精确 Token 计量`
                : '次 AI 调用'}
            </div>
          </div>
        </div>

        {/* 日趋势图表 */}
        {dailySeries.length > 0 && (
          <div className="bg-tavern-bg-soft rounded-xl p-4 border border-tavern-border-soft mb-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="text-sm font-medium">
                  {activeChartMetric === 'tokens' ? '每日 Token 用量趋势' : '每日字符用量趋势'}
                </div>
                <div className="flex items-center rounded-lg bg-tavern-bg/70 p-0.5 border border-tavern-border-soft text-[0.6875rem]">
                  {(
                    [
                      { value: 'tokens', label: 'Token' },
                      { value: 'chars', label: '字符' },
                    ] as Array<{ value: ChartMetric; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setChartMetricOverride(opt.value)}
                      className={cn(
                        'rounded-[calc(0.375rem_-_1px)] px-2 py-0.5 transition-colors',
                        activeChartMetric === opt.value
                          ? 'bg-tavern-accent text-white font-medium'
                          : 'text-tavern-text-muted hover:text-tavern-text',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <span className="rounded-full border border-tavern-border-soft bg-tavern-bg px-2.5 py-1 text-[0.625rem] font-medium text-tavern-text-soft tabular-nums">
                峰值 {formatMetricValue(maxDailyValue)}
              </span>
            </div>
            <div className="relative">
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex h-[100px] flex-col justify-between py-px">
                {[0, 1, 2].map((line) => (
                  <span key={line} className="block border-t border-tavern-border-soft/70 dark:border-tavern-border/60" />
                ))}
              </div>
              <div className="relative flex items-end gap-1" style={{ height: '122px' }}>
                {dailySeries.map(({ record: d, value, tokens }, index) => {
                  const height = maxDailyValue > 0 ? (value / maxDailyValue) * 100 : 0
                  const showAxisLabel = axisLabelIndices.has(index)
                  const dayHitRate = (d.promptTokens ?? 0) > 0
                    ? Math.round(((d.cacheReadTokens ?? 0) / (d.promptTokens ?? 1)) * 100)
                    : 0
                  const tooltipText = activeChartMetric === 'chars'
                    ? `${formatCharCount(d.totalChars)} 字符`
                    : `${formatTokenCount(tokens)} Token${dayHitRate > 0 ? ` · 缓存命中 ${dayHitRate}%` : ''}`

                  return (
                    <div
                      key={d.key}
                      className="group flex min-w-0 flex-1 flex-col items-center gap-1"
                      title={`${d.key}: ${tooltipText}`}
                    >
                      <div className="flex h-[100px] w-full flex-col justify-end">
                        <div
                          data-usage-bar
                          className="group/bar relative min-h-[4px] w-full rounded-t bg-tavern-accent shadow-sm transition-[height,background-color] hover:bg-tavern-accent-hover"
                          style={{ height: `${Math.max(height, 4)}%` }}
                        >
                          <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-tavern-border bg-tavern-bg-card px-2 py-1 text-[0.625rem] font-medium text-tavern-text opacity-0 shadow-lg transition-opacity group-hover/bar:opacity-100">
                            {tooltipText}
                          </span>
                        </div>
                      </div>
                      <span
                        aria-hidden={!showAxisLabel}
                        className="w-full whitespace-nowrap text-center text-[0.6875rem] font-medium text-tavern-text-muted dark:text-tavern-text-soft"
                      >
                        {showAxisLabel ? d.key.slice(5) : '\u00A0'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* 筛选器 */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex gap-1 p-1 bg-tavern-bg-soft rounded-lg">
            {groupByOptions.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setGroupBy(opt.value)}
                className={cn(
                  'px-3 py-1.5 rounded text-sm transition-colors',
                  groupBy === opt.value ? 'bg-tavern-accent text-white' : 'text-tavern-text-muted hover:text-tavern-text',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1 p-1 bg-tavern-bg-soft rounded-lg">
            {timeRangeOptions.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setTimeRange(opt.value)}
                className={cn(
                  'px-3 py-1.5 rounded text-sm transition-colors',
                  timeRange === opt.value ? 'bg-tavern-bg-hover text-tavern-text' : 'text-tavern-text-muted hover:text-tavern-text',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 数据表格 */}
        <div className="bg-tavern-bg-soft rounded-xl border border-tavern-border-soft overflow-x-auto">
          <table className="w-full min-w-[600px]">
            <thead>
              <tr className="border-b border-tavern-border-soft text-xs text-tavern-text-muted">
                <th className="px-4 py-3 text-left font-medium">分组</th>
                <th className="px-3 py-3 text-right font-medium">输入 Token</th>
                <th className="px-3 py-3 text-right font-medium">缓存命中</th>
                <th className="px-3 py-3 text-right font-medium">输出 Token</th>
                <th className="px-3 py-3 text-right font-medium">字符数</th>
                <th className="px-4 py-3 text-right font-medium">次数</th>
              </tr>
            </thead>
            <tbody>
              {records.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-tavern-text-muted">
                    暂无数据
                  </td>
                </tr>
              ) : (
                records.map((r, i) => {
                  const pt = r.promptTokens ?? 0
                  const ct = r.completionTokens ?? 0
                  const cr = r.cacheReadTokens ?? 0
                  const hasRowTokens = (r.tokenRecordCount ?? 0) > 0 || pt > 0 || ct > 0
                  const rowHitPct = pt > 0 ? Math.round((cr / pt) * 100) : 0
                  return (
                    <tr key={i} className="border-b border-tavern-border-soft/50 last:border-0 hover:bg-tavern-bg-hover/50">
                      <td className="px-4 py-3 text-sm font-medium">{resolveKeyName(r.key)}</td>
                      <td className="px-3 py-3 text-sm text-right tabular-nums text-tavern-text-muted">
                        {hasRowTokens ? formatTokenCount(pt) : '-'}
                      </td>
                      <td className="px-3 py-3 text-sm text-right tabular-nums">
                        {hasRowTokens && cr > 0 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-emerald-600 dark:text-emerald-400">{formatTokenCount(cr)}</span>
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[0.625rem] font-medium text-emerald-600 dark:text-emerald-400">
                              {rowHitPct}%
                            </span>
                          </span>
                        ) : (
                          <span className="text-tavern-text-muted">-</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-sm text-right tabular-nums text-tavern-text-muted">
                        {hasRowTokens ? formatTokenCount(ct) : '-'}
                      </td>
                      <td className="px-3 py-3 text-sm text-right tabular-nums text-tavern-text-muted">
                        {formatCharCount(r.totalChars)}
                      </td>
                      <td className="px-4 py-3 text-sm text-right tabular-nums text-tavern-text-muted">
                        {r.count}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 清空确认 */}
      {showClearConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowClearConfirm(false)}>
          <div className="bg-tavern-bg-soft rounded-xl p-6 max-w-sm mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-medium mb-2">确认清空</h3>
            <p className="text-sm text-tavern-text-muted mb-4">这将删除所有用量统计记录，无法恢复。</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowClearConfirm(false)} className="btn-ghost text-sm">取消</button>
              <button onClick={handleClear} className="btn-danger text-sm">确认清空</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
