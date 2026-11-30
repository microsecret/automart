// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { mentionsVehicleIdentifier } from "./vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlJson } from "./vehicle-history-proxy.ts"
import type { HistoryCheck } from "./vehicle-history"

const source = "Россельхозбанк"
const title = "Витрина банковского имущества"
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 })

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function unavailable(): HistoryCheck[] {
  return [{ title, source, status: "unavailable", searchedBy: "vin", summary: "Банк не вернул проверяемый ответ по VIN." }]
}

export function parseRshbListings(payload: unknown, vin: string): HistoryCheck[] {
  const { success, data, page } = record(payload)
  const total = record(page).totalElements
  if (success !== true || !Array.isArray(data) || typeof total !== "number" || !Number.isSafeInteger(total) || total < data.length) {
    return unavailable()
  }
  if (!total) return [{
    title, source, status: "empty", searchedBy: "vin", summary: "В текущей витрине нет публикаций по этому VIN.",
  }]

  const checks = data.slice(0, 5).flatMap((entry): HistoryCheck[] => {
    const lot = record(entry)
    const hasVin = [lot.header, lot.description].some((text) => typeof text === "string" && text.length <= 16_000 &&
      mentionsVehicleIdentifier(text, { type: "vin", value: vin }))
    if (!hasVin || typeof lot.code !== "string" || !/^\d{1,18}$/.test(lot.code)) return []
    const fields = [{ label: "Код публикации", value: lot.code }]
    if (typeof lot.price === "number" && Number.isFinite(lot.price) && lot.price > 0 && lot.price <= 1_000_000_000) {
      fields.push({ label: "Цена в публикации", value: money.format(lot.price) })
    }
    const date = typeof lot.publishDate === "string" && /^\d{4}-\d{2}-\d{2}T/.test(lot.publishDate) ? lot.publishDate.slice(0, 10) : null
    if (date) fields.push({ label: "Опубликовано", value: date.split("-").reverse().join(".") })
    const href = typeof lot.biddingUrl === "string" && /^https:\/\/bankrupt\.alfalot\.ru\/public\/(?:public-offers|auctions)\/lots\/view\/\d{1,15}\/?$/u.test(lot.biddingUrl)
      ? lot.biddingUrl : null
    return [{
      title: "Автомобиль в витрине Россельхозбанка", source, status: "found", searchedBy: "vin", fields,
      summary: "Полный VIN указан в открытой банковской публикации. Текущий статус залога проверяется по реестру ФНП.",
      evidence: href ? { href, label: "Публикация о торгах" } : undefined,
    }]
  })
  return checks.length ? checks : [{
    title, source, status: "not_checked", searchedBy: "vin", summary: "В просмотренных публикациях точное совпадение VIN не подтверждено.",
  }]
}

export async function searchRshbProperty(vin: string): Promise<HistoryCheck[]> {
  const url = new URL("https://vitrina-zalog.rshb.ru/api/v1/public/object")
  url.search = new URLSearchParams({ "filters.header": vin, "filters.categoryId": "1", page: "0", size: "5" }).toString()
  try {
    const caPath = process.env.VEHICLE_HISTORY_RSHB_CA?.trim() || undefined
    return parseRshbListings(await readHistoryCurlJson(url, 6_000, "rshb", { caPath }), vin)
  } catch {
    return unavailable()
  }
}
