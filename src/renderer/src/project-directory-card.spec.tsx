import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { directoryTaskSummary, type ProjectDirectorySummary } from '../../shared/project-directory.js'
import { ProjectDirectoryCard } from './project-directory-card.js'
import { buildProjectDirectoryRows } from './project-directory-model.js'
import { assessProject } from './project-portfolio-view.js'

const [row] = buildProjectDirectoryRows([{
  id: 'demo', name: '示例项目', description: '', workspacePath: '/demo', status: 'ready',
  owner: '项目负责人', createdAt: '2026-12-01', isFavorite: true
}], [])
const summary: ProjectDirectorySummary = {
  projectId: row.id, tasks: directoryTaskSummary([], true, '2026-12-01T00:00:00Z', 'UTC'),
  operations: null, operationsError: '', servers: [], serversError: ''
}
const noop = () => {}

function card(compact: boolean, data?: ProjectDirectorySummary, readError = '') {
  return renderToStaticMarkup(<ProjectDirectoryCard row={row} compact={compact} summary={data}
    assessment={assessProject(row, data, readError)} readError={readError} groups={[]} favoriteBusy={false}
    onOpen={noop} onNavigate={noop} onFavorite={noop} onGroup={noop} onArchive={noop} onWindow={noop} onDelete={noop} />)
}

test('compact cards keep project actions and urgent concerns without mounting the detail sections', () => {
  const tasks = { ...summary.tasks, counts: { ...summary.tasks.counts!, blocked: 2, urgent: 1 } }
  const compact = card(true, { ...summary, tasks })
  for (const label of ['示例项目', '取消收藏项目', '更改项目分组', '更多项目操作', '进入项目', '2 项阻塞', '另 1 项', '任务', '代码', '运行']) {
    assert.ok(compact.includes(label), label)
  }
  assert.doesNotMatch(compact, /任务摘要|开发摘要|运行概况|项目负责人/)
  const full = card(false, { ...summary, tasks })
  for (const label of ['任务摘要', '开发摘要', '运行概况', '项目负责人', '2 项阻塞']) assert.ok(full.includes(label), label)
  assert.doesNotMatch(full, /directory-card-shortcuts/)
})

test('compact cards distinguish pending and failed reads without repeating the empty status', () => {
  assert.match(card(true), /正在读取项目摘要/)
  assert.match(card(true, summary, '读取失败'), /任务状态读取失败/)
  assert.match(card(true, summary), /暂无待处理项/)
  assert.doesNotMatch(card(true, summary), /当前记录中暂无需要处理的事项/)
})
