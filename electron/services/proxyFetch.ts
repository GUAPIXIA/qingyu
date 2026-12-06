/**
 * 主进程代理感知 fetch 封装（供对话 API 适配器使用）。
 *
 * 特性：
 * - 未配置代理或目标为本地环回地址（localhost / 127.0.0.0/8 / ::1 / 0.0.0.0）时直接透传原生 fetch；
 * - 支持 HTTP / HTTPS / SOCKS5（含 socks5h:// / socks://）代理及用户名密码认证；
 * - 支持 HTTPS over HTTP CONNECT 与 SOCKS5 隧道（TLS SNI + 证书校验）；
 * - 返回标准 Web Response（流式 ReadableStream 无额外缓冲延迟，适配 SSE / NDJSON）；
 * - 支持 gzip / deflate / br 响应解压、3xx 重定向与全阶段 AbortSignal 中止清理。
 */
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { join } from 'node:path'
import tls from 'node:tls'
import zlib from 'node:zlib'
import type { Readable } from 'node:stream'
import type { Settings } from '../../shared/types'
import { resolveProfileProxyUrl } from '../../shared/chatConnection'
import { isLoopbackTarget, parseProxyUrl, type ParsedProxyUrl } from '../../shared/proxy'
import { DIRS, readJson } from './storage'
import { createLogger } from './logger'

const log = createLogger('proxyFetch')

const MAX_REDIRECTS = 5
const PROXY_HANDSHAKE_TIMEOUT_MS = 30_000
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const CROSS_ORIGIN_SENSITIVE_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'cookie',
  'proxy-authorization',
])

export interface ProxyFetchOptions {
  /** 允许对本地环回目标走代理（仅用于单元测试；生产默认 false，自动绕过 localhost） */
  allowLoopbackTarget?: boolean
  /** 代理端口连接失败（请求尚未发往上游）时是否自动回退直连；缺省时读取 settings.chatProxyFallbackDirect */
  fallbackDirect?: boolean
}

/**
 * 标记“连接代理端口本身失败，且请求尚未发往上游服务器”的错误。
 * 只有该类错误才允许安全回退直连（不会产生重复请求/重复计费）。
 */
class ProxyUnreachableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProxyUnreachableError'
  }
}

function createAbortError(signal?: AbortSignal | null): Error {
  const reason = signal?.reason
  if (reason instanceof Error && reason.name === 'AbortError') return reason
  const err = new Error(reason instanceof Error ? reason.message : 'The operation was aborted.')
  err.name = 'AbortError'
  return err
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function formatHostPort(host: string, port: number): string {
  const bare = stripIpv6Brackets(host)
  return bare.includes(':') ? `[${bare}]:${port}` : `${bare}:${port}`
}

function toHeaderRecord(headersInit?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headersInit) return out
  if (headersInit instanceof Headers) {
    headersInit.forEach((value, key) => {
      out[key] = value
    })
    return out
  }
  if (Array.isArray(headersInit)) {
    for (const [key, value] of headersInit) {
      out[key] = value
    }
    return out
  }
  for (const [key, value] of Object.entries(headersInit)) {
    if (value !== undefined) out[key] = String(value)
  }
  return out
}

function hasHeaderCI(headers: Record<string, string>, lowerName: string): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName)
}

function deleteHeaderCI(headers: Record<string, string>, lowerName: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowerName) delete headers[key]
  }
}

function normalizeBody(body: BodyInit | null | undefined): Buffer | null {
  if (body == null) return null
  if (typeof body === 'string') return Buffer.from(body, 'utf-8')
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf-8')
  throw new Error('代理请求暂不支持该请求体类型')
}

function buildProxyAuthHeader(proxy: ParsedProxyUrl): string | undefined {
  if (!proxy.username && !proxy.password) return undefined
  const token = Buffer.from(`${proxy.username}:${proxy.password}`, 'utf-8').toString('base64')
  return `Basic ${token}`
}

/** 将 IPv6 文本编码为 16 字节 Buffer（支持 :: 压缩形式） */
function encodeIpv6ToBuffer(ip: string): Buffer {
  const bare = stripIpv6Brackets(ip)
  const parts = bare.split('::')
  if (parts.length > 2) throw new Error(`无效的 IPv6 地址: ${ip}`)
  const head = parts[0] ? parts[0].split(':') : []
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : []
  const missing = 8 - (head.length + tail.length)
  if (missing < 0 || (parts.length === 1 && missing !== 0)) {
    throw new Error(`无效的 IPv6 地址: ${ip}`)
  }
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  const buf = Buffer.alloc(16)
  for (let i = 0; i < 8; i++) {
    buf.writeUInt16BE(parseInt(groups[i], 16) || 0, i * 2)
  }
  return buf
}

