// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { mentionsVehicleIdentifier } from "./vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlHtml } from "./vehicle-history-proxy.ts"
import type { HistoryCheck } from "./vehicle-history"

const origin = "https://www.vtb-leasing.ru"
const source = "ВТБ Лизинг"
const title = "Витрина ВТБ Лизинга"
const lotPath = /^\/(?:market|auto\/probeg)\/[a-z0-9-]{1,220}\/?$/i
const item = /<div\s+class=(['"])t-search-item\1\s*>([\s\S]*?)<\/div>\s*<\/div>/gi

export function parseVtbLeasingSearch(html: string, vin: string) {
  if (!/<title[^>]*>\s*Поиск по сайту\s*<\/title>/iu.test(html)) throw new Error("Unrecognized VTB search")
  const links = new Set<string>()
  let candidates = false
  for (const match of html.matchAll(item)) {
    candidates = true
    const body = match[2]
    const path = body.match(/\bhref=(['"])([^'"]+)\1/i)?.[2]
    const preview = body.match(/<div\s+class=(['"])t-search-item-preview\1\s*>([\s\S]*)/i)?.[2]
    if (!path || !lotPath.test(path) || !preview) continue
    const text = preview.replace(/<[^>]*>/g, "")
    if (mentionsVehicleIdentifier(text, { type: "vin", value: vin })) links.add(origin + path)
  }
  const empty = !candidates && /ничего\s+не\s+найдено/iu.test(html)
  return { links: [...links].slice(0, 3), empty }
}

export function vtbLeasingCardMatches(html: string, vin: string) {
  for (const [meta] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\b(?:name|property)=(['"])(?:og:)?description\1/i.test(meta)) continue
    const content = meta.match(/\bcontent=(['"])([\s\S]*?)\1/i)?.[2] ?? ""
    const checked = content.match(/проверенный\s+VIN\s+([A-HJ-NPR-Z0-9]{17})(?![\p{L}\p{N}])/iu)?.[1]
    if (checked?.toUpperCase() === vin) return true
  }
  return false
}

export async function searchVtbLeasing(vin: string): Promise<HistoryCheck[]> {
  try {
    const url = new URL("/search/", origin)
    url.searchParams.set("q", vin)
    const { links, empty } = parseVtbLeasingSearch(await readHistoryCurlHtml(url, 5_000, "vtb"), vin)
    if (empty) return [{
      title, source, status: "empty", searchedBy: "vin", summary: "В текущей витрине не найдено публикаций по этому VIN.",
    }]
    const cards = await Promise.allSettled(links.map(async (href): Promise<HistoryCheck | null> =>
      vtbLeasingCardMatches(await readHistoryCurlHtml(new URL(href), 5_000, "vtb"), vin) ? {
        title: "Автомобиль в витрине ВТБ Лизинга", source, status: "found", searchedBy: "vin",
        summary: "Полный VIN указан в публичной карточке продажи ВТБ Лизинга. Статус договора лизинга нужно сверять отдельно.",
        evidence: { href, label: "Карточка автомобиля" },
      } : null))
    const matches = cards.flatMap((card) => card.status === "fulfilled" && card.value ? [card.value] : [])
    if (matches.length) return matches
    if (cards.some((card) => card.status === "rejected")) throw new Error("VTB cards unavailable")
    return [{ title, source, status: "not_checked", searchedBy: "vin",
      summary: "Полный VIN в доступных карточках витрины не подтверждён." }]
  } catch {
    return [{ title, source, status: "unavailable", searchedBy: "vin", summary: "Витрина не вернула проверяемый результат." }]
  }
}
