import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import { aiServiceChoice, defaultAiServices, type AiCliSource, type AiServicePreferences } from '../shared/ai-services.js'
import { inspectServices, normalizeServicePreferences, readEffectiveAiSettings, saveServices } from './ai-services.js'
import { readAiSettingsFile, writeAiSettingsFile } from './ai-settings.js'
import { requestAiText } from './ai-runtime.js'

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'forgedesk-ai-routing-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const legacy = await writeAiSettingsFile(directory, {
    enabled: true, provider: 'openai-compatible', baseUrl: 'https://example.invalid/v1',
    apiKey: 'fixture-credential', model: 'remote-model', temperature: 0.35
  })
  const commands = new Set<AiCliSource>()
  const calls: { url: string; init?: RequestInit }[] = []
  const deps = {
    findCommand: async (source: AiCliSource) => commands.has(source) ? '/mock/' + source : '',
    fetchImpl: (async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url) === 'http://127.0.0.1:11434/api/tags') return Response.json({ models: [{ name: 'alpha' }] })
      if (String(url) === 'http://127.0.0.1:5005/v1/models') return Response.json({ data: [{ id: 'beta' }, { id: 'gamma' }] })
      if (String(url) === 'http://127.0.0.1:5005/v1/chat/completions') {
        return Response.json({ choices: [{ message: { content: 'test response' } }] })
      }
      throw new Error('offline')
    }) as typeof fetch
  }
  const [ollama, openai] = defaultAiServices().services
  const prefs: AiServicePreferences = {
    enabled: true, primary: 'local', fallback: null,
    services: [ollama, { ...openai, id: 'custom', name: 'Test server', baseUrl: 'http://127.0.0.1:5005/v1' }]
  }
  return { directory, deps, commands, calls, legacy, prefs }
}

