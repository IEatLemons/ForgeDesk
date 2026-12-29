import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  activeThread, appendTurn, chooseThread, forgetThread, plainAnswer, recentThreads, workHistory, type WorkTurn
} from './work-assistant-chat.js'

function turn(index: number): WorkTurn {
  return { text: '建议 ' + index, service: '服务', model: '模型', question: '问题 ' + index,
    taskIds: { T1: 'task-' + index }, projectIds: { P1: 'project-' + index } }
}

describe('work assistant conversation memory', () => {
  it('retains the references per answer, limits follow-ups and keeps scopes separate', () => {
    let a = appendTurn(undefined, 'a', turn(0))
    for (let i = 1; i < 5; i++) a = appendTurn(a, 'a', turn(i))
    assert.equal(a.turns[0].taskIds.T1, 'task-0')
    assert.equal(a.turns[4].taskIds.T1, 'task-4')
    assert.equal(activeThread('a'), a)
    assert.equal(activeThread('b'), undefined)
    assert.throws(() => appendTurn(a, 'b', turn(5)))
    assert.deepEqual(workHistory(a), [2, 3, 4].flatMap(n => [
      { role: 'user', content: '问题 ' + n }, { role: 'assistant', content: '建议 ' + n }
    ]))
    chooseThread('a')
    assert.equal(activeThread('a'), undefined)
    assert.deepEqual(recentThreads('a'), [a])
    const b = appendTurn(undefined, 'b', turn(8))
    forgetThread(a)
    assert.deepEqual(recentThreads('a'), [])
    assert.equal(activeThread('b'), b)
    forgetThread(b)
  })
  it('removes internal references and formatting when copying or creating a task', () => {
    assert.equal(plainAnswer('## 今日重点\n**确认预算** [T2]。跟进项目 [P1]，约定时间。'), '今日重点\n确认预算。跟进项目，约定时间。')
  })
})
