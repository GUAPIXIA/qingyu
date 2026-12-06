/**
 * proxyFetch 单元测试：使用真实本地 Mock HTTP / SOCKS5 代理服务器验证：
 * - 未配置代理与本地环回目标自动透传原生 fetch；
 * - HTTP 代理转发 POST/JSON、鉴权头、gzip 解压、SSE 流式读取、407 报错、AbortSignal 取消；
 * - SOCKS5 代理（无认证 & RFC 1929 用户名密码认证）隧道转发与流式读取。
 */
import http from 'node:http'
import net from 'node:net'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxyFetch } from '../proxyFetch'

interface ClosableServer {
  close: () => Promise<void>
}

const activeServers: ClosableServer[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!
    await srv.close()
  }
})

function listenHttp(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo
      activeServers.push({
        close: () => new Promise<void>((res) => {
          server.closeAllConnections?.()
          server.close(() => res())
        }),
      })
      resolve(addr.port)
    })
  })
}

function listenNet(server: net.Server): Promise<number> {
  const sockets = new Set<net.Socket>()
  server.on('connection', (sock) => {
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo
      activeServers.push({
        close: () => new Promise<void>((res) => {
          for (const sock of sockets) sock.destroy()
          server.close(() => res())
        }),
      })
      resolve(addr.port)
    })
  })
}

/** 创建简易 SOCKS5 代理服务器，将所有目标连接转发到指定本地 upstreamPort */
async function createMockSocks5Proxy(opts: {
  upstreamPort: number
  auth?: { username: string; password: string }
}): Promise<{ port: number; seenTargets: Array<{ host: string; port: number }> }> {
  const seenTargets: Array<{ host: string; port: number }> = []
  const server = net.createServer((client) => {
    let stage: 'greeting' | 'auth' | 'request' | 'piping' = 'greeting'
    let buf = Buffer.alloc(0)

    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      while (stage !== 'piping') {
        if (stage === 'greeting') {
          if (buf.length < 2) return
          const nMethods = buf[1]
          if (buf.length < 2 + nMethods) return
          const methods = Array.from(buf.subarray(2, 2 + nMethods))
          buf = buf.subarray(2 + nMethods)
          if (opts.auth) {
            if (!methods.includes(0x02)) {
              client.write(Buffer.from([0x05, 0xff]))
              client.end()
              return
            }
            client.write(Buffer.from([0x05, 0x02]))
            stage = 'auth'
          } else {
            client.write(Buffer.from([0x05, 0x00]))
            stage = 'request'
          }
        } else if (stage === 'auth') {
          if (buf.length < 2) return
          const uLen = buf[1]
          if (buf.length < 2 + uLen + 1) return
          const pLen = buf[2 + uLen]
          if (buf.length < 2 + uLen + 1 + pLen) return
          const username = buf.subarray(2, 2 + uLen).toString('utf-8')
          const password = buf.subarray(3 + uLen, 3 + uLen + pLen).toString('utf-8')
          buf = buf.subarray(3 + uLen + pLen)
          if (username === opts.auth!.username && password === opts.auth!.password) {
            client.write(Buffer.from([0x01, 0x00]))
            stage = 'request'
          } else {
            client.write(Buffer.from([0x01, 0x01]))
            client.end()
            return
          }
        } else if (stage === 'request') {
          if (buf.length < 4) return
          const atyp = buf[3]
          let host = ''
          let addrEnd = 4
          if (atyp === 0x01) {
            if (buf.length < 10) return
            host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
            addrEnd = 8
          } else if (atyp === 0x03) {
            if (buf.length < 5) return
            const len = buf[4]
            if (buf.length < 5 + len + 2) return
            host = buf.subarray(5, 5 + len).toString('utf-8')
            addrEnd = 5 + len
          } else {
            client.end()
            return
          }
          const port = buf.readUInt16BE(addrEnd)
          const leftover = buf.subarray(addrEnd + 2)
          seenTargets.push({ host, port })
          stage = 'piping'
          client.off('data', onData)

          const upstream = net.connect({ host: '127.0.0.1', port: opts.upstreamPort }, () => {
            // 回复 SOCKS5 成功（BND 127.0.0.1:0）
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]))
            if (leftover.length > 0) upstream.write(leftover)
            client.pipe(upstream)
            upstream.pipe(client)
          })
          upstream.on('error', () => client.destroy())
          client.on('error', () => upstream.destroy())
          return
        }
      }
    }

    client.on('data', onData)
  })
  const port = await listenNet(server)
  return { port, seenTargets }
}

