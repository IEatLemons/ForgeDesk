import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { LocalModelService } from '../shared/ai-services.js'
import { inspectLocalModel, normalizeLocalBaseUrl, requestLocalModelText } from './local-model-service.js'

const ollama: LocalModelService = {
  id: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/api/', enabled: true, model: 'qwen', protocol: 'ollama'
}
const compatible: LocalModelService = {
  ...ollama, id: 'lm', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234', protocol: 'openai'
}
const input = {
  temperature: 0.2, messages: [{ role: 'user' as const, content: 'demo' }],
  outputSchema: { type: 'object', properties: { title: { type: 'string' } } }
}
const json = (data: unknown): typeof fetch => async () => Response.json(data)

describe('loopback model discovery', () => {
  it('normalizes localhost, IPv6, API roots and custom prefixes', () => {
    assert.equal(normalizeLocalBaseUrl(ollama.baseUrl, 'ollama'), 'http://127.0.0.1:11434')
    assert.equal(normalizeLocalBaseUrl(compatible.baseUrl, 'openai'), 'http://127.0.0.1:1234/v1')
    assert.equal(normalizeLocalBaseUrl('https://[::1]:8080/local/v1/', 'openai'), 'https://[::1]:8080/local/v1')
    assert.equal(normalizeLocalBaseUrl('http://localhost:8888/demo/', 'ollama'), 'http://127.0.0.1:8888/demo')
  })

  it('refuses off-machine, credential and ambiguous addresses before connecting', async () => {
    let calls = 0
    const probe: typeof fetch = async () => { calls++; throw Error('unexpected fetch') }
    for (const baseUrl of ['https://127.0.0.1.example.com', 'http://localhost@evil.test', 'http://name:pw@localhost',
      'http://localhost/?key=token', 'http://localhost/#token', 'file:///tmp', 'http://0.0.0.0', 'http://[::]', 'http://10.0.0.8']) {
      const service = { ...ollama, baseUrl }
      await assert.rejects(inspectLocalModel(service, probe), /本机/)
      await assert.rejects(requestLocalModelText(service, input, probe), /本机/)
    }
    assert.equal(calls, 0)
  })

  it('only GETs model lists, without credentials, redirects or generation prompts', async () => {
    const probe: typeof fetch = async (address, options) => {
      assert.equal(options?.method, 'GET')
      assert.equal(options?.body, undefined)
      assert.equal(options?.headers, undefined)
      assert.equal(options?.credentials, 'omit')
      assert.equal(options?.redirect, 'error')
      assert.ok(options?.signal)
      if (address === 'http://127.0.0.1:11434/api/tags') return Response.json({
        models: [{ name: 'qwen' }, { name: 'qwen' }, { model: 'tiny' }, { name: 'big:cloud' }, { name: 'offsite', remote_host: 'demo' }]
      })
      assert.equal(address, 'http://127.0.0.1:1234/v1/models')
      return Response.json({ data: [{ id: 'text-embedding-v2' }, { id: 'chat' }, { id: 2 }] })
    }
    assert.deepEqual((await inspectLocalModel(ollama, probe)).models, ['qwen', 'tiny'])
    assert.deepEqual((await inspectLocalModel(compatible, probe)).models, ['chat'])
    assert.deepEqual((await inspectLocalModel(ollama, json({ models: [] }))).models, [])
  })

  it('distinguishes missing, incompatible and restricted servers without exposing response bodies', async () => {
    await assert.rejects(inspectLocalModel(compatible, async () => { throw Error('private') }), /^Error: 无法连接本地 AI，请检查服务和地址$/)
    await assert.rejects(inspectLocalModel(compatible, async () => new Response('private', { status: 401 })), /需要认证/)
    await assert.rejects(inspectLocalModel(compatible, async () => new Response('private', { status: 503 })), /HTTP 503$/)
    await assert.rejects(inspectLocalModel(compatible, async () => new Response('<html>private</html>')), /JSON/)
    await assert.rejects(inspectLocalModel(compatible, json({ wrong: [] })), /模型列表/)
    await assert.rejects(inspectLocalModel(compatible, json({ data: [{}] })), /格式异常/)
    await assert.rejects(inspectLocalModel(compatible, async () => new Response('x'.repeat(513 * 1024))), /响应过大/)
  })
})

describe('local model text generation', () => {
  it('submits the selected model, messages, temperature and schema in each protocol', async () => {
    const answer = '{"title":"示例"}'
    const local: typeof fetch = async (address, options) => {
      assert.equal(options?.method, 'POST')
      assert.equal(options?.credentials, 'omit')
      assert.equal(options?.redirect, 'error')
      assert.deepEqual(options?.headers, { 'content-type': 'application/json' })
      const body = JSON.parse(String(options?.body))
      assert.equal(body.model, 'qwen')
      assert.equal(body.stream, false)
      assert.deepEqual(body.messages, input.messages)
      if (address === 'http://127.0.0.1:11434/api/chat') {
        assert.deepEqual(body.format, input.outputSchema)
        assert.equal(body.options.temperature, input.temperature)
        return Response.json({ message: { content: answer } })
      }
      assert.equal(address, 'http://127.0.0.1:1234/v1/chat/completions')
      assert.equal(body.temperature, input.temperature)
      assert.equal(body.response_format.type, 'json_schema')
      assert.deepEqual(body.response_format.json_schema.schema, input.outputSchema)
      return Response.json({ choices: [{ message: { content: answer } }] })
    }
    assert.equal(await requestLocalModelText(ollama, input, local), answer)
    assert.equal(await requestLocalModelText(compatible, input, local), answer)
  })

  it('requires an enabled model and rejects empty or malformed output without a second attempt', async () => {
    let requests = 0
    const reply: typeof fetch = async () => { requests++; return Response.json({ message: { content: ' text  ' } }) }
    await assert.rejects(requestLocalModelText({ ...ollama, model: '' }, input, reply), /选择/)
    await assert.rejects(requestLocalModelText({ ...ollama, enabled: false }, input, reply), /未启用/)
    assert.equal(requests, 0)
    await assert.rejects(requestLocalModelText(ollama, input, reply), /返回 JSON/)
    assert.equal(requests, 1)
    assert.equal(await requestLocalModelText(ollama, { ...input, outputSchema: undefined }, reply), 'text')
    await assert.rejects(requestLocalModelText(compatible, input, json({ choices: [] })), /有效文本/)
  })
})
