import { randomBytes, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import QRCode from 'qrcode'
import WebSocket from 'ws'
import {
  mobileAccessRoutes as routes, mobileRelayOrigin,
  type MobileAccessState, type MobileDevice, type MobileStatus
} from '../shared/mobile-access.js'
import {
  MobileAccessError, mobileDigest, mobileError, mobileInput, mobileString, mobileTokenPattern
} from './mobile-access-data.js'

type Settings = { enabled: boolean; relayUrl: string; encryptedSecret: string }
type Request = { id: string; method: string; path: string; token: string; body?: unknown }
type Invitation = { code: string; qr: string; expiresAt: number }
type Pending = { id: string; name: string; hash: string; expiresAt: number }
type Dependencies = {
  database: () => Database.Database
  status: () => MobileStatus
  readData: (method: string, url: URL, input: unknown, deviceId: string) => object | Promise<object>
  secretCodec: { isEncryptionAvailable: () => boolean; encryptString: (value: string) => Buffer; decryptString: (value: Buffer) => string | Promise<string> }
  now?: () => number
  connect?: (url: string, secret: string) => WebSocket
}

export class MobileAccessService {
  private available = false
  private initialized = false
  private socket: WebSocket | null = null
  private opening: object | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private retryDelay = 1000
  private invitation: Invitation | null = null
  private pending: Pending | null = null

  constructor(private readonly deps: Dependencies) {}

  private db() {
    const db = this.deps.database()
    if (!this.initialized) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS mobile_access_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          enabled INTEGER NOT NULL,
          relay_url TEXT NOT NULL,
          encrypted_secret TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS mobile_access_devices (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          paired_at TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS mobile_project_commands (
          id TEXT PRIMARY KEY,
          hash TEXT NOT NULL
        );
      `)
      this.initialized = true
    }
    return db
  }

  private settings(): Settings {
    const row = this.db().prepare('SELECT enabled, relay_url, encrypted_secret FROM mobile_access_settings WHERE id = 1')
      .get() as { enabled: number; relay_url: string; encrypted_secret: string } | undefined
    return { enabled: Boolean(row?.enabled), relayUrl: row?.relay_url ?? '', encryptedSecret: row?.encrypted_secret ?? '' }
  }

  private now() { return this.deps.now?.() ?? Date.now() }

  private expirePairing() {
    const now = this.now()
    if (this.invitation && this.invitation.expiresAt <= now) this.invitation = null
    if (this.pending && this.pending.expiresAt <= now) this.pending = null
  }

  state(): MobileAccessState {
    this.expirePairing()
    const { enabled, relayUrl, encryptedSecret } = this.settings()
    const devices = this.db().prepare('SELECT id, name, paired_at AS pairedAt FROM mobile_access_devices ORDER BY paired_at DESC').all() as MobileDevice[]
    const connection = !enabled ? 'disabled' : !this.available ? 'waiting'
      : this.socket?.readyState === WebSocket.OPEN ? 'online'
      : this.socket?.readyState === WebSocket.CONNECTING ? 'connecting' : 'disconnected'
    return {
      enabled, relayUrl, hasSecret: Boolean(encryptedSecret), connection, devices,
      invitation: this.invitation && { qr: this.invitation.qr, expiresAt: new Date(this.invitation.expiresAt).toISOString() },
      pending: this.pending && { id: this.pending.id, name: this.pending.name }
    }
  }

  save(input: { enabled: boolean; relayUrl: string; secret?: string }): MobileAccessState {
    if (typeof input?.enabled !== 'boolean' || typeof input.relayUrl !== 'string'
      || (input.secret !== undefined && typeof input.secret !== 'string')) throw new Error('手机访问设置无效')
    const previous = this.settings()
    const relayUrl = input.relayUrl.trim() ? mobileRelayOrigin(input.relayUrl) : ''
    const originChanged = previous.relayUrl !== relayUrl
    let encryptedSecret = originChanged ? '' : previous.encryptedSecret
    if (input.secret?.trim()) {
      const secret = input.secret.trim()
      if (!mobileTokenPattern.test(secret)) throw new Error('连接密钥应为 64 位小写十六进制字符')
      if (!this.deps.secretCodec.isEncryptionAvailable()) throw new Error('系统安全存储不可用')
      encryptedSecret = this.deps.secretCodec.encryptString(secret).toString('base64')
    }
    if (input.enabled && (!relayUrl || !encryptedSecret)) throw new Error('启用前请填写中转地址和连接密钥')

    const db = this.db()
    db.transaction(() => {
      db.prepare('INSERT OR REPLACE INTO mobile_access_settings VALUES (1, ?, ?, ?)').run(Number(input.enabled), relayUrl, encryptedSecret)
      if (originChanged) db.prepare('DELETE FROM mobile_access_devices').run()
    })()
    this.disconnect()
    void this.open()
    return this.state()
  }

  async invite(): Promise<MobileAccessState> {
    if (this.pending) this.expirePairing()
    if (this.pending) throw new Error('请先处理当前配对请求')
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('请先连接中转服务器')
    const code = randomBytes(24).toString('hex')
    const qr = await QRCode.toDataURL(JSON.stringify({ v: 1, relay: this.settings().relayUrl, code }), { margin: 2, width: 280 })
    if (this.socket !== socket || socket.readyState !== WebSocket.OPEN || this.pending) throw new Error('连接或配对状态已变化，请重试')
    this.invitation = { code, qr, expiresAt: this.now() + 300_000 }
    return this.state()
  }

  resolvePairing(input: { id: string; accept: boolean }): MobileAccessState {
    this.expirePairing()
    if (!this.pending || this.pending.id !== input.id || typeof input.accept !== 'boolean') throw new Error('配对请求已失效')
    if (input.accept) {
      const { id, name, hash } = this.pending
      this.db().prepare('INSERT INTO mobile_access_devices (id, name, paired_at, token_hash) VALUES (?, ?, ?, ?)')
        .run(id, name, new Date(this.now()).toISOString(), hash)
    }
    this.pending = null
    return this.state()
  }

  revoke(id: string): MobileAccessState {
    this.db().prepare('DELETE FROM mobile_access_devices WHERE id = ?').run(id)
    return this.state()
  }

  setAvailable(available: boolean) {
    if (this.available === available) return
    this.available = available
    if (available) void this.open()
    else this.disconnect()
  }

  private disconnect() {
    if (this.retry) clearTimeout(this.retry)
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.retry = this.heartbeat = null
    this.retryDelay = 1000
    this.invitation = this.pending = null
    this.opening = null
    const socket = this.socket
    this.socket = null
    socket?.terminate()
  }

  private async open() {
    if (!this.available || this.socket || this.opening) return
    const settings = this.settings()
    if (!settings.enabled) return
    const opening = {}
    this.opening = opening
    let secret: string
    try {
      secret = await this.deps.secretCodec.decryptString(Buffer.from(settings.encryptedSecret, 'base64'))
    } catch {
      if (this.opening === opening) this.opening = null
      return
    }
    if (this.opening !== opening) return
    this.opening = null
    const url = new URL(routes.desktop, settings.relayUrl)
    url.protocol = 'wss:'
    const socket = this.deps.connect?.(url.href, secret) ?? new WebSocket(url.href, {
      headers: { Authorization: 'Bearer ' + secret },
      handshakeTimeout: 8000, maxPayload: 64 * 1024, perMessageDeflate: false
    })
    this.socket = socket
    socket.on('error', () => socket.terminate())
    let alive = true
    socket.on('open', () => {
      if (socket !== this.socket) return
      this.retryDelay = 1000
      this.heartbeat = setInterval(() => {
        if (!alive) return socket.terminate()
        alive = false
        socket.ping()
      }, 15_000)
      this.heartbeat.unref()
    })
    socket.on('pong', () => { alive = true })
    socket.on('message', (bytes, binary) => {
      if (binary || socket !== this.socket || socket.readyState !== WebSocket.OPEN) return
      let request: Request
      try { request = JSON.parse(bytes.toString()) } catch { return }
      if (!request || typeof request.id !== 'string' || typeof request.method !== 'string' || typeof request.path !== 'string') return
      void this.handle(request).then(result => {
        if (socket !== this.socket || socket.readyState !== WebSocket.OPEN) return
        socket.send(JSON.stringify({ id: request.id, ...result }), error => { if (error) socket.terminate() })
      }).catch(() => socket.terminate())
    })
    socket.once('close', () => {
      if (socket !== this.socket) return
      if (this.heartbeat) clearInterval(this.heartbeat)
      this.heartbeat = null
      this.socket = null
      if (!this.available) return
      this.retry = setTimeout(() => {
        this.retry = null
        void this.open()
      }, this.retryDelay)
      this.retry.unref()
      this.retryDelay = Math.min(this.retryDelay * 2, 15_000)
    })
  }

  private findDevice(token: string): { id: string } | undefined {
    if (typeof token !== 'string' || !mobileTokenPattern.test(token)) return undefined
    return this.db().prepare('SELECT id FROM mobile_access_devices WHERE token_hash = ?').get(mobileDigest(token)) as { id: string } | undefined
  }

  private beginPairing(input: unknown) {
    const body = mobileInput(input, ['code', 'name', 'tokenHash'])
    const name = mobileString(body.name, 80, true).trim()
    const hash = mobileString(body.tokenHash, 64, true)
    if (!mobileTokenPattern.test(hash)) throw mobileError('invalid_request')
    const invite = this.invitation
    if (!invite || invite.code !== body.code || this.pending) throw mobileError('pairing_expired', 403)
    if (this.db().prepare('SELECT 1 FROM mobile_access_devices WHERE token_hash = ?').get(hash)) throw mobileError('invalid_request')
    this.invitation = null
    this.pending = { id: randomUUID(), name, hash, expiresAt: invite.expiresAt }
    return { state: 'pending' }
  }

  async handle(request: Request): Promise<{ status: number; body: object }> {
    try {
      if (!this.available || !this.settings().enabled) throw mobileError('desktop_offline', 503)
      this.expirePairing()
      const url = new URL(request.path, 'https://desktop.invalid')
      const { method, token } = request
      if (method === 'POST' && url.pathname === routes.pair) return { status: 202, body: this.beginPairing(request.body) }

      const device = this.findDevice(token)
      if (method === 'GET' && url.pathname === routes.pairing) {
        if (device) return { status: 200, body: { state: 'paired' } }
        if (this.pending && typeof token === 'string' && mobileTokenPattern.test(token) && mobileDigest(token) === this.pending.hash) {
          return { status: 200, body: { state: 'pending' } }
        }
        throw mobileError('pairing_expired', 403)
      }
      if (!device) throw mobileError('unauthorized', 401)
      const result = method === 'GET' && url.pathname === routes.status ? this.deps.status()
        : this.deps.readData(method, url, request.body, device.id)
      if (!(result instanceof Promise)) return { status: 200, body: result }
      const body = await result
      if (!this.available || !this.settings().enabled) throw mobileError('desktop_offline', 503)
      if (!this.findDevice(token)) throw mobileError('unauthorized', 401)
      return { status: 200, body }
    } catch (error) {
      if (error instanceof MobileAccessError) {
        return { status: error.status, body: { code: error.code, ...(error.message !== error.code ? { message: error.message } : {}) } }
      }
      if (error instanceof URIError) return { status: 400, body: { code: 'invalid_request' } }
      return { status: 500, body: { code: 'desktop_error' } }
    }
  }
}
