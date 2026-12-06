import type { Character } from '../../shared/types'

/**
 * 角色列表排序规则（角色卡页面与对话页角色切换器共用）。
 *
 * 排序偏好是界面选项，存在 localStorage 的 `characters-sort-key`：角色卡页面写入，
 * 对话页角色切换器读取。两处必须走同一份实现，否则同一批角色在两个入口的先后
 * 顺序会不一致（例如角色卡页面按「创建时间」排，切换器却按「最近更新」排）。
 */

export type CharacterSortKey = 'updatedAt' | 'createdAt' | 'name'

/** 角色卡页面「排序」选择器与角色切换器共用的 localStorage 键 */
export const CHARACTER_SORT_STORAGE_KEY = 'characters-sort-key'

export const CHARACTER_SORT_KEYS: readonly CharacterSortKey[] = ['updatedAt', 'createdAt', 'name']

export function isCharacterSortKey(value: unknown): value is CharacterSortKey {
  return typeof value === 'string' && (CHARACTER_SORT_KEYS as readonly string[]).includes(value)
}

/** 读取角色卡页面当前的排序方式；未设置或存了脏值时回退到 updatedAt（与页面默认值一致） */
export function readCharacterSortKey(): CharacterSortKey {
  try {
    const raw = localStorage.getItem(CHARACTER_SORT_STORAGE_KEY)
    if (raw === null) return 'updatedAt'
    const parsed: unknown = JSON.parse(raw)
    return isCharacterSortKey(parsed) ? parsed : 'updatedAt'
  } catch {
    return 'updatedAt'
  }
}

type SortableCharacter = Pick<Character, 'name' | 'createdAt' | 'updatedAt' | 'pinned'>

/**
 * 置顶角色优先，其后按 sortKey 排序。
 * - name：按本地化名称升序
 * - updatedAt / createdAt：新→旧
 * 稳定性依赖 Array.prototype.sort（ES2019 起保证），同一排序键时保持入参数组的相对顺序。
 */
export function sortCharactersForDisplay<T extends SortableCharacter>(
  characters: readonly T[],
  sortKey: CharacterSortKey,
): T[] {
  return [...characters].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    if (sortKey === 'name') return a.name.localeCompare(b.name)
    return (b[sortKey] ?? 0) - (a[sortKey] ?? 0)
  })
}
