import { open } from "node:fs/promises"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier } from "./vehicle-history.ts"

const source = "Управление дорог и транспорта Липецкой области"
const title = "Архив такси Липецкой области"
const sourceUrl = "https://transport-admlr.ru/regionalnye-reestry"
const maxBytes = 2 * 1024 * 1024

function dateOnly(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

function dateLabel(value: string) {
  return value.split("-").reverse().join(".")
}

export function createTaxiRegistry(payload: unknown) {
  const data = payload as Record<string, unknown> | null
  if (!data || !dateOnly(data.snapshotOn) || !Array.isArray(data.records) || !data.records.length) {
    throw new Error("Invalid taxi registry")
  }
  const snapshot = data.snapshotOn
  const snapshotField = { label: "Снимок реестра на дату", value: dateLabel(snapshot) }
  type Row = { number: string; plate: string; vin?: string; addedOn: string }
  const index = { plate: new Map<string, Row[]>(), vin: new Map<string, Row[]>() }
  for (const record of data.records) {
    const plate = parseHistoryIdentifier(record?.plate)
    const vin = parseHistoryIdentifier(record?.vin)
    if (typeof record?.number !== "string" || !/^(?:\d{2}_)?\d{1,8}$/.test(record.number) ||
      !dateOnly(record.addedOn) || record.addedOn > snapshot || plate?.type !== "plate" ||
      record.vin !== undefined && (vin?.type !== "vin" || !/[A-Z]/.test(vin.value) || !/\d/.test(vin.value))) {
      throw new Error("Invalid taxi registry row")
    }
    const row: Row = { number: record.number, addedOn: record.addedOn, plate: plate.value, vin: vin?.value }
    for (const type of ["plate", "vin"] as const) {
      const key = row[type]
      if (!key) continue
      const matches = index[type].get(key) ?? []
      matches.push(row)
      index[type].set(key, matches)
    }
  }
  return (query: HistoryIdentifier): HistoryCheck[] => {
    const rows = index[query.type].get(query.value) ?? []
    if (!rows.length && query.type === "plate" && query.value.slice(-2) !== "48") return [{
      title, source, status: "out_of_scope", fields: [snapshotField],
      summary: "Выгрузка относится к Липецкой области. Проверка реестра региона госномера не выполнена.",
    }]
    if (!rows.length) return [{
      title, source, status: "empty", searchedBy: query.type, fields: [snapshotField],
      summary: "Совпадений в опубликованном снимке Липецкой области нет. Другие регионы и более ранние записи этой проверкой не охвачены.",
    }]
    return rows.slice(0, 6).map((row) => ({
      title: `Запись такси № ${row.number}`, source, status: "found", searchedBy: query.type,
      summary: "Запись была действующей на дату регионального снимка. Текущий статус требует актуальной проверки.",
      archivedVin: query.type === "plate" ? row.vin : undefined,
      archivedPlate: query.type === "vin" ? row.plate : undefined,
      moreMatches: rows.length > 6 ? true : undefined,
      fields: [snapshotField, { label: "Дата внесения записи", value: dateLabel(row.addedOn) },
        ...(query.type === "plate" && row.vin ? [{ label: "VIN в реестре", value: row.vin }] : []),
        ...(query.type === "vin" ? [{ label: "Госномер на дату снимка", value: row.plate }] : [])],
      evidence: { href: sourceUrl, label: "Опубликованная выгрузка реестра" },
    }))
  }
}

async function loadRegistry(path: string) {
  const file = await open(path, "r")
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid taxi registry file")
    return createTaxiRegistry(JSON.parse(await file.readFile("utf8")))
  } finally {
    await file.close()
  }
}

let registry: Promise<ReturnType<typeof createTaxiRegistry>> | undefined

export async function findTaxiRegistry(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const path = process.env.VEHICLE_HISTORY_TAXI_PATH?.trim()
  if (!path) return []
  try {
    registry ??= loadRegistry(path).catch((error) => {
      registry = undefined
      throw error
    })
    return (await registry)(query)
  } catch {
    return [{ title, source, status: "unavailable", summary: "Не удалось прочитать опубликованный снимок реестра." }]
  }
}
