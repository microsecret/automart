// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { mentionsVehicleIdentifier } from "./vehicle-history-public-identifiers.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const origin = "https://mos-gorsud.ru"
const source = "Суды общей юрисдикции Москвы"
const title = "Упоминания в судебных актах"
const deadlineMs = 8_000
const resultLimit = 5
const documentPath = /^\/(?:mgs|rs\/[a-z0-9-]+)\/cases\/docs\/content\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function record(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}
}

export function parseMoscowCourtSearch(data: unknown, query: HistoryIdentifier) {
  const response = record(data)
  const total = typeof response.total === "string" && /^\d{1,8}$/.test(response.total) ? Number(response.total) : response.total
  if (response.success !== true || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 ||
    !Array.isArray(response.message) || response.message.length > total) throw new Error("Invalid court search response")
  const documents = new Map<string, HistoryCheck>()
  for (const result of response.message.slice(0, resultLimit)) {
    const { actDocuments } = record(result)
    if (!Array.isArray(actDocuments)) continue
    for (const candidate of actDocuments.slice(0, resultLimit)) {
      const document = record(candidate)
      if (typeof document.url !== "string" || !documentPath.test(document.url)) continue
      const snippet = typeof document.snippet === "string" ? document.snippet : record(document.snippet).snippetText
      if (typeof snippet !== "string") continue
      // Search highlighting wraps fragments of the same identifier in inline spans.
      const visible = snippet.replace(/<\/?span\b[^>]*>/gi, "").replace(/<[^>]+>|&nbsp;|&#160;|&#xa0;/gi, " ")
      if (!mentionsVehicleIdentifier(visible, query)) continue
      const date = typeof document.date === "string" ? document.date : record(document.date).snippetText
      const fields = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? [{ label: "Дата акта", value: date.split("-").reverse().join(".") }]
        : undefined
      const href = new URL(document.url, origin).href
      documents.set(href, {
        title: "Упоминание в судебном акте", source, status: "found", fields, searchedBy: query.type,
        summary: query.type === "plate"
          ? "Госномер указан в опубликованном фрагменте акта. Связь с текущим автомобилем и предмет спора требуют сверки."
          : "VIN указан в опубликованном фрагменте акта. Предмет спора можно проверить по документу.",
        evidence: { href, label: "Судебный акт" },
      })
    }
  }
  return { total, matches: [...documents.values()].slice(0, resultLimit) }
}

export async function searchMoscowCourtActs(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  try {
    const pool = configuredHistoryProxy("moscow-courts")
    const phrases = [query.value]
    if (query.type === "plate") phrases.push(query.value.replace(/^(.)(\d{3})(..)(\d{2,3})$/, "$1 $2 $3 $4"))
    const deadline = Date.now() + deadlineMs
    let candidates = false
    for (const phrase of phrases) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error("Court search deadline exceeded")
      const url = new URL("/search.php", origin)
      url.search = new URLSearchParams({ q: phrase, limit: String(resultLimit), offset: "0" }).toString()
      const data = pool ? await pool(remaining, (proxy, timeout) => readHistoryCurlJson(url, timeout, proxy, {}))
        : await readHistoryCurlJson(url, remaining, null, {})
      const { total, matches } = parseMoscowCourtSearch(data, query)
      if (matches.length) return matches
      candidates ||= total > 0
    }
    return [{ title, source, searchedBy: query.type, status: candidates ? "not_checked" : "empty", summary: candidates
      ? "Поиск предложил похожие акты. Точное совпадение идентификатора в опубликованных фрагментах не подтверждено."
      : "Поиск по опубликованным актам московских судов не вернул упоминаний этого идентификатора." }]
  } catch {
    return [{ title, source, status: "unavailable", summary: "Портал судов Москвы не вернул проверяемый ответ." }]
  }
}
