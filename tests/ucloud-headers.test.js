import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import * as zlib from 'node:zlib'
import { createBackend } from '../server/app.js'
import { ucloudHeaders } from '../server/ucloud-headers.js'
import { fetchUcloud } from '../server/ucloud-fetch.js'

const backend = () => createBackend({ getSessionStore: () => new Map() })
const browser = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36'

test('业务代理阻止本站来源、Cookie、转发链、追踪和额外设备头流出', async (t) => {
  let captured
  t.mock.method(globalThis, 'fetch', async (request) => {
    captured = { headers: request.headers, body: await request.text() }
    return Response.json({ code: 200 })
  })
  const privateHeaders = {
    Cookie: 'private-session=secret', Forwarded: 'for=192.0.2.10;host=myu.example',
    'X-Forwarded-For': '192.0.2.10', 'X-Forwarded-Host': 'myu.example',
    'X-Real-IP': '192.0.2.10', 'CF-Connecting-IP': '192.0.2.10',
    'X-Request-ID': 'private-request', traceparent: 'private-trace', baggage: 'app=myu',
    'X-App-Version': 'myu/0.1', 'Sec-CH-UA-Model': 'private-device',
    'Sec-CH-UA-Full-Version-List': 'private-versions',
  }
  await backend().request('/ucloud/ykt-site/work/student/list', {
    method: 'POST', body: '{"current":1}',
    headers: {
      ...privateHeaders, 'Content-Type': 'application/json',
      Authorization: 'business-auth', 'Blade-Auth': 'user-token', 'Tenant-Id': '000000',
      'User-Agent': browser, 'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://u.aucept.in', Referer: 'http://localhost:5173/',
      'Sec-Fetch-Site': 'same-origin',
    },
  })
  for (const name of Object.keys(privateHeaders)) assert.equal(captured.headers.has(name), false, name)
  assert.equal(captured.headers.get('Authorization'), 'business-auth')
  assert.equal(captured.headers.get('Blade-Auth'), 'user-token')
  assert.equal(captured.headers.get('Content-Type'), 'application/json')
  assert.equal(captured.body, '{"current":1}')
  assert.equal(captured.headers.get('Origin'), 'https://ucloud.bupt.edu.cn')
  assert.equal(captured.headers.get('Referer'), 'https://ucloud.bupt.edu.cn/')
  assert.equal(captured.headers.get('Sec-Fetch-Site'), 'same-site')
  assert.equal(captured.headers.get('User-Agent'), browser)
  assert.equal(captured.headers.get('Sec-CH-UA-Platform'), '"macOS"')
  assert.match(captured.headers.get('Accept-Encoding'), /^gzip, deflate, br(?:, zstd)?$/)
})

test('Agent 和自定义 App UA 使用浏览器默认信息，空令牌不外发', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (request) => {
    requests.push(request)
    return Response.json({ code: 401 })
  })
  for (const userAgent of ['node', 'SecondClassPersonal/0.1.1 (Android)', '']) {
    await backend().request('/ucloud/ykt-basics/info', { headers: {
      'User-Agent': userAgent, 'Blade-Auth': '', 'Accept-Language': '*',
    } })
  }
  for (const request of requests) {
    assert.match(request.headers.get('User-Agent'), /^Mozilla\/5\.0 .*Chrome\//)
    assert.equal(request.headers.get('User-Agent'), requests[0].headers.get('User-Agent'))
    assert.equal(request.headers.get('Sec-CH-UA-Platform'), '"Windows"')
    assert.equal(request.headers.get('Accept-Language'), 'zh-CN,zh;q=0.9')
    assert.equal(request.headers.has('Blade-Auth'), false)
  }
})

test('Firefox 不附加 Chromium 设备提示，配置 UA 时重新生成匹配的提示', (t) => {
  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:147.0) Gecko/20100101 Firefox/147.0'
  const headers = ucloudHeaders({ 'User-Agent': firefox, 'Sec-CH-UA-Platform': '"Windows"' })
  assert.equal(headers.get('User-Agent'), firefox)
  assert.equal(headers.has('Sec-CH-UA'), false)
  assert.equal(headers.has('Sec-CH-UA-Platform'), false)
  const previous = process.env.UCLOUD_USER_AGENT
  t.after(() => {
    if (previous === undefined) delete process.env.UCLOUD_USER_AGENT
    else process.env.UCLOUD_USER_AGENT = previous
  })
  process.env.UCLOUD_USER_AGENT = browser
  const configured = ucloudHeaders({ 'User-Agent': firefox, 'Sec-CH-UA-Platform': '"Windows"' })
  assert.equal(configured.get('User-Agent'), browser)
  assert.equal(configured.get('Sec-CH-UA-Platform'), '"macOS"')
})

