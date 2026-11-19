export const UCLOUD_ORIGIN = 'https://ucloud.bupt.edu.cn'
export const DEFAULT_UCLOUD_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36'

const API_ACCEPT = 'application/json, text/plain, */*'
const DOCUMENT_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'
const BUSINESS_HEADERS = [
  'authorization', 'blade-auth', 'tenant-id', 'identity',
  'content-type', 'content-length', 'content-md5',
  'range', 'if-range', 'if-match', 'if-none-match',
  'if-modified-since', 'if-unmodified-since', 'cache-control', 'pragma',
]

// Older supported Node releases cannot decode zstd through their bundled fetch.
const hasZstd = Number(globalThis.process?.versions?.undici?.split('.')[0]) >= 8
  && typeof globalThis.process?.getBuiltinModule?.('node:zlib')?.createZstdDecompress === 'function'
const ACCEPT_ENCODING = `gzip, deflate, br${hasZstd ? ', zstd' : ''}`

function browserHeaders(clientHeaders) {
  const client = new Headers(clientHeaders)
  const configured = globalThis.process?.env?.UCLOUD_USER_AGENT
  const candidate = configured || client.get('user-agent') || ''
  const isBrowser = /^Mozilla\/5\.0\b/.test(candidate)
    && /\b(?:Chrome|HeadlessChrome|Chromium|Firefox|Safari|Edg|OPR)\/[\d.]+$/.test(candidate)
  const userAgent = isBrowser ? candidate : DEFAULT_UCLOUD_USER_AGENT
  const language = client.get('accept-language')
  const result = new Headers({
    'User-Agent': userAgent,
    'Accept-Language': language && language !== '*' ? language : 'zh-CN,zh;q=0.9',
  })
  const chromium = userAgent.match(/\b(?:HeadlessChrome|Chrome|Chromium)\/(\d+)/)
  if (chromium) {
    const useClientHints = !configured && userAgent === candidate
    const platform = /Android/.test(userAgent) ? 'Android'
      : /Windows/.test(userAgent) ? 'Windows'
        : /Macintosh/.test(userAgent) ? 'macOS' : 'Linux'
    result.set('Sec-CH-UA', useClientHints && client.get('sec-ch-ua')
      || `"Not-A.Brand";v="99", "Google Chrome";v="${chromium[1]}", "Chromium";v="${chromium[1]}"`)
    result.set('Sec-CH-UA-Mobile', useClientHints && client.get('sec-ch-ua-mobile')
      || (/Mobile/.test(userAgent) ? '?1' : '?0'))
    result.set('Sec-CH-UA-Platform', useClientHints && client.get('sec-ch-ua-platform') || `"${platform}"`)
  }
  return result
}

// Only explicit business headers cross the proxy boundary. Browser context is
// rebuilt for the school origin; app cookies, forwarding chains and tracing do not.
export function ucloudHeaders(input, {
  clientHeaders = input, url = UCLOUD_ORIGIN, kind = 'api', method = 'GET',
} = {}) {
  const incoming = new Headers(input)
  const headers = browserHeaders(clientHeaders)
  for (const name of BUSINESS_HEADERS) {
    const value = incoming.get(name)
    if (value) headers.set(name, value)
  }
  const navigation = kind === 'navigation'
  const form = navigation && method.toUpperCase() === 'POST'
  const source = form ? new URL(url).origin : UCLOUD_ORIGIN
  headers.set('Accept', navigation ? DOCUMENT_ACCEPT : kind === 'api' ? API_ACCEPT : incoming.get('accept') || '*/*')
  // Fetch appends identity for Range itself; setting it here would duplicate it.
  if (!incoming.has('range')) headers.set('Accept-Encoding', ACCEPT_ENCODING)
  headers.set('Referer', form ? url : `${source}/`)
  headers.set('Sec-Fetch-Site', new URL(url).origin === source ? 'same-origin' : 'same-site')
  headers.set('Sec-Fetch-Mode', navigation ? 'navigate' : 'cors')
  headers.set('Sec-Fetch-Dest', navigation ? 'document' : 'empty')
  headers.set('Priority', navigation ? 'u=0, i' : 'u=1, i')
  if (!navigation || form) headers.set('Origin', source)
  if (navigation) {
    headers.set('Upgrade-Insecure-Requests', '1')
    headers.set('Cache-Control', 'no-cache')
    headers.set('Pragma', 'no-cache')
    // This input is supplied by the CAS service, never copied from an app request.
    if (form && incoming.get('cookie')) headers.set('Cookie', incoming.get('cookie'))
  }
  return headers
}
