const proxyCooldownMs = 5 * 60_000

export class RegistryConnectionError extends Error {}

export function parseRegistryProxies(list: string | undefined, legacy: string | undefined) {
  const raw = list?.trim() || legacy?.trim()
  if (!raw) return []
  const routes = [...new Set(raw.split(",").map((entry) => entry.trim()))]
  if (routes.length > 4) throw new Error("Too many registry proxy routes")
  for (const route of routes) {
    let url: URL
    try {
      url = new URL(route)
    } catch {
      throw new Error("Invalid registry proxy route")
    }
    if (!["http:", "https:", "socks5:", "socks5h:"].includes(url.protocol)
      || !url.hostname || !["", "/"].includes(url.pathname) || url.search || url.hash
      || !/^[a-z][a-z\d+.-]*:\/\/[^/?#]+:\d+\/?$/i.test(route) || /\s/.test(route)) {
      throw new Error("Invalid registry proxy route")
    }
  }
  return routes
}

export function registryConnectionFailed(code: number, status: number, connect: number, tlsSeconds: number) {
  if (status !== 0 || tlsSeconds !== 0) return false
  return [5, 7, 28, 97].includes(code) || [407, 502, 503, 504].includes(connect)
}

export function createRegistryProxyPool(routes: string[], now = Date.now) {
  const unavailable = new Map<string, number>()

  return async function request<T>(timeout: number, attempt: (proxy: string, remainingMs: number) => Promise<T>): Promise<T> {
    const deadline = now() + timeout
    let attempts = 0
    for (const route of routes) {
      const start = now()
      if (start >= deadline || attempts === 2) break
      if ((unavailable.get(route) ?? 0) > start) continue
      attempts++
      try {
        return await attempt(route, deadline - start)
      } catch (error) {
        // Only a request that never established origin TLS can be replayed safely.
        if (!(error instanceof RegistryConnectionError)) throw error
        unavailable.set(route, now() + proxyCooldownMs)
      }
    }
    throw new RegistryConnectionError("Registry proxy unavailable")
  }
}
