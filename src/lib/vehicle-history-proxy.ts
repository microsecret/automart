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
import { execFile } from "node:child_process"


type ProxyScope = "registry" | "torgi" | "mets" | "atc" | "moscow-courts"
const pools = new Map<ProxyScope, { key: string; request: ReturnType<typeof createRegistryProxyPool> | null }>()

export function configuredHistoryProxy(scope: ProxyScope) {
  const current = process.env.VEHICLE_HISTORY_REGISTRY_PROXIES
  const legacy = process.env.VEHICLE_HISTORY_REGISTRY_PROXY
  const key = JSON.stringify([current, legacy])
  const existing = pools.get(scope)
  if (existing?.key === key) return existing.request
  const routes = parseRegistryProxies(current, legacy)
  const request = routes.length ? createRegistryProxyPool(routes) : null
  pools.set(scope, { key, request })
  return request
}

export async function readHistoryCurlBytes(
  url: URL,
  timeout: number,
  proxy: string | null,
  { token, caPath, jsonBody, maxBytes = 256 * 1024, accept = "application/json" }: {
    token?: string; caPath?: string; jsonBody?: Record<string, string>; maxBytes?: number
    accept?: "application/json" | "text/html" | "application/octet-stream"
  },
): Promise<Buffer> {
  if (token && !/^[\x21-\x7e]+$/.test(token)) throw new Error("Invalid source token settings")
  // curl receives URLs and credentials on stdin so they stay out of process arguments.
  const config = [
    `url = ${JSON.stringify(url.href)}`,
    ...(proxy ? [`proxy = ${JSON.stringify(proxy)}`] : []),
    ...(token ? [`header = ${JSON.stringify(`Authorization: Bearer ${token}`)}`] : []),
    ...(jsonBody ? ['header = "Content-Type: application/json"', `data = ${JSON.stringify(JSON.stringify(jsonBody))}`] : []),
    `header = "Accept: ${accept}"`,
  ].join("\n")
  return new Promise((resolve, reject) => {
    const child = execFile(process.platform === "win32" ? "curl.exe" : "/usr/bin/curl", [
      "--disable", "--config", "-", "--silent", "--fail",
      "--proto", "=https", "--noproxy", proxy ? "" : "*", "--max-time", String(timeout / 1000),
      "--connect-timeout", String(Math.min(4, timeout / 1000)),
      ...(caPath ? ["--cacert", caPath] : []),
      "--write-out", "\n%{http_code} %{http_connect} %{time_appconnect}",
    ], { encoding: "buffer", maxBuffer: maxBytes, timeout: timeout + 1_000, windowsHide: true }, (error, stdout) => {
      const statusAt = stdout.lastIndexOf(10)
      const [status, connect, tlsSeconds] = stdout.toString("ascii", statusAt + 1).split(" ").map(Number)
      if (error) {
        if (statusAt >= 0 && Number.isFinite(tlsSeconds) && registryConnectionFailed(Number(error.code), status, connect, tlsSeconds)) {
          return reject(new RegistryConnectionError("Source connection failed"))
        }
        return reject(new Error("Source request failed"))
      }
      if (statusAt < 0 || status < 200 || status >= 300 || !Number.isFinite(status)) return reject(new Error("Source request failed"))
      resolve(stdout.subarray(0, statusAt))
    })
    child.stdin?.on("error", () => { /* execFile reports process failure. */ })
    child.stdin?.end(config + "\n")
  })
}

export async function readHistoryCurlJson(
  url: URL, timeout: number, proxy: string | null, options: { token?: string; caPath?: string; maxBytes?: number; jsonBody?: Record<string, string> },
): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readHistoryCurlBytes(url, timeout, proxy, options)))
}

export async function readHistoryCurlHtml(url: URL, timeout: number, proxy: string | null, encoding?: "windows-1251"): Promise<string> {
  return new TextDecoder(encoding).decode(await readHistoryCurlBytes(url, timeout, proxy, { maxBytes: 512 * 1024, accept: "text/html" }))
}
