import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  findLocalAiCommand,
  formatLocalAiFailure,
  getLocalProviderCommandCandidates,
  inspectAiRuntimeWithOptions,
  requestAiText
} from './ai-runtime.js'
import type { AiSettings } from './ai-settings.js'

const codexSettings: AiSettings = {
  apiKey: '',
  baseUrl: '',
  enabled: true,
  model: '',
  provider: 'codex-cli',
  temperature: 0.2
}

describe('ai runtime', () => {
  it('checks the PATH codex command before the ChatGPT app bundled binary', () => {
    assert.deepEqual(
      getLocalProviderCommandCandidates('codex-cli'),
      [
        'codex',
        '/Applications/Codex.app/Contents/Resources/codex',
        '/Applications/ChatGPT.app/Contents/Resources/codex',
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
        join(homedir(), 'Applications/Codex.app/Contents/Resources/codex'),
        join(homedir(), 'Applications/ChatGPT.app/Contents/Resources/codex')
      ]
    )
  })

  it('falls back to the ChatGPT app bundled Codex CLI path', async () => {
    const checkedCommands: string[] = []
    const command = await findLocalAiCommand('codex-cli', {
      executableExists: async (candidate) => {
        checkedCommands.push(candidate)
        return candidate === '/Applications/ChatGPT.app/Contents/Resources/codex'
      }
    })

    assert.equal(command, '/Applications/ChatGPT.app/Contents/Resources/codex')
    assert.deepEqual(checkedCommands, ['codex', '/Applications/Codex.app/Contents/Resources/codex', '/Applications/ChatGPT.app/Contents/Resources/codex'])
  })

  it('reports a missing AI coding assistant runtime without verification', async () => {
    const status = await inspectAiRuntimeWithOptions(codexSettings, false, {
      executableExists: async () => false
    })

    assert.equal(status.provider, 'codex-cli')
    assert.equal(status.available, false)
    assert.equal(status.usable, false)
    assert.equal(status.command, '')
    assert.match(status.message, /未检测到 AI 编程助手/)
  })

  it('returns command and version when Codex CLI is detected', async () => {
    const status = await inspectAiRuntimeWithOptions(codexSettings, false, {
      executableExists: async (candidate) => candidate === 'codex',
      execFileText: async () => ({ stdout: 'codex-cli 0.145.0\n', stderr: '' })
    })

    assert.equal(status.provider, 'codex-cli')
    assert.equal(status.available, true)
    assert.equal(status.usable, null)
    assert.equal(status.command, 'codex')
    assert.equal(status.version, 'codex-cli 0.145.0')
  })

  it('explains when the local Codex API service is not running', async () => {
    const status = await inspectAiRuntimeWithOptions({
      enabled: true,
      provider: 'codex-local-api',
      baseUrl: 'http://127.0.0.1:55914/v1',
      apiKey: 'agt_codex_key',
      model: 'gpt-5.3-codex',
      temperature: 0.2
    }, true, {
      fetchImpl: async () => {
        throw new TypeError('fetch failed')
      }
    })

    assert.equal(status.available, false)
    assert.equal(status.usable, false)
    assert.match(status.message, /创建并接入 ForgeDesk/)
  })

  it('uses a dedicated local API error for request failures', async () => {
    await assert.rejects(
      requestAiText({
        settings: {
          enabled: true,
          provider: 'codex-local-api',
          baseUrl: 'http://127.0.0.1:55914/v1',
          apiKey: 'agt_codex_key',
          model: 'gpt-5.3-codex',
          temperature: 0.2
        },
        messages: [{ role: 'user', content: 'ping' }],
        fetchImpl: async () => {
          throw new TypeError('fetch failed')
        }
      }),
      /本地 Codex API 服务未运行/
    )
  })

  it('preserves useful CLI stderr without echoing the full prompt command', () => {
    const error = Object.assign(new Error('Command failed: codex exec secret prompt'), {
      stderr: 'failed to open state DB: readonly database',
      code: 1
    })

    const detail = formatLocalAiFailure(error)

    assert.match(detail, /无法写入本机状态目录/)
    assert.match(detail, /readonly database/)
    assert.doesNotMatch(detail, /secret prompt/)
  })

  it('closes piped stdin and reads schema-constrained final output instead of the stdout transcript', async () => {
    if (process.platform === 'win32') return
    const directory = await mkdtemp(join(tmpdir(), 'forgedesk-fake-codex-'))
    const executable = join(directory, 'codex')
    try {
      await writeFile(executable, `#!${process.execPath}\nconst fs = require('node:fs');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => {\n const args = process.argv.slice(2);\n const schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'));\n fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ok: schema.type === 'object'}));\n console.log('user prompt, tool logs and other non-JSON transcript');\n});\n`)
      await chmod(executable, 0o700)
      const output = await requestAiText({ settings: codexSettings, messages: [{ role: 'user', content: 'analyze' }], localEnvironment: { ...process.env, PATH: directory }, outputSchema: { type: 'object' } })
      assert.deepEqual(JSON.parse(output), { ok: true })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

describe('Claude Code CLI', () => {
  const settings: AiSettings = { ...codexSettings, provider: 'claude-cli', model: 'sonnet' }

  it('finds local installers and checks only the version during passive discovery', async () => {
    const home = homedir()
    const path = join(home, '.local/bin/claude')
    const candidates = getLocalProviderCommandCandidates('claude-cli', { HOME: home })
    assert.equal(candidates[0], 'claude')
    assert.ok(candidates.includes('/opt/homebrew/bin/claude'))
    assert.ok(candidates.includes('/usr/local/bin/claude'))
    const status = await inspectAiRuntimeWithOptions(settings, false, {
      env: { HOME: home },
      executableExists: async candidate => candidate === path,
      execFileText: async (command, args) => {
        assert.equal(command, path)
        assert.deepEqual(args, ['--version'])
        return { stdout: '2.1.0 (Claude Code)\n', stderr: '' }
      }
    })
    assert.equal(status.label, 'Claude Code')
    assert.equal(status.available, true)
    assert.equal(status.usable, null)
    assert.equal(status.version, '2.1.0 (Claude Code)')
    assert.match(status.message, /尚未验证/)
    const missing = await inspectAiRuntimeWithOptions(settings, false, { executableExists: async () => false })
    assert.equal(missing.available, false)
    assert.equal(missing.usable, false)
    assert.match(missing.message, /未检测到 Claude Code/)
  })

  it('ignores directories and non-executables and keeps prompts out of arguments', async () => {
    if (process.platform === 'win32') return
    const directory = await mkdtemp(join(tmpdir(), 'forgedesk-fake-claude-'))
    try {
      const paths = await Promise.all(['folder', 'unusable', 'valid'].map(name => mkdtemp(join(directory, name))))
      await mkdir(join(paths[0], 'claude'))
      await writeFile(join(paths[1], 'claude'), 'unused', { mode: 0o600 })
      const executable = join(paths[2], 'claude')
      await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs')
const prompt = fs.readFileSync(0, 'utf8')
const args = process.argv.slice(2)
const value = flag => args[args.indexOf(flag) + 1]
if (!args.includes('--print') || value('--output-format') !== 'json' || !args.includes('--no-session-persistence') ||
    !args.includes('--disable-slash-commands') || value('--tools') !== '' || !args.includes('--strict-mcp-config') ||
    value('--disallowedTools') !== 'mcp__*' || !JSON.parse(value('--settings')).disableAllHooks ||
    value('--model') !== 'sonnet' || args.join(' ').includes('private-prompt') || !prompt.includes('private-prompt') ||
    !process.cwd().includes('forgedesk-local-ai-')) process.exit(2)
if (prompt.includes('unauthenticated')) {
  console.error('not logged in: ' + prompt + ' secret-credential')
  process.exit(1)
}
if (prompt.includes('denied')) console.log(JSON.stringify({ is_error: true, result: 'quota ' + prompt }))
else if (prompt.includes('malformed')) console.log('invalid json ' + prompt)
else if (args.includes('--json-schema')) console.log(JSON.stringify({
  subtype: 'success', structured_output: { type: JSON.parse(value('--json-schema')).type }, result: 'other metadata'
}))
else console.log(JSON.stringify({ subtype: 'success', result: ' final answer ' }))
`, { mode: 0o700 })
      const localEnvironment = { ...process.env, PATH: paths.join(delimiter) }
      assert.equal(await findLocalAiCommand('claude-cli', { env: localEnvironment }), executable)
      const run = (text: string, outputSchema?: Record<string, unknown>) => requestAiText({
        settings, localEnvironment, outputSchema, messages: [{ role: 'user', content: 'private-prompt ' + text }]
      })
      assert.equal(await run('literal & $HOME --flag'), 'final answer')
      assert.deepEqual(JSON.parse(await run('json', { type: 'object' })), { type: 'object' })
      for (const [text, expected] of [['unauthenticated', /身份验证/], ['denied', /额度不足/], ['malformed', /无效的 JSON/]] as const) {
        await assert.rejects(run(text), (error: Error) => {
          assert.match(error.message, expected)
          assert.doesNotMatch(error.message, /private-prompt|secret-credential/)
          return true
        })
      }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

describe('work assistant text generation', () => {
  const messages = [{ role: 'user' as const, content: 'private-work-summary' }]
  const api: AiSettings = {
    ...codexSettings, provider: 'codex-local-api', apiKey: 'demo', baseUrl: 'http://127.0.0.1:55914/v1', model: 'example'
  }

  it('passes the text-only flag to the ForgeDesk bridge only and never echoes provider error bodies', async () => {
    await assert.rejects(requestAiText({
      settings: api, messages, textOnly: true, webSearch: true,
      fetchImpl: async () => { throw new Error('unexpected network call') }
    }), /联网搜索/)
    for (const provider of ['codex-local-api', 'openai-compatible'] as const) {
      const fetchImpl: typeof fetch = async (_, options) => {
        assert.equal(JSON.parse(String(options?.body)).forgedesk_text_only, provider === 'codex-local-api' ? true : undefined)
        assert.equal(options?.redirect, 'error')
        return new Response('private-work-summary', { status: 503 })
      }
      await assert.rejects(requestAiText({ settings: { ...api, provider }, messages, fetchImpl, textOnly: true }), (error: Error) => {
        assert.match(error.message, /暂时不可用/)
        assert.doesNotMatch(error.message, /private-work-summary/)
        return true
      })
    }
  })

  it('preserves cancellation through HTTP and loopback timeouts without sending a cancelled request', async () => {
    const local: AiSettings = {
      ...codexSettings, provider: 'local-model', model: 'demo',
      localModel: { id: 'test', name: 'Model', baseUrl: 'http://127.0.0.1:1234', enabled: true, model: 'demo', protocol: 'openai' }
    }
    for (const settings of [api, local]) {
      const controller = new AbortController()
      let calls = 0
      const fetchImpl: typeof fetch = (_, options) => new Promise((_resolve, reject) => {
        calls++
        const signal = options?.signal
        assert.ok(signal)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
      const send = () => requestAiText({ settings, messages, fetchImpl, signal: controller.signal, textOnly: true })
      const pending = send()
      controller.abort()
      await assert.rejects(pending, { name: 'AbortError' })
      await assert.rejects(send(), { name: 'AbortError' })
      assert.equal(calls, 1)
    }
  })

  it('isolates Codex and Cursor work summaries, pipes them on stdin and hides failed transcripts', async () => {
    if (process.platform === 'win32') return
    const directory = await mkdtemp(join(tmpdir(), 'forgedesk-assistant-cli-'))
    try {
      for (const name of ['codex', 'cursor-agent']) {
        await writeFile(join(directory, name), `#!${process.execPath}
const fs = require('node:fs')
const prompt = fs.readFileSync(0, 'utf8')
const args = process.argv.slice(2)
const flag = key => args[args.indexOf(key) + 1]
if (!prompt.includes('private-work-summary') || args.join(' ').includes('private-work-summary') ||
    !process.cwd().includes('forgedesk-local-ai-') || args.includes('--force')) process.exit(1)
if (prompt.includes('simulate-failure')) { console.error(prompt); process.exit(1) }
if (args.includes('exec')) {
  if (flag('--sandbox') !== 'read-only' || !args.includes('--ignore-user-config') ||
      !args.includes('shell_tool') || flag('--web-search') !== 'disabled' || args.at(-1) !== '-') process.exit(1)
  fs.writeFileSync(flag('--output-last-message'), 'done')
} else if (flag('--mode') === 'ask') console.log(JSON.stringify({result: 'done'}))
else process.exit(1)
`, { mode: 0o700 })
        const provider = name === 'codex' ? 'codex-cli' : 'cursor-cli'
        const send = (content: string) => requestAiText({
          settings: { ...codexSettings, provider }, textOnly: true, localEnvironment: { ...process.env, PATH: directory },
          messages: [...messages, { role: 'user', content }]
        })
        assert.equal(await send('summarize'), 'done')
        await assert.rejects(send('simulate-failure'), (error: Error) => {
          assert.match(error.message, /未能生成回复/)
          assert.doesNotMatch(error.message, /private-work-summary/)
          return true
        })
      }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
