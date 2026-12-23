import { execFile, type ExecFileOptionsWithStringEncoding } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TerminalHostSample, TerminalPowerAction } from '../shared/terminal-host-monitor.js'
import type { PowerResult, TerminalPowerTarget } from './terminal-power.js'
import type { TerminalRemoteHostRecord } from './terminal-remote-shortcuts.js'

type Security = TerminalHostSample['security']
type Counters = { total: number | null; idle: number | null; rx: number | null; tx: number | null; uptime: number | null }
type ProbeRunner = (
  file: string,
  args: string[],
  options: ExecFileOptionsWithStringEncoding,
  done: (error: Error | null, stdout: string) => void
) => void

export type TerminalHostSession = {
  power?: TerminalPowerTarget
  command: { file: string; args: string[] }
  sample: () => Promise<TerminalHostSample>
  dispose: () => void
}

function savedSshUri({ host, username }: TerminalRemoteHostRecord): URL | undefined {
  if (username || !host.startsWith('ssh://')) return undefined

  const uri = URL.parse(host)
  if (!uri || /\s|\p{Cc}/u.test(host) || uri.password || uri.search || uri.hash || (uri.pathname && uri.pathname !== '/')) {
    throw new Error('请输入有效的 SSH 主机地址或别名')
  }
  return uri
}

function connectionArgs({ host, username, port, identityFile }: TerminalRemoteHostRecord, uri?: URL): string[] {
  // Keep user input out of option parsing and shell expansions in SSH config (e.g. ProxyCommand %h).
  const separator = username || uri ? -1 : host.lastIndexOf('@')
  const user = uri ? decodeURIComponent(uri.username) : separator < 0 ? username : host.slice(0, separator)
  const address = uri ? decodeURIComponent(uri.hostname.replace(/^\[(.*)\]$/, '$1')) : host.slice(separator + 1)
  const effectivePort = port === 22 && uri?.port ? Number(uri.port) : port
  if (!/^(?!-)[\p{L}\p{N}_.:%-]+$/u.test(address) || host.startsWith('@')) throw new Error('请输入有效的 SSH 主机地址或别名')
  if (user && !/^(?!-)[\p{L}\p{N}_.@+-]+$/u.test(user)) throw new Error('请输入有效的 SSH 用户名')
  if (/^\s*-|\p{Cc}/u.test(identityFile)) throw new Error('请输入有效的 SSH 私钥路径')
  if (!Number.isInteger(effectivePort) || effectivePort < 1 || effectivePort > 65535) throw new Error('端口必须在 1 到 65535 之间')

  const args: string[] = []
  if (identityFile) args.push('-i', identityFile.startsWith('~/') ? join(homedir(), identityFile.slice(2)) : identityFile)
  if (uri?.port || effectivePort !== 22) args.push('-p', String(effectivePort))
  if (user) args.push('-l', user)
  return [...args, '--', address]
}

// Monitoring runs only these fixed, read-only commands. Each line contains an allowlisted metric, never raw config or logs.
const resources = String.raw`
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
exec 2>/dev/null
if [ "$(uname -s)" != Linux ] || [ ! -r /proc/stat ]; then echo FD_UNSUPPORTED; exit 0; fi
echo FD_HOST_V1
awk '/^cpu / {printf "cpu %.0f %.0f\n",$2+$3+$4+$5+$6+$7+$8+$9,$5+$6; exit}' /proc/stat
awk '/^cpu[0-9]+ / {n++} END {if(n) print "cores",n}' /proc/stat
awk '/^MemTotal:/ {print "total",$2} /^MemAvailable:/ {print "available",$2}' /proc/meminfo
df -Pk / | awk 'NR==2 {print "disk",$(NF-4),$(NF-3)}'
awk 'NR==1 {print "load",$1}' /proc/loadavg
awk 'NR==1 {print "uptime",$1}' /proc/uptime
awk 'NR>2 && !/^[[:space:]]*lo:/ {sub(/^[^:]+:/,""); if (NF>=16) {rx+=$1; tx+=$9; seen=1}}
  END {if(seen) printf "net %.0f %.0f\n",rx,tx}' /proc/net/dev
`

