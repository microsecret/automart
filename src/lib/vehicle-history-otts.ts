import type { HistoryCheck } from "./vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { readHistoryCurlHtml } from "./vehicle-history-proxy.ts"

export const typeApprovalTitle = "Одобрения типа транспортного средства"
export const typeApprovalSource = "СертАвто · каталог ОТТС"

function cellText(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;?/gi, " ").replace(/\s+/g, " ").trim()
}

export function parseTypeApprovals(html: string, vin: string): HistoryCheck {
  const result = { title: typeApprovalTitle, source: typeApprovalSource }
  const table = /<table\b[^>]*\bdata-column-table=["']otts_columns["'][^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1]
  const rows = [...(table ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
    [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => cellText(cell[1])),
  )
  if (rows[0]?.[7] !== "VIN-код") {
    return { ...result, status: "unavailable", summary: "Каталог ОТТС не вернул распознаваемую таблицу." }
  }
  const records = new Map<string, Set<string>>()
  let readable = false
  let unreadable = false
  for (const cells of rows.slice(1)) {
    if (cells.length === 1 && cells[0].includes("По вашему запросу ничего не найдено.")) {
      readable = true
      continue
    }
    if (cells.length !== 10) {
      unreadable = true
      continue
    }
    const masks = cells[6].split(/[;,]/).map((mask) => mask.trim().toUpperCase())
      .filter((mask) => /^[A-HJ-NPR-Z0-9?*_]{17}$/.test(mask) && /^[A-HJ-NPR-Z0-9]{6}/.test(mask))
    if (!masks.length) {
      unreadable = true
      continue
    }
    readable = true
    if (!masks.some((mask) => [...mask].every((char, index) => "?*_".includes(char) || vin[index] === char))) continue
    const number = /^((?:ТС|ЕАЭС) [A-ZА-Я0-9 ./-]+?\.[A-ZА-Я]{2}\d{2}\.\d+(?:\.[A-ZА-Я]+\d*)*)\s+/u.exec(cells[0])?.[1]
    if (!number) {
      unreadable = true
      continue
    }
    const categories = records.get(number) ?? new Set<string>()
    for (const [, category, ecoClass] of cells[3].matchAll(/\b([A-Z]\d[A-Z]?)\s*\/\s*(\d)\b/g)) {
      categories.add(`${category} / ${ecoClass}`)
    }
    records.set(number, categories)
  }
  if (!records.size) {
    return readable && !unreadable
      ? { ...result, status: "empty", summary: "В выдаче каталога по префиксу VIN нет распознанных совпадений." }
      : { ...result, status: "unavailable", summary: "Каталог ОТТС не вернул распознаваемые записи." }
  }
  return {
    ...result, status: "found",
    summary: "Каталог нашёл заводские маски, подходящие к VIN. Сведения относятся к типу автомобиля. Характеристики машины можно сверить с ПТС.",
    fields: [...records].slice(0, 5).map(([value, categories]) => ({
      label: categories.size === 1 ? `ОТТС · категория и экокласс ${[...categories][0]}` : "ОТТС",
      value,
    })),
    evidence: { href: `https://sertauto.ru/baza-otts?vin=${vin.slice(0, 6)}`, label: "Записи каталога по префиксу VIN" },
  }
}

export async function findTypeApprovals(vin: string): Promise<HistoryCheck> {
  const url = new URL("https://sertauto.ru/baza-otts")
  url.searchParams.set("vin", vin.slice(0, 6))
  try {
    return parseTypeApprovals(await readHistoryCurlHtml(url, 8_000, "otts"), vin)
  } catch {
    return {
      title: typeApprovalTitle, source: typeApprovalSource, status: "unavailable",
      summary: "Каталог ОТТС не ответил через настроенный маршрут.",
    }
  }
}
