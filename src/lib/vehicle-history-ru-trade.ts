// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlHtml } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle, plateSearchKeys } from "./vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { vehicleHistoryIsoDate } from "./vehicle-history-registration.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const origin = "https://ru-trade24.ru"
const source = "Ru-Trade24"
const title = "Публикации Ru-Trade24"
const searchDeadlineMs = 8_000
const maxHits = 6

function missingResult(): HistoryCheck {
  return { source, title, status: "unavailable", summary: "Площадка не вернула распознаваемую страницу поиска." }
}

function textOnly(html: string) {
  return html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>|&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ").trim()
}

export function parseRuTradeSearch(html: string, query: HistoryIdentifier, searchKey: string): HistoryCheck[] {
  const content = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, " ")
  const echo = /<input\b[^>]*\bname="searchbox"[^>]*\bvalue="([^"]*)"/i.exec(content)?.[1]
  const resultTab = /<div\b[^>]*\bid="taball"[^>]*>([\s\S]*?)<div\s+class="paging"[^>]*>([\s\S]*?)<\/div>/i.exec(content)
  if (!/<h1>\s*Результат поиска\s*<\/h1>/i.test(content) || echo !== searchKey || !resultTab) return [missingResult()]
  const [, listing, paging] = resultTab
  const cards = listing.split(/<div\b[^>]*\bclass="[^"]*\btrade-card\s*"[^>]*>/i).slice(1)
  if (!cards.length) {
    const empty = textOnly(listing) === "Здесь будут актуальные торги Здесь будут старые торги"
    return empty && paging.trim() === ""
      ? [{ source, title, status: "empty", searchedBy: query.type, summary: "В выдаче площадки по этому идентификатору лотов нет." }]
      : [missingResult()]
  }

  let partial = /\bpaging__link\b(?![^"]*--active)/i.test(paging)
  const hits: HistoryCheck[] = []
  for (const card of cards) {
    const path = /\bhref="(\/bidding\/AnounsmentDetails\/\d{1,12})"/i.exec(card)?.[1]
    const descriptions = [...card.matchAll(/<div\b[^>]*\bid="(desc\d{1,12})"[^>]*>([\s\S]*?)<\/div>/gi)]
    const lotCount = card.match(/\bdata-target="#desc\d{1,12}"/gi)?.length ?? 0
    if (!path || !descriptions.length || descriptions.length !== lotCount || new Set(descriptions.map((match) => match[1])).size !== lotCount) {
      partial = true
      continue
    }
    for (const [, , description] of descriptions) {
      const vehicle = matchPublicVehicle(textOnly(description), query)
      if (!vehicle) continue
      hits.push({
        source, title: "Автомобиль в лоте Ru-Trade24", status: "found", searchedBy: query.type, ...vehicle,
        summary: "Идентификатор указан в описании отдельного лота. Публикация фиксирует сведения на момент торгов.",
        fields: vehicle.archivedVin ? [{ label: "VIN из описания лота", value: vehicle.archivedVin }]
          : vehicle.archivedPlate ? [{ label: "Госномер из описания лота", value: vehicle.archivedPlate }] : undefined,
        evidence: { href: origin + path, label: "Извещение о торгах" },
      })
    }
  }
  const moreMatches = partial || hits.length > maxHits ? true : undefined
  return hits.length ? hits.slice(0, maxHits).map((hit) => ({ ...hit, moreMatches })) : [{
    source, title, status: "not_checked", searchedBy: query.type, moreMatches,
    summary: "Площадка вернула текстовые совпадения. В просмотренных лотах точное совпадение не подтверждено.",
  }]
}

export function parseRuTradePublicationDate(html: string) {
  const date = /<label\b[^>]*\bfor="MsgPublishDateEfr"[^>]*>[^<]*<\/label>\s*<div\b[^>]*>\s*(\d{2})\.(\d{2})\.(\d{4})\s*<\/div>/i.exec(html)
  return date ? vehicleHistoryIsoDate(`${date[3]}-${date[2]}-${date[1]}`) ?? undefined : undefined
}

export async function searchRuTrade(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const deadline = Date.now() + searchDeadlineMs
  const keys = query.type === "plate" ? plateSearchKeys(query.value)
    .filter((key) => key === key.toUpperCase() && !/[\s/]/.test(key)) : [query.value]
  const results = (await Promise.all(keys.map(async (key) => {
    const url = new URL("/query/Index", origin)
    url.searchParams.set("searchbox", key)
    try {
      return parseRuTradeSearch(await readHistoryCurlHtml(url, 5_000, "ru-trade"), query, key)
    } catch {
      return [missingResult()]
    }
  }))).flat()
  const hits = results.filter(({ status }) => status === "found")
  if (!hits.length) return [results.find(({ status }) => status === "unavailable")
    ?? results.find(({ status }) => status === "not_checked") ?? results[0]]
  const unique = new Map(hits.map((hit) => [JSON.stringify([hit.evidence?.href, hit.archivedVin, hit.archivedPlate]), hit]))
  const moreMatches = unique.size > maxHits || results.some((hit) => hit.moreMatches || hit.status === "unavailable") ? true : undefined
  const dates = new Map<string, Promise<string | undefined>>()
  return Promise.all([...unique.values()].slice(0, maxHits).map(async (hit) => {
    const href = hit.evidence?.href
    const remaining = deadline - Date.now()
    if (!href || remaining < 500) return { ...hit, moreMatches }
    let date = dates.get(href)
    if (!date && dates.size < 3) {
      date = readHistoryCurlHtml(new URL(href), remaining, "ru-trade").then(parseRuTradePublicationDate).catch(() => undefined)
      dates.set(href, date)
    }
    const observedOn = await date
    return { ...hit, moreMatches, ...(observedOn ? {
      observedOn, fields: [...(hit.fields ?? []), { label: "Дата публикации в ЕФРСБ", value: observedOn.split("-").reverse().join(".") }],
    } : {}) }
  }))
}
