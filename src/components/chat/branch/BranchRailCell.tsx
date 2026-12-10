import React from 'react'
import type { BranchRailRow } from '../../../../shared/chat-core/branchTree'
import { BRANCH_COLOR_META, RAIL_LANE_GAP, RAIL_PADDING_X } from './branchColors'

function laneX(lane: number): number {
  return RAIL_PADDING_X + lane * RAIL_LANE_GAP
}

/**
 * 构造子分支从父节点圆点 `(fromX, cy)` 向右下方 45° 分出并接入行底 `(toX, height)` 的路径。
 * 跨 1 列时为精准 45° 斜线，跨多列时先短水平伸展再 45° 折向下行底。
 */
function buildOutgoingElbowPath(fromX: number, toX: number, cy: number, height: number): string {
  const dx = toX - fromX
  if (dx <= 0) return `M ${fromX} ${cy} L ${toX} ${height}`
  const halfH = height - cy
  if (dx <= halfH - 3) {
    const bendY = cy + dx
    return `M ${fromX} ${cy} L ${toX} ${bendY} L ${toX} ${height}`
  }
  const bottomDrop = 4
  const diagSpan = Math.max(8, halfH - bottomDrop)
  const startDiagX = Math.max(fromX, toX - diagSpan)
  if (startDiagX <= fromX + 1) {
    return `M ${fromX} ${cy} L ${toX} ${height - bottomDrop} L ${toX} ${height}`
  }
  return `M ${fromX} ${cy} L ${startDiagX} ${cy} L ${toX} ${height - bottomDrop} L ${toX} ${height}`
}

export interface BranchRailCellProps {
  row: BranchRailRow
  railWidth: number
  height: number
}

/**
 * 单行 SVG 垂直轨道单元格（从上至下）：
 * - 当前激活轨迹：粗黑/高对比外描边 + 彩色内芯 + 描边圆点，一眼识别当前所处剧情线；
 * - 其余支线：纤细彩色实线 + 干净实心圆点 + 向右下方 45° 分叉折线。
 */
export const BranchRailCell = React.memo(function BranchRailCell({
  row,
  railWidth,
  height,
}: BranchRailCellProps) {
  const cy = height / 2
  const cx = laneX(row.lane)
  const nodeColor = BRANCH_COLOR_META[row.color].stroke
  const outerStroke = 'var(--tavern-text)'

  const activePassThrough = row.passThroughLanes.filter((p) => p.isActive)
  const inactivePassThrough = row.passThroughLanes.filter((p) => !p.isActive)
  const activeForks = row.outgoingForks.filter((f) => f.isActive)
  const inactiveForks = row.outgoingForks.filter((f) => !f.isActive)

  const nodeRadius = row.isNodeActive
    ? row.kind === 'session'
      ? 6.2
      : 5.5
    : row.kind === 'session'
      ? 5.2
      : 4.3

  return (
    <svg
      width={railWidth}
      height={height}
      viewBox={`0 0 ${railWidth} ${height}`}
      className="shrink-0 select-none overflow-visible"
      aria-hidden="true"
    >
      {/* 1. 非激活直通竖线 */}
      {inactivePassThrough.map((p) => {
        const x = laneX(p.lane)
        return (
          <line
            key={`pt-in-${p.branchId}`}
            x1={x}
            y1={0}
            x2={x}
            y2={height}
            stroke={BRANCH_COLOR_META[p.color].stroke}
            strokeWidth={1.9}
          />
        )
      })}

      {/* 2. 非激活当前轨道上下竖线 */}
      {row.hasTopStem && !row.isTopStemActive && (
        <line x1={cx} y1={0} x2={cx} y2={cy} stroke={nodeColor} strokeWidth={1.9} />
      )}
      {row.hasBottomStem && !row.isBottomStemActive && (
        <line x1={cx} y1={cy} x2={cx} y2={height} stroke={nodeColor} strokeWidth={1.9} />
      )}

      {/* 3. 非激活子分支向右下方 45° 分叉折线 */}
      {inactiveForks.map((f) => (
        <path
          key={`fk-in-${f.childBranchId}`}
          d={buildOutgoingElbowPath(cx, laneX(f.toLane), cy, height)}
          fill="none"
          stroke={BRANCH_COLOR_META[f.color].stroke}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* 4. 激活轨迹外描边层（高对比双层轨） */}
      {activePassThrough.map((p) => {
        const x = laneX(p.lane)
        return (
          <line
            key={`pt-ac-out-${p.branchId}`}
            x1={x}
            y1={0}
            x2={x}
            y2={height}
            stroke={outerStroke}
            strokeWidth={5.2}
          />
        )
      })}
      {row.hasTopStem && row.isTopStemActive && (
        <line x1={cx} y1={0} x2={cx} y2={cy} stroke={outerStroke} strokeWidth={5.2} />
      )}
      {row.hasBottomStem && row.isBottomStemActive && (
        <line x1={cx} y1={cy} x2={cx} y2={height} stroke={outerStroke} strokeWidth={5.2} />
      )}
      {activeForks.map((f) => (
        <path
          key={`fk-ac-out-${f.childBranchId}`}
          d={buildOutgoingElbowPath(cx, laneX(f.toLane), cy, height)}
          fill="none"
          stroke={outerStroke}
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* 5. 激活轨迹彩色内芯层 */}
      {activePassThrough.map((p) => {
        const x = laneX(p.lane)
        return (
          <line
            key={`pt-ac-in-${p.branchId}`}
            x1={x}
            y1={0}
            x2={x}
            y2={height}
            stroke={BRANCH_COLOR_META[p.color].stroke}
            strokeWidth={2.4}
          />
        )
      })}
      {row.hasTopStem && row.isTopStemActive && (
        <line x1={cx} y1={0} x2={cx} y2={cy} stroke={nodeColor} strokeWidth={2.4} />
      )}
      {row.hasBottomStem && row.isBottomStemActive && (
        <line x1={cx} y1={cy} x2={cx} y2={height} stroke={nodeColor} strokeWidth={2.4} />
      )}
      {activeForks.map((f) => (
        <path
          key={`fk-ac-in-${f.childBranchId}`}
          d={buildOutgoingElbowPath(cx, laneX(f.toLane), cy, height)}
          fill="none"
          stroke={BRANCH_COLOR_META[f.color].stroke}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* 6. 当前行节点圆点 */}
      <circle
        cx={cx}
        cy={cy}
        r={nodeRadius}
        fill={nodeColor}
        stroke={row.isNodeActive ? outerStroke : 'none'}
        strokeWidth={row.isNodeActive ? 1.8 : 0}
      />
    </svg>
  )
})
