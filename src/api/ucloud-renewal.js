import { setBladeAuthRenewal } from './http.js'
import { refreshBladeToken } from './ucloud.js'

const RENEW_BEFORE_MS = 15 * 60 * 1000
const CHECK_INTERVAL_MS = 60 * 1000

export function readTokenClaims(token) {
  try {
    const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')), (char) => char.charCodeAt(0))
    const claims = JSON.parse(new TextDecoder().decode(bytes))
    return claims && typeof claims === 'object' ? claims : null
  } catch { return null }
}

// 有效期优先用学校返回的 expires_in，其次读 access_token（JWT）的 exp；都没有就只在遇到 401 时续期
export function readTokenExpiry(token, expiresIn, now = Date.now()) {
  if (Number(expiresIn) > 0) return now + Number(expiresIn) * 1000
  const exp = Number(readTokenClaims(token)?.exp)
  return exp > 0 ? exp * 1000 : null
}

export function isSameAccount(a, b) {
  const user = readTokenClaims(a)?.user_id
  return user !== undefined && user !== null && String(user) === String(readTokenClaims(b)?.user_id)
}

// 网页的 UCloud 登录续期，做法与命令行工具（agent/client.js）一致：
// - 到期前 15 分钟主动续期；每分钟按当前时间检查一次，电脑睡眠或标签页在后台也不会错过
// - 请求遇到 401 时续期一次再重发，并发请求共用同一次续期
// - 已被换下的旧 token 发出的请求遇到 401，直接改用新 token 重发
export function createTokenRenewal({ getSession, save, log = () => {}, now = Date.now }) {
  const retired = new Set()
  let pending = null
  let rejected = false
  let lastAttempt = 0
  let timer = null

  async function exchange() {
    const { token, refreshToken } = getSession()
    lastAttempt = now()
    const result = await refreshBladeToken(refreshToken)
    if (result.status >= 500 || result.status === 429) throw new Error('续期服务暂不可用')
    const current = getSession()
    // 续期期间退出或换了账号，结果作废
    if (current.token !== token || current.refreshToken !== refreshToken) return false
    const next = result.body?.access_token
    if (!result.ok || typeof next !== 'string' || !next) {
      rejected = true
      log('auth:renew-rejected', { status: result.status })
      return false
    }
    const rotated = typeof result.body.refresh_token === 'string' ? result.body.refresh_token : ''
    retired.add(token)
    save({ token: next, refreshToken: rotated || refreshToken, expiresAt: readTokenExpiry(next, result.body.expires_in, now()) })
    log('auth:renewed', { rotated: Boolean(rotated) })
    return true
  }

  function renew() {
    const { token, refreshToken } = getSession()
    if (!token || !refreshToken) return Promise.resolve(false)
    pending ||= exchange().finally(() => { pending = null })
    return pending
  }

  async function renewFor(used) {
    if (retired.has(used)) return getSession().token
    if (used !== getSession().token) return ''
    try { return (await renew()) ? getSession().token : '' } catch { return '' }
  }

  function check() {
    const { token, refreshToken, expiresAt } = getSession()
    if (!token || !refreshToken || !expiresAt || rejected || pending) return
    if (expiresAt - RENEW_BEFORE_MS > now() || now() - lastAttempt < CHECK_INTERVAL_MS) return
    return renew().catch((error) => log('auth:renew-failed', { message: error?.message }))
  }

  const onVisible = () => { if (globalThis.document?.visibilityState === 'visible') check() }

  return {
    renew,
    check,
    // 登录、退出或手动换凭证后调用：上一段会话的续期记录不再适用
    reset() { retired.clear(); rejected = false; lastAttempt = 0 },
    // 另一个标签页已经续期，这里换下的 token 同样按已续期处理
    retire(token) { if (token) retired.add(token) },
    start() {
      setBladeAuthRenewal(renewFor)
      timer = setInterval(check, CHECK_INTERVAL_MS)
      globalThis.document?.addEventListener('visibilitychange', onVisible)
      check()
    },
    stop() {
      setBladeAuthRenewal(null)
      clearInterval(timer)
      globalThis.document?.removeEventListener('visibilitychange', onVisible)
    },
  }
}
