import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { createGraphRows, getGraphCellBottomLaneIndexes, getGraphLaneColor, getGraphLaneCount, type GitGraphRow } from '../../src/shared/git-commit-graph'
import { mobileAccessRoutes as routes, type MobileGitBranch, type MobileGitCommit, type MobileGitCommitRef, type MobileGitHistory, type MobilePage } from '../../src/shared/mobile-access'
import { DeskError, deskPath, deskQuery, deskRequest, type Credential } from './api'
import { Button, colors, Field, styles } from './ui'

export type GitHistoryTarget = { projectId: string; repositoryId: string; name: string }
type CommitRow = GitGraphRow<MobileGitCommit>

const rowHeight = 96
const laneGap = 13
const laneStart = 15
const mid = rowHeight / 2
const laneX = (lane: number) => laneStart + lane * laneGap
const laneColor = (lane: number) => getGraphLaneColor(lane).replace(/hsl\((\d+) (\d+%) (\d+%)\)/, 'hsl($1, $2, $3)')
const refTint = {
  head: { color: '#6328A9', backgroundColor: '#F1E8FA' },
  local: { color: '#234DA8', backgroundColor: '#E7EEFE' },
  remote: { color: '#146257', backgroundColor: '#E3F3EB' },
  tag: { color: '#865015', backgroundColor: '#FDF1D9' }
}

const gitStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  controls: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  filter: { flex: 1, alignSelf: 'stretch', justifyContent: 'center', minHeight: 44, paddingHorizontal: 12, borderRadius: 9, backgroundColor: colors.tint },
  filterText: { color: colors.blue, fontSize: 15, fontWeight: '700' },
  commit: { height: rowHeight, flexDirection: 'row' },
  commitText: { flex: 1, minWidth: 0, paddingRight: 12, paddingLeft: 5, justifyContent: 'center', gap: 3,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  graph: { height: rowHeight },
  subject: { fontWeight: '700', fontSize: 15, lineHeight: 19, color: colors.ink },
  metadata: { color: colors.muted, fontSize: 12 },
  ref: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden', fontSize: 11, fontWeight: '700', flexShrink: 1 },
  refs: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  stroke: { height: 2, position: 'absolute' },
  node: { width: 10, height: 10, position: 'absolute', borderWidth: 1.5, borderColor: colors.paper },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: colors.paper },
  footer: { padding: 16, gap: 8 }
})

function Stroke({ x1, y1, x2, y2, color }: { x1: number; y1: number; x2: number; y2: number; color: string }) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const width = Math.hypot(x2 - x1, y2 - y1)
  return <View style={[gitStyles.stroke, {
    backgroundColor: color, width, left: (x1 + x2 - width) / 2, top: (y1 + y2) / 2 - 1,
    transform: [{ rotate: angle + 'rad' }]
  }]} />
}

