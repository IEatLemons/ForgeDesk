import { mobileAccessRoutes as routes, type MobilePage } from '../../src/shared/mobile-access'

export type Credential = { relay: string; token: string; pending?: boolean }

const errors: Record<string, string> = {
  desktop_offline: '电脑端离线，请打开 ForgeDesk 窗口。',
  unauthorized: '这台手机的访问权限已被撤销，请重新配对。',
  pairing_expired: '配对请求已失效，请在电脑上生成新二维码。',
  timeout: '连接超时，请稍后重试。',
  network: '无法连接中转服务器，请检查手机网络。',
  conflict: '这条记录已在另一端修改。请载入最新版本后再保存。',
  incomplete_children: '还有未完成的子任务，请确认是否完成父任务。',
  tasks_not_ready: '请先在电脑上打开「任务」，完成任务工作区初始化。',
  not_found: '这条记录已不存在。',
  invalid_request: '请检查填写的内容。',
  request_reused: '保存请求已变化，请重新提交。',
  busy: '中转服务器忙，请稍后重试。',
  git_history_changed: '分支或提交历史已变化，请刷新后继续浏览。',
  git_branch_missing: '这个分支已不存在，请重新选择分支。'
}

export class DeskError extends Error {
  constructor(readonly code: string, readonly status = 0, message?: string) {
    super(message ?? errors[code] ?? 'ForgeDesk 暂时无法处理请求。')
  }
}

export async function deskRequest<T>(credential: Credential, path: string, options: {
  method?: string; body?: object; signal?: AbortSignal
} = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  const timer = setTimeout(abort, 10_000)
  try {
    const response = await fetch(credential.relay + path, {
      method: options.method ?? 'GET', signal: controller.signal, redirect: 'error',
      headers: {
        ...(path === routes.pair ? {} : { Authorization: 'Bearer ' + credential.token }),
        ...(options.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) {
      throw new DeskError(typeof body?.code === 'string' ? body.code : 'server_error', response.status,
        typeof body?.message === 'string' ? body.message : undefined)
    }
    if (!body || typeof body !== 'object') throw new DeskError('server_error', 502)
    return body as T
  } catch (error) {
    if (error instanceof DeskError) throw error
    throw new DeskError(controller.signal.aborted ? 'timeout' : 'network')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
  }
}

export function deskPath(root: string, id: string) { return root + '/' + encodeURIComponent(id) }

export function deskQuery(path: string, params: Record<string, string | number | undefined>) {
  const query = Object.entries(params).filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(value))).join('&')
  return query ? path + '?' + query : path
}

export async function deskChoices<T>(credential: Credential, path: string, signal: AbortSignal): Promise<T[]> {
  const items: T[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const page: MobilePage<T> = await deskRequest(credential, deskQuery(path, { offset, summary: 1 }), { signal })
    items.push(...page.items)
    offset = page.nextOffset
  }
  return items
}
