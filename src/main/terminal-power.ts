import type { MessageBoxOptions } from 'electron'
import type { TerminalPowerAction } from '../shared/terminal-host-monitor'

export type PowerResult = 'submitted' | 'denied' | 'unsupported' | 'unknown'

export type TerminalPowerTarget = {
  readonly label: string
  readonly address: string
  ready: () => boolean
  send: (action: TerminalPowerAction) => Promise<PowerResult>
}

function resultMessage(result: PowerResult, verb: string, target: string): MessageBoxOptions {
  const submitted = result === 'submitted'
  const messages = {
    submitted: ['已提交' + verb + '请求', 'SSH 连接会断开。请在云服务商控制台确认主机的实际状态。'],
    denied: [verb + '请求被拒绝', '请检查系统限制，以及当前账号是否有免交互执行该操作的 sudo 权限。'],
    unsupported: ['此主机不支持快捷电源操作', '此功能需要远程 Linux 主机运行 systemd 并提供 systemctl。'],
    unknown: ['无法确认' + verb + '结果', '连接中断、超时或没有收到回执。请先在云服务商控制台查看主机状态，避免重复操作。']
  }
  const [message, detail] = messages[result]
  return {
    type: submitted ? 'info' : 'warning', title: '远程主机', message,
    detail: target + '\n\n' + detail, buttons: ['知道了'], defaultId: 0, cancelId: 0
  }
}

// The renderer supplies no command, credentials or destination. Hold one lock across
// both the modal and dispatch so another window cannot submit a conflicting action.
export class TerminalPowerController {
  private readonly busy = new Set<string>()

  constructor(private readonly lookup: (sessionId: string) => TerminalPowerTarget | undefined) {}

  async request(
    sessionId: unknown,
    action: unknown,
    show: (options: MessageBoxOptions) => Promise<number>,
    isCurrent: () => boolean
  ): Promise<void> {
    if (typeof sessionId !== 'string' || !sessionId.trim() || (action !== 'reboot' && action !== 'poweroff')) {
      throw new Error('远程电源操作无效')
    }
    if (!isCurrent()) return
    const target = this.lookup(sessionId)
    if (!target) throw new Error('需要通过「远程连接」登录，并使用支持 SSH 连接复用的客户端')
    if (!target.ready()) throw new Error('SSH 连接尚未就绪或已经断开，请先完成登录')
    if (this.busy.has(sessionId)) throw new Error('该连接正在处理电源操作，请勿重复提交')
    const verb = action === 'reboot' ? '重启' : '关机'
    const description = target.label + '\n' + target.address
    const consequence = action === 'reboot'
      ? '主机重启完成后，需要重新连接 SSH。'
      : '关机后无法通过 SSH 开机。请先确认你可以在云服务商控制台开机。'
    this.busy.add(sessionId)
    try {
      const response = await show({
        type: 'warning', title: '远程主机电源',
        message: action === 'reboot' ? '确认重启这台远程主机？' : '确认将这台远程主机关机？',
        detail: description + '\n\n操作将中断整台主机上的服务、运行中的任务和所有 SSH 连接。' + consequence,
        buttons: ['取消', '确认' + verb], defaultId: 0, cancelId: 0, noLink: true
      })
      if (response !== 1 || !isCurrent()) return
      if (this.lookup(sessionId) !== target || !target.ready()) throw new Error('SSH 会话已变化，操作已取消')
      let result: PowerResult
      try {
        result = await target.send(action)
      } catch {
        // A disconnect can mean the host already began powering off. Never retry.
        result = 'unknown'
      }
      if (isCurrent()) await show(resultMessage(result, verb, description))
    } finally {
      this.busy.delete(sessionId)
    }
  }
}