function GraphCell({ row, width }: { row: CommitRow; width: number }) {
  const x = laneX(row.graphLaneIndex)
  const merge = row.parentHashes.length > 1
  return <View style={[gitStyles.graph, { width }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {row.graphTopLaneIndexes.map(lane => <Stroke key={'top' + lane} x1={laneX(lane)} y1={0} x2={laneX(lane)} y2={mid} color={laneColor(lane)} />)}
    {getGraphCellBottomLaneIndexes(row).map(lane => <Stroke key={'bottom' + lane} x1={laneX(lane)} y1={mid} x2={laneX(lane)} y2={rowHeight} color={laneColor(lane)} />)}
    {row.graphParentEdges.filter(edge => edge.fromLaneIndex !== edge.toLaneIndex).map(edge => <Stroke
      key={edge.fromLaneIndex + '-' + edge.toLaneIndex} x1={laneX(edge.fromLaneIndex)} y1={mid}
      x2={laneX(edge.toLaneIndex)} y2={rowHeight} color={laneColor(edge.toLaneIndex)} />)}
    {row.graphHiddenParentHashes.length ? <Stroke x1={x} y1={mid} x2={x} y2={mid + 12} color={laneColor(row.graphLaneIndex)} /> : null}
    <View style={[gitStyles.node, { left: x - 5, top: mid - 5, backgroundColor: laneColor(row.graphLaneIndex), borderRadius: merge ? 2 : 5 },
      merge && { transform: [{ rotate: '45deg' }] }]} />
  </View>
}

function RefLabel({ label }: { label: MobileGitCommitRef }) {
  return <Text numberOfLines={1} style={[gitStyles.ref, refTint[label.kind]]}>{label.kind === 'tag' ? '标签 ' : ''}{label.name}</Text>
}

function commitDate(value: string, includeTime = false) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return includeTime ? date.toLocaleString() : date.toLocaleDateString()
}

export function GitHistory({ target, credential, onClose, onRevoked }: {
  target: GitHistoryTarget; credential: Credential; onClose: () => void; onRevoked: (reason: string) => void
}) {
  const path = deskPath(routes.projects, target.projectId)
  const [branch, setBranch] = useState<MobileGitBranch | null>(null)
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState<MobileGitCommit | null>(null)
  const [history, setHistory] = useState<MobileGitHistory>()
  const [highlight, setHighlight] = useState<string>()
  const [loading, setLoading] = useState<'first' | 'older' | null>(null)
  const [error, setError] = useState('')
  const [viewport, setViewport] = useState(0)
  const request = useRef<AbortController | null>(null)
  const list = useRef<FlatList<CommitRow>>(null)

  const load = useCallback(async (offset = 0, revision = '') => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError('')
    setLoading(offset ? 'older' : 'first')
    try {
      const result = await deskRequest<MobileGitHistory>(credential, deskQuery(path, {
        git: 'graph', repo: target.repositoryId, ref: branch?.ref, offset, revision
      }), { signal: controller.signal })
      if (controller.signal.aborted) return
      if (!Array.isArray(result.commits?.items)) throw new Error('请升级电脑端，以查看 Git 分支树。')
      if (offset === 0) setHighlight(undefined)
      setHistory(previous => {
        if (!offset || !previous || previous.revision !== result.revision) return result
        const loaded = new Set(previous.commits.items.map(item => item.hash))
        const items = previous.commits.items.concat(result.commits.items.filter(item => !loaded.has(item.hash)))
        return { ...result, commits: { ...result.commits, items } }
      })
    } catch (failure) {
      if (controller.signal.aborted) return
      if (failure instanceof DeskError && failure.status === 401) onRevoked(failure.message)
      else setError(failure instanceof Error ? failure.message : '无法载入提交历史。')
    } finally {
      if (request.current === controller) setLoading(null)
    }
  }, [branch?.ref, credential, onRevoked, path, target.repositoryId])

  useEffect(() => {
    setHistory(undefined)
    void load()
    return () => request.current?.abort()
  }, [load])

  const rows = useMemo(() => createGraphRows(history?.commits.items ?? []), [history])
  const laneCount = rows.reduce((count, row) => Math.max(count, getGraphLaneCount(row)), 1)
  const graphWidth = laneX(laneCount - 1) + 14
  const contentWidth = Math.max(viewport, graphWidth + 230)
  const nextOffset = history?.commits.nextOffset
  const loadedParents = useMemo(() => new Map(rows.map((commit, index) => [commit.hash, index])), [rows])

  function back() {
    if (selected) setSelected(null)
    else if (picker) setPicker(false)
    else onClose()
  }

  function locateParent(hash: string) {
    const index = loadedParents.get(hash)
    if (index === undefined) return
    setSelected(null)
    setHighlight(hash)
    list.current?.scrollToIndex({ index, viewPosition: 0.35 })
  }

  return <Modal visible animationType="slide" onRequestClose={back}>
    <SafeAreaView style={gitStyles.screen}>
      <View style={styles.header}>
        <View style={styles.spread}>
          <Text style={styles.heading}>{picker ? '选择分支' : selected ? '提交详情' : 'Git 分支树'}</Text>
          <Button label={picker || selected ? '返回提交图' : '返回项目'} onPress={back} />
        </View>
        <Text style={styles.muted} numberOfLines={1}>{target.name}</Text>
      </View>
      <View style={styles.fill}>
        <View style={styles.fill} accessibilityElementsHidden={Boolean(selected || picker)}
          importantForAccessibility={selected || picker ? 'no-hide-descendants' : 'auto'} onLayout={event => {
          const width = Math.floor(event.nativeEvent.layout.width)
          if (width > 0) setViewport(width)
        }}>
          <View style={[styles.row, gitStyles.controls]}>
            <Pressable accessibilityRole="button" style={gitStyles.filter} onPress={() => setPicker(true)}>
              <Text numberOfLines={1} style={gitStyles.filterText}>{branch?.name ?? '全部分支'} ▾</Text>
            </Pressable>
            <Button label="刷新" disabled={Boolean(loading)} onPress={() => void load()} />
          </View>
          {error ? <View style={gitStyles.footer}><Text style={styles.error}>{error}</Text>
            <Button label="重新加载" disabled={Boolean(loading)} onPress={() => void load()} />
          </View> : null}
          {viewport > 0 ? <ScrollView horizontal nestedScrollEnabled scrollEnabled={contentWidth > viewport} style={styles.fill}>
            <FlatList ref={list} data={rows} keyExtractor={row => row.hash} style={{ width: contentWidth }} nestedScrollEnabled
              getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
              refreshing={loading === 'first'} onRefresh={() => void load()}
              renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityHint="查看提交和父提交" onPress={() => setSelected(item)}
                style={[gitStyles.commit, item.hash === highlight && styles.tabActive]}>
                <GraphCell row={item} width={graphWidth} />
                <View style={gitStyles.commitText}>
                  {item.refs.length > 0 ? <View style={gitStyles.refs}>
                    {item.refs.slice(0, 2).map(label => <RefLabel key={label.kind + label.name} label={label} />)}
                    {item.refs.length + item.additionalRefs > 2 ? <Text style={gitStyles.metadata}>+{item.refs.length + item.additionalRefs - 2}</Text> : null}
                  </View> : null}
                  <Text style={gitStyles.subject} numberOfLines={2}>{item.message || '无提交说明'}</Text>
                  <Text style={gitStyles.metadata} numberOfLines={1}>
                    {[item.hash.slice(0, 8), item.author, commitDate(item.committedAt), item.parentHashes.length > 1 ? '合并' : ''].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </Pressable>}
              ListEmptyComponent={loading === 'first' ? <ActivityIndicator style={gitStyles.footer} />
                : history && !error ? <Text style={[styles.muted, gitStyles.footer]}>这个分支没有提交。</Text> : undefined}
              ListFooterComponent={typeof nextOffset === 'number' && !error ? <View style={gitStyles.footer}>
                <Button label={loading === 'older' ? '正在加载…' : '加载更早的提交'} disabled={Boolean(loading)}
                  onPress={() => void load(nextOffset, history?.revision)} />
              </View> : undefined}
            />
          </ScrollView> : null}
        </View>
        {picker ? <View style={gitStyles.overlay}>
          <BranchPicker credential={credential} path={path} repositoryId={target.repositoryId} current={branch?.ref}
            onSelect={value => { setPicker(false); if (value?.ref !== branch?.ref) setBranch(value) }} onRevoked={onRevoked} />
        </View> : null}
        {selected ? <ScrollView style={gitStyles.overlay} contentContainerStyle={styles.body}>
          <Text style={styles.heading}>{selected.message || '无提交说明'}</Text>
          <Text style={styles.muted}>{[selected.author, commitDate(selected.committedAt, true)].filter(Boolean).join(' · ')}</Text>
          <Text selectable style={styles.text}>{selected.hash}</Text>
          {selected.refs.length ? <View style={styles.row}>
            {selected.refs.map(label => <RefLabel key={label.kind + label.name} label={label} />)}
            {selected.additionalRefs ? <Text style={styles.muted}>另有 {selected.additionalRefs} 个引用</Text> : null}
          </View> : null}
          <Text style={styles.heading}>{selected.parentHashes.length > 1 ? '合并提交的父提交' : '父提交'}</Text>
          {selected.parentHashes.length ? selected.parentHashes.map(hash => loadedParents.has(hash)
            ? <Button key={hash} label={'定位 ' + hash.slice(0, 12)} onPress={() => locateParent(hash)} />
            : <View key={hash}><Text selectable style={styles.text}>{hash}</Text><Text style={styles.muted}>当前图中未载入</Text></View>)
            : <Text style={styles.muted}>根提交</Text>}
        </ScrollView> : null}
      </View>
    </SafeAreaView>
  </Modal>
}

