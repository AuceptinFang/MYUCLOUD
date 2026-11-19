const navigationDispatcher = (dispatcher) => ({
  dispatch(options, handler) {
    const input = options.headers
    const pairs = Array.isArray(input) && !Array.isArray(input[0])
      ? Array.from({ length: input.length / 2 }, (_, i) => [input[i * 2], input[i * 2 + 1]])
      : input
    const headers = new Headers(pairs)
    // Fetch rewrites this field from Request.mode, which cannot be 'navigate'
    // through its public constructor. Apply it at the supported dispatch boundary.
    headers.set('Sec-Fetch-Mode', 'navigate')
    return dispatcher.dispatch({ ...options, headers: Object.fromEntries(headers) }, handler)
  },
})

export async function fetchUcloud(input, options) {
  const headers = new Headers(options?.headers || input.headers)
  if (headers.get('Sec-Fetch-Mode') !== 'navigate') return fetch(input, options)
  // Headers initializes Node's bundled Undici. Use its versioned dispatcher
  // registry directly: the legacy v1 adapter forces HTTP/1.1 on v2 runtimes.
  // Do not replace the global pool or lose configured proxies/custom dispatchers.
  const dispatcher = options?.dispatcher
    || globalThis[Symbol.for('undici.globalDispatcher.2')]
    || globalThis[Symbol.for('undici.globalDispatcher.1')]
  if (typeof dispatcher?.dispatch !== 'function') throw new Error('当前 Node 运行时不支持 UCloud 导航请求适配')
  return fetch(input, {
    ...options,
    dispatcher: navigationDispatcher(dispatcher),
  })
}
