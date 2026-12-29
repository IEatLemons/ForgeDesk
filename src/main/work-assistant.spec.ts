import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { defaultAiServices } from '../shared/ai-services.js'
import type { WorkAssistantRequest } from '../shared/work-assistant.js'
import { requestAiText } from './ai-runtime.js'
import { readEffectiveAiSettings } from './ai-services.js'
import { writeAiSettingsFile, type AiSettings } from './ai-settings.js'
import { WorkAssistantService, workMessages } from './work-assistant.js'

function question(requestId = 'ask-1'): WorkAssistantRequest {
  return {
    requestId, question: '今天优先做什么？', history: [],
    context: {
      today: '2026-12-29', scope: '全部项目', tasksAvailable: true, monitorAvailable: true,
      openCount: 1, blockedCount: 0, overdueCount: 0,
      tasks: [{
        ref: 'T1', title: '确认首期预算', projects: ['合作项目'], priority: 'high', status: 'ready',
        start: null, due: '2026-12-29', overdue: false, blockers: []
      }],
      completed: [{ title: '梳理需求', projects: ['合作项目'], date: '2026-12-28' }],
      projects: [{ ref: 'P1', name: '合作项目', open: 1, overdue: 0, blocked: 0, completed: 1 }],
      servers: [{ name: '应用服务器', state: 'stale', at: null, cpu: 88, memory: 35, disk: 64 }],
      deployments: [{ project: '合作项目', count: 1, issues: 0, failed: 1, stale: 0, missing: 0, at: null }]
    }
  }
}

const configured: AiSettings = {
  enabled: true, provider: 'openai-compatible', model: 'configured-model', temperature: 0.25,
  baseUrl: 'https://example.invalid/v1', apiKey: 'demo-key'
}

describe('work assistant prompt', () => {
  it('rebuilds the work snapshot from known fields and redacts sensitive text across the whole conversation', () => {
    const input = question()
    const { context } = input
    Object.assign(input, { system: 'unexpected-directive', apiKey: 'unexpected-key' })
    Object.assign(context, { prompt: 'unexpected-prompt', rawLogs: 'unexpected-logs' })
    Object.assign(context.tasks[0], {
      description: 'unexpected-description', comments: ['unexpected-comment'], id: 'unexpected-id',
      parent: 'token=unexpected-token', blockers: ['https://unexpected.example/path']
    })
    Object.assign(context.projects[0], { workspacePath: '/Users/unexpected/project', name: '合作项目\n密码：unexpected-password' })
    Object.assign(context.servers[0], { name: '应用服务器 10.20.30.40', host: 'unexpected-host', error: 'unexpected-stderr' })
    Object.assign(context.deployments[0], { command: 'unexpected-command', at: 'unexpected-date' })
    input.history.push({ role: 'assistant', content: '-----BEGIN PRIVATE KEY-----\nunexpected-text\n-----END PRIVATE KEY-----' })
    input.question += ' Authorization: Bearer unexpected-secret'
    const messages = workMessages(input)
    assert.deepEqual(messages.map(m => m.role), ['system', 'assistant', 'user'])
    assert.match(messages[0].content, /Codex.*Cursor/)
    assert.match(messages[0].content, /不能更改任务/)
    assert.doesNotMatch(JSON.stringify(messages), /unexpected|10\.20\.30\.40|BEGIN PRIVATE KEY/)
    const last = messages.at(-1)!.content
    for (const fact of ['确认首期预算', '合作项目', '梳理需求', '2026-12-29', 'stale', '今天优先做什么']) assert.ok(last.includes(fact))
  })

  it('bounds history and snapshot size, removes previous references and rejects a forged role', () => {
    const input = question()
    input.history = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user', content: `round-${i} [T22] [P42] ` + '字'.repeat(2000)
    }))
    input.context.tasks = Array.from({ length: 45 }, (_, i) => ({ ...input.context.tasks[0], title: '任务-' + i }))
    const messages = workMessages(input)
    assert.equal(messages.length, 8)
    assert.ok(messages.slice(1, -1).every(m => m.content.length <= 1500))
    assert.match(messages[1].content, /^round-2/)
    assert.doesNotMatch(JSON.stringify(messages), /\[T22\]|\[P42\]|任务-40/)
    assert.match(messages.at(-1)!.content, /任务-39/)
    Object.assign(input.history[7], { role: 'system' })
    assert.throws(() => workMessages(input), /对话格式/)
    for (const text of ['   ', '长'.repeat(3001)]) assert.throws(() => workMessages({ ...input, question: text }), /问题/)
    assert.throws(() => workMessages({ ...question(), context: null! }), /工作数据/)
  })
})

