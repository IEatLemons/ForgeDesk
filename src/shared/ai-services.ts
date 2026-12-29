export type LocalModelService = {
  id: string
  name: string
  protocol: 'ollama' | 'openai'
  baseUrl: string
  model: string
  enabled: boolean
}

export const aiSourceLabels = {
  configured: '原模型配置',
  local: '本地模型',
  'codex-cli': 'Codex CLI',
  'claude-cli': 'Claude Code',
  'cursor-cli': 'Cursor CLI'
} as const

export type AiSource = keyof typeof aiSourceLabels
export type AiCliSource = Exclude<AiSource, 'configured' | 'local'>
export const cliSources: AiCliSource[] = ['codex-cli', 'claude-cli', 'cursor-cli']
export const maxLocalServices = 12

export type AiServicePreferences = {
  enabled: boolean
  primary: AiSource
  fallback: AiSource | null
  services: LocalModelService[]
}

export function defaultAiServices(): AiServicePreferences {
  return {
    enabled: false,
    primary: 'configured',
    fallback: null,
    services: [
      { id: 'ollama', name: 'Ollama', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: '', enabled: true },
      { id: 'lm-studio', name: 'LM Studio', protocol: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', model: '', enabled: true },
      { id: 'llama-cpp', name: 'llama.cpp', protocol: 'openai', baseUrl: 'http://127.0.0.1:8080/v1', model: '', enabled: true },
      { id: 'vllm', name: 'vLLM', protocol: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: '', enabled: true }
    ]
  }
}

export type AiServiceCheck = {
  id: string
  available: boolean
  message: string
  models: string[]
}

export type AiServiceSnapshot = {
  preferences: AiServicePreferences
  checkedAt: string
  checks: AiServiceCheck[]
  configured: { label: string; ready: boolean; model: string }
}

export type AiServiceChoice = { source: AiSource; label: string; model: string; serviceId?: string }

export type AiServicesApi = {
  inspect: (draft?: AiServicePreferences) => Promise<AiServiceSnapshot>
  checkLocal: (service: LocalModelService) => Promise<AiServiceCheck>
  save: (preferences: AiServicePreferences) => Promise<AiServiceSnapshot>
}

export function aiServiceChoice(preferences: AiServicePreferences, status: Pick<AiServiceSnapshot, 'checks' | 'configured'>): AiServiceChoice | null {
  if (!preferences.enabled) return null
  for (const source of [preferences.primary, preferences.fallback]) {
    if (!source) continue
    if (source === 'configured') {
      if (status.configured.ready) return { source, label: status.configured.label, model: status.configured.model }
    } else if (source === 'local') {
      for (const service of preferences.services) {
        if (!service.enabled) continue
        const check = status.checks.find(row => row.id === service.id)
        if (!check?.available) continue
        const model = service.model || check.models[0]
        if (model && check.models.includes(model)) return { source, label: service.name, model, serviceId: service.id }
      }
    } else if (status.checks.find(row => row.id === source)?.available) {
      return { source, label: aiSourceLabels[source], model: '' }
    }
  }
  return null
}
