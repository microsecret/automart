// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlHtml } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle } from "./vehicle-history-public-identifiers.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const source = "МЭТС"
const title = "Поиск лотов МЭТС"
const timeout = 8_000

function failed(): HistoryCheck {
  return { source, title, status: "unavailable", summary: "Площадка не вернула распознаваемый результат поиска." }
}

function visibleText(html: string) {
  return html.replace(/<[^>]+>|&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ")
}

export function parseMetsSearch(html: string, query: HistoryIdentifier): HistoryCheck[] {
  if (!/МЭТС\s*\|\s*Торги/i.test(html.match(/<title>\s*([^<]+)/i)?.[1] ?? "")) return [failed()]
  const content = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
  const text = visibleText(content)
  const rawCount = text.match(/Найдено лотов\s*:\s*(\d{1,8})(?!\d)/i)?.[1]
  const empty = /ничего не найдено/i.test(text)
  const count = rawCount === undefined ? undefined : Number(rawCount)
  if (count === 0 || count === undefined && empty) return [{
    source, title, status: "empty", summary: "МЭТС не вернула лотов по этому идентификатору.",
  }]
  if (!count || empty) return [failed()]

  const cards = new Map<string, string>()
  let conflictingCards = false
  for (const match of content.matchAll(/<a\b([^>]*\bclass="[^"]*\bsearch-comp-item\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi)) {
    const id = match[1].match(/(?:^|\s)href="\/?(\d{4,8}-\d{1,6})"/i)?.[1]
    const description = match[2].match(/<div\b[^>]*class="description"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
    if (!id || !description) continue
    const visible = visibleText(description)
    const earlier = cards.get(id)
    if (earlier && earlier !== visible) conflictingCards = true
    else cards.set(id, visible)
  }
  const moreMatches = conflictingCards || count > cards.size || cards.size > 6 ? true : undefined
  const hits = [...cards].slice(0, 6).flatMap(([id, description]): HistoryCheck[] => {
    const vehicle = matchPublicVehicle(description, query)
    if (!vehicle) return []
    return [{
      source, title: `Лот МЭТС ${id}`, status: "found", moreMatches, ...vehicle,
      summary: "В описании лота указан этот идентификатор. Карточка фиксирует публикацию на площадке.",
      fields: vehicle.archivedVin ? [{ label: "VIN из описания лота", value: vehicle.archivedVin }]
        : vehicle.archivedPlate ? [{ label: "Госномер из описания лота", value: vehicle.archivedPlate }] : undefined,
      evidence: { href: `https://m-ets.ru/${id}`, label: "Карточка лота" },
    }]
  })
  return hits.length ? hits : [{
    source, title, status: "not_checked", summary: "МЭТС вернула текстовые совпадения. Тот же госномер или VIN в просмотренных карточках не подтверждён.",
    fields: [{ label: "Кандидатов в выдаче", value: String(count) }], moreMatches,
  }]
}

export async function searchMetsAuctions(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const url = new URL("https://m-ets.ru/search")
  const key = Buffer.from(JSON.stringify({ lots: query.value })).toString("base64").replace(/=+$/, "")
  if (/[+/]/.test(key)) return [failed()]
  url.searchParams.set("q", key)
  try {
    const pool = configuredHistoryProxy("mets")
    const html = pool ? await pool(timeout, (proxy, remaining) => readHistoryCurlHtml(url, remaining, proxy))
      : await readHistoryCurlHtml(url, timeout, null)
    return parseMetsSearch(html, query)
  } catch {
    return [failed()]
  }
}
