// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlHtml } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle } from "./vehicle-history-public-identifiers.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const origin = "https://atctrade.ru"
const source = "Аукционный тендерный центр"
const title = "Публикации АТЦ"
const maxRows = 6

function unavailable(): HistoryCheck {
  return { title, source, status: "unavailable", summary: "Аукционный тендерный центр не вернул распознаваемый ответ." }
}

export function atcSearchUrl(query: HistoryIdentifier) {
  const encoded = query.value.replace(/[А-Я]/g, (letter) => `%${(letter.charCodeAt(0) - 0x410 + 0xc0).toString(16).toUpperCase()}`)
  const url = new URL("/etp/trade/list.html", origin)
  url.search = `subject=${encoded}&eventSubmit_doList=y`
  return url
}

export function parseAtcSearch(html: string, query: HistoryIdentifier): HistoryCheck[] {
  if (!/<title>\s*Аукционный тендерный центр(?:\s*[-|][^<]*)?\s*<\/title>/iu.test(html)) return [unavailable()]
  if (!/\bname\s*=\s*['"]subject['"]/i.test(html)) return [unavailable()]

  const content = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
  const rows = [...content.matchAll(/<tr\b([^>]*\bonclick\s*=\s*"[^"]*\/trade\/view\/purchase\/general\.html\?id=\d+[^"]*"[^>]*)>([\s\S]*?)<\/tr>/gi)]
  const records: HistoryCheck[] = []
  const seen = new Set<string>()
  const paged = /<a\b[^>]*href=['"][^'"]*[?&](?:amp;)?page=[2-9]\d*(?:[&#'"])/i.test(content)
  const moreMatches = rows.length > maxRows || paged ? true : undefined
  for (const [, attributes, body] of rows.slice(0, maxRows)) {
    const id = attributes.match(/['"]\/trade\/view\/purchase\/general\.html\?id=(\d{1,15})['"]/i)?.[1]
    const description = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)][2]?.[1]
    if (!id || !description) continue
    const text = description.replace(/<[^>]+>|&nbsp;|&#160;|&#xa0;/gi, " ").replace(/\s+/g, " ")
    for (const lot of text.split(/(?=Лот\s*№\s*\d)/iu)) {
      const pair = matchPublicVehicle(lot, query)
      if (!pair) continue
      const key = [id, pair.archivedVin, pair.archivedPlate].join("/")
      if (seen.has(key)) continue
      seen.add(key)
      records.push({
        title: "Публикация о торгах", source, status: "found", searchedBy: query.type, moreMatches, ...pair,
        summary: "Идентификатор указан в публичном описании лота. Сведения относятся к публикации о торгах.",
        fields: pair.archivedVin ? [{ label: "VIN из описания лота", value: pair.archivedVin }]
          : pair.archivedPlate ? [{ label: "Госномер из описания лота", value: pair.archivedPlate }] : undefined,
        evidence: { href: `${origin}/trade/view/purchase/general.html?id=${id}`, label: "Карточка торгов" },
      })
    }
  }
  if (records.length) return records.length <= maxRows ? records : records.slice(0, maxRows).map((check) => ({ ...check, moreMatches: true }))
  if (rows.length) return [{ title, source, status: "not_checked", searchedBy: query.type, moreMatches,
    summary: "Поиск вернул кандидатов. Точное совпадение в просмотренных лотах не подтверждено." }]
  return /Нет\s+торгов\s+в\s+данной\s+категории/iu.test(content)
    ? [{ title, source, status: "empty", searchedBy: query.type, summary: "Открытый поиск АТЦ не вернул торгов по этому идентификатору." }]
    : [unavailable()]
}

export async function searchAtcAuctions(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  try {
    const url = atcSearchUrl(query)
    const pool = configuredHistoryProxy("atc")
    const html = pool ? await pool(12_000, (proxy, remaining) => readHistoryCurlHtml(url, remaining, proxy, "windows-1251"))
      : await readHistoryCurlHtml(url, 12_000, null, "windows-1251")
    return parseAtcSearch(html, query)
  } catch {
    return [unavailable()]
  }
}