describe('proxyFetch', () => {
  it('未配置代理或目标为 localhost 时直接透传原生 fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    )

    const r1 = await proxyFetch('https://api.example.com/v1/models', { method: 'GET' }, '')
    expect(await r1.json()).toEqual({ ok: true })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const r2 = await proxyFetch('http://localhost:11434/api/tags', { method: 'GET' }, 'http://127.0.0.1:7890')
    expect(await r2.json()).toEqual({ ok: true })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('HTTP 代理转发 POST JSON、Proxy-Authorization 与 gzip 解压', async () => {
    let receivedUrl = ''
    let receivedAuth = ''
    let receivedBody = ''
    let receivedProxyAuth = ''

    const proxyServer = http.createServer((req, res) => {
      receivedUrl = req.url ?? ''
      receivedAuth = String(req.headers.authorization ?? '')
      receivedProxyAuth = String(req.headers['proxy-authorization'] ?? '')
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        receivedBody = Buffer.concat(chunks).toString('utf-8')
        const payload = zlib.gzipSync(Buffer.from(JSON.stringify({ choices: [{ message: { content: '你好世界' } }] })))
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        })
        res.end(payload)
      })
    })
    const proxyPort = await listenHttp(proxyServer)

    const response = await proxyFetch(
      'http://api.example.test/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer sk-demo',
        },
        body: JSON.stringify({ model: 'gpt-4o', stream: false }),
      },
      `http://alice:pass123@127.0.0.1:${proxyPort}`,
    )

    expect(response.ok).toBe(true)
    expect(receivedUrl).toBe('http://api.example.test/v1/chat/completions')
    expect(receivedAuth).toBe('Bearer sk-demo')
    expect(receivedProxyAuth).toBe(`Basic ${Buffer.from('alice:pass123').toString('base64')}`)
    expect(JSON.parse(receivedBody)).toEqual({ model: 'gpt-4o', stream: false })
    expect(await response.json()).toEqual({ choices: [{ message: { content: '你好世界' } }] })
  })

  it('HTTP 代理支持实时 SSE 流式读取与 AbortSignal 取消', async () => {
    let streamTimer: ReturnType<typeof setInterval> | null = null
    const proxyServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: {"delta":"一"}\n\n')
      let count = 0
      streamTimer = setInterval(() => {
        count += 1
        if (count === 1) {
          res.write('data: {"delta":"二"}\n\n')
        } else if (count === 2) {
          res.write('data: [DONE]\n\n')
          res.end()
          if (streamTimer) clearInterval(streamTimer)
        }
      }, 20)
      res.on('close', () => {
        if (streamTimer) clearInterval(streamTimer)
      })
    })
    const proxyPort = await listenHttp(proxyServer)

    // 正常流式读取
    const res = await proxyFetch(
      'http://api.example.test/v1/chat/completions',
      { method: 'POST', body: '{}' },
      `http://127.0.0.1:${proxyPort}`,
    )
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let collected = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      collected += decoder.decode(value, { stream: true })
    }
    expect(collected).toContain('{"delta":"一"}')
    expect(collected).toContain('{"delta":"二"}')

    // AbortSignal 中止流
    const controller = new AbortController()
    const res2 = await proxyFetch(
      'http://api.example.test/v1/chat/completions',
      { method: 'POST', body: '{}', signal: controller.signal },
      `http://127.0.0.1:${proxyPort}`,
    )
    const reader2 = res2.body!.getReader()
    const first = await reader2.read()
    expect(decoder.decode(first.value)).toContain('{"delta":"一"}')
    controller.abort()
    await expect(reader2.read()).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('HTTP 代理返回 407 时抛出脱敏错误（不泄露密码）', async () => {
    const proxyServer = http.createServer((_req, res) => {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="test"' })
      res.end('Proxy Auth Required')
    })
    const proxyPort = await listenHttp(proxyServer)

    await expect(
      proxyFetch(
        'http://api.example.test/v1/models',
        { method: 'GET' },
        `http://secretuser:supersecret@127.0.0.1:${proxyPort}`,
      ),
    ).rejects.toThrow(/407/)

    try {
      await proxyFetch(
        'http://api.example.test/v1/models',
        { method: 'GET' },
        `http://secretuser:supersecret@127.0.0.1:${proxyPort}`,
      )
    } catch (err) {
      expect((err as Error).message).not.toContain('supersecret')
      expect((err as Error).message).not.toContain('secretuser')
    }
  })

  it('SOCKS5 代理（无认证与用户名密码认证）隧道转发 HTTP 请求', async () => {
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          path: req.url,
          host: req.headers.host,
          echo: Buffer.concat(chunks).toString('utf-8'),
        }))
      })
    })
    const upstreamPort = await listenHttp(upstream)

    // 无认证 SOCKS5
    const socksNoAuth = await createMockSocks5Proxy({ upstreamPort })
    const res1 = await proxyFetch(
      'http://api.remote.test/v1/chat/completions',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"hi":1}' },
      `socks5://127.0.0.1:${socksNoAuth.port}`,
    )
    expect(await res1.json()).toEqual({
      path: '/v1/chat/completions',
      host: 'api.remote.test',
      echo: '{"hi":1}',
    })
    expect(socksNoAuth.seenTargets[0]).toEqual({ host: 'api.remote.test', port: 80 })

    // 用户名密码认证 SOCKS5
    const socksAuth = await createMockSocks5Proxy({
      upstreamPort,
      auth: { username: 'u1', password: 'p1' },
    })
    const res2 = await proxyFetch(
      'http://api.remote.test/v1/models',
      { method: 'GET' },
      `socks5://u1:p1@127.0.0.1:${socksAuth.port}`,
    )
    expect((await res2.json()).path).toBe('/v1/models')

    // 密码错误应失败且不泄露密码
    await expect(
      proxyFetch(
        'http://api.remote.test/v1/models',
        { method: 'GET' },
        `socks5://u1:wrongpwd@127.0.0.1:${socksAuth.port}`,
      ),
    ).rejects.toThrow(/认证失败/)
  })

  it('HTTPS 目标经 HTTP 代理发起 CONNECT 隧道并透传 Proxy-Authorization', async () => {
    let connectAuthority = ''
    let connectProxyAuth = ''
    const proxyServer = http.createServer()
    proxyServer.on('connect', (req, clientSocket) => {
      connectAuthority = req.url ?? ''
      connectProxyAuth = String(req.headers['proxy-authorization'] ?? '')
      clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      clientSocket.end()
    })
    const proxyPort = await listenHttp(proxyServer)

    await expect(
      proxyFetch(
        'https://api.openai.com/v1/chat/completions',
        { method: 'POST', body: '{}' },
        `http://u:p@127.0.0.1:${proxyPort}`,
      ),
    ).rejects.toThrow(/407/)

    expect(connectAuthority).toBe('api.openai.com:443')
    expect(connectProxyAuth).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`)
  })

  it('代理端口未启动（ECONNREFUSED）且允许回退时自动回退直连，关闭开关则直接报错', async () => {
    // 分配并立即关闭一个本地端口，确保该端口拒绝连接（ECONNREFUSED）
    const temp = net.createServer()
    const closedPort = await new Promise<number>((resolve, reject) => {
      temp.once('error', reject)
      temp.listen(0, '127.0.0.1', () => {
        const port = (temp.address() as net.AddressInfo).port
        temp.close(() => resolve(port))
      })
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ direct: true }), { status: 200 }),
    )

    // 1. HTTP 代理 + HTTP 目标：开启回退 → 回退直连成功
    const rHttp = await proxyFetch(
      'http://api.example.test/v1/chat/completions',
      { method: 'POST', body: '{}' },
      `http://127.0.0.1:${closedPort}`,
      { fallbackDirect: true },
    )
    expect(await rHttp.json()).toEqual({ direct: true })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // 2. HTTP 代理 + HTTPS 目标（CONNECT 阶段失败）：开启回退 → 回退直连成功
    const rHttps = await proxyFetch(
      'https://api.example.test/v1/chat/completions',
      { method: 'POST', body: '{}' },
      `http://127.0.0.1:${closedPort}`,
      { fallbackDirect: true },
    )
    expect(await rHttps.json()).toEqual({ direct: true })
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    // 3. SOCKS5 代理端口未监听：开启回退 → 回退直连成功
    const rSocks = await proxyFetch(
      'https://api.example.test/v1/chat/completions',
      { method: 'POST', body: '{}' },
      `socks5://127.0.0.1:${closedPort}`,
      { fallbackDirect: true },
    )
    expect(await rSocks.json()).toEqual({ direct: true })
    expect(fetchSpy).toHaveBeenCalledTimes(3)

    // 4. 关闭自动回退开关 → 不调用直连 fetch，直接报错
    await expect(
      proxyFetch(
        'https://api.example.test/v1/chat/completions',
        { method: 'POST', body: '{}' },
        `http://127.0.0.1:${closedPort}`,
        { fallbackDirect: false },
      ),
    ).rejects.toThrow(/代理连接失败/)
    expect(fetchSpy).toHaveBeenCalledTimes(3)

    // 5. 回退直连后仍失败 → 返回包含代理与直连原因的提示
    fetchSpy.mockRejectedValueOnce(new Error('network down'))
    await expect(
      proxyFetch(
        'https://api.example.test/v1/chat/completions',
        { method: 'POST', body: '{}' },
        `http://127.0.0.1:${closedPort}`,
        { fallbackDirect: true },
      ),
    ).rejects.toThrow(/已回退直连但仍失败: network down/)
  })

  it('代理已连上但在请求发出后异常断开，绝不回退直连（避免重复计费）', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ direct: true }), { status: 200 }),
    )
    // 代理接受 TCP 并收到请求头后直接断开 socket
    const flakyProxy = http.createServer((req) => {
      req.socket.destroy()
    })
    const proxyPort = await listenHttp(flakyProxy)

    await expect(
      proxyFetch(
        'http://api.example.test/v1/chat/completions',
        { method: 'POST', body: '{"prompt":"costly"}' },
        `http://127.0.0.1:${proxyPort}`,
        { fallbackDirect: true },
      ),
    ).rejects.toThrow(/代理请求失败/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
