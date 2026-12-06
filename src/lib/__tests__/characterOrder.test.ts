import { beforeEach, describe, expect, it } from 'vitest'
import {
  CHARACTER_SORT_KEYS,
  CHARACTER_SORT_STORAGE_KEY,
  isCharacterSortKey,
  readCharacterSortKey,
  sortCharactersForDisplay,
} from '../characterOrder'

interface Item {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  pinned?: boolean
}

function makeCharacter(
  id: string,
  name: string,
  options: { createdAt?: number; updatedAt?: number; pinned?: boolean } = {},
): Item {
  return {
    id,
    name,
    createdAt: options.createdAt ?? 0,
    updatedAt: options.updatedAt ?? 0,
    pinned: options.pinned,
  }
}

beforeEach(() => {
  localStorage.clear()
})

describe('readCharacterSortKey', () => {
  it('未写入时回退到 updatedAt（与角色卡页面默认值一致）', () => {
    expect(readCharacterSortKey()).toBe('updatedAt')
  })

  it('读取角色卡页面持久化的排序键（usePersistentState 以 JSON 存储）', () => {
    localStorage.setItem(CHARACTER_SORT_STORAGE_KEY, JSON.stringify('createdAt'))
    expect(readCharacterSortKey()).toBe('createdAt')
    localStorage.setItem(CHARACTER_SORT_STORAGE_KEY, JSON.stringify('name'))
    expect(readCharacterSortKey()).toBe('name')
  })

  it('脏值 / 损坏 JSON 回退到 updatedAt，不抛错', () => {
    localStorage.setItem(CHARACTER_SORT_STORAGE_KEY, JSON.stringify('bogus'))
    expect(readCharacterSortKey()).toBe('updatedAt')
    localStorage.setItem(CHARACTER_SORT_STORAGE_KEY, '{not json')
    expect(readCharacterSortKey()).toBe('updatedAt')
  })
})

describe('isCharacterSortKey', () => {
  it('只接受三种合法排序键', () => {
    for (const key of CHARACTER_SORT_KEYS) expect(isCharacterSortKey(key)).toBe(true)
    expect(isCharacterSortKey('pinned')).toBe(false)
    expect(isCharacterSortKey(null)).toBe(false)
    expect(isCharacterSortKey(1)).toBe(false)
  })
})

describe('sortCharactersForDisplay', () => {
  it('置顶角色始终排在最前，不受排序键影响', () => {
    const alpha = makeCharacter('a', 'Alpha', { createdAt: 300, updatedAt: 300 })
    const beta = makeCharacter('b', 'Beta', { createdAt: 100, updatedAt: 100 })
    const pinned = makeCharacter('p', 'Pinned', { createdAt: 1, updatedAt: 1, pinned: true })

    expect(sortCharactersForDisplay([alpha, beta, pinned], 'createdAt').map((c) => c.id)).toEqual(['p', 'a', 'b'])
    expect(sortCharactersForDisplay([alpha, beta, pinned], 'name').map((c) => c.id)).toEqual(['p', 'a', 'b'])
  })

  it('updatedAt：新→旧', () => {
    const older = makeCharacter('old', 'Old', { updatedAt: 100 })
    const newer = makeCharacter('new', 'New', { updatedAt: 300 })
    const middle = makeCharacter('mid', 'Mid', { updatedAt: 200 })
    expect(sortCharactersForDisplay([older, newer, middle], 'updatedAt').map((c) => c.id)).toEqual(['new', 'mid', 'old'])
  })

  it('createdAt：新→旧（与 updatedAt 顺序相反时仍按创建时间）', () => {
    const alpha = makeCharacter('a', 'Alpha', { createdAt: 300, updatedAt: 100 })
    const beta = makeCharacter('b', 'Beta', { createdAt: 100, updatedAt: 300 })
    expect(sortCharactersForDisplay([beta, alpha], 'createdAt').map((c) => c.id)).toEqual(['a', 'b'])
    expect(sortCharactersForDisplay([beta, alpha], 'updatedAt').map((c) => c.id)).toEqual(['b', 'a'])
  })

  it('name：按本地化名称升序', () => {
    const charlie = makeCharacter('c', 'Charlie')
    const alice = makeCharacter('a', 'Alice')
    const bob = makeCharacter('b', 'Bob')
    expect(sortCharactersForDisplay([charlie, alice, bob], 'name').map((c) => c.name)).toEqual(['Alice', 'Bob', 'Charlie'])
  })

  it('不修改传入数组', () => {
    const list = [makeCharacter('a', 'A', { updatedAt: 1 }), makeCharacter('b', 'B', { updatedAt: 2 })]
    const snapshot = list.map((c) => c.id)
    sortCharactersForDisplay(list, 'updatedAt')
    expect(list.map((c) => c.id)).toEqual(snapshot)
  })
})
