import type { BranchColor } from '../../../../shared/types'

export const RAIL_LANE_GAP = 22
export const RAIL_PADDING_X = 18

export function getRailColumnWidth(maxLane: number): number {
  return Math.max(48, RAIL_PADDING_X * 2 + maxLane * RAIL_LANE_GAP)
}

export const BRANCH_COLOR_META: Record<
  BranchColor,
  {
    label: string
    /** SVG 轨道线与圆点主色（明暗模式均保持高辨识度且不过曝） */
    stroke: string
    dot: string
    ring: string
    badge: string
  }
> = {
  purple: {
    label: '紫罗兰',
    stroke: '#6c52b5',
    dot: 'bg-violet-500',
    ring: 'border-violet-500/45',
    badge: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/25',
  },
  amber: {
    label: '琥珀',
    stroke: '#b5883e',
    dot: 'bg-amber-500',
    ring: 'border-amber-500/45',
    badge: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  ocean: {
    label: '深海',
    stroke: '#3b82c4',
    dot: 'bg-sky-500',
    ring: 'border-sky-500/45',
    badge: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
  },
  emerald: {
    label: '翠绿',
    stroke: '#39966a',
    dot: 'bg-emerald-500',
    ring: 'border-emerald-500/45',
    badge: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  rose: {
    label: '蔷薇',
    stroke: '#c4577c',
    dot: 'bg-rose-500',
    ring: 'border-rose-500/45',
    badge: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
  },
  cyan: {
    label: '青空',
    stroke: '#2493a8',
    dot: 'bg-cyan-500',
    ring: 'border-cyan-500/45',
    badge: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
  },
}