function BranchPicker({ credential, path, repositoryId, current, onSelect, onRevoked }: {
  credential: Credential; path: string; repositoryId: string; current?: string
  onSelect: (branch: MobileGitBranch | null) => void; onRevoked: (reason: string) => void
}) {
  const [search, setSearch] = useState('')
  const [branches, setBranches] = useState<MobilePage<MobileGitBranch>>({ items: [], nextOffset: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  const load = useCallback(async (offset = 0) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const result = await deskRequest<{ branches: MobilePage<MobileGitBranch> }>(credential,
        deskQuery(path, { git: 'branches', repo: repositoryId, offset, q: search.trim() }), { signal: controller.signal })
      if (controller.signal.aborted) return
      setBranches(previous => ({ ...result.branches, items: offset ? [...previous.items, ...result.branches.items] : result.branches.items }))
    } catch (failure) {
      if (controller.signal.aborted) return
      if (failure instanceof DeskError && failure.status === 401) onRevoked(failure.message)
      else setError(failure instanceof Error ? failure.message : '无法读取分支。')
    } finally {
      if (request.current === controller) setLoading(false)
    }
  }, [credential, onRevoked, path, repositoryId, search])

  useEffect(() => {
    setBranches({ items: [], nextOffset: null })
    const timer = setTimeout(() => void load(), 180)
    return () => { clearTimeout(timer); request.current?.abort() }
  }, [load])

  return <View style={styles.fill}>
    <View style={gitStyles.controls}><Field label="搜索分支" value={search} onChangeText={setSearch} autoCapitalize="none" /></View>
    <FlatList data={branches.items} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}
      keyExtractor={item => item.ref} ListHeaderComponent={<Button label="全部分支" primary={!current} onPress={() => onSelect(null)} />}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityState={{ selected: current === item.ref }}
        style={[styles.choice, current === item.ref && styles.tabActive]} onPress={() => onSelect(item)}>
        <Text style={styles.text}>{item.name}</Text>
        <Text style={styles.muted}>{item.kind === 'remote' ? '远端跟踪分支' : item.current ? '当前本地分支' : '本地分支'}</Text>
      </Pressable>}
      ListEmptyComponent={!loading && !error ? <Text style={styles.muted}>没有匹配的分支</Text> : undefined}
      ListFooterComponent={error ? <><Text style={styles.error}>{error}</Text><Button label="重试" onPress={() => void load()} /></>
        : loading ? <ActivityIndicator /> : branches.nextOffset !== null
          ? <Button label="加载更多分支" onPress={() => void load(branches.nextOffset ?? 0)} /> : undefined}
    />
  </View>
}
