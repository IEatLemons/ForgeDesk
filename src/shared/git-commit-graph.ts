export type GraphCommitInput = {
  hash: string
  parentHashes: string[]
}

export type GitGraphRow<TCommit extends GraphCommitInput = GraphCommitInput> = TCommit & {
  graphHiddenParentHashes: string[]
  graphLanes: string[]
  graphLaneIndex: number
  graphParentLaneIndexes: number[]
  graphParentEdges: GraphParentEdge[]
  graphTopLaneIndexes: number[]
  graphBottomLaneIndexes: number[]
}

export type GraphParentEdge = {
  fromLaneIndex: number
  toLaneIndex: number
}

export const graphLaneFallbackColors = ['#1677ff', '#13c2c2', '#722ed1', '#fa8c16', '#52c41a', '#eb2f96', '#2f54eb']

export function getGraphLaneCount(row: GitGraphRow): number {
  const allLaneIndexes = [
    row.graphLaneIndex,
    ...row.graphParentLaneIndexes,
    ...row.graphTopLaneIndexes,
    ...row.graphBottomLaneIndexes,
    ...row.graphParentEdges.flatMap((edge) => [edge.fromLaneIndex, edge.toLaneIndex])
  ]

  return Math.max(row.graphLanes.length, ...allLaneIndexes.map((index) => index + 1), 1)
}

export function getGraphLaneColor(index: number): string {
  if (index < graphLaneFallbackColors.length) {
    return graphLaneFallbackColors[index]
  }

  const hue = Math.round((index * 137.508 + 29) % 360)
  const saturation = index % 3 === 0 ? 78 : index % 3 === 1 ? 68 : 84
  const lightness = index % 2 === 0 ? 42 : 48

  return `hsl(${hue} ${saturation}% ${lightness}%)`
}

export function getGraphCellBottomLaneIndexes(row: GitGraphRow): number[] {
  const lanesStartedBySideEdge = new Set(
    row.graphParentEdges
      .filter((edge) => edge.fromLaneIndex !== edge.toLaneIndex && !row.graphTopLaneIndexes.includes(edge.toLaneIndex))
      .map((edge) => edge.toLaneIndex)
  )

  return row.graphBottomLaneIndexes.filter((laneIndex) => !lanesStartedBySideEdge.has(laneIndex))
}

export function uniqueSortedIndexes(indexes: number[]): number[] {
  return [...new Set(indexes)].sort((left, right) => left - right)
}

type GraphLane = {
  hash: string
  visible: boolean
} | null

function cloneLanes(lanes: GraphLane[]): GraphLane[] {
  return lanes.map((lane) => (lane ? { ...lane } : null))
}

function getVisibleLaneIndexes(lanes: GraphLane[]): number[] {
  return lanes.flatMap((lane, index) => (lane?.visible ? [index] : []))
}

function findLaneIndex(lanes: GraphLane[], hash: string, excludedIndex?: number): number {
  return lanes.findIndex((lane, index) => lane?.hash === hash && index !== excludedIndex)
}

function placeLane(lanes: GraphLane[], hash: string, visible = true): number {
  const emptyLaneIndex = lanes.indexOf(null)

  if (emptyLaneIndex >= 0) {
    lanes[emptyLaneIndex] = { hash, visible }
    return emptyLaneIndex
  }

  lanes.push({ hash, visible })
  return lanes.length - 1
}

function compactTrailingEmptyLanes(lanes: GraphLane[]): void {
  while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
    lanes.pop()
  }
}

export function createGraphRows<TCommit extends GraphCommitInput>(commits: TCommit[]): Array<GitGraphRow<TCommit>> {
  const rows: Array<GitGraphRow<TCommit>> = []
  const lanes: GraphLane[] = []
  const visibleCommitHashes = new Set(commits.map((commit) => commit.hash))

  for (const commit of commits) {
    let laneIndex = findLaneIndex(lanes, commit.hash)
    const entersFromAbove = laneIndex !== -1
    const wasVisibleBefore = laneIndex >= 0 && lanes[laneIndex]?.visible === true

    if (laneIndex === -1) {
      laneIndex = placeLane(lanes, commit.hash)
    } else {
      lanes[laneIndex] = { hash: commit.hash, visible: true }
    }

    const lanesBefore = cloneLanes(lanes)
    const lanesAfter = cloneLanes(lanesBefore)
    const topLaneIndexes =
      entersFromAbove && wasVisibleBefore
        ? getVisibleLaneIndexes(lanesBefore)
        : getVisibleLaneIndexes(lanesBefore).filter((index) => index !== laneIndex)
    const parentLaneIndexes: number[] = []
    const parentEdges: GraphParentEdge[] = []

    if (commit.parentHashes.length === 0) {
      lanesAfter[laneIndex] = null
    } else {
      const firstParentHash = commit.parentHashes[0]
      const firstParentIsVisible = visibleCommitHashes.has(firstParentHash)
      const existingFirstParentLane = findLaneIndex(lanesAfter, firstParentHash, laneIndex)

      if (existingFirstParentLane >= 0) {
        parentLaneIndexes.push(existingFirstParentLane)
        parentEdges.push({ fromLaneIndex: laneIndex, toLaneIndex: existingFirstParentLane })
        lanesAfter[laneIndex] = null
      } else if (firstParentIsVisible) {
        parentLaneIndexes.push(laneIndex)
        parentEdges.push({ fromLaneIndex: laneIndex, toLaneIndex: laneIndex })
        lanesAfter[laneIndex] = { hash: firstParentHash, visible: true }
      } else {
        lanesAfter[laneIndex] = null
      }
    }

    for (const parentHash of commit.parentHashes.slice(1)) {
      const parentIsVisible = visibleCommitHashes.has(parentHash)
      const existingLane = findLaneIndex(lanesAfter, parentHash)

      if (!parentIsVisible && (existingLane < 0 || lanesAfter[existingLane]?.visible !== true)) {
        continue
      }

      const parentLaneIndex = existingLane >= 0 ? existingLane : placeLane(lanesAfter, parentHash, true)

      if (parentIsVisible && existingLane >= 0) {
        lanesAfter[existingLane] = { hash: parentHash, visible: true }
      }

      parentLaneIndexes.push(parentLaneIndex)
      parentEdges.push({ fromLaneIndex: laneIndex, toLaneIndex: parentLaneIndex })
    }

    compactTrailingEmptyLanes(lanesAfter)

    const laneCount = Math.max(lanesBefore.length, lanesAfter.length, laneIndex + 1, ...parentLaneIndexes.map((index) => index + 1))
    const graphLanes = Array.from({ length: laneCount }, (_, index) => lanesBefore[index]?.hash ?? lanesAfter[index]?.hash ?? `${commit.hash}:lane-${index}`)

    rows.push({
      ...commit,
      graphHiddenParentHashes: commit.parentHashes.filter(hash => !visibleCommitHashes.has(hash)),
      graphLanes,
      graphLaneIndex: laneIndex,
      graphParentLaneIndexes: uniqueSortedIndexes(parentLaneIndexes),
      graphParentEdges: parentEdges,
      graphTopLaneIndexes: uniqueSortedIndexes(topLaneIndexes),
      graphBottomLaneIndexes: uniqueSortedIndexes(getVisibleLaneIndexes(lanesAfter))
    })

    lanes.splice(0, lanes.length, ...lanesAfter)
  }

  return rows
}
