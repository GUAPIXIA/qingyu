/**
 * 语义检索零配置收敛措辞表（方案 §3）：用户主视图不露出工程词，高级区除外。
 * 统一收口，避免散落硬编码。
 */
export const SEMANTIC_LABELS = {
  tab: '智能匹配',
  cardTitle: '智能匹配',
  toggle: '世界书智能匹配',
  statusReady: '已就绪',
  statusPreparing: '准备中',
  statusError: '组件异常',
  repair: '点击修复',
  advanced: '高级',
  maxResults: '每轮最多参考几条世界书',
  autoIndex: '保存世界书后自动更新匹配',
  thresholdNote: '相似度阈值按模型评测值自动校准，无需手动调整。',
  keywordOnly: '当前条目仅关键词匹配，智能匹配不参与',
  unavailable: '智能匹配暂不可用，聊天仍按关键词匹配',
} as const