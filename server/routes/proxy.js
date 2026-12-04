import { proxy } from 'hono/proxy'
import { ApiError } from '../http.js'
import { logUpstreamShape, shouldInspect } from './inspect.js'
import { ucloudHeaders } from '../ucloud-headers.js'

export const PROXY_RULES = [
  { prefix: '/ucloud', origin: 'https://apiucloud.bupt.edu.cn', ucloud: true },
  { prefix: '/file', origin: 'https://fileucloud.bupt.edu.cn', source: 'https://ucloud.bupt.edu.cn', anonymous: true, ucloud: true },
  { prefix: '/jwgl', origin: 'https://jwgl.bupt.edu.cn', source: 'https://jwgl.bupt.edu.cn' },
  { prefix: '/office', origin: 'https://ucloud.bupt.edu.cn', source: 'https://ucloud.bupt.edu.cn', anonymous: true, keepPrefix: true, ucloud: true },
]

export function mountProxyRoutes(app) {
  for (const rule of PROXY_RULES) {
    const handler = async (c) => {
      const incoming = new URL(c.req.url)
      const target = new URL(rule.origin)
      target.pathname = rule.keepPrefix ? incoming.pathname : incoming.pathname.slice(rule.prefix.length) || '/'
      target.search = incoming.search
      // 经 Cloudflare 隧道进来的 GET 偶尔带 Content-Length: 0 或 chunked，workerd 会给它一个空请求体，
      // 原样复制就报「GET 不能带请求体」。GET 和 HEAD 只转发方法和请求头。
      const bodyless = c.req.method === 'GET' || c.req.method === 'HEAD'
      const request = bodyless
        ? new Request(target, { method: c.req.method, headers: c.req.raw.headers, signal: c.req.raw.signal })
        : new Request(target, c.req.raw)
      request.headers.delete('host')
      if (bodyless) request.headers.delete('content-length')
      if (rule.source) {
        request.headers.set('Origin', rule.source)
        request.headers.set('Referer', `${rule.source}/`)
      }
      if (rule.anonymous) {
        for (const name of ['Authorization', 'Blade-Auth', 'Tenant-Id']) request.headers.delete(name)
      }
      const inspect = rule.prefix === '/ucloud' && shouldInspect(target.pathname)
      const inspectedRequest = inspect && (request.headers.get('content-type') || '').includes('json') ? request.clone() : null
      const started = Date.now()
      try {
        const response = await proxy(target, {
          raw: request, redirect: 'manual', strictConnectionProcessing: true,
          // Normalize after Hono removes hop-by-hop and Accept-Encoding headers.
          ...(rule.ucloud ? { customFetch: (upstream) => fetch(new Request(upstream, {
            headers: ucloudHeaders(upstream.headers, {
              clientHeaders: c.req.raw.headers, url: upstream.url,
              kind: rule.prefix === '/ucloud' ? 'api' : 'resource', method: upstream.method,
            }),
          })) } : {}),
        })
        // 学校的 CORS 规则由本后端面向前端的规则替换。
        for (const name of [...response.headers.keys()]) {
          if (name.startsWith('access-control-')) response.headers.delete(name)
        }
        if (inspect) {
          const logged = logUpstreamShape({ method: c.req.method, upstreamPath: target.pathname, request: inspectedRequest, response: response.clone(), started })
          try { c.executionCtx.waitUntil(logged) } catch { await logged }
        }
        return response
      } catch (error) {
        console.error(JSON.stringify({ event: 'proxy_failure', host: target.hostname, message: error.message, cause: error.cause?.message }))
        if (error.status) throw error
        throw new ApiError(502, `无法连接上游服务 ${target.hostname}`)
      }
    }
    app.all(rule.prefix, handler)
    app.all(`${rule.prefix}/*`, handler)
  }
}
