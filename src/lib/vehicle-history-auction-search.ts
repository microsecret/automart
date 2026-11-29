// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlHtml } from "./vehicle-history-proxy.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const source = "МЭТС"
const title = "Поиск лотов МЭТС"
const timeout = 8_000

function failed(): HistoryCheck {
  return { source, title, status: "unavailable", summary: "Площадка не вернула распознаваемый результат поиска." }
}

export function parseMetsSearch(html: string, link: URL): HistoryCheck {
  if (!/МЭТС\s*\|\s*Торги/i.test(html.match(/<title>\s*([^<]+)/i)?.[1] ?? "")) return failed()
  const text = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>|&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ")
  const rawCount = text.match(/Найдено лотов\s*:\s*(\d{1,8})(?!\d)/i)?.[1]
  const empty = /ничего не найдено/i.test(text)
  const count = rawCount === undefined ? undefined : Number(rawCount)
  const evidence = { href: link.href, label: "Открыть поиск на площадке" }
  if (count === 0 || count === undefined && empty) return {
    source, title, status: "empty", summary: "На площадке нет результатов полнотекстового поиска по этому ключу.", evidence,
  }
  if (!count || empty) return failed()
  return {
    source, title, status: "not_checked", summary: "Площадка нашла текстовые совпадения. Сверьте госномер или VIN в карточках лотов.",
    fields: [{ label: "Результатов поиска", value: String(count) }], evidence,
  }
}

export async function searchMetsAuctions(query: HistoryIdentifier): Promise<HistoryCheck> {
  const url = new URL("https://m-ets.ru/search")
  const key = Buffer.from(JSON.stringify({ lots: query.value })).toString("base64").replace(/=+$/, "")
  if (/[+/]/.test(key)) return failed()
  url.searchParams.set("q", key)
  try {
    const pool = configuredHistoryProxy("mets")
    const html = pool ? await pool(timeout, (proxy, remaining) => readHistoryCurlHtml(url, remaining, proxy))
      : await readHistoryCurlHtml(url, timeout, null)
    return parseMetsSearch(html, url)
  } catch {
    return failed()
  }
}