/** 从 socket 精确读取指定字节数，多余字节留在内部缓冲并可通过 unshift 归还 */
class SocketByteReader {
  private buffer = Buffer.alloc(0)
  private ended = false
  private error: Error | null = null
  private waiter: (() => void) | null = null

  private readonly onData = (chunk: Buffer) => {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    this.notify()
  }

  private readonly onEnd = () => {
    this.ended = true
    this.notify()
  }

  private readonly onError = (err: Error) => {
    this.error = err
    this.notify()
  }

  constructor(private readonly socket: net.Socket) {
    socket.on('data', this.onData)
    socket.on('end', this.onEnd)
    socket.on('close', this.onEnd)
    socket.on('error', this.onError)
  }

  private notify(): void {
    const w = this.waiter
    this.waiter = null
    w?.()
  }

  async readExact(count: number, signal?: AbortSignal | null): Promise<Buffer> {
    while (this.buffer.length < count) {
      if (signal?.aborted) throw createAbortError(signal)
      if (this.error) throw this.error
      if (this.ended) throw new Error('代理连接在握手完成前意外关闭')
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          this.waiter = null
          reject(createAbortError(signal))
        }
        this.waiter = () => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
    const slice = this.buffer.subarray(0, count)
    this.buffer = this.buffer.subarray(count)
    return slice
  }

  detach(): void {
    this.socket.off('data', this.onData)
    this.socket.off('end', this.onEnd)
    this.socket.off('close', this.onEnd)
    this.socket.off('error', this.onError)
    if (this.buffer.length > 0) {
      const leftover = this.buffer
      this.buffer = Buffer.alloc(0)
      this.socket.unshift(leftover)
    }
  }
}

const SOCKS5_REPLY_MESSAGES: Record<number, string> = {
  0x01: 'SOCKS5 代理内部错误',
  0x02: 'SOCKS5 代理规则拒绝连接',
  0x03: '目标网络不可达',
  0x04: '目标主机不可达',
  0x05: '目标拒绝连接 (ECONNREFUSED)',
  0x06: 'TTL 超时',
  0x07: 'SOCKS5 不支持的命令',
  0x08: 'SOCKS5 不支持的地址类型',
}

/** 建立 HTTP/HTTPS CONNECT 隧道，返回已连通目标主机端口的原始 socket */
function openHttpConnectTunnel(
  proxy: ParsedProxyUrl,
  targetHost: string,
  targetPort: number,
  signal?: AbortSignal | null,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal))
      return
    }
    let settled = false
    const authority = formatHostPort(targetHost, targetPort)
    const authHeader = buildProxyAuthHeader(proxy)
    const requester = proxy.protocol === 'https' ? https : http

    const connectReq = requester.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: authority,
      headers: {
        Host: authority,
        ...(authHeader ? { 'Proxy-Authorization': authHeader } : {}),
      },
      timeout: PROXY_HANDSHAKE_TIMEOUT_MS,
    })

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      try { connectReq.destroy() } catch { /* ignore */ }
      reject(err)
    }
    const onAbort = () => fail(createAbortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })

    connectReq.on('timeout', () => {
      fail(new ProxyUnreachableError(`连接代理超时 (${proxy.sanitized}): timeout`))
    })

    connectReq.on('error', (err) => {
      fail(new ProxyUnreachableError(`代理连接失败 (${proxy.sanitized}): ${err.message}`))
    })

    connectReq.on('connect', (res, socket, head) => {
      if (settled) {
        socket.destroy()
        return
      }
      if (res.statusCode === 407) {
        socket.destroy()
        fail(new Error(`代理认证失败 (HTTP 407)，请检查代理用户名和密码 (${proxy.sanitized})`))
        return
      }
      if (res.statusCode !== 200) {
        socket.destroy()
        fail(new Error(`代理 CONNECT 隧道建立失败: HTTP ${res.statusCode} (${proxy.sanitized})`))
        return
      }
      settled = true
      cleanup()
      socket.setTimeout(0)
      if (head && head.length > 0) socket.unshift(head)
      resolve(socket)
    })

    connectReq.end()
  })
}

