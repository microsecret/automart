// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlJson } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle } from "./vehicle-history-public-identifiers.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const source = "Российский аукционный дом"
const title = "Поиск лотов РАД"
const catalog = "https://auction-house.ru"
const resultLimit = 6
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 })

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

function publicationUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512) return null
  const url = URL.canParse(value) ? new URL(value) : null
  return url?.origin === catalog && !url.username && !url.password && !url.search && !url.hash &&
    /^\/catalog\/dvizhimoe\/transport\/[a-z-]+\/[a-z0-9_-]+\/?$/i.test(url.pathname) ? catalog + url.pathname : null
}

function unavailable(query: HistoryIdentifier): HistoryCheck {
  return { title, source, status: "unavailable", searchedBy: query.type, summary: "Каталог РАД не вернул распознаваемый результат поиска." }
}

export function parseRadSearch(payload: unknown, query: HistoryIdentifier): HistoryCheck[] {
  const data = record(payload)
  if (!data || typeof data.hits !== "number" || !Number.isSafeInteger(data.hits) || data.hits < 0 || !Array.isArray(data.offers)) {
    return [unavailable(query)]
  }
  const { hits, offers } = data
  if (hits < offers.length) return [unavailable(query)]
  if (!hits) return [{
    title, source, status: "empty", searchedBy: query.type, summary: "Открытый каталог РАД не вернул лотов по этому идентификатору.",
  }]

  const records = new Map<string, HistoryCheck>()
  let incomplete = hits > offers.length || offers.length > resultLimit
  for (const value of offers.slice(0, resultLimit)) {
    const offer = record(value)
    const href = publicationUrl(offer?.url)
    if (!offer || !href || typeof offer.name !== "string" || !offer.name || offer.name.length > 4_096) {
      incomplete = true
      continue
    }
    const pair = matchPublicVehicle(offer.name, query)
    if (!pair) continue
    const fields: NonNullable<HistoryCheck["fields"]> = []
    if (pair.archivedVin) fields.push({ label: "VIN из публикации", value: pair.archivedVin })
    if (pair.archivedPlate) fields.push({ label: "Госномер из публикации", value: pair.archivedPlate })
    if ((offer.currency === "RUR" || offer.currency === "RUB") &&
      typeof offer.price === "number" && Number.isFinite(offer.price) && offer.price > 0 && offer.price <= 1_000_000_000) {
      fields.push({ label: "Цена в публикации", value: money.format(offer.price) })
    }
    records.set([href, pair.archivedVin, pair.archivedPlate].join("|"), {
      title: "Карточка торгов РАД", source, status: "found", searchedBy: query.type, ...pair, fields,
      summary: "Идентификатор явно указан в публичной карточке торгов.",
      evidence: { href, label: "Карточка лота" },
    })
  }
  const moreMatches = incomplete || undefined
  return records.size ? [...records.values()].map((check) => ({ ...check, moreMatches })) : [{
    title, source, status: "not_checked", searchedBy: query.type, moreMatches,
    summary: "Каталог РАД вернул кандидатов. Точное совпадение в просмотренных лотах не подтверждено.",
  }]
}

export async function searchRadAuctions(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const url = new URL("https://api4.searchbooster.io/api/02e71c87-96da-437b-8439-939be18599b0/search")
  url.searchParams.set("query", query.value)
  url.searchParams.set("limit", String(resultLimit))
  try {
    return parseRadSearch(await readHistoryCurlJson(url, 8_000, "rad", { maxBytes: 384 * 1024 }), query)
  } catch {
    return [unavailable(query)]
  }
}