describe('ForgeDesk AI service routing', () => {
  it('keeps legacy provider settings until a new preference is saved and never exposes credentials in discovery', async t => {
    const { directory, legacy, deps, calls } = await fixture(t)
    const snapshot = await inspectServices(directory, deps)
    assert.equal(snapshot.preferences.primary, 'configured')
    assert.equal(snapshot.preferences.enabled, true)
    assert.equal(aiServiceChoice(snapshot.preferences, snapshot)?.source, 'configured')
    assert(!JSON.stringify(snapshot).includes(legacy.apiKey))
    assert.deepEqual(await readEffectiveAiSettings(directory, deps), legacy)
    assert(calls.every(({ url, init }) => url.startsWith('http://127.0.0.1:') && init?.method === 'GET'))
  })

  it('persists endpoint order and pinned model, and generates through the chosen local service without the legacy key', async t => {
    const { directory, prefs, deps, legacy, calls } = await fixture(t)
    const [ollama, custom] = prefs.services
    prefs.services = [{ ...custom, model: 'gamma' }, ollama]
    const saved = await saveServices(directory, prefs, deps)
    assert(!JSON.stringify(saved).includes(legacy.apiKey))
    assert.equal(aiServiceChoice(saved.preferences, saved)?.serviceId, custom.id)
    const stored = await readAiSettingsFile(directory)
    assert.deepEqual(stored, { ...legacy, services: { primary: 'local', fallback: null, services: prefs.services } })
    assert.deepEqual((await inspectServices(directory, deps)).preferences, prefs)

    const settings = await readEffectiveAiSettings(directory, deps)
    assert.equal(settings.provider, 'local-model')
    assert.equal(settings.localModel?.model, 'gamma')
    assert(!JSON.stringify(settings).includes(legacy.apiKey))
    const messages = [{ role: 'user' as const, content: 'fixture prompt' }]
    assert.equal(await requestAiText({ settings, messages, fetchImpl: deps.fetchImpl }), 'test response')
    const posts = calls.filter(call => call.init?.method === 'POST')
    assert.equal(posts.length, 1)
    assert.equal(posts[0].url, custom.baseUrl + '/chat/completions')
    const body = JSON.parse(String(posts[0].init?.body))
    assert.equal(body.model, 'gamma')
    assert.deepEqual(body.messages, messages)
    assert(calls.every(call => !new Headers(call.init?.headers).has('authorization')))
  })

  it('skips missing pinned models and disabled services, and uses only explicitly configured fallbacks', async t => {
    const { directory, prefs, deps, commands } = await fixture(t)
    commands.add('codex-cli')
    prefs.services[0].model = 'removed'
    await saveServices(directory, prefs, deps)
    assert.equal((await readEffectiveAiSettings(directory, deps)).localModel?.model, 'beta')
    prefs.services[1].enabled = false
    await saveServices(directory, prefs, deps)
    await assert.rejects(readEffectiveAiSettings(directory, deps))
    prefs.fallback = 'codex-cli'
    const snapshot = await saveServices(directory, prefs, deps)
    assert.equal(aiServiceChoice(snapshot.preferences, snapshot)?.source, 'codex-cli')
    const fallback = await readEffectiveAiSettings(directory, deps)
    assert.equal(fallback.provider, 'codex-cli')
    assert.equal(fallback.apiKey, '')
    assert.equal(fallback.model, '')
    commands.clear()
    await assert.rejects(readEffectiveAiSettings(directory, deps))
  })

  it('honors a preferred CLI, falls back before generation, and respects the global switch', async t => {
    const { directory, prefs, deps, commands } = await fixture(t)
    prefs.primary = 'claude-cli'
    prefs.fallback = 'local'
    commands.add('claude-cli')
    await saveServices(directory, prefs, deps)
    assert.equal((await readEffectiveAiSettings(directory, deps)).provider, 'claude-cli')
    commands.clear()
    assert.equal((await readEffectiveAiSettings(directory, deps)).localModel?.model, 'alpha')
    await saveServices(directory, { ...prefs, enabled: false }, deps)
    assert.equal((await readEffectiveAiSettings(directory, deps)).enabled, false)
    const disabled = await inspectServices(directory, deps)
    assert.equal(aiServiceChoice(disabled.preferences, disabled), null)
  })

  it('checks only the enabled draft addresses without persisting a draft or reverting to saved ones', async t => {
    const { directory, legacy, prefs, deps, calls } = await fixture(t)
    prefs.services[0].enabled = false
    const result = await inspectServices(directory, deps, prefs)
    assert.deepEqual(calls.map(call => call.url), ['http://127.0.0.1:5005/v1/models'])
    assert.equal(result.preferences.primary, 'configured')
    assert.equal(aiServiceChoice(prefs, result)?.serviceId, 'custom')
    assert.deepEqual(await readAiSettingsFile(directory), legacy)
  })

  it('never resends the prompt to the configured fallback after a local generation failure', async t => {
    const { directory, prefs, deps } = await fixture(t)
    await saveServices(directory, { ...prefs, fallback: 'configured' }, deps)
    const settings = await readEffectiveAiSettings(directory, deps)
    const urls: string[] = []
    await assert.rejects(requestAiText({
      settings,
      messages: [{ role: 'user', content: 'private prompt' }],
      fetchImpl: async url => {
        urls.push(String(url))
        return new Response('offline', { status: 503 })
      }
    }), /HTTP 503/)
    assert.deepEqual(urls, ['http://127.0.0.1:11434/api/chat'])
    await assert.rejects(requestAiText({
      settings, messages: [], webSearch: true, fetchImpl: deps.fetchImpl
    }), /联网检索/)
  })

  it('rejects ambiguous selection and normalized endpoint aliases', () => {
    const prefs = defaultAiServices()
    assert.throws(() => normalizeServicePreferences({ ...prefs, primary: 'local', fallback: 'local' }))
    const alias = { ...prefs.services[0], id: 'alias', name: 'Alias', baseUrl: 'http://localhost:11434/' }
    assert.throws(() => normalizeServicePreferences({ ...prefs, services: [...prefs.services, alias] }))
  })
})