/** 建立 SOCKS5 隧道（RFC 1928 + RFC 1929），返回已连通目标主机端口的原始 socket */
async function openSocks5Tunnel(
  proxy: ParsedProxyUrl,
  targetHost: string,
  targetPort: number,
  signal?: AbortSignal | null,
): Promise<net.Socket> {
  if (signal?.aborted) throw createAbortError(signal)

  const socket = await new Promise<net.Socket>((resolve, reject) => {
    let settled = false
    const sock = net.connect({ host: proxy.host, port: proxy.port })
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      sock.destroy()
      reject(new ProxyUnreachableError(`连接 SOCKS5 代理超时 (${proxy.sanitized}): timeout`))
    }, PROXY_HANDSHAKE_TIMEOUT_MS)

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      sock.destroy()
      reject(createAbortError(signal))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    sock.once('connect', () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(sock)
    })
    sock.once('error', (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new ProxyUnreachableError(`SOCKS5 代理连接失败 (${proxy.sanitized}): ${err.message}`))
    })
  })

  const reader = new SocketByteReader(socket)
  const handshakeTimer = setTimeout(() => {
    socket.destroy(new Error(`SOCKS5 代理握手超时 (${proxy.sanitized}): timeout`))
  }, PROXY_HANDSHAKE_TIMEOUT_MS)

  try {
    const hasAuth = Boolean(proxy.username || proxy.password)
    socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]))

    const methodResp = await reader.readExact(2, signal)
    if (methodResp[0] !== 0x05) {
      throw new Error(`SOCKS5 协议版本异常 (${proxy.sanitized})`)
    }
    const chosenMethod = methodResp[1]
    if (chosenMethod === 0xff) {
      throw new Error(`SOCKS5 代理拒绝认证方式 (${proxy.sanitized})`)
    }
    if (chosenMethod === 0x02) {
      const userBuf = Buffer.from(proxy.username, 'utf-8')
      const passBuf = Buffer.from(proxy.password, 'utf-8')
      if (userBuf.length > 255 || passBuf.length > 255) {
        throw new Error('SOCKS5 代理用户名或密码过长（超过 255 字节）')
      }
      socket.write(Buffer.concat([
        Buffer.from([0x01, userBuf.length]),
        userBuf,
        Buffer.from([passBuf.length]),
        passBuf,
      ]))
      const authResp = await reader.readExact(2, signal)
      if (authResp[1] !== 0x00) {
        throw new Error(`SOCKS5 代理认证失败，请检查用户名和密码 (${proxy.sanitized})`)
      }
    } else if (chosenMethod !== 0x00) {
      throw new Error(`SOCKS5 代理返回了不支持的认证方式 0x${chosenMethod.toString(16)} (${proxy.sanitized})`)
    }

    // 构造 CONNECT 请求（域名走 ATYP=0x03，由代理端做 DNS 解析）
    const bareHost = stripIpv6Brackets(targetHost)
    let addrPart: Buffer
    if (net.isIPv4(bareHost)) {
      addrPart = Buffer.from([0x01, ...bareHost.split('.').map((octet) => Number(octet))])
    } else if (net.isIPv6(bareHost)) {
      addrPart = Buffer.concat([Buffer.from([0x04]), encodeIpv6ToBuffer(bareHost)])
    } else {
      const hostBuf = Buffer.from(bareHost, 'utf-8')
      if (hostBuf.length > 255) throw new Error(`目标域名过长: ${bareHost}`)
      addrPart = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf])
    }
    const portBuf = Buffer.alloc(2)
    portBuf.writeUInt16BE(targetPort, 0)
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPart, portBuf]))

    const replyHead = await reader.readExact(4, signal)
    if (replyHead[0] !== 0x05) {
      throw new Error(`SOCKS5 响应协议版本异常 (${proxy.sanitized})`)
    }
    if (replyHead[1] !== 0x00) {
      const detail = SOCKS5_REPLY_MESSAGES[replyHead[1]] ?? `错误码 0x${replyHead[1].toString(16)}`
      throw new Error(`SOCKS5 代理连接目标失败: ${detail} (${proxy.sanitized})`)
    }

    const atyp = replyHead[3]
    if (atyp === 0x01) {
      await reader.readExact(6, signal)
    } else if (atyp === 0x04) {
      await reader.readExact(18, signal)
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1, signal)
      await reader.readExact(lenBuf[0] + 2, signal)
    } else {
      throw new Error(`SOCKS5 响应包含未知地址类型 0x${atyp.toString(16)} (${proxy.sanitized})`)
    }

    clearTimeout(handshakeTimer)
    reader.detach()
    socket.setTimeout(0)
    return socket
  } catch (err) {
    clearTimeout(handshakeTimer)
    reader.detach()
    socket.destroy()
    throw err
  }
}