// Keep the slower checks off the regular sampling path. Never elevate privileges, query a
// Docker socket (which could activate a service), or report a partial journal scan as zero.
const checks = String.raw`
sshd_path=$(command -v sshd)
if [ -x "$sshd_path" ]; then
  ("$sshd_path" -G || "$sshd_path" -T) | awk '$1=="permitrootlogin" || $1=="passwordauthentication" {print $1,$2}'
fi
PYTHONDONTWRITEBYTECODE=1 ufw status | awk '/^Status: active$/ {print "ufw yes"} /^Status: inactive$/ {print "ufw no"}'
if [ -e /run/reboot-required ]; then echo "reboot yes"
elif [ -r /etc/debian_version ] && [ -x /run ]; then echo "reboot no"; fi
for service in docker fail2ban; do
  systemctl show --no-pager -p LoadState -p ActiveState "$service.service" | awk -v name="$service" '
    /^LoadState=loaded$/ {loaded=1} /^ActiveState=active$/ {active="yes"}
    /^ActiveState=(inactive|failed)$/ {active="no"} END {if(loaded && active) print name,active}'
done
(timeout 2 journalctl --system --no-pager -q -o cat -t sshd -t sshd-session --since "24 hours ago" -n 10001 &&
  echo FD_JOURNAL_END) | awk '/^Failed / {n++}
  END {if ($0=="FD_JOURNAL_END" && NR>1 && NR<=10001) print "failed",n+0}'
`

function multiplexArgs(socket: string, script: string): string[] {
  return [
    '-F', '/dev/null', '-S', socket, '-T', '-n', '-a', '-x',
    '-o', 'ControlMaster=no', '-o', 'BatchMode=yes', '-o', 'ClearAllForwardings=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'PermitLocalCommand=no',
    // OpenSSH normally falls back to a new connection if the master disappears.
    // Disable the transport itself and never pass it a real destination or identity.
    '-o', 'ProxyCommand=/bin/false', '--', 'forgedesk.invalid',
    `sh -c '${script.replaceAll("'", "'\\''")}'`
  ]
}

function probeArgs(socket: string, securityDue: boolean): string[] {
  return multiplexArgs(socket, resources + (securityDue ? checks : '') + 'echo FD_END')
}

function powerScript(action: TerminalPowerAction): string {
  if (action !== 'reboot' && action !== 'poweroff') throw new Error('不支持此电源操作')
  // Only literal verbs enter this fixed script. Never read from the user's terminal.
  return `
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
exec 2>/dev/null
if [ "$(uname -s)" != Linux ] || [ ! -d /run/systemd/system ]; then echo FD_POWER_UNSUPPORTED; exit 0; fi
ctl=/usr/bin/systemctl
if [ ! -x "$ctl" ]; then ctl=/bin/systemctl; fi
if [ ! -x "$ctl" ]; then echo FD_POWER_UNSUPPORTED; exit 0; fi
set -- "$ctl" --no-ask-password --no-block ${action}
if [ "$(id -u)" != 0 ]; then set -- sudo -n -- "$@"; fi
if "$@" >/dev/null; then echo FD_POWER_SUBMITTED; else echo FD_POWER_DENIED; fi
`
}

