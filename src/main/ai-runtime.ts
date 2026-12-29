import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { createAiNetworkError, createAiRequestError } from './ai-errors.js'
import { requestLocalModelText } from './local-model-service.js'
import { buildAiRequestHeaders, isAiSettingsConfigured, isLocalAiProvider, type AiProvider, type AiSettings } from './ai-settings.js'

const execFileAsync = promisify(execFile)
export type LocalAiProvider = 'codex-cli' | 'cursor-cli' | 'claude-cli'
type ExecFileText = (file: string, args: string[], options: { timeout?: number }) => Promise<{ stdout: string; stderr: string }>

type LocalCommandLookupOptions = {
  env?: NodeJS.ProcessEnv
  executableExists?: (command: string, env?: NodeJS.ProcessEnv) => Promise<boolean>
}

type AiRuntimeInspectionOptions = LocalCommandLookupOptions & {
  execFileText?: ExecFileText
  fetchImpl?: typeof fetch
}

export type AiRuntimeStatus = {
  provider: AiProvider
  configured: boolean
  available: boolean
  usable: boolean | null
  label: string
  command: string
  version: string
  message: string
  checkedAt: string
}

type AiMessage = { role: 'system' | 'user' | 'assistant'; content: string }
type AiTextControl = { signal?: AbortSignal; textOnly?: boolean }
export class UnsupportedCodexModelError extends Error {
  constructor() {
    super('当前 Codex 账号不支持所选模型。请在「AI 服务」中选择 Codex CLI 使用默认模型，或更换可用的模型。')
  }
}
type ProcessFailure = Error & {
  stderr?: string | Buffer
  stdout?: string | Buffer
  code?: string | number
}

function outputText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Buffer.isBuffer(value)) return value.toString('utf8').trim()
  return ''
}

export function formatLocalAiFailure(error: unknown): string {
  const processFailure = error && typeof error === 'object' ? error as ProcessFailure : null
  const output = [outputText(processFailure?.stderr), outputText(processFailure?.stdout)].filter(Boolean).join('\n')
  const rawDetail = output || (error instanceof Error ? error.message : String(error))
  const detail = rawDetail.replace(/\s+/g, ' ').trim()

  if (/readonly database|read-only database|operation not permitted|permission denied/i.test(detail)) {
    return `Codex CLI 无法写入本机状态目录：${detail}。请检查 ChatGPT/ForgeDesk 的磁盘访问权限后重启应用。`
  }

  if (/^Command failed:/i.test(detail)) {
    const code = processFailure?.code === undefined ? '' : `（退出码 ${processFailure.code}）`
    return `Codex CLI 执行失败${code}，没有返回具体错误信息。`
  }

  return detail || 'Codex CLI 执行失败，未返回错误信息。'
}

export function getLocalProviderCommandCandidates(provider: LocalAiProvider, env: NodeJS.ProcessEnv = process.env): string[] {
  if (provider === 'codex-cli') {
    return [
      'codex',
      '/Applications/Codex.app/Contents/Resources/codex',
      '/Applications/ChatGPT.app/Contents/Resources/codex',
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
      join(env.HOME || '', 'Applications/Codex.app/Contents/Resources/codex'),
      join(env.HOME || '', 'Applications/ChatGPT.app/Contents/Resources/codex')
    ]
  }

  if (provider === 'claude-cli') {
    return [
      'claude',
      ...(env.HOME ? [join(env.HOME, '.local/bin/claude'), join(env.HOME, '.claude/local/claude')] : []),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude'
    ]
  }

  return ['cursor-agent', 'agent', join(env.HOME || '', '.local/bin/cursor-agent')]
}

async function executableExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function findLocalAiCommand(provider: LocalAiProvider, options: LocalCommandLookupOptions = {}): Promise<string> {
  const env = options.env ?? process.env
  const directories = (env.PATH || '').split(delimiter).filter(isAbsolute)
  for (const command of getLocalProviderCommandCandidates(provider, env)) {
    if (options.executableExists) {
      if (await options.executableExists(command, env)) return command
      continue
    }
    // Use the checked executable even when launching from the temporary working directory.
    const paths = isAbsolute(command) ? [command] : directories.map(directory => join(directory, command))
    for (const path of paths) {
      if (await executableExists(path)) return path
    }
  }
  return ''
}

