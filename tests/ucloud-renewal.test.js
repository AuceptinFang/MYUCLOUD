import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchBackend } from '../src/api/http.js'
import { createTokenRenewal, isSameAccount, readTokenClaims, readTokenExpiry } from '../src/api/ucloud-renewal.js'

const jwt = (claims) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
const isTokenRequest = (url) => String(url).endsWith('/ucloud/ykt-basics/oauth/token')

test('有效期取 expires_in 或 JWT 的 exp，同一账号按 user_id 判断', () => {
  assert.equal(readTokenExpiry('opaque', 7199, 1000), 1000 + 7199 * 1000)
  assert.equal(readTokenExpiry(jwt({ exp: 1800000000 })), 1800000000 * 1000)
  assert.equal(readTokenExpiry('opaque'), null)
  assert.equal(readTokenClaims(jwt({ real_name: '张三' })).real_name, '张三')
  assert.ok(isSameAccount(jwt({ user_id: '2024' }), jwt({ user_id: 2024, exp: 1 })))
  assert.ok(!isSameAccount(jwt({ user_id: '2024' }), jwt({ user_id: '2025' })))
  assert.ok(!isSameAccount('opaque', 'opaque'))
})

test('401 时续期一次再重发，并发请求共用同一次续期', async (t) => {
  let session = { token: 'old', refreshToken: 'r0', expiresAt: null }
  const renewal = createTokenRenewal({ getSession: () => session, save: (next) => { session = next } })
  renewal.start()
  t.after(() => renewal.stop())
  let refreshes = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (isTokenRequest(url)) {
      refreshes++
      assert.equal(init.body.get('grant_type'), 'refresh_token')
      assert.equal(init.body.get('refresh_token'), 'r0')
      assert.equal(new Headers(init.headers).get('Authorization'), 'Basic cG9ydGFsOnBvcnRhbF9zZWNyZXQ=')
      await new Promise((resolve) => setTimeout(resolve, 10))
      return Response.json({ access_token: 'new', refresh_token: 'r1', expires_in: 7199 })
    }
    const auth = new Headers(init.headers).get('Blade-Auth')
    return auth === 'new' ? Response.json({ code: 200, data: auth }) : Response.json({ code: 401 }, { status: 401 })
  })
  const request = async () => (await fetchBackend('/ucloud/ykt-basics/info', { headers: { 'Blade-Auth': 'old' } })).json()

  assert.deepEqual((await Promise.all([request(), request(), request()])).map((body) => body.data), ['new', 'new', 'new'])
  assert.equal(refreshes, 1)
  assert.equal(session.refreshToken, 'r1')
  assert.ok(session.expiresAt > Date.now() + 7000 * 1000)

  // 旧 token 发出的请求晚到 401，直接改用新 token，不再续期
  assert.equal((await request()).data, 'new')
  assert.equal(refreshes, 1)
  // 不带 Blade-Auth 的请求不参与续期
  assert.equal((await fetchBackend('/api/jwgl/courses', { method: 'POST' })).status, 401)
  assert.equal(refreshes, 1)
})

test('续期被拒时把 401 交回调用方，之后不再按时续期，重新登录后恢复', async (t) => {
  let now = 1_000_000
  let session = { token: 't', refreshToken: 'expired', expiresAt: null }
  const renewal = createTokenRenewal({ getSession: () => session, save: (next) => { session = next }, now: () => now })
  renewal.start()
  t.after(() => renewal.stop())
  let refreshes = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (isTokenRequest(url)) {
      refreshes++
      return Response.json({ error: 'invalid_grant' }, { status: 400 })
    }
    return Response.json({ code: 401 }, { status: 401 })
  })

  const response = await fetchBackend('/ucloud/ykt-basics/info', { headers: { 'Blade-Auth': 't' } })
  assert.equal(response.status, 401)
  assert.equal((await response.json()).code, 401)
  assert.equal(refreshes, 1)
  assert.equal(session.token, 't')

  session = { ...session, expiresAt: now }
  now += 2 * 60_000
  assert.equal(renewal.check(), undefined)
  renewal.reset()
  await renewal.check()
  assert.equal(refreshes, 2)
})

test('到期前 15 分钟才续期，服务暂不可用时一分钟后重试，续期途中退出则丢弃结果', async (t) => {
  let now = 1_000_000
  let session = { token: 't', refreshToken: 'r', expiresAt: now + 20 * 60_000 }
  const saved = []
  const renewal = createTokenRenewal({ getSession: () => session, save: (next) => { saved.push(next) }, now: () => now })
  let respond = () => new Response('busy', { status: 503 })
  let refreshes = 0
  t.mock.method(globalThis, 'fetch', async () => { refreshes++; return respond() })

  assert.equal(renewal.check(), undefined)
  now += 6 * 60_000
  await renewal.check()
  assert.equal(refreshes, 1)
  assert.equal(renewal.check(), undefined)

  now += 61_000
  respond = () => {
    session = { token: '', refreshToken: '', expiresAt: null }
    return Response.json({ access_token: 'late', expires_in: 7199 })
  }
  await renewal.check()
  assert.equal(refreshes, 2)
  assert.deepEqual(saved, [])
})
