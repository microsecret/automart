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
type ArchiveVehicle = { make?: string; model?: string; year?: number; mileage?: number; price?: number }
type ArchiveRecord = { source: Catalog; vin?: string; plate?: string; url: string; indexedOn: string; vehicle?: ArchiveVehicle }
const archiveSource = "Архив проекта «Проверка Авто»"
const maxBytes = 4 * 1024 * 1024
const numberFormat = new Intl.NumberFormat("ru-RU")
const priceFormat = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 })

function parseArchiveVehicle(value: unknown): ArchiveVehicle | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const fields = value as Record<string, unknown>
  const label = (candidate: unknown) => typeof candidate === "string" && /^[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 .()/-]{0,47}$/.test(candidate) ? candidate : undefined
  const quantity = (candidate: unknown, min: number, max: number) => typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= min && candidate <= max ? candidate : undefined
  return {
    make: label(fields.make), model: label(fields.model), year: quantity(fields.year, 1900, 2099),
    mileage: quantity(fields.mileage, 0, 9_999_999), price: quantity(fields.price, 1, 999_999_999),
  }
}

function archiveRecord(value: unknown): ArchiveRecord | null {
  if (typeof value !== "object" || value === null) return null
  const row = value as Record<string, unknown>
  if (typeof row.source !== "string" || !Object.hasOwn(catalogs, row.source) ||
    typeof row.url !== "string" || row.url.length > 512 || typeof row.indexedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.indexedOn)) return null
  const source = row.source as Catalog
  const url = URL.canParse(row.url) ? new URL(row.url) : null
  if (url?.origin !== `https://${catalogs[source].host}` || url.username || url.password || url.hash || url.search) return null
  const vin = typeof row.vin === "string" && /[a-z]/i.test(row.vin) && /\d/.test(row.vin) ? parseHistoryIdentifier(row.vin) : null
  const plate = parseHistoryIdentifier(row.plate)
  if (vin?.type !== "vin" && plate?.type !== "plate") return null
  return { source, vin: vin?.type === "vin" ? vin.value : undefined, plate: plate?.type === "plate" ? plate.value : undefined,
    url: url.href, indexedOn: row.indexedOn, vehicle: parseArchiveVehicle(row.vehicle) }
}

export function createVehicleArchive(payload: unknown) {
  if (!Array.isArray(payload) || !payload.length) throw new Error("Invalid vehicle archive")
  const records = { vin: new Map<string, ArchiveRecord[]>(), plate: new Map<string, ArchiveRecord[]>() }
  const coverage = new Map<Catalog, { vin: number; plate: number }>()
  for (const entry of payload) {
    const record = archiveRecord(entry)
    if (!record) continue
    const totals = coverage.get(record.source) ?? { vin: 0, plate: 0 }
    coverage.set(record.source, totals)
    for (const type of ["vin", "plate"] as const) {
      const key = record[type]
      if (!key) continue
      totals[type]++
      const rows = records[type].get(key) ?? []
      rows.push(record)
      records[type].set(key, rows)
    }
  }
  if (!coverage.size) throw new Error("No valid vehicle archive records")

  return (query: HistoryIdentifier): HistoryCheck[] => {
    const opposite = query.type === "plate" ? "vin" : "plate"
    const seen = new Set<string>()
    const matches = (records[query.type].get(query.value) ?? []).filter(({ url, vin, plate }) => {
      const key = `${url} ${(query.type === "plate" ? vin : plate) ?? ""}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const leading = new Map<string, ArchiveRecord>()
    for (const row of matches) {
      const identifier = row[opposite]
      if (identifier && !leading.has(identifier)) leading.set(identifier, row)
    }
    const priority = new Set(leading.values())
    const results: HistoryCheck[] = [...priority, ...matches.filter((row) => !priority.has(row))].slice(0, 6).map((row, index) => ({
      title: `Архивная публикация ${index + 1}`, source: `${catalogs[row.source].label} · ${archiveSource}`, status: "found",
      summary: query.type === "plate" ? "Номер указан в архивной публикации. Текущая связь номера с VIN требует сверки."
        : "В архивной публикации найден этот VIN. Статус объявления и состояние автомобиля могли измениться.",
      archivedVin: query.type === "plate" ? row.vin : undefined,
      archivedPlate: query.type === "vin" ? row.plate : undefined,
      vehicleName: row.vehicle?.make && row.vehicle.model && row.vehicle.year
        ? `${row.vehicle.make} ${row.vehicle.model} · ${row.vehicle.year}` : undefined,
      fields: [
        { label: "Дата сохранения записи", value: row.indexedOn.split("-").reverse().join(".") },
        ...(query.type === "plate" && row.vin ? [{ label: "VIN из публикации", value: row.vin }] : []),
        ...(query.type === "vin" && row.plate ? [{ label: "Госномер из публикации", value: row.plate }] : []),
        ...(row.vehicle?.make ? [{ label: "Марка из публикации", value: row.vehicle.make }] : []),
        ...(row.vehicle?.model ? [{ label: "Модель из публикации", value: row.vehicle.model }] : []),
        ...(row.vehicle?.year ? [{ label: "Год выпуска из публикации", value: String(row.vehicle.year) }] : []),
        ...(row.vehicle?.mileage != null ? [{ label: "Пробег из публикации", value: `${numberFormat.format(row.vehicle.mileage)} км` }] : []),
        ...(row.vehicle?.price != null ? [{ label: "Цена на дату сохранения", value: priceFormat.format(row.vehicle.price) }] : []),
      ],
      evidence: row.source === "alfaleasing" ? undefined : { href: row.url, label: "Архивная карточка" },
    }))
    if (matches.length > 6) {
      results.push({
        title: "Дополнительные совпадения", source: archiveSource, status: "found",
        summary: `Всего найдено публикаций: ${matches.length}. Показаны первые шесть.`,
        moreMatches: leading.size > 6 ? true : undefined,
      })
    }
    if (results.length) return results
    return [{
      title: "Архив торгов и объявлений", source: archiveSource, status: "empty",
      summary: "В сохранённых публикациях совпадений по этому идентификатору нет. Счётчики показывают, какие площадки можно проверить по введённому ключу.",
      fields: [...coverage].map(([source, totals]) => ({ label: catalogs[source].label,
        value: totals[query.type] ? `${numberFormat.format(totals[query.type])} · ${query.type === "plate" ? "есть госномер" : "есть VIN"}`
          : query.type === "plate" ? "Архив только по VIN" : "В архиве нет VIN",
      })),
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