// Snapshot the saved SSH endpoint at login. Later edits to a shortcut or tab title
// cannot redirect the action or change the address in the native confirmation.
function powerTarget(
  host: TerminalRemoteHostRecord, socket: string, signal: AbortSignal, run: ProbeRunner
): TerminalPowerTarget {
  const label = host.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 80) || '远程主机'
  const destination = host.username ? host.username + '@' + host.host : host.host
  const address = host.port === 22 ? destination : destination + '  ·  SSH ' + host.port
  const ready = () => !signal.aborted && existsSync(socket)
  return {
    label, address, ready,
    async send(action) {
      if (!ready()) throw new Error('SSH 连接已经断开')
      const args = multiplexArgs(socket, powerScript(action))
      return new Promise<PowerResult>(resolve => {
        run('ssh', args, {
          encoding: 'utf8', timeout: 10_000, maxBuffer: 4096, killSignal: 'SIGKILL', signal, shell: false
        }, (error, stdout) => {
          if (error) return resolve('unknown')
          switch (stdout.trim().split(/\r?\n/).at(-1)) {
            case 'FD_POWER_SUBMITTED': return resolve('submitted')
            case 'FD_POWER_DENIED': return resolve('denied')
            case 'FD_POWER_UNSUPPORTED': return resolve('unsupported')
            default: return resolve('unknown')
          }
        })
      })
    }
  }
}

function emptySample(status: TerminalHostSample['status'], sampledAt: number): TerminalHostSample {
  return {
    status, sampledAt,
    cpuCount: null, cpuPercent: null, memoryUsedBytes: null, memoryTotalBytes: null,
    diskUsedBytes: null, diskTotalBytes: null, load1: null, uptimeSeconds: null,
    rxBytesPerSecond: null, txBytesPerSecond: null,
    security: {
      rootLogin: null, passwordAuthentication: null, ufwActive: null,
      rebootRequired: null, failedSshLogins24h: null, dockerRunning: null, fail2banRunning: null
    }
  }
}

function parseProbe(output: string, now: number, previous?: Counters, security?: Security): {
  sample: TerminalHostSample
  counters?: Counters
} {
  const lines = output.trim().split(/\r?\n/)
  if (lines.at(-1) === 'FD_UNSUPPORTED') return { sample: emptySample('unsupported', now) }
  const start = lines.lastIndexOf('FD_HOST_V1')
  if (start < 0 || lines.at(-1) !== 'FD_END') return { sample: emptySample('unavailable', now) }
  const fields = new Map(lines.slice(start + 1, -1).map(line => {
    const [name, ...values] = line.split(/\s+/)
    return [name, values]
  }))
  function number(key: string, index = 0): number | null {
    const raw = fields.get(key)?.[index]
    if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return null
    const value = Number(raw)
    return value <= Number.MAX_SAFE_INTEGER ? value : null
  }
  function flag(key: string): boolean | null {
    const value = fields.get(key)?.[0]
    return value === 'yes' ? true : value === 'no' ? false : null
  }

  const sample = emptySample('ok', now)
  const total = number('cpu'), idle = number('cpu', 1)
  const rx = number('net'), tx = number('net', 1), uptime = number('uptime')
  if (total === null && uptime === null) return { sample: emptySample('unavailable', now) }
  const cores = number('cores')
  if (cores && Number.isInteger(cores)) sample.cpuCount = cores
  sample.uptimeSeconds = uptime
  sample.load1 = number('load')
  const memory = number('total'), available = number('available')
  if (memory) {
    sample.memoryTotalBytes = memory * 1024
    if (available !== null && available <= memory) sample.memoryUsedBytes = (memory - available) * 1024
  }
  const disk = number('disk'), used = number('disk', 1)
  if (disk) {
    sample.diskTotalBytes = disk * 1024
    if (used !== null && used <= disk) sample.diskUsedBytes = used * 1024
  }

  // Use the host clock so SSH latency and local clock changes do not skew the rates.
  if (previous && uptime !== null && previous.uptime !== null && uptime > previous.uptime) {
    const seconds = uptime - previous.uptime
    if (rx !== null && previous.rx !== null && rx >= previous.rx) sample.rxBytesPerSecond = (rx - previous.rx) / seconds
    if (tx !== null && previous.tx !== null && tx >= previous.tx) sample.txBytesPerSecond = (tx - previous.tx) / seconds
    if (total !== null && idle !== null && previous.total !== null && previous.idle !== null) {
      const ticks = total - previous.total
      const idleTicks = idle - previous.idle
      if (ticks > 0 && idleTicks >= 0 && idleTicks <= ticks) sample.cpuPercent = 100 * (ticks - idleTicks) / ticks
    }
  }

  if (security) {
    sample.security = security
  } else {
    const root = fields.get('permitrootlogin')?.[0]
    if (root === 'yes' || root === 'no' || root === 'prohibit-password' || root === 'forced-commands-only') sample.security.rootLogin = root
    if (root === 'without-password') sample.security.rootLogin = 'prohibit-password'
    sample.security.passwordAuthentication = flag('passwordauthentication')
    sample.security.ufwActive = flag('ufw')
    sample.security.rebootRequired = flag('reboot')
    sample.security.dockerRunning = flag('docker')
    sample.security.fail2banRunning = flag('fail2ban')
    const failed = number('failed')
    if (failed !== null && Number.isInteger(failed) && failed <= 10000) sample.security.failedSshLogins24h = failed
  }
  return { sample, counters: { total, idle, rx, tx, uptime } }
}

