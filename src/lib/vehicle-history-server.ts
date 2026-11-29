import { execFile } from "node:child_process"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier, type HistoryReport } from "./vehicle-history.ts"

const MAX_SOURCE_BYTES = 256 * 1024
const PROVIDER = "AvtoVinCod"
type ProviderMethod = "gos2vin" | "accidents" | "pledge" | "score"
type JsonRecord = Record<string, unknown>
type HistorySources = {
  decode: (vin: string) => Promise<unknown>
  registry?: (method: ProviderMethod, identifier: string) => Promise<unknown>
}

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {}
}

function shortText(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 120) : Number.isFinite(value) ? String(value) : ""
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

async function readJson(url: URL, timeout: number, token?: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error("Source request failed")
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_SOURCE_BYTES) {
      await reader.cancel()
      throw new Error("Source response exceeds limit")
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"))
}

function readRegistryThroughProxy(url: URL, timeout: number, token: string, rawProxy: string): Promise<unknown> {
  const proxy = new URL(rawProxy)
  const hasExplicitPort = /^[a-z][a-z\d+.-]*:\/\/[^/?#]+:\d+\/?$/i.test(rawProxy)
  if (!["http:", "https:", "socks5:", "socks5h:"].includes(proxy.protocol)
    || !proxy.hostname || !hasExplicitPort || !["", "/"].includes(proxy.pathname) || proxy.search || proxy.hash
    || /\s/.test(rawProxy)
    || !/^[\x21-\x7e]+$/.test(token)) throw new Error("Invalid registry connection settings")
  // curl receives URLs and credentials on stdin so they stay out of process arguments.
  const config = [
    `url = ${JSON.stringify(url.href)}`,
    `proxy = ${JSON.stringify(rawProxy)}`,
    `header = ${JSON.stringify(`Authorization: Bearer ${token}`)}`,
    'header = "Accept: application/json"',
  ].join("\n")
  return new Promise((resolve, reject) => {
    const child = execFile(process.platform === "win32" ? "curl.exe" : "/usr/bin/curl", [
      "--disable", "--config", "-", "--silent", "--fail",
      "--proto", "=https", "--noproxy", "", "--max-time", String(timeout / 1000),
      "--write-out", "\n%{http_code}",
    ], { maxBuffer: MAX_SOURCE_BYTES, timeout: timeout + 1_000, windowsHide: true }, (error, stdout) => {
      if (error) return reject(new Error("Registry request failed"))
      const statusAt = stdout.lastIndexOf("\n")
      const status = Number(stdout.slice(statusAt + 1))
      if (statusAt < 0 || status < 200 || status >= 300 || !Number.isFinite(status)) return reject(new Error("Registry request failed"))
      try {
        resolve(JSON.parse(stdout.slice(0, statusAt)))
      } catch {
        reject(new Error("Invalid registry response"))
      }
    })
    child.stdin?.on("error", () => { /* execFile reports process failure. */ })
    child.stdin?.end(config + "\n")
  })
}

export const vehicleHistorySources: HistorySources = {
  decode: (vin) => readJson(new URL(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`), 9_000),
}

export function historyRegistryEnabled() {
  return process.env.VEHICLE_HISTORY_REGISTRY === "avtovincod" && Boolean(process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim())
}

export function configuredHistorySources(): HistorySources {
  const token = process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim()
  if (!historyRegistryEnabled() || !token) return vehicleHistorySources
  return {
    ...vehicleHistorySources,
    registry(method, identifier) {
      const url = new URL(`https://api.avtovincod.ru/${method}`)
      url.searchParams.set(method === "gos2vin" ? "plate" : "vin", identifier)
      const timeout = method === "gos2vin" ? 21_000 : 27_000
      const proxy = process.env.VEHICLE_HISTORY_REGISTRY_PROXY?.trim()
      return proxy ? readRegistryThroughProxy(url, timeout, token, proxy) : readJson(url, timeout, token)
    },
  }
}

function unavailable(title: string, source: string, summary = "Источник не вернул подтверждённый результат.") : HistoryCheck {
  return { title, source, status: "unavailable", summary }
}

function unchecked(title: string, summary: string, source = "Источник не подключён"): HistoryCheck {
  return { title, source, status: "not_checked", summary }
}

async function decodeVin(vin: string, sources: HistorySources): Promise<HistoryCheck> {
  const title = "Расшифровка VIN"
  const source = "NHTSA vPIC"
  try {
    const { Results } = record(await sources.decode(vin))
    const row = record(Array.isArray(Results) ? Results[0] : null)
    if (row.VIN !== vin) return unavailable(title, source)
    const keys = {
      Make: "Марка", Model: "Модель", ModelYear: "Модельный год",
      BodyClass: "Кузов", FuelTypePrimary: "Топливо", DisplacementL: "Объём двигателя, л", PlantCountry: "Страна сборки",
    }
    const fields = Object.entries(keys).flatMap(([key, label]) => {
      const value = shortText(row[key])
      const volume = key === "DisplacementL" ? Number(value) : NaN
      if (Number.isFinite(volume) && volume > 0) {
        return [{ label, value: new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(volume) }]
      }
      return value ? [{ label, value }] : []
    })
    if (!fields.length) return { title, source, status: "empty", summary: "В каталоге vPIC нет характеристик для этого VIN." }
    return {
      title, source, status: "found", fields,
      summary: row.ErrorCode === "0" ? "Характеристики из каталога производителя." : "Расшифровка частичная. Сверьте характеристики с документами.",
    }
  } catch {
    return unavailable(title, source)
  }
}

async function resolvePlate(plate: string, registry: NonNullable<HistorySources["registry"]>) {
  const title = "Связь госномера и VIN"
  try {
    const data = record(await registry("gos2vin", plate))
    if (data.success === 0 && data.status === "not_found") {
      return { vin: null, check: { title, source: PROVIDER, status: "empty", summary: "Источник не нашёл VIN по этому номеру. Введите VIN из документов." } as HistoryCheck }
    }
    const plateMatch = parseHistoryIdentifier(data.licensePlate)
    const vinMatch = parseHistoryIdentifier(data.vin)
    if (data.success === 1 && plateMatch?.type === "plate" && plateMatch.value === plate && vinMatch?.type === "vin") {
      return { vin: vinMatch.value, check: {
        title, source: PROVIDER, status: "found", summary: "Источник связал госномер с VIN. Сверьте VIN с документами автомобиля.",
        fields: [{ label: "Связанный VIN", value: vinMatch.value }],
      } as HistoryCheck }
    }
  } catch { /* A lookup failure never starts VIN queries. */ }
  return { vin: null, check: unavailable(title, PROVIDER, "Источник не подтвердил соответствие госномера и VIN. Введите VIN из документов.") }
}

const registryTitles = { accidents: "Архив ДТП", score: "Ограничения и розыск", pledge: "Реестр залогов" } as const

async function checkRegistry(method: keyof typeof registryTitles, vin: string, registry: NonNullable<HistorySources["registry"]>): Promise<HistoryCheck> {
  const title = registryTitles[method]
  const source = method === "pledge" ? "ФНП через AvtoVinCod" : PROVIDER
  try {
    const data = record(await registry(method, vin))
    if (data.success !== 1) return unavailable(title, source)
    if (method === "score") {
      if (data.found === 0) return unavailable(title, source, "VIN отсутствует в базе источника. Ограничения и розыск не проверены.")
      const status = record(data.status)
      if (data.found !== 1 || record(data.record).vin !== vin ||
        typeof status.restricted !== "boolean" || typeof status.wanted !== "boolean" || typeof status.spec_wanted !== "boolean" ||
        !Array.isArray(data.restrictions) || !Array.isArray(data.searches)) return unavailable(title, source)
      const restricted = status.restricted || data.restrictions.length > 0
      const wanted = status.wanted || status.spec_wanted || data.searches.length > 0
      return {
        title, source, status: restricted || wanted ? "found" : "empty",
        summary: restricted || wanted ? "В источнике есть отметки, которые стоит сверить перед покупкой." : "В ответе источника нет сведений об ограничениях или розыске.",
        fields: [{ label: "Ограничения", value: restricted ? "Есть отметка" : "Нет записей" }, { label: "Розыск", value: wanted ? "Есть отметка" : "Нет записей" }],
      }
    }
    if (record(data.query).vin !== vin) return unavailable(title, source)
    if (method === "pledge") {
      if (!count(data.found) || !count(data.active_count) || data.active_count > data.found) return unavailable(title, source)
      return {
        title, source, status: data.found > 0 ? "found" : "empty",
        summary: "Сведения относятся к реестру уведомлений о залоге. Наличие кредита проверяется отдельно.",
        fields: [{ label: "Всего уведомлений", value: String(data.found) }, { label: "Действующих залогов", value: String(data.active_count) }],
      }
    }
    if (data.notInArchive === true) return unavailable(title, source, "По этому VIN в архиве нет предыдущей проверки.")
    if (typeof data.hasAccidents !== "boolean" || !count(data.found) || data.hasAccidents !== (data.found > 0)) return unavailable(title, source)
    const fields = [{ label: "Записей о ДТП в архиве", value: String(data.found) }]
    if (typeof data.checkedAt === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(data.checkedAt)) {
      fields.push({ label: "Дата проверки источником", value: data.checkedAt })
    }
    if (Array.isArray(data.records)) {
      data.records.slice(0, 5).forEach((entry, index) => {
        const event = record(entry)
        const details = [event.date, event.type, event.region].map(shortText).filter(Boolean).join(" · ")
        if (details) fields.push({ label: `ДТП ${index + 1}`, value: details })
      })
    }
    return {
      title, source, status: data.hasAccidents ? "found" : "empty", fields,
      summary: "Источник вернул архивные данные. Новые или незарегистрированные аварии могут отсутствовать.",
    }
  } catch {
    return unavailable(title, source)
  }
}

export async function collectVehicleHistory(query: HistoryIdentifier, sources: HistorySources): Promise<HistoryReport> {
  const { registry } = sources
  const sections: HistoryReport["sections"] = {
    identity: [], traffic: [], insurance: [unchecked("Страховые случаи и полисы", "Автоматическая проверка страховой истории пока недоступна.")],
    listings: [unchecked("История объявлений", "Автоматическая проверка архивов объявлений пока недоступна.")],
    finance: [], specs: [],
  }
  let vin = query.type === "vin" ? query.value : null
  if (query.type === "vin") {
    sections.identity.push(unchecked("Госномер", "Проверка началась по VIN, указанному вами.", "Ввод пользователя"))
  } else if (registry) {
    const result = await resolvePlate(query.value, registry)
    vin = result.vin
    sections.identity.push(result.check)
  } else {
    sections.identity.push(unchecked("Связь госномера и VIN", "Поиск по госномеру пока недоступен. Введите VIN из документов."))
  }

  const noVin = "Для проверки нужен VIN из документов."
  const missingRegistry = "Автоматический доступ к этому источнику пока недоступен."
  const [specs, accidents, restrictions, pledge] = await Promise.all([
    vin ? decodeVin(vin, sources) : unchecked("Расшифровка VIN", noVin, "NHTSA vPIC"),
    vin && registry ? checkRegistry("accidents", vin, registry) : unchecked(registryTitles.accidents, vin ? missingRegistry : noVin),
    vin && registry ? checkRegistry("score", vin, registry) : unchecked(registryTitles.score, vin ? missingRegistry : noVin),
    vin && registry ? checkRegistry("pledge", vin, registry) : unchecked(registryTitles.pledge, vin ? missingRegistry : noVin),
  ])
  sections.specs.push(specs)
  sections.traffic.push(accidents, restrictions)
  sections.finance.push(pledge, unchecked("Кредит и лизинг", "Автоматическая проверка кредитов и лизинга пока недоступна."))
  return { query, vin, checkedAt: new Date().toISOString(), sections }
}
