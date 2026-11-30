import { open } from "node:fs/promises"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier } from "./vehicle-history.ts"

const catalogs = {
  auction_house: { label: "Российский аукционный дом", host: "auction-house.ru" },
  sberbank_ast: { label: "Сбербанк-АСТ", host: "utp.sberbank-ast.ru" },
  torgi_gov: { label: "ГИС «Торги»", host: "torgi.gov.ru" },
  alfaleasing: { label: "Альфа-Лизинг", host: "alfaleasing.ru" },
  avilon: { label: "Авилон", host: "avilon.ru" },
  rolf: { label: "РОЛЬФ", host: "www.rolf.ru" },
} as const

type Catalog = keyof typeof catalogs
type ArchiveRecord = { source: Catalog; vin?: string; plate?: string; url: string; indexedOn: string }
const archiveSource = "Архив проекта «Проверка Авто»"
const maxBytes = 4 * 1024 * 1024

function archiveRecord(value: unknown): ArchiveRecord | null {
  if (typeof value !== "object" || value === null) return null
  const row = value as Record<string, unknown>
  if (typeof row.source !== "string" || !Object.hasOwn(catalogs, row.source) ||
    typeof row.url !== "string" || typeof row.indexedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.indexedOn)) return null
  const source = row.source as Catalog
  const url = URL.canParse(row.url) ? new URL(row.url) : null
  if (url?.origin !== `https://${catalogs[source].host}` || url.username || url.password || url.hash || url.search) return null
  const vin = parseHistoryIdentifier(row.vin)
  const plate = parseHistoryIdentifier(row.plate)
  if (vin?.type !== "vin" && plate?.type !== "plate") return null
  return { source, vin: vin?.type === "vin" ? vin.value : undefined, plate: plate?.type === "plate" ? plate.value : undefined, url: url.href, indexedOn: row.indexedOn }
}

export function createVehicleArchive(payload: unknown) {
  if (!Array.isArray(payload) || !payload.length) throw new Error("Invalid vehicle archive")
  const records = { vin: new Map<string, ArchiveRecord[]>(), plate: new Map<string, ArchiveRecord[]>() }
  const sources = new Set<Catalog>()
  for (const entry of payload) {
    const record = archiveRecord(entry)
    if (!record) continue
    sources.add(record.source)
    for (const type of ["vin", "plate"] as const) {
      const key = record[type]
      if (!key) continue
      const rows = records[type].get(key) ?? []
      rows.push(record)
      records[type].set(key, rows)
    }
  }
  if (!sources.size) throw new Error("No valid vehicle archive records")

  return (query: HistoryIdentifier): HistoryCheck[] => {
    const seen = new Set<string>()
    const matches = (records[query.type].get(query.value) ?? []).filter(({ url, vin, plate }) => {
      const key = `${url} ${(query.type === "plate" ? vin : plate) ?? ""}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const results: HistoryCheck[] = matches.slice(0, 6).map((row, index) => ({
      title: `Архивная публикация ${index + 1}`, source: `${catalogs[row.source].label} · ${archiveSource}`, status: "found",
      summary: query.type === "plate" ? "Номер указан в архивной публикации. Текущая связь номера с VIN требует сверки."
        : "В архивной публикации найден этот VIN. Статус объявления и состояние автомобиля могли измениться.",
      archivedVin: query.type === "plate" ? row.vin : undefined,
      archivedPlate: query.type === "vin" ? row.plate : undefined,
      fields: [
        { label: "Дата сохранения записи", value: row.indexedOn.split("-").reverse().join(".") },
        ...(query.type === "plate" && row.vin ? [{ label: "VIN из публикации", value: row.vin }] : []),
        ...(query.type === "vin" && row.plate ? [{ label: "Госномер из публикации", value: row.plate }] : []),
      ],
      evidence: row.source === "alfaleasing" ? undefined : { href: row.url, label: "Архивная карточка" },
    }))
    if (matches.length > 6) {
      results.push({
        title: "Дополнительные совпадения", source: archiveSource, status: "found",
        summary: `Всего найдено публикаций: ${matches.length}. Показаны первые шесть.`,
        moreMatches: true,
      })
    }
    if (results.length) return results
    return [{
      title: "Архив торгов и объявлений", source: archiveSource, status: "empty",
      summary: "В сохранённых публикациях совпадений по этому идентификатору нет.",
      fields: [{ label: "Площадки в архиве", value: [...sources].map((source) => catalogs[source].label).join(", ") }],
    }]
  }
}

let loadedArchive: Promise<ReturnType<typeof createVehicleArchive>> | undefined

async function loadArchive(path: string) {
  const file = await open(path, "r")
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid vehicle archive size")
    return createVehicleArchive(JSON.parse(await file.readFile("utf8")))
  } finally {
    await file.close()
  }
}

export async function findArchivedPublications(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const path = process.env.VEHICLE_HISTORY_ARCHIVE_PATH?.trim()
  if (!path) return []
  try {
    loadedArchive ??= loadArchive(path).catch((error) => {
      loadedArchive = undefined
      throw error
    })
    return (await loadedArchive)(query)
  } catch {
    return [{ title: "Архив торгов и объявлений", source: archiveSource, status: "unavailable", summary: "Архив не ответил на запрос." }]
  }
}
