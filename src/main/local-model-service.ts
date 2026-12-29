import type { LocalModelService } from '../shared/ai-services.js'

type TextInput = {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  temperature: number
  outputSchema?: Record<string, unknown>
  signal?: AbortSignal
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeLocalBaseUrl(url: string, protocol: LocalModelService['protocol']): string {
  if (protocol !== 'openai' && protocol !== 'ollama') throw new Error('不支持的本地 AI 协议')
  const raw = typeof url === 'string' ? url.trim() : ''
  const invalid = '请输入本机 HTTP 或 HTTPS 地址，仅支持 127.0.0.1、localhost 和 [::1]，不含凭据、参数或片段'
  if (!/^https?:\/\//i.test(raw) || /[?#\\\s]/.test(raw) || raw.length > 2048) throw new Error(invalid)
  let parsed: URL
  try { parsed = new URL(raw) } catch { throw new Error(invalid) }
  if (parsed.username || parsed.password || parsed.port === '0') throw new Error(invalid)
  // Pin localhost to an IP rather than resolving hostnames during each request.
  if (parsed.hostname === 'localhost') parsed.hostname = '127.0.0.1'
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== '[::1]') throw new Error(invalid)
  const path = parsed.pathname.replace(/\/+$/, '')
  const base = protocol === 'ollama' ? path.replace(/\/api$/, '') : path || '/v1'
  return parsed.origin + base
}

async function readJson(response: Response, limit: number): Promise<unknown> {
  if (!response.ok || Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => undefined)
    if (response.status === 401 || response.status === 403) throw new Error('服务需要认证，请使用无需密钥的本机接口')
    if (!response.ok) throw new Error(`本地 AI 服务返回 HTTP ${response.status}`)
    throw new Error('本地 AI 响应过大')
  }
  if (!response.body) throw new Error('本地 AI 未返回内容')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0, text = ''
  // Bound decoded bytes even if Content-Length is missing or reflects compressed data.
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        void reader.cancel().catch(() => undefined)
        throw new Error('本地 AI 响应过大')
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(text + decoder.decode()) }
  catch { throw new Error('本地 AI 响应不是有效的 JSON，请核对地址和协议') }
}

async function request(service: LocalModelService, fetchImpl: typeof fetch, body?: object, caller?: AbortSignal): Promise<unknown> {
  caller?.throwIfAborted()
  const base = normalizeLocalBaseUrl(service.baseUrl, service.protocol)
  const endpoint = service.protocol === 'ollama'
    ? (body ? '/api/chat' : '/api/tags')
    : (body ? '/chat/completions' : '/models')
  const timeout = AbortSignal.timeout(body ? 120_000 : 1_300)
  const signal = caller ? AbortSignal.any([caller, timeout]) : timeout
  let response: Response
  try {
    response = await fetchImpl(base + endpoint, {
      redirect: 'error', credentials: 'omit', signal,
      ...(body
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : { method: 'GET' })
    })
  } catch {
    caller?.throwIfAborted()
    throw new Error(signal.aborted ? '本地 AI 请求超时' : '无法连接本地 AI，请检查服务和地址')
  }
  try { return await readJson(response, body ? 4 * 1024 * 1024 : 512 * 1024) }
  catch (error) {
    caller?.throwIfAborted()
    if (signal.aborted) throw new Error('本地 AI 请求超时')
    throw error
  }
}

function modelId(id: unknown): string {
  return typeof id === 'string' && id.length <= 512 && !/[\u0000-\u001f\u007f]/.test(id) ? id.trim() : ''
}

function nonChatModel(id: string) {
  // Exclude explicit cloud aliases and known embedding-only models from automatic selection.
  return /(?:-|:)cloud$/i.test(id) || /(?:^|\/)(?:text-embedding-|nomic-embed-text|mxbai-embed-large|all-minilm|embeddinggemma)/i.test(id)
}

export async function inspectLocalModel(service: LocalModelService, fetchImpl: typeof fetch = fetch): Promise<{ models: string[]; message: string }> {
  const result = await request(service, fetchImpl)
  const ollama = service.protocol === 'ollama'
  const entries = isObject(result) && (ollama ? result.models : result.data)
  if (!Array.isArray(entries)) throw new Error('未识别到模型列表，请核对地址和协议')
  const ids = new Set<string>()
  let valid = false
  for (const entry of entries) {
    if (!isObject(entry)) continue
    const id = ollama ? modelId(entry.name) || modelId(entry.model) : modelId(entry.id)
    if (!id) continue
    valid = true
    if (!entry.remote_host && !entry.remote_model && !nonChatModel(id)) ids.add(id)
  }
  if (entries.length && !valid) throw new Error('模型列表格式异常，请核对服务协议')
  const models = [...ids]
  const message = models.length ? `检测到 ${models.length} 个候选模型`
    : entries.length ? '服务在线，未找到可用的本地对话模型' : '服务在线，暂无模型'
  return { models, message }
}

export async function requestLocalModelText(service: LocalModelService, input: TextInput, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!service.enabled) throw new Error('本地 AI 服务未启用')
  const model = modelId(service.model)
  if (!model || nonChatModel(model)) throw new Error('请先选择本地对话模型')
  const { temperature, outputSchema } = input
  const messages = input.messages.map(({ role, content }) => ({ role, content }))
  const ollama = service.protocol === 'ollama'
  const base = { model, messages, stream: false }
  const body = ollama
    ? { ...base, options: { temperature }, ...(outputSchema && { format: outputSchema }) }
    : { ...base, temperature, ...(outputSchema && {
        response_format: { type: 'json_schema', json_schema: { name: 'forgedesk_output', schema: outputSchema } }
      }) }
  const result = await request(service, fetchImpl, body, input.signal)
  input.signal?.throwIfAborted()
  const item = isObject(result) && (ollama ? result : Array.isArray(result.choices) && result.choices[0])
  const content = isObject(item) && isObject(item.message) && item.message.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('本地 AI 没有返回有效文本')
  if (outputSchema) {
    try { JSON.parse(content) } catch { throw new Error('本地 AI 未按要求返回 JSON') }
  }
  return content.trim()
}
