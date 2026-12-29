import type { AiServicePreferences, LocalModelService } from '../shared/ai-services.js'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type AiProvider = 'openai-compatible' | 'openrouter' | 'codex-cli' | 'cursor-cli' | 'codex-local-api' | 'claude-cli' | 'local-model'

type AiProviderDefaults = {
  baseUrl: string
  model: string
}

export type AiSettings = {
  enabled: boolean
  provider: AiProvider
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  services?: Omit<AiServicePreferences, 'enabled'>
  // Set only by the main process after discovery, never by stored settings.
  localModel?: LocalModelService
}

export type RedactedAiSettings = AiSettings & {
  apiKeyConfigured: boolean
}

const providerDefaults: Record<AiProvider, AiProviderDefaults> = {
  'openai-compatible': {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini'
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '~openai/gpt-latest'
  },
  'codex-cli': {
    baseUrl: '',
    model: ''
  },
  'claude-cli': { baseUrl: '', model: '' },
  'local-model': { baseUrl: '', model: '' },
  'cursor-cli': {
    baseUrl: '',
    model: ''
  },
  'codex-local-api': {
    baseUrl: 'http://127.0.0.1:55914/v1',
    model: 'gpt-5.3-codex'
  }
}

const defaultAiSettings: AiSettings = {
  enabled: false,
  provider: 'openai-compatible',
  baseUrl: providerDefaults['openai-compatible'].baseUrl,
  apiKey: '',
  model: providerDefaults['openai-compatible'].model,
  temperature: 0.2
}

function getAiSettingsPath(userDataPath: string): string {
  return join(userDataPath, 'ai-settings.json')
}

export function normalizeAiSettings(raw: Partial<AiSettings>): AiSettings {
  const { localModel: _local, ...input } = raw
  const provider: AiProvider =
    input.provider === 'openrouter' || input.provider === 'claude-cli' || input.provider === 'codex-cli' || input.provider === 'cursor-cli' || input.provider === 'codex-local-api'
      ? input.provider
      : 'openai-compatible'
  const defaults = providerDefaults[provider]
  const inputBaseUrl = (input.baseUrl || defaults.baseUrl).trim().replace(/\/+$/, '')
  const baseUrl = provider === 'codex-local-api'
    ? inputBaseUrl.replace(/^http:\/\/(?:localhost|\[::1\])(?=[:/]|$)/i, 'http://127.0.0.1')
    : inputBaseUrl

  return {
    ...defaultAiSettings,
    ...input,
    provider,
    enabled: Boolean(input.enabled),
    baseUrl,
    apiKey: (input.apiKey || '').trim(),
    model: (input.model || defaults.model).trim(),
    temperature: Math.min(1, Math.max(0, Number(input.temperature ?? defaultAiSettings.temperature)))
  }
}

export function buildAiRequestHeaders(settings: AiSettings): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${settings.apiKey}`,
    'content-type': 'application/json'
  }

  if (settings.provider === 'openrouter') {
    headers['X-OpenRouter-Title'] = 'ForgeDesk'
  }

  return headers
}

export async function readAiSettingsFile(userDataPath: string, strict = false): Promise<AiSettings> {
  try {
    const content = await readFile(getAiSettingsPath(userDataPath), 'utf8')
    return normalizeAiSettings(JSON.parse(content) as Partial<AiSettings>)
  } catch (error) {
    if (strict && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法读取 AI 配置，请先检查本机配置文件。')
    return defaultAiSettings
  }
}

export async function writeAiSettingsFile(userDataPath: string, input: Partial<AiSettings>): Promise<AiSettings> {
  const settings = normalizeAiSettings(input)

  await mkdir(userDataPath, { recursive: true })
  const file = getAiSettingsPath(userDataPath)
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }

  return settings
}

export function getRedactedAiSettings(settings: AiSettings): RedactedAiSettings {
  return { ...settings, apiKeyConfigured: Boolean(settings.apiKey) }
}

export function isLocalAiProvider(provider: AiProvider): boolean {
  return provider === 'codex-cli' || provider === 'cursor-cli' || provider === 'claude-cli'
}

export function isAiSettingsConfigured(settings: AiSettings): boolean {
  if (settings.provider === 'local-model') return Boolean(settings.enabled && settings.localModel?.enabled && settings.localModel.model)
  return Boolean(settings.enabled && (isLocalAiProvider(settings.provider) || (settings.apiKey && settings.baseUrl && settings.model)))
}
