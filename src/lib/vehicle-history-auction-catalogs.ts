// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle, mentionsVehicleIdentifier } from "./vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlHtml, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const count = 5

function status(source: string, query: HistoryIdentifier, state: "empty" | "not_checked" | "unavailable", moreMatches?: true): HistoryCheck[] {
  return [{ title: "Поиск лотов", source, searchedBy: query.type, status: state, moreMatches,
    summary: state === "empty" ? "В ответе открытого каталога по этому ключу нет лотов."
      : state === "not_checked" ? "Каталог вернул кандидатов. В просмотренных карточках точное совпадение не подтверждено."
        : "Площадка не вернула проверяемый результат поиска." }]
}

function exactLot(source: string, query: HistoryIdentifier, texts: string[], evidence?: HistoryCheck["evidence"], id?: string): HistoryCheck | null {
  if (!texts.some((text) => mentionsVehicleIdentifier(text, query))) return null
  const pair = new Set(texts.flatMap((text) => {
    const result = matchPublicVehicle(text, query)
    const counterpart = query.type === "plate" ? result?.archivedVin : result?.archivedPlate
    return counterpart ? [counterpart] : []
  }))
  const counterpart = pair.size === 1 ? [...pair][0] : undefined
  const fields = id ? [{ label: "Номер лота", value: id }] : []
  if (counterpart) fields.push({ label: query.type === "plate" ? "VIN из лота" : "Госномер из лота", value: counterpart })
  return {
    title: "Публикация о торгах", source, searchedBy: query.type, status: "found", evidence,
    archivedVin: query.type === "plate" ? counterpart : undefined,
    archivedPlate: query.type === "vin" ? counterpart : undefined,
    moreMatches: pair.size > 1 ? true : undefined,
    fields: fields.length ? fields : undefined,
    summary: "Идентификатор указан в открытой публикации о торгах. Сведения относятся к этому лоту.",
  }
}

const fabrikant = "Фабрикант"
const fabrikantLot = /<a\b[^>]*href="(https:\/\/fabrikant\.ru\/v2\/trades\/procedure\/view\/[A-Za-z0-9_-]{6,80}\/?)"[^>]*>([\s\S]*?)<\/a>/gi

export function parseFabrikantSearch(html: string, query: HistoryIdentifier): HistoryCheck[] {
  if (!/<title[^>]*>\s*Поиск электронных торгов\s*<\/title>/iu.test(html)) return status(fabrikant, query, "unavailable")
  const visible = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
  const cards = new Map<string, string[]>()
  for (const [, href, body] of visible.matchAll(fabrikantLot)) {
    const text = body.replace(/<\/?(?:b|em|mark|span|strong)\b[^>]*>/gi, "").replace(/<[^>]+>|&nbsp;|&#160;|&#xa0;/gi, " ")
    const entries = cards.get(href) ?? []
    entries.push(text)
    cards.set(href, entries)
  }
  const incomplete = cards.size > count ? true : undefined
  const checks = [...cards].slice(0, count).flatMap(([href, texts]) => {
    const check = exactLot(fabrikant, query, texts, { href, label: "Карточка торгов" })
    return check ? [{ ...check, moreMatches: check.moreMatches || incomplete }] : []
  })
  if (checks.length) return checks
  if (!cards.size) return status(fabrikant, query, /ничего\s+не\s+найдено/iu.test(visible) ? "empty" : "unavailable")
  return status(fabrikant, query, "not_checked", incomplete)
}

export async function searchFabrikantAuctions(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const url = new URL("https://www.fabrikant.ru/procedure/search/sales")
  url.searchParams.set("query", query.value)
  try {
    return parseFabrikantSearch(await readHistoryCurlHtml(url, 8_000, "fabrikant"), query)
  } catch {
    return status(fabrikant, query, "unavailable")
  }
}

const rts = "РТС-тендер"

export function parseRtsSearch(data: unknown, query: HistoryIdentifier): HistoryCheck[] {
  if (!data || typeof data !== "object") return status(rts, query, "unavailable")
  const { totalCount, result } = data as Record<string, unknown>
  if (typeof totalCount !== "number" || !Number.isSafeInteger(totalCount) || totalCount < 0 ||
    !Array.isArray(result) || totalCount < result.length) return status(rts, query, "unavailable")
  if (!totalCount) return status(rts, query, "empty")
  const incomplete = totalCount > Math.min(count, result.length) ? true : undefined
  const checks = result.slice(0, count).flatMap((value: unknown) => {
    if (!value || typeof value !== "object") return []
    const { lotId, lotName, lotDescription } = value as Record<string, unknown>
    if (typeof lotId !== "string" || !/^\d{1,15}$/.test(lotId)) return []
    const texts = [lotName, lotDescription].flatMap((text) => typeof text === "string" && text.length <= 8_000 ? [text] : [])
    const check = exactLot(rts, query, texts, undefined, lotId)
    return check ? [{ ...check, moreMatches: check.moreMatches || incomplete }] : []
  })
  return checks.length ? checks : status(rts, query, "not_checked", incomplete)
}

export async function searchRtsAuctions(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const url = new URL("https://it2-gateway.rts-tender.ru/api/v2/Lots/grid/search")
  url.search = new URLSearchParams({ Offset: "0", Size: String(count) }).toString()
  try {
    return parseRtsSearch(await readHistoryCurlJson(url, 8_000, "rts", {
      jsonBody: { lotOrTradeNameOrNumberOrDescription: query.value },
    }), query)
  } catch {
    return status(rts, query, "unavailable")
  }
}