/** 将 Node IncomingMessage 包装为标准 Web Response（含解压与流式 AbortSignal 联动） */
function buildWebResponse(
  req: http.ClientRequest,
  res: http.IncomingMessage,
  signal?: AbortSignal | null,
): Response {
  const status = res.statusCode ?? 200
  const statusText = res.statusMessage ?? ''
  const headers = new Headers()
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }

  if (NULL_BODY_STATUSES.has(status)) {
    res.resume()
    return new Response(null, { status, statusText, headers })
  }

  let bodyStream: Readable = res
  const encoding = (res.headers['content-encoding'] ?? '').toLowerCase().trim()
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    const gunzip = zlib.createGunzip()
    res.on('error', (err) => gunzip.destroy(err))
    bodyStream = res.pipe(gunzip)
    headers.delete('content-encoding')
    headers.delete('content-length')
  } else if (encoding === 'deflate') {
    const inflate = zlib.createInflate()
    res.on('error', (err) => inflate.destroy(err))
    bodyStream = res.pipe(inflate)
    headers.delete('content-encoding')
    headers.delete('content-length')
  } else if (encoding === 'br') {
    const brotli = zlib.createBrotliDecompress()
    res.on('error', (err) => brotli.destroy(err))
    bodyStream = res.pipe(brotli)
    headers.delete('content-encoding')
    headers.delete('content-length')
  }

  let closed = false
  let onAbort: (() => void) | null = null

  const detachAbort = () => {
    if (onAbort) {
      signal?.removeEventListener('abort', onAbort)
      onAbort = null
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finishError = (err: unknown) => {
        if (closed) return
        closed = true
        detachAbort()
        try { controller.error(err) } catch { /* ignore */ }
      }
      const finishClose = () => {
        if (closed) return
        closed = true
        detachAbort()
        try { controller.close() } catch { /* ignore */ }
      }

      onAbort = () => {
        const abortErr = createAbortError(signal)
        finishError(abortErr)
        try { req.destroy(abortErr) } catch { /* ignore */ }
        try { bodyStream.destroy(abortErr) } catch { /* ignore */ }
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      bodyStream.on('data', (chunk: Buffer | string) => {
        if (closed) return
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk
        try {
          controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            bodyStream.pause()
          }
        } catch (err) {
          finishError(err)
        }
      })
      bodyStream.on('end', finishClose)
      bodyStream.on('error', finishError)
      bodyStream.on('aborted', () => finishError(signal?.aborted ? createAbortError(signal) : new Error('响应流意外中断')))
    },
    pull() {
      if (!closed) bodyStream.resume()
    },
    cancel() {
      if (closed) return
      closed = true
      detachAbort()
      try { req.destroy() } catch { /* ignore */ }
      try { bodyStream.destroy() } catch { /* ignore */ }
    },
  })

  return new Response(stream, { status, statusText, headers })
}