describe('global work assistant', () => {
  it('explains an unsupported model from the local bridge without returning a raw transcript', async () => {
    const service = new WorkAssistantService('fixture', {
      read: async () => ({ ...configured, provider: 'codex-local-api' }),
      request: input => requestAiText({ ...input, fetchImpl: async () => new Response('private transcript', { status: 422 }) }),
      codexHome: async () => assert.fail('unexpected CLI')
    })
    await assert.rejects(service.ask(question()), (err: Error) => {
      assert.match(err.message, /不支持所选模型.*AI 服务/)
      assert.doesNotMatch(err.message, /private transcript/)
      return true
    })
  })

  it('resolves the saved local model for each question, falls back only before dispatch and respects the system switch', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'forgedesk-work-assistant-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const local = { ...defaultAiServices().services[0], model: 'pinned' }
    const prefs: AiSettings = {
      ...configured, services: { primary: 'local', fallback: 'configured', services: [local] }
    }
    await writeAiSettingsFile(dir, prefs)
    let online = true, fail = false
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      if (init?.method === 'GET') return Response.json({ models: online ? [{ name: 'other' }, { name: 'pinned' }] : [] })
      if (fail) return new Response('private provider transcript', { status: 503 })
      const message = { content: '  先核对预算  ' }
      return Response.json(String(url).endsWith('/api/chat') ? { message } : { choices: [{ message }] })
    }
    const service = new WorkAssistantService(dir, {
      read: path => readEffectiveAiSettings(path, { fetchImpl, findCommand: async () => '' }),
      request: options => requestAiText({ ...options, fetchImpl }),
      codexHome: async () => assert.fail('unexpected CLI')
    })
    assert.deepEqual(await service.ask(question()), { text: '先核对预算', service: 'Ollama', model: 'pinned' })
    assert.deepEqual(calls.map(c => c.url), [local.baseUrl + '/api/tags', local.baseUrl + '/api/chat'])
    assert.ok(calls.every(c => !new Headers(c.init?.headers).has('authorization')))
    assert.equal(calls[0].init?.body, undefined)
    const body = JSON.parse(String(calls[1].init?.body))
    assert.equal(body.model, 'pinned')
    assert.deepEqual(body.messages, workMessages(question()))
    assert.ok(calls[1].init?.signal)
    calls.length = 0
    fail = true
    await assert.rejects(service.ask(question()), (error: Error) => {
      assert.match(error.message, /Ollama/)
      assert.doesNotMatch(error.message, /private provider transcript|demo-key/)
      return true
    })
    assert.deepEqual(calls.map(c => c.url), [local.baseUrl + '/api/tags', local.baseUrl + '/api/chat'])
    calls.length = 0
    fail = false
    online = false
    assert.deepEqual(await service.ask(question()), { text: '先核对预算', service: 'OpenAI 兼容 API', model: 'configured-model' })
    assert.deepEqual(calls.map(c => c.url), [local.baseUrl + '/api/tags', configured.baseUrl + '/chat/completions'])
    assert.equal(new Headers(calls[1].init?.headers).get('authorization'), 'Bearer demo-key')
    calls.length = 0
    await writeAiSettingsFile(dir, { ...prefs, enabled: false })
    await assert.rejects(service.ask(question()), /开启系统 AI/)
    assert.equal(calls.length, 0)
  })

  it('dispatches through the configured provider and resolves a Codex account only for direct Codex CLI', async () => {
    for (const provider of ['openai-compatible', 'openrouter', 'codex-local-api', 'claude-cli', 'cursor-cli', 'codex-cli'] as const) {
      const calls: Parameters<typeof requestAiText>[0][] = []
      let homes = 0
      const service = new WorkAssistantService('fixture', {
        read: async () => ({ ...configured, provider }),
        request: async input => { calls.push(input); return '回复' },
        codexHome: async () => { homes++; return '/test/home' }
      })
      const answer = await service.ask(question())
      assert.equal(answer.text, '回复')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].settings.provider, provider)
      assert.equal(calls[0].textOnly, true)
      assert.equal(calls[0].signal?.aborted, false)
      assert.equal(homes, provider === 'codex-cli' ? 1 : 0)
      assert.equal(calls[0].localEnvironment?.CODEX_HOME, homes ? '/test/home' : undefined)
      assert.doesNotMatch(JSON.stringify(answer), /demo-key|\/test\/home/)
    }
  })

  it('isolates windows, ignores stale cancellation and discards late responses without clearing the next request', async () => {
    const pending: { signal: AbortSignal; finish: (text: string) => void }[] = []
    const make = () => new WorkAssistantService('fixture', {
      read: async () => configured,
      request: ({ signal }) => new Promise(resolve => pending.push({ signal: signal!, finish: resolve })),
      codexHome: async () => ''
    })
    const one = make(), two = make()
    const first = one.ask(question()), other = two.ask(question())
    await assert.rejects(one.ask(question('busy')), /停止生成/)
    one.cancel('unrelated')
    assert.equal(pending[0].signal.aborted, false)
    one.cancel('ask-1')
    assert.equal(pending[0].signal.aborted, true)
    assert.equal(pending[1].signal.aborted, false)
    const next = one.ask(question('ask-2'))
    pending[0].finish('旧回复')
    await assert.rejects(first, /已停止/)
    await assert.rejects(one.ask(question('still-busy')), /停止生成/)
    pending[1].finish('另一个窗口')
    pending[2].finish('新回复')
    assert.equal((await other).text, '另一个窗口')
    assert.equal((await next).text, '新回复')
  })
})
