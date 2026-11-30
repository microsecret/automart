import { execFile } from "node:child_process"
import { resolve } from "node:path"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlBytes, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { mentionsVehicleIdentifier, plateSearchKeys } from "./vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier } from "./vehicle-history.ts"
import type { HistoryCheck, HistoryIdentifier } from "./vehicle-history"

const origin = "https://mos-gorsud.ru"
const source = "Суды общей юрисдикции Москвы"
const title = "Упоминания в судебных актах"
const deadlineMs = 12_000
const resultLimit = 5
const documentLimit = 3
const documentPath = /^\/(?:mgs|rs\/[a-z0-9-]+)\/cases\/docs\/content\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const plateField = /(?:гос\.?\s*номер|гос\.?\s*рег\.?\s*знак|грз|государственный\s+(?:регистрационный\s+)?(?:номер|знак))\s*[:№#-]{0,2}\s*(?<plate>[АВЕКМНОРСТУХABEKMHOPCTYX]\s*\d{3}\s*[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[/–-]?\s*\d{2,3})(?![\p{L}\p{N}])/u
const vinField = /(?:идентификационный\s+номер\s*)?(?:\(\s*(?:vin|вин)\s*\)|vin|вин)\s*[:№#-]?\s*(?<vin>[A-HJ-NPR-Z0-9]{17})(?![\p{L}\p{N}])/u
const fieldSeparator = /[ \t,;()«»"–—-]{1,12}/
const adjacentFields = [
  new RegExp("(?<![\\p{L}\\p{N}])" + plateField.source + fieldSeparator.source + vinField.source, "giu"),
  new RegExp("(?<![\\p{L}\\p{N}])" + vinField.source + fieldSeparator.source + plateField.source, "giu"),
]
const insuranceDisputePattern = /(?<!\p{L})(?:по иску|с иском|исковое заявление|иск)\s[^.!?]{0,260}?(?:о взыскании|о выплате)\s+страхового\s+возмещения/iu
type CourtDocument = { href: string; date?: string; snippet: string }

function record(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}
}

function courtMention(document: CourtDocument, query: HistoryIdentifier, fullDocument: boolean, counterparts: Set<string>): HistoryCheck {
  const counterpart = counterparts.size === 1 ? [...counterparts][0] : undefined
  const fields = document.date ? [{ label: "Дата акта", value: document.date }] : []
  if (counterpart) fields.push({ label: query.type === "plate" ? "VIN из акта" : "Госномер из акта", value: counterpart })
  const searched = query.type === "plate" ? "Госномер" : "VIN"
  return {
    title: "Упоминание в судебном акте", source, status: "found", fields: fields.length ? fields : undefined, searchedBy: query.type,
    observedOn: document.date?.split(".").reverse().join("-"),
    archivedVin: query.type === "plate" ? counterpart : undefined, archivedPlate: query.type === "vin" ? counterpart : undefined,
    moreMatches: counterparts.size > 1 ? true : undefined,
    summary: (fullDocument ? searched + " указан в полном тексте опубликованного акта." : searched + " указан в опубликованном фрагменте акта.") +
      (counterpart ? " Пара относится к записи в судебном документе." : " Предмет спора можно сверить по документу."),
    evidence: { href: document.href, label: "Судебный акт" },
  }
}

export function verifyCourtDocument(document: CourtDocument, paragraphs: string[], query: HistoryIdentifier, fullDocument = true): HistoryCheck | null {
  if (!paragraphs.some((text) => mentionsVehicleIdentifier(text, query))) return null
  const candidates = new Set<string>()
  if (!fullDocument) return courtMention(document, query, false, candidates)
  // Nearby mentions may be about different cars. Only adjacent, explicitly labelled fields can provide a link.
  for (const paragraph of paragraphs) {
    for (const pattern of adjacentFields) {
      for (const { groups } of paragraph.matchAll(pattern)) {
        const vin = parseHistoryIdentifier(groups?.vin)
        const plate = parseHistoryIdentifier(groups?.plate)
        if (vin?.type !== "vin" || plate?.type !== "plate" || !/[A-Z]/.test(vin.value) || !/\d/.test(vin.value)) continue
        if (query.type === "plate" && plate.value === query.value) candidates.add(vin.value)
        if (query.type === "vin" && vin.value === query.value) candidates.add(plate.value)
      }
    }
  }
  const check = courtMention(document, query, fullDocument, candidates)
  if (!paragraphs.some((text) => insuranceDisputePattern.test(text))) return check
  return {
    ...check, title: "Упоминание в споре о страховом возмещении", category: "insurance_dispute",
    summary: `В тексте опубликованного акта указан ${query.type === "vin" ? "VIN" : "госномер"}. Документ касается спора о страховом возмещении. Факт и размер выплаты по этой записи не установлены.`,
  }
}

export function parseMoscowCourtSearch(data: unknown, query: HistoryIdentifier) {
  const response = record(data)
  const total = typeof response.total === "string" && /^\d{1,8}$/.test(response.total) ? Number(response.total) : response.total
  if (response.success !== true || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 ||
    !Array.isArray(response.message) || response.message.length > total) throw new Error("Invalid court search response")
  const documents = new Map<string, CourtDocument>()
  for (const result of response.message.slice(0, resultLimit)) {
    const { actDocuments } = record(result)
    if (!Array.isArray(actDocuments)) continue
    for (const candidate of actDocuments.slice(0, resultLimit)) {
      const document = record(candidate)
      if (typeof document.url !== "string" || !documentPath.test(document.url)) continue
      const snippet = typeof document.snippet === "string" ? document.snippet : record(document.snippet).snippetText
      // Search highlighting wraps fragments of the same identifier in inline spans.
      const visible = typeof snippet === "string"
        ? snippet.replace(/<\/?span\b[^>]*>/gi, "").replace(/<[^>]+>|&nbsp;|&#160;|&#xa0;/gi, " ") : ""
      const date = typeof document.date === "string" ? document.date : record(document.date).snippetText
      const href = new URL(document.url, origin).href
      const existing = documents.get(href)
      const displayDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split("-").reverse().join(".") : undefined
      if (!existing || (!mentionsVehicleIdentifier(existing.snippet, query) && mentionsVehicleIdentifier(visible, query))) {
        documents.set(href, { href, date: displayDate, snippet: visible })
      }
    }
  }
  const matches = [...documents.values()].flatMap((document) => {
    const check = verifyCourtDocument(document, [document.snippet], query, false)
    return check ? [check] : []
  }).slice(0, resultLimit)
  return { total, matches, documents: [...documents.values()] }
}

async function readCourtParagraphs(document: CourtDocument, deadline: number): Promise<string[]> {
  const remaining = deadline - Date.now() - 1_200
  if (remaining < 500) throw new Error("Court document deadline exceeded")
  const bytes = await readHistoryCurlBytes(new URL(document.href), Math.min(5_000, remaining), null, {
    accept: "application/octet-stream", maxBytes: 384 * 1024,
  })
  const python = process.platform === "win32" ? "python.exe" : "/usr/bin/python3"
  return new Promise((done, reject) => {
    const child = execFile(python, ["-I", resolve("scripts/read-vehicle-history-court-docx.py")], {
      timeout: 1_200, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
    }, (error, stdout) => {
      if (error) return reject(new Error("Court document not readable"))
      try {
        done(JSON.parse(stdout) as string[])
      } catch {
        reject(new Error("Court text not readable"))
      }
    })
    child.stdin?.on("error", () => { /* execFile reports process failure. */ })
    child.stdin?.end(bytes)
  })
}

export async function searchMoscowCourtActs(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  try {
    const pool = configuredHistoryProxy("moscow-courts")
    const phrases = [query.value]
    if (query.type === "plate") {
      phrases.push(query.value.replace(/^(.)(\d{3})(..)(\d{2,3})$/, "$1 $2 $3 $4"))
      const latin = plateSearchKeys(query.value).find((key) => /^[A-Z0-9]+$/.test(key))
      if (latin) phrases.push(latin)
    }
    const deadline = Date.now() + deadlineMs
    const searches = await Promise.allSettled(phrases.map(async (phrase) => {
      const url = new URL("/search.php", origin)
      url.search = new URLSearchParams({ q: phrase, limit: String(resultLimit), offset: "0" }).toString()
      const data = pool ? await pool(5_000, (proxy, timeout) => readHistoryCurlJson(url, timeout, proxy, {}))
        : await readHistoryCurlJson(url, 5_000, null, {})
      return parseMoscowCourtSearch(data, query)
    }))
    const answered = searches.flatMap((result) => result.status === "fulfilled" ? [result.value] : [])
    if (!answered.length) throw new Error("Court search did not respond")
    const matches = new Map<string, HistoryCheck>()
    const documents = new Map<string, CourtDocument>()
    for (const result of answered) {
      for (const check of result.matches) {
        const href = check.evidence?.href
        if (href && !matches.has(href)) matches.set(href, check)
      }
      for (const document of result.documents) if (!documents.has(document.href)) documents.set(document.href, document)
    }
    const first = [...documents.values()].filter(({ href }) => matches.has(href))
    const rest = [...documents.values()].filter(({ href }) => !matches.has(href))
    await Promise.allSettled([...first, ...rest].slice(0, documentLimit).map(async (document) => {
      const paragraphs = await readCourtParagraphs(document, deadline)
      const check = verifyCourtDocument(document, paragraphs, query)
      // Prefer the full document. Keep an exact snippet mention if it adds a distinct publication.
      if (check) matches.set(document.href, check)
    }))
    if (matches.size) return [...matches.values()].slice(0, resultLimit).map((check) => matches.size > resultLimit
      ? { ...check, moreMatches: true } : check)
    const candidates = answered.some(({ total }) => total > 0)
    if (!candidates && answered.length < phrases.length) throw new Error("Court search incomplete")
    return [{ title, source, searchedBy: query.type, status: candidates ? "not_checked" : "empty", summary: candidates
      ? "Поиск предложил похожие акты. В просмотренных актах и фрагментах точное совпадение не подтверждено."
      : "Поиск по опубликованным актам московских судов не вернул упоминаний этого идентификатора." }]
  } catch {
    return [{ title, source, status: "unavailable", summary: "Портал судов Москвы не вернул проверяемый ответ." }]
  }
}