async function sendProxiedRequest(
  targetUrl: URL,
  proxy: ParsedProxyUrl,
  method: string,
  headers: Record<string, string>,
  body: Buffer | null,
  signal: AbortSignal | null | undefined,
  redirectCount: number,
  options?: ProxyFetchOptions,
): Promise<Response> {
  if (signal?.aborted) throw createAbortError(signal)

  const isHttps = targetUrl.protocol === 'https:'
  if (targetUrl.protocol !== 'http:' && !isHttps) {
    throw new Error(`代理请求仅支持 http/https 目标地址: ${targetUrl.protocol}`)
  }

  const targetHost = stripIpv6Brackets(targetUrl.hostname)
  const targetPort = targetUrl.port ? Number(targetUrl.port) : (isHttps ? 443 : 80)

  const reqHeaders: Record<string, string> = { ...headers }
  if (!hasHeaderCI(reqHeaders, 'host')) reqHeaders.Host = targetUrl.host
  if (!hasHeaderCI(reqHeaders, 'accept-encoding')) reqHeaders['Accept-Encoding'] = 'gzip, deflate, br'
  if (body && !hasHeaderCI(reqHeaders, 'content-length')) {
    reqHeaders['Content-Length'] = String(body.byteLength)
  }

  let req: http.ClientRequest
  let isDirectHttpProxy = false
  let proxyTcpConnected = true
  if (proxy.protocol === 'socks5') {
    const rawSocket = await openSocks5Tunnel(proxy, targetHost, targetPort, signal)
    const transportSocket: net.Socket = isHttps
      ? tls.connect({
          socket: rawSocket,
          servername: net.isIP(targetHost) ? undefined : targetHost,
        })
      : rawSocket
    if (!hasHeaderCI(reqHeaders, 'connection')) reqHeaders.Connection = 'close'
    // 注意：不能同时传 agent: false，否则 Node 会新建默认 Agent 并忽略 createConnection！
    req = http.request({
      host: targetHost,
      port: targetPort,
      path: targetUrl.pathname + targetUrl.search,
      method,
      headers: reqHeaders,
      createConnection: () => transportSocket,
    })
  } else if (isHttps) {
    const rawSocket = await openHttpConnectTunnel(proxy, targetHost, targetPort, signal)
    const tlsSocket = tls.connect({
      socket: rawSocket,
      servername: net.isIP(targetHost) ? undefined : targetHost,
    })
    if (!hasHeaderCI(reqHeaders, 'connection')) reqHeaders.Connection = 'close'
    req = http.request({
      host: targetHost,
      port: targetPort,
      path: targetUrl.pathname + targetUrl.search,
      method,
      headers: reqHeaders,
      createConnection: () => tlsSocket,
    })
  } else {
    isDirectHttpProxy = true
    proxyTcpConnected = false
    const authHeader = buildProxyAuthHeader(proxy)
    if (authHeader && !hasHeaderCI(reqHeaders, 'proxy-authorization')) {
      reqHeaders['Proxy-Authorization'] = authHeader
    }
    const requester = proxy.protocol === 'https' ? https : http
    req = requester.request({
      host: proxy.host,
      port: proxy.port,
      path: targetUrl.toString(),
      method,
      headers: reqHeaders,
    })
    req.once('socket', (sock) => {
      if (!sock.connecting) {
        proxyTcpConnected = true
      } else {
        sock.once('connect', () => {
          proxyTcpConnected = true
        })
      }
    })
  }

  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      const abortErr = createAbortError(signal)
      try { req.destroy(abortErr) } catch { /* ignore */ }
      reject(abortErr)
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    req.once('response', (incoming) => {
      if (settled) {
        incoming.resume()
        return
      }
      settled = true
      cleanup()
      // 响应头到达后附着兜底错误监听，防止后续 socket 异常成为未捕获事件
      req.on('error', () => { /* 流错误已转发给 ReadableStream */ })
      resolve(incoming)
    })

    req.once('error', (err) => {
      if (settled) return
      settled = true
      cleanup()
      if (signal?.aborted) {
        reject(createAbortError(signal))
        return
      }
      if (isDirectHttpProxy && !proxyTcpConnected) {
        reject(new ProxyUnreachableError(`代理连接失败 (${proxy.sanitized}): ${err.message}`))
        return
      }
      reject(new Error(`代理请求失败 (${proxy.sanitized}): ${err.message}`))
    })

    if (body) req.write(body)
    req.end()
  })

  // 代理返回 407（未通过代理鉴权）
  const status = res.statusCode ?? 0
  if (status === 407) {
    res.resume()
    throw new Error(`代理认证失败 (HTTP 407)，请检查代理用户名和密码 (${proxy.sanitized})`)
  }

  // 跟随 3xx 重定向（与标准 fetch 语义保持一致）
  const location = res.headers.location
  if (REDIRECT_STATUSES.has(status) && location) {
    res.resume()
    if (redirectCount >= MAX_REDIRECTS) {
      throw new Error(`代理请求重定向次数过多（超过 ${MAX_REDIRECTS} 次）`)
    }
    const nextUrl = new URL(location, targetUrl)
    const nextHeaders: Record<string, string> = { ...headers }
    if (nextUrl.origin !== targetUrl.origin) {
      for (const h of CROSS_ORIGIN_SENSITIVE_HEADERS) deleteHeaderCI(nextHeaders, h)
    }
    deleteHeaderCI(nextHeaders, 'host')

    let nextMethod = method
    let nextBody = body
    if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
      nextMethod = 'GET'
      nextBody = null
      deleteHeaderCI(nextHeaders, 'content-length')
      deleteHeaderCI(nextHeaders, 'content-type')
    }

    if (!options?.allowLoopbackTarget && isLoopbackTarget(nextUrl.toString())) {
      return globalThis.fetch(nextUrl.toString(), {
        method: nextMethod,
        headers: nextHeaders,
        ...(nextBody ? { body: new Uint8Array(nextBody) } : {}),
        signal: signal ?? undefined,
      })
    }
    return sendProxiedRequest(nextUrl, proxy, nextMethod, nextHeaders, nextBody, signal, redirectCount + 1, options)
  }

  return buildWebResponse(req, res, signal)
}