test('文件与 Office 代理不带本站 Cookie，仍保留范围和条件请求', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async request => {
    requests.push(request)
    return new Response('abc', { status: 206 })
  })
  for (const path of ['/file/ucloud/video/test.mp4', '/office/index.html']) {
    await backend().request(path, { headers: {
      Cookie: 'app-secret=true', Authorization: 'app-auth', 'Blade-Auth': 'app-token',
      'X-Forwarded-For': '192.0.2.10', Range: 'bytes=0-2', 'If-Range': 'test-etag',
    } })
  }
  for (const request of requests) {
    for (const name of ['Cookie', 'Authorization', 'Blade-Auth', 'X-Forwarded-For']) assert.equal(request.headers.has(name), false)
    assert.equal(request.headers.get('Range'), 'bytes=0-2')
    assert.equal(request.headers.get('If-Range'), 'test-etag')
    assert.equal(request.headers.get('Origin'), 'https://ucloud.bupt.edu.cn')
  }
  assert.equal(requests[1].headers.get('Sec-Fetch-Site'), 'same-origin')
})

test('允许列表在 Hono 处理 Connection 后执行，不恢复逐跳鉴权头', async (t) => {
  let captured
  t.mock.method(globalThis, 'fetch', async request => {
    captured = request.headers
    return new Response('ok')
  })
  await backend().request('/ucloud/ykt-basics/info', { headers: {
    Connection: 'Authorization, User-Agent', Authorization: 'hop-secret', 'User-Agent': browser,
  } })
  assert.equal(captured.has('Connection'), false)
  assert.equal(captured.has('Authorization'), false)
  assert.equal(captured.get('User-Agent'), browser)
})

test('实际 HTTP 出站可解码宣告的压缩格式，Range 不重复追加 identity', async (t) => {
  const observed = []
  const text = '压缩后的接口响应'
  const server = createServer((req, res) => {
    observed.push(req.headers)
    const encoding = req.headers['accept-encoding']
    if (req.headers.range) {
      res.writeHead(206, { 'Content-Range': 'bytes 0-2/9' })
      return res.end('abc')
    }
    const zstd = encoding.includes('zstd')
    const data = zstd ? zlib.zstdCompressSync(Buffer.from(text)) : zlib.brotliCompressSync(Buffer.from(text))
    res.writeHead(200, { 'Content-Encoding': zstd ? 'zstd' : 'br', 'Content-Length': data.length })
    res.end(data)
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', request => realFetch(new Request(`http://127.0.0.1:${server.address().port}/`, request)))
  const app = backend()
  const response = await app.request('/ucloud/ykt-basics/info')
  assert.equal(await response.text(), text)
  assert.equal(response.headers.has('Content-Encoding'), false)
  assert.equal(response.headers.has('Content-Length'), false)
  assert.match(observed[0]['accept-encoding'], /^gzip, deflate, br(?:, zstd)?$/)
  const range = await app.request('/file/test.mp4', { headers: { Range: 'bytes=0-2' } })
  assert.equal(range.status, 206)
  assert.equal(await range.text(), 'abc')
  assert.equal(observed[1]['accept-encoding'], 'identity')
})

test('CAS 导航头在实际 Fetch 发包后仍一致，表单正文和学校 Cookie 不受影响', async (t) => {
  const observed = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    observed.push({ headers: req.headers, body })
    res.end('login page')
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const url = `http://127.0.0.1:${server.address().port}/login`
  const clientHeaders = { 'User-Agent': browser }
  const get = await fetchUcloud(url, {
    headers: ucloudHeaders({}, { clientHeaders, url, kind: 'navigation' }), redirect: 'manual',
  })
  await get.text()
  const form = new URLSearchParams({ username: 'test-only', password: 'local-test' })
  const post = await fetchUcloud(url, {
    method: 'POST', body: form, redirect: 'manual',
    headers: ucloudHeaders({ Cookie: 'CAS=test-cookie', 'Content-Type': 'application/x-www-form-urlencoded' }, {
      clientHeaders, url, kind: 'navigation', method: 'POST',
    }),
  })
  await post.text()
  for (const { headers } of observed) {
    assert.equal(headers['sec-fetch-mode'], 'navigate')
    assert.equal(headers['sec-fetch-dest'], 'document')
    assert.equal(headers['user-agent'], browser)
  }
  assert.equal(observed[0].headers.cookie, undefined)
  assert.equal(observed[1].headers.cookie, 'CAS=test-cookie')
  assert.equal(observed[1].body, form.toString())
})