function promptFromMessages(messages: AiMessage[]): string {
  return [
    'You are being used as a text-generation backend inside ForgeDesk.',
    'Do not inspect files, run commands, or modify the workspace. Answer only from the content below.',
    ...messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`)
  ].join('\n\n')
}

function claudeFailure(error: unknown): string {
  // CLI errors and stdout can include the full prompt, API credentials or local paths.
  const failure = error as ProcessFailure & { killed?: boolean }
  if (failure?.killed) return 'Claude Code 响应超时，请稍后重试。'
  const detail = outputText(failure?.stderr) + ' ' + outputText(failure?.stdout)
  if (/not logged in|unauthorized|please (?:run .*login|log in)|authentication|invalid api key|\b401\b/i.test(detail)) {
    return 'Claude Code 未通过身份验证，请在终端检查 claude auth status。'
  }
  if (/rate limit|quota|\b429\b/i.test(detail)) return 'Claude Code 额度不足或请求过于频繁，请稍后重试。'
  if (/unknown option|unrecognized option/i.test(detail)) return '当前 Claude Code 不支持所需参数，请升级后重试。'
  return 'Claude Code 执行失败，请在终端检查登录状态和模型设置。'
}

function readClaudeResponse(stdout: string): string {
  let payload: { is_error?: boolean; subtype?: string; result?: unknown; structured_output?: unknown }
  try {
    payload = JSON.parse(stdout)
  } catch {
    throw new Error('Claude Code 返回了无效的 JSON 响应。')
  }
  if (!payload || payload.is_error || (payload.subtype && payload.subtype !== 'success')) {
    throw new Error(claudeFailure({ stdout }))
  }
  if (payload.structured_output != null) return JSON.stringify(payload.structured_output)
  if (typeof payload.result === 'string' && payload.result.trim()) return payload.result.trim()
  throw new Error('Claude Code 没有返回文本内容。')
}

// Keep account authentication but skip user MCP servers, hooks and local tools.
// A CLI without these flags must fail rather than retry with write access.
const codexTextFlags = [
  '--ignore-user-config', '--no-subagents', '--no-read-memories', '--web-search', 'disabled',
  ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'computer_use', 'browser_use', 'view_image']
    .flatMap(feature => ['--disable', feature])
]

export async function runLocalAi(
  settings: AiSettings, messages: AiMessage[], localEnvironment?: NodeJS.ProcessEnv,
  outputSchema?: Record<string, unknown>, { signal, textOnly }: AiTextControl = {}
): Promise<string> {
  signal?.throwIfAborted()
  const provider = settings.provider
  if (provider !== 'codex-cli' && provider !== 'cursor-cli' && provider !== 'claude-cli') {
    throw new Error('未知的本地 AI 命令。')
  }
  const command = await findLocalAiCommand(provider, { env: localEnvironment })
  if (!command && provider === 'claude-cli') throw new Error('未检测到 Claude Code，请先安装 claude 命令。')
  if (!command) throw new Error(provider === 'codex-cli' ? '未检测到 AI 编程助手运行环境，请先安装或打开 ChatGPT 桌面应用。' : '未检测到 Cursor Agent CLI，请先安装 cursor-agent。')

  const prompt = promptFromMessages(messages)
  const isolatedDirectory = await mkdtemp(join(tmpdir(), 'forgedesk-local-ai-'))
  try {
    signal?.throwIfAborted()
    const options = {
      cwd: isolatedDirectory, timeout: 120_000, maxBuffer: 8 * 1024 * 1024, signal,
      env: { ...process.env, ...localEnvironment, NO_COLOR: '1' }
    }
    if (provider === 'claude-cli') {
      if (settings.model && (!/^[a-z0-9]/i.test(settings.model) || /\s/.test(settings.model))) {
        throw new Error('Claude Code 模型名称无效。')
      }
      // Keep the CLI's own sign-in. Bare mode ignores saved claude.ai credentials.
      const args = [
        '--print', '--output-format', 'json', '--no-session-persistence', '--disable-slash-commands',
        '--tools', '', '--strict-mcp-config', '--disallowedTools', 'mcp__*',
        '--settings', '{"disableAllHooks":true,"autoMemoryEnabled":false}', '--max-turns', '1',
        ...(outputSchema ? ['--json-schema', JSON.stringify(outputSchema)] : []),
        ...(settings.model ? ['--model', settings.model] : [])
      ]
      const execution = execFileAsync(command, args, options)
      // A CLI rejecting a flag may close stdin early. Report the process error instead of EPIPE.
      execution.child.stdin?.on('error', () => {}).end(prompt)
      const { stdout } = await execution.catch(error => { throw new Error(claudeFailure(error)) })
      return readClaudeResponse(stdout)
    }
    const resultPath = join(isolatedDirectory, 'response.txt')
    const schemaPath = join(isolatedDirectory, 'response-schema.json')
    if (provider === 'codex-cli' && outputSchema) await writeFile(schemaPath, JSON.stringify(outputSchema), { mode: 0o600 })
    const model = settings.model ? ['--model', settings.model] : []
    const args = provider === 'codex-cli'
      // Codex stdout can include a transcript. Consume its final response file instead.
      ? ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', textOnly ? 'read-only' : 'workspace-write',
          ...(textOnly ? codexTextFlags : []), '--color', 'never', '--output-last-message', resultPath,
          ...(outputSchema ? ['--output-schema', schemaPath] : []), ...model, textOnly ? '-' : prompt]
      : ['--print', '--output-format', 'json', ...model, ...(textOnly ? ['--mode', 'ask'] : [prompt])]
    signal?.throwIfAborted()
    const execution = execFileAsync(command, args, options)
    // Keep work summaries out of process listings. Close stdin even for positional prompts.
    execution.child.stdin?.on('error', () => {}).end(textOnly ? prompt : undefined)
    const { stdout } = await execution
    if (provider === 'cursor-cli') {
      const payload = JSON.parse(stdout) as { result?: string; is_error?: boolean }
      if (textOnly && (payload.is_error || !payload.result?.trim())) throw new Error('Cursor 未返回有效文本')
      if (payload.result?.trim()) return payload.result.trim()
    }
    if (provider === 'codex-cli') {
      const finalResponse = await readFile(resultPath, 'utf8')
      if (finalResponse.trim()) return finalResponse.trim()
      throw new Error('Codex 没有返回最终分析结果，请重试')
    }
    if (stdout.trim()) return stdout.trim()
    throw new Error('本地 AI 没有返回内容')
  } catch (error) {
    signal?.throwIfAborted()
    if (provider === 'claude-cli') throw error
    if (textOnly) {
      if (provider === 'codex-cli' && /model is not supported when using Codex|model .*?(?:does not exist|is not supported)/i.test(outputText((error as ProcessFailure)?.stderr))) {
        throw new UnsupportedCodexModelError()
      }
      const name = provider === 'codex-cli' ? 'Codex CLI' : 'Cursor CLI'
      throw new Error(`${name} 未能生成回复，请检查登录状态、模型和命令行版本。`)
    }
    throw new Error(`本地 AI 调用失败：${formatLocalAiFailure(error)}`)
  } finally {
    await rm(isolatedDirectory, { recursive: true, force: true })
  }
}

export async function requestAiText(input: AiTextControl & {
  settings: AiSettings
  messages: AiMessage[]
  fetchImpl?: typeof fetch
  webSearch?: boolean
  localEnvironment?: NodeJS.ProcessEnv
  outputSchema?: Record<string, unknown>
}): Promise<string> {
  input.signal?.throwIfAborted()
  if (!isAiSettingsConfigured(input.settings)) {
    throw new Error(isLocalAiProvider(input.settings.provider) ? '请先启用本地 AI' : '请先在公共设置里启用 AI 并填写 API Key')
  }
  if (input.textOnly && input.webSearch) throw new Error('工作助手仅根据提供的工作数据回答，不执行联网搜索。')
  if (input.webSearch && (input.settings.provider === 'local-model' || input.settings.provider === 'claude-cli')) {
    throw new Error('当前 AI 服务未启用联网检索，请在「AI 工作台 → AI 服务」选择支持搜索的模型后再刷新新闻。')
  }
  if (input.settings.provider === 'local-model') {
    return requestLocalModelText(input.settings.localModel!, {
      messages: input.messages, temperature: input.settings.temperature, outputSchema: input.outputSchema, signal: input.signal
    }, input.fetchImpl)
  }
  if (isLocalAiProvider(input.settings.provider)) return runLocalAi(input.settings, input.messages, input.localEnvironment, input.outputSchema, input)

  const fetchImpl = input.fetchImpl ?? fetch
  const officialOpenAi = /^https:\/\/api\.openai\.com\/v1$/i.test(input.settings.baseUrl)
  const useResponses = officialOpenAi && input.webSearch
  const url = `${input.settings.baseUrl}/${useResponses ? 'responses' : 'chat/completions'}`
  const body = useResponses
    ? { model: input.settings.model, tools: [{ type: 'web_search_preview' }], input: input.messages }
    : {
        model: input.settings.model,
        temperature: input.settings.temperature,
        messages: input.messages,
        ...(input.textOnly && input.settings.provider === 'codex-local-api' ? { forgedesk_text_only: true } : {}),
        ...(input.webSearch && input.settings.provider === 'openrouter' ? { plugins: [{ id: 'web', max_results: 12 }] } : {}),
        ...(input.webSearch && input.settings.provider !== 'openrouter' ? { web_search_options: { search_context_size: 'medium' } } : {})
      }
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST', headers: buildAiRequestHeaders(input.settings), body: JSON.stringify(body),
      ...(input.signal && { signal: input.signal }), ...(input.textOnly && { redirect: 'error' })
    })
  } catch (error) {
    input.signal?.throwIfAborted()
    if (input.textOnly) throw new Error('无法连接 AI 服务，请检查服务地址和网络。')
    if (input.settings.provider === 'codex-local-api') {
      throw new Error(`本地 Codex API 服务未运行，请先点击“创建并接入 ForgeDesk”。服务地址：${input.settings.baseUrl}`)
    }
    throw createAiNetworkError(error)
  }
  if (!response.ok) {
    if (input.textOnly) {
      // Provider error bodies can echo work data. Only map the HTTP status.
      void response.body?.cancel().catch(() => undefined)
      if (input.settings.provider === 'codex-local-api' && response.status === 422) throw new UnsupportedCodexModelError()
      throw await createAiRequestError(new Response(null, { status: response.status }))
    }
    throw await createAiRequestError(response)
  }
  const payload = await response.json().catch(error => {
    input.signal?.throwIfAborted()
    if (input.textOnly) throw new Error('AI 服务返回的内容格式无效。')
    throw error
  }) as {
    output_text?: string
    choices?: Array<{ message?: { content?: string } }>
    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>
  }
  input.signal?.throwIfAborted()
  const result = payload?.output_text ?? payload?.choices?.[0]?.message?.content ?? payload?.output?.flatMap((item) => item.content ?? []).find((item) => item.type === 'output_text')?.text ?? ''
  if (input.textOnly && typeof result !== 'string') throw new Error('AI 服务未返回有效文本。')
  return result
}

export async function inspectAiRuntime(settings: AiSettings, verify = false): Promise<AiRuntimeStatus> {
  return inspectAiRuntimeWithOptions(settings, verify)
}

export async function inspectCodexRuntime(verify = false, codexHome?: string): Promise<AiRuntimeStatus> {
  return inspectAiRuntimeWithOptions({
    apiKey: '',
    baseUrl: '',
    enabled: true,
    model: '',
    provider: 'codex-cli',
    temperature: 0.2
  }, verify, codexHome ? { env: { ...process.env, CODEX_HOME: codexHome } } : {})
}

export async function inspectAiRuntimeWithOptions(
  settings: AiSettings,
  verify = false,
  options: AiRuntimeInspectionOptions = {}
): Promise<AiRuntimeStatus> {
  const checkedAt = new Date().toISOString()
  if (!isLocalAiProvider(settings.provider)) {
    if (!verify) return { provider: settings.provider, configured: isAiSettingsConfigured(settings), available: true, usable: null, label: settings.provider === 'openrouter' ? 'OpenRouter' : 'OpenAI-compatible', command: '', version: '', message: '已保存配置，尚未验证连接', checkedAt }
    try {
      await requestAiText({ settings, fetchImpl: options.fetchImpl, messages: [{ role: 'user', content: 'Reply with exactly: OK' }], localEnvironment: options.env })
      return { provider: settings.provider, configured: true, available: true, usable: true, label: settings.provider === 'openrouter' ? 'OpenRouter' : 'OpenAI-compatible', command: '', version: '', message: '连接正常，模型可用', checkedAt }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { provider: settings.provider, configured: isAiSettingsConfigured(settings), available: settings.provider === 'codex-local-api' ? !message.includes('本地 Codex API 服务未运行') : true, usable: false, label: settings.provider === 'openrouter' ? 'OpenRouter' : 'OpenAI-compatible', command: '', version: '', message, checkedAt }
    }
  }

  const localProvider = settings.provider as LocalAiProvider
  const command = await findLocalAiCommand(localProvider, options)
  const label = { 'codex-cli': 'AI 编程助手', 'cursor-cli': 'Cursor CLI', 'claude-cli': 'Claude Code' }[localProvider]
  if (!command) return { provider: localProvider, configured: isAiSettingsConfigured(settings), available: false, usable: false, label, command: '', version: '', message: `未检测到 ${label}`, checkedAt }
  let version = ''
  try {
    version = (await (options.execFileText ?? execFileAsync)(command, ['--version'], { timeout: 5_000 })).stdout.trim().split('\n').pop() || ''
  } catch {
    // The executable is still present; verification below will report auth/runtime errors.
  }
  if (!verify) return { provider: localProvider, configured: isAiSettingsConfigured(settings), available: true, usable: null, label, command, version, message: '已检测到本地 CLI，尚未验证登录状态', checkedAt }
  try {
    await requestAiText({ settings: { ...settings, enabled: true }, messages: [{ role: 'user', content: 'Reply with exactly: OK' }], localEnvironment: options.env })
    return { provider: localProvider, configured: true, available: true, usable: true, label, command, version, message: '本地 CLI 已登录且可用', checkedAt }
  } catch (error) {
    return { provider: localProvider, configured: true, available: true, usable: false, label, command, version, message: error instanceof Error ? error.message : String(error), checkedAt }
  }
}