/**
 * 代理感知 fetch：
 * - proxyUrl 为空/未传，或目标为本地环回地址时，直接调用原生 globalThis.fetch；
 * - 否则经由指定代理（http / https / socks5）发起请求并返回标准 Web Response。
 */
export async function proxyFetch(
  input: string | URL,
  init?: RequestInit,
  proxyUrl?: string,
  options?: ProxyFetchOptions,
): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input.toString()
  const parsedProxy = parseProxyUrl(proxyUrl)
  if (!parsedProxy) {
    return globalThis.fetch(urlStr, init)
  }
  if (!options?.allowLoopbackTarget && isLoopbackTarget(urlStr)) {
    return globalThis.fetch(urlStr, init)
  }

  const targetUrl = new URL(urlStr)
  const method = (init?.method ?? 'GET').toUpperCase()
  const headers = toHeaderRecord(init?.headers)
  const body = normalizeBody(init?.body)

  try {
    return await sendProxiedRequest(targetUrl, parsedProxy, method, headers, body, init?.signal, 0, options)
  } catch (err) {
    const allowFallback = options?.fallbackDirect ?? isChatProxyFallbackDirectEnabled()
    if (!allowFallback || !(err instanceof ProxyUnreachableError) || init?.signal?.aborted) {
      throw err
    }
    log.warn('对话 API 代理不可达，自动回退直连', {
      proxy: parsedProxy.sanitized,
      target: `${targetUrl.origin}${targetUrl.pathname}`,
      reason: err.message,
    })
    try {
      return await globalThis.fetch(urlStr, init)
    } catch (directErr) {
      if (init?.signal?.aborted) throw directErr
      const directMsg = directErr instanceof Error ? directErr.message : String(directErr)
      throw new Error(`代理不可达 (${parsedProxy.sanitized})，已回退直连但仍失败: ${directMsg}`)
    }
  }
}

/** 读取设置中的“代理不可达时自动回退直连”开关（缺省为 true） */
export function isChatProxyFallbackDirectEnabled(): boolean {
  try {
    const settings = readJson<Settings>(join(DIRS.config(), 'settings.json'))
    if (!settings) return true
    return settings.chatProxyFallbackDirect !== false
  } catch {
    return true
  }
}

function normalizeEndpointUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

/**
 * 解析本次对话 API 请求实际应使用的代理地址：
 * 1. 若调用方显式传入 proxyUrl（含 '' 表示强制直连），直接使用该值；
 * 2. 若未传入（undefined），读取本地 settings.json：优先匹配对应连接档案的代理模式（inherit/direct/custom），
 *    未匹配到档案时回退全局 chatProxyUrl。
 */
export function resolveEffectiveChatProxyUrl(
  explicitProxyUrl: string | undefined,
  target?: { provider?: string; baseUrl?: string },
): string {
  if (typeof explicitProxyUrl === 'string') {
    return explicitProxyUrl.trim()
  }
  try {
    const settings = readJson<Settings>(join(DIRS.config(), 'settings.json'))
    if (!settings) return ''
    const globalProxy = settings.chatProxyUrl?.trim() ?? ''
    if (target?.baseUrl) {
      const targetBase = normalizeEndpointUrl(target.baseUrl)
      const active = settings.connectionProfiles?.find((p) => p.id === settings.activeProfileId)
      const matchesTarget = (p: { provider: string; baseUrl: string }) =>
        normalizeEndpointUrl(p.baseUrl) === targetBase && (!target.provider || p.provider === target.provider)
      const matched =
        (active && matchesTarget(active) ? active : undefined)
        ?? settings.connectionProfiles?.find(matchesTarget)
      if (matched) {
        return resolveProfileProxyUrl(matched, globalProxy) ?? ''
      }
    }
    return globalProxy
  } catch {
    return ''
  }
}
