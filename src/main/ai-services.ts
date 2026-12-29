import {
  aiServiceChoice, aiSourceLabels, cliSources, defaultAiServices, maxLocalServices,
  type AiCliSource, type AiServiceCheck, type AiServicePreferences, type AiServiceSnapshot,
  type AiSource, type LocalModelService
} from '../shared/ai-services.js'
import { findLocalAiCommand } from './ai-runtime.js'
import { isAiSettingsConfigured, readAiSettingsFile, writeAiSettingsFile, type AiProvider, type AiSettings } from './ai-settings.js'
import { inspectLocalModel, normalizeLocalBaseUrl } from './local-model-service.js'

type Discovery = { findCommand?: (source: AiCliSource) => Promise<string>; fetchImpl?: typeof fetch }

export const providerNames: Record<AiProvider, string> = {
  'codex-local-api': 'Codex 本地 API', 'openai-compatible': 'OpenAI 兼容 API',
  openrouter: 'OpenRouter', 'codex-cli': 'Codex CLI', 'claude-cli': 'Claude Code',
  'cursor-cli': 'Cursor CLI', 'local-model': '本地模型'
}

function normalizeService(item: LocalModelService): LocalModelService {
  if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || Object.hasOwn(aiSourceLabels, item.id)) {
    throw new Error('本地服务标识无效')
  }
  if (typeof item.enabled !== 'boolean' || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60 ||
    typeof item.model !== 'string' || item.model.length > 512 || /[\u0000-\u001f\u007f]/.test(item.name + item.model)) {
    throw new Error('请检查服务名称和模型名称')
  }
  const { id, protocol, enabled } = item
  return { id, name: item.name.trim(), protocol, baseUrl: normalizeLocalBaseUrl(item.baseUrl, protocol), model: item.model.trim(), enabled }
}

function validSource(source: unknown): source is AiSource {
  return typeof source === 'string' && Object.hasOwn(aiSourceLabels, source)
}

export function normalizeServicePreferences(input: AiServicePreferences): AiServicePreferences {
  if (!input || typeof input.enabled !== 'boolean' || !validSource(input.primary) ||
    (input.fallback !== null && (!validSource(input.fallback) || input.fallback === input.primary || input.primary === 'configured'))) {
    throw new Error('请检查首选和备用服务，二者不能相同')
  }
  if (!Array.isArray(input.services) || input.services.length > maxLocalServices) throw new Error(`最多可配置 ${maxLocalServices} 个本地服务`)
  const services = input.services.map(normalizeService)
  if (new Set(services.map(item => item.id)).size !== services.length ||
    new Set(services.map(item => item.baseUrl)).size !== services.length) throw new Error('本地服务标识或地址重复')
  return { enabled: input.enabled, primary: input.primary, fallback: input.fallback, services }
}

function preferencesFor(settings: AiSettings) {
  const saved = settings.services ?? defaultAiServices()
  return normalizeServicePreferences({ ...saved, enabled: settings.enabled })
}

export async function checkLocalService(item: LocalModelService, deps: Discovery = {}): Promise<AiServiceCheck> {
  const service = normalizeService(item)
  const { id, model } = service
  if (!service.enabled) return { id, available: false, message: '已停用', models: [] }
  try {
    const { models, message } = await inspectLocalModel(service, deps.fetchImpl)
    if (model && !models.includes(model)) return { id, available: false, message: '未找到指定模型，请检查模型选择', models }
    return { id, available: models.length > 0, message, models }
  } catch (error) {
    return { id, available: false, message: error instanceof Error ? error.message : '本地服务检测失败', models: [] }
  }
}

async function checkCli(id: AiCliSource, deps: Discovery): Promise<AiServiceCheck> {
  const command = await (deps.findCommand ?? findLocalAiCommand)(id)
  return { id, available: Boolean(command), models: [], message: command ? '已安装，登录状态未验证' : '未检测到命令行工具' }
}

function configuredInfo(settings: AiSettings) {
  return { label: providerNames[settings.provider], ready: isAiSettingsConfigured({ ...settings, enabled: true }), model: settings.model }
}

async function snapshot(settings: AiSettings, deps: Discovery, draft?: AiServicePreferences): Promise<AiServiceSnapshot> {
  const preferences = preferencesFor(settings)
  const toCheck = draft ? normalizeServicePreferences(draft) : preferences
  const checks = await Promise.all([
    ...toCheck.services.map(service => checkLocalService(service, deps)),
    ...cliSources.map(source => checkCli(source, deps))
  ])
  return { checks, preferences, configured: configuredInfo(settings), checkedAt: new Date().toISOString() }
}

export async function inspectServices(userDataPath: string, deps: Discovery = {}, draft?: AiServicePreferences) {
  return snapshot(await readAiSettingsFile(userDataPath, true), deps, draft)
}

export async function saveServices(userDataPath: string, input: AiServicePreferences, deps: Discovery = {}) {
  const { enabled, ...services } = normalizeServicePreferences(input)
  const current = await readAiSettingsFile(userDataPath, true)
  const saved = await writeAiSettingsFile(userDataPath, { ...current, enabled, services })
  return snapshot(saved, deps)
}

// Only probe the current candidate. Fallback happens before dispatch; never replay a prompt elsewhere.
export async function readEffectiveAiSettings(userDataPath: string, deps: Discovery = {}): Promise<AiSettings> {
  const settings = await readAiSettingsFile(userDataPath, true)
  const preferences = preferencesFor(settings)
  if (!preferences.enabled || preferences.primary === 'configured') return settings
  const configured = configuredInfo(settings)
  const checks: AiServiceCheck[] = []
  for (const source of [preferences.primary, preferences.fallback]) {
    if (!source) continue
    if (source === 'local') {
      checks.push(...await Promise.all(preferences.services.map(service => checkLocalService(service, deps))))
    } else if (source !== 'configured') {
      checks.push(await checkCli(source, deps))
    }
    const choice = aiServiceChoice(preferences, { checks, configured: { ...configured, ready: source === 'configured' && configured.ready } })
    if (!choice) continue
    if (choice.source === 'configured') return settings
    const common = { enabled: true, temperature: settings.temperature, apiKey: '', model: choice.model, baseUrl: '' }
    if (choice.source !== 'local') return { ...common, provider: choice.source }
    const service = preferences.services.find(item => item.id === choice.serviceId)!
    return { ...common, provider: 'local-model', baseUrl: service.baseUrl, localModel: { ...service, model: choice.model } }
  }
  throw new Error('未检测到可用的 AI 服务，请到「AI 工作台 → AI 服务」检查首选服务、备用服务和模型。')
}
