import { NextResponse } from "next/server"
import { requireUser } from "@/lib/api-session-guard"
import { getClientIp, rateLimit, rateLimitHeaders } from "@/lib/rate-limit"
import { parseHistoryIdentifier } from "@/lib/vehicle-history"
import { collectVehicleHistory, configuredHistorySources, vehicleHistorySources } from "@/lib/vehicle-history-server"
import { findPlatePublications, findVehiclePublications } from "@/lib/vehicle-history-publications"
import { findTaxiRegistry } from "@/lib/vehicle-history-taxi"
import { searchMoscowCourtActs } from "@/lib/vehicle-history-courts"
import { searchRshbProperty } from "@/lib/vehicle-history-rshb"
import { searchVtbLeasing } from "@/lib/vehicle-history-vtb"

export const runtime = "nodejs"
export const maxDuration = 55

const activeUsers = new Set<string>()
const noStore = { "Cache-Control": "private, no-store" }
const MAX_PAYLOAD_BYTES = 512
const THROTTLE_WINDOW = 15 * 60_000

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...noStore, ...headers } })
}

async function readIdentifier(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_PAYLOAD_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
    return parseHistoryIdentifier(JSON.parse(Buffer.concat(chunks).toString("utf8"))?.identifier)
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return reply({ error: "Откройте проверку на LeWheel." }, 403)
  }
  const auth = await requireUser()
  if (auth.denied) return reply({ error: "Войдите в LeWheel, чтобы проверить автомобиль." }, 401)
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply({ error: "Запрос должен быть в формате JSON." }, 415)
  }

  const ipLimit = rateLimit(`vehicle-history:ip:${getClientIp(request)}`, { windowMs: THROTTLE_WINDOW, maxRequests: 24 })
  if (!ipLimit.success) return reply({ error: "Слишком много запросов. Попробуйте позже." }, 429, rateLimitHeaders(ipLimit))
  const query = await readIdentifier(request)
  if (!query) return reply({ error: "Введите VIN из 17 символов или российский госномер легкового автомобиля." }, 400)
  const publicSources = {
    publications: findVehiclePublications, platePublications: findPlatePublications,
    taxiRegistry: findTaxiRegistry, courts: searchMoscowCourtActs,
    publicFinance: async (vin: string) => (await Promise.all([searchVtbLeasing(vin), searchRshbProperty(vin)])).flat(),
  }
  const sources = { ...configuredHistorySources(), ...publicSources }

  if (activeUsers.has(auth.userId) || activeUsers.size >= 4) {
    return reply({ error: "Идут проверки. Повторите запрос через несколько секунд." }, 429, { "Retry-After": "5" })
  }
  const userLimit = rateLimit(`vehicle-history:user:${auth.userId}`, { windowMs: THROTTLE_WINDOW, maxRequests: 5 })
  if (!userLimit.success) return reply({ error: "Пять проверок за 15 минут уже выполнены. Попробуйте позже." }, 429, rateLimitHeaders(userLimit))

  activeUsers.add(auth.userId)
  try {
    if (sources.registry) {
      const budget = rateLimit("vehicle-history:registry-checks", { windowMs: 24 * 60 * 60_000, maxRequests: 20 })
      if (!budget.success) return reply(await collectVehicleHistory(query, {
        ...vehicleHistorySources, ...publicSources, registryPaused: true,
      }))
    }
    return reply(await collectVehicleHistory(query, sources))
  } finally {
    activeUsers.delete(auth.userId)
  }
}