export class TerminalHostMonitor {
  constructor(
    private readonly run: ProbeRunner = execFile,
    private readonly now = Date.now,
    private readonly platform = process.platform
  ) {}

  prepare(host: TerminalRemoteHostRecord): TerminalHostSession {
    const uri = savedSshUri(host)
    const args = connectionArgs(host, uri)
    const command = { file: 'ssh', args }
    if (uri) {
      // Keep existing URI shortcuts usable without starting a monitoring socket.
      return { command, sample: async () => emptySample('unsupported', this.now()), dispose: () => {} }
    }
    let directory: string
    try {
      // POSIX mkdtemp creates a private 0700 directory. Keep sun_path short even on macOS.
      directory = this.platform === 'win32' ? '' : mkdtempSync('/tmp/forgedesk-ssh-')
    } catch {
      // Monitoring is optional. Failure to allocate a private socket must not block login.
      directory = ''
    }
    if (!directory) {
      const status = this.platform === 'win32' ? 'unsupported' : 'unavailable'
      return { command, sample: async () => emptySample(status, this.now()), dispose: () => {} }
    }
    const socket = join(directory, 'master')
    args.unshift('-o', 'ControlMaster=yes', '-o', 'ControlPersist=no', '-S', socket)

    const controller = new AbortController()
    let last: TerminalHostSample | undefined
    let counters: Counters | undefined
    let security: Security | undefined
    let securityExpires = 0
    let pending: Promise<TerminalHostSample> | undefined
    const collect = async (): Promise<TerminalHostSample> => {
      const cached = this.now() < securityExpires ? security : undefined
      try {
        const output = await new Promise<string>((resolve, reject) => {
          this.run('ssh', probeArgs(socket, !cached), {
            encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024, killSignal: 'SIGKILL',
            signal: controller.signal, shell: false
          }, (error, stdout) => error ? reject(error) : resolve(stdout))
        })
        if (controller.signal.aborted) return emptySample('unavailable', this.now())
        const result = parseProbe(output, this.now(), counters, cached)
        counters = result.counters
        if (!cached && result.sample.status === 'ok') {
          security = result.sample.security
          securityExpires = result.sample.sampledAt + 60_000
        }
        return result.sample
      } catch {
        // Never send the probe, SSH diagnostics or arbitrary host output to the renderer.
        counters = undefined
        return emptySample('unavailable', this.now())
      }
    }
    return {
      command,
      power: powerTarget(host, socket, controller.signal, this.run),
      sample: () => {
        const now = this.now()
        if (controller.signal.aborted) return Promise.resolve(emptySample('unavailable', now))
        if (pending) return pending
        if (!existsSync(socket)) return Promise.resolve(emptySample('waiting', now))
        if (last && now >= last.sampledAt && now - last.sampledAt < 2000) return Promise.resolve(last)
        pending = collect().then(sample => {
          last = sample
          pending = undefined
          return sample
        })
        return pending
      },
      dispose: () => {
        if (controller.signal.aborted) return
        controller.abort()
        try { rmSync(directory, { force: true, recursive: true }) } catch { /* The PTY owns the SSH process. */ }
      }
    }
  }
}
