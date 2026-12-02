import { createServer } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'

const desktopPath = '/v1/desktop'
const tokenPattern = /^[a-f0-9]{64}$/
const maxRequestBytes = 32 * 1024
const maxResponseBytes = 2 * 1024 * 1024

function send(response, status, body) {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  response.end(JSON.stringify(body))
}

async function readBody(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxRequestBytes) {
      request.resume()
      return null
    }
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function allowedRoute(method, path) {
  if (method === 'GET') {
    return ['/v1/pairing', '/v1/status', '/v1/people', '/v1/projects', '/v1/tasks'].includes(path)
      || /^\/v1\/(projects|tasks)\/[^/]+$/.test(path)
  }
  if (method === 'POST') return path === '/v1/pair' || path === '/v1/tasks'
  return method === 'PATCH' && /^\/v1\/(projects|tasks)\/[^/]+$/.test(path)
}

export function createMobileRelay({ secret, heartbeatMs = 15_000, requestTimeoutMs = 8_000 }) {
  if (!tokenPattern.test(secret ?? '')) throw new Error('FORGEDESK_RELAY_DESKTOP_SECRET must be 32 bytes in lowercase hex')
  const secretBytes = Buffer.from(secret, 'hex')
  const pending = new Map()
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxResponseBytes, perMessageDeflate: false })
  let desktop = null

  function clearPending(status, code) {
    for (const [id, operation] of pending) {
      pending.delete(id)
      operation.finish(status, { code })
    }
  }

  async function handleHttp(request, response) {
    const url = new URL(request.url, 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/healthz') return send(response, 200, { ok: true })
    if (!allowedRoute(request.method, url.pathname)) return send(response, 404, { code: 'not_found' })
    const authorization = request.headers.authorization
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
    const pairing = request.method === 'POST' && url.pathname === '/v1/pair'
    if (!pairing && !tokenPattern.test(token)) return send(response, 401, { code: 'unauthorized' })
    if (!desktop || desktop.readyState !== WebSocket.OPEN) return send(response, 503, { code: 'desktop_offline' })
    if (pending.size >= 64) return send(response, 429, { code: 'busy' })

    const active = desktop
    let body
    if (request.method !== 'GET') {
      if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
        request.resume()
        return send(response, 415, { code: 'invalid_request' })
      }
      body = await readBody(request)
      if (!body) return send(response, 400, { code: 'invalid_request' })
    }
    if (response.destroyed) return
    if (active !== desktop || active.readyState !== WebSocket.OPEN) return send(response, 503, { code: 'desktop_offline' })
    if (pending.size >= 64 || active.bufferedAmount > maxRequestBytes * 8) return send(response, 429, { code: 'busy' })

    const id = randomUUID()
    const timer = setTimeout(() => finish(504, { code: 'timeout' }), requestTimeoutMs)
    function cleanup() {
      clearTimeout(timer)
      pending.delete(id)
    }
    function finish(status, payload) {
      cleanup()
      send(response, status, payload)
    }
    response.once('close', cleanup)
    pending.set(id, { finish })
    active.send(JSON.stringify({ id, method: request.method, path: url.pathname + url.search, token, body }), error => {
      if (error && pending.has(id)) finish(503, { code: 'desktop_offline' })
    })
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000, maxHeaderSize: 8_192 }, (request, response) => {
    request.setTimeout(10_000, () => request.destroy())
    void handleHttp(request, response).catch(() => send(response, 400, { code: 'invalid_request' }))
  })
  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (request.url !== desktopPath || !token || !timingSafeEqual(secretBytes, Buffer.from(token, 'hex'))) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, connection => {
      const previous = desktop
      desktop = connection
      if (previous) {
        clearPending(503, 'desktop_offline')
        previous.terminate()
      }

      let alive = true
      connection.on('error', () => connection.terminate())
      connection.on('pong', () => { alive = true })
      const heartbeat = setInterval(() => {
        if (!alive) return connection.terminate()
        alive = false
        connection.ping()
      }, heartbeatMs)
      heartbeat.unref()
      connection.on('message', (data, binary) => {
        if (binary || desktop !== connection) return
        let message
        try { message = JSON.parse(data.toString()) } catch { return }
        const operation = pending.get(message?.id)
        if (operation && Number.isInteger(message.status) && message.status >= 200 && message.status <= 599
          && message.body !== null && typeof message.body === 'object') {
          operation.finish(message.status, message.body)
        }
      })
      connection.once('close', () => {
        clearInterval(heartbeat)
        if (desktop !== connection) return
        desktop = null
        clearPending(503, 'desktop_offline')
      })
    })
  })

  return {
    server,
    close() {
      desktop?.terminate()
      sockets.close()
      clearPending(503, 'desktop_offline')
      return new Promise(resolve => server.close(resolve))
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port')
  const relay = createMobileRelay({ secret: process.env.FORGEDESK_RELAY_DESKTOP_SECRET })
  relay.server.listen(port, () => console.log('ForgeDesk relay listening on port ' + port))
  process.once('SIGTERM', () => void relay.close())
  process.once('SIGINT', () => void relay.close())
}
