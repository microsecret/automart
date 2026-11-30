import { open } from "node:fs/promises"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier } from "./vehicle-history.ts"

const registries = {
  lipetsk: {
    source: "Управление дорог и транспорта Липецкой области", title: "Архив такси Липецкой области",
    sourceUrl: "https://transport-admlr.ru/regionalnye-reestry", codes: ["48"], pathSetting: "VEHICLE_HISTORY_TAXI_PATH",
  },
  bashkiria: {
    source: "Минтранс Республики Башкортостан", title: "Реестр легковых такси Башкортостана",
    sourceUrl: "https://transport.bashkortostan.ru/documents/active/560267/", codes: ["02", "102", "702"],
    pathSetting: "VEHICLE_HISTORY_TAXI_BASHKIRIA_PATH",
  },
  spb: {
    source: "Комитет по транспорту Санкт-Петербурга", title: "Реестр легковых такси Санкт-Петербурга",
    sourceUrl: "https://www.gov.spb.ru/gov/otrasl/c_transport/taxi/", codes: ["78", "98", "178", "198", "778"],
    pathSetting: "VEHICLE_HISTORY_TAXI_SPB_PATH",
  },
  tatarstan: {
    source: "Миндортранс Республики Татарстан", title: "Архив разрешений такси Татарстана",
    sourceUrl: "https://mindortrans.tatarstan.ru/reestr-vidannih-razresheniy.htm", codes: ["16", "116", "716"],
    pathSetting: "VEHICLE_HISTORY_TAXI_TATARSTAN_PATH",
  },
  crimea: {
    source: "Реестр Минтранса Крыма", title: "Реестр легковых такси Крыма",
    sourceUrl: "https://taxi.mtrans.rk.gov.ru/", codes: ["82", "182"], pathSetting: "VEHICLE_HISTORY_TAXI_CRIMEA_PATH",
  },
}
type TaxiRegion = keyof typeof registries
const maxBytes = 18 * 1024 * 1024

function dateOnly(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

function dateLabel(value: string) {
  return value.split("-").reverse().join(".")
}

export function createTaxiRegistry(payload: unknown, region: TaxiRegion = "lipetsk") {
  const data = payload as Record<string, unknown> | null
  if (!data || (data.region ?? "lipetsk") !== region || !dateOnly(data.snapshotOn) || !Array.isArray(data.records) || !data.records.length) {
    throw new Error("Invalid taxi registry")
  }
  const { source, title, sourceUrl, codes } = registries[region]
  const snapshot = data.snapshotOn
  const snapshotField = { label: "Снимок реестра на дату", value: dateLabel(snapshot) }
  type Row = { number: string; plate: string; vin?: string; addedOn: string; vehicleName?: string }
  const index = { plate: new Map<string, Row[]>(), vin: new Map<string, Row[]>() }
  for (const record of data.records) {
    const plate = parseHistoryIdentifier(record?.plate)
    const vin = parseHistoryIdentifier(record?.vin)
    if (typeof record?.number !== "string" || !/^(?:\d{1,3}[_-])?\d{1,12}(?:\.\d{1,6})?$/.test(record.number) ||
      !dateOnly(record.addedOn) || record.addedOn > snapshot || plate?.type !== "plate" ||
      record.vin !== undefined && (vin?.type !== "vin" || !/[A-Z]/.test(vin.value) || !/\d/.test(vin.value))) {
      throw new Error("Invalid taxi registry row")
    }
    const vehicleName = typeof record.vehicleName === "string" && /^[\p{L}\p{N} .()·/-]{1,64}$/u.test(record.vehicleName)
      ? record.vehicleName : undefined
    const row: Row = { number: record.number, addedOn: record.addedOn, plate: plate.value, vin: vin?.value, vehicleName }
    for (const type of ["plate", "vin"] as const) {
      const key = row[type]
      if (!key) continue
      const matches = index[type].get(key) ?? []
      matches.push(row)
      index[type].set(key, matches)
    }
  }
  return (query: HistoryIdentifier): HistoryCheck[] => {
    if (query.type === "vin" && region === "tatarstan") return []
    const rows = index[query.type].get(query.value) ?? []
    if (!rows.length && query.type === "plate" && !codes.includes(query.value.slice(6))) return [{
      title, source, category: "taxi", status: "out_of_scope", fields: [snapshotField],
      summary: "В региональной выгрузке совпадений нет. Госномер выдан в другом регионе.",
    }]
    if (!rows.length) return [{
      title, source, category: "taxi", status: "empty", searchedBy: query.type, fields: [snapshotField],
      summary: "Совпадений в этой датированной выгрузке нет.",
    }]
    const identifiers = new Set(rows.map((row) => query.type === "plate" ? row.vin : row.plate).filter(Boolean))
    const visible = rows.slice(0, 6)
    const visibleIdentifiers = new Set(visible.map((row) => query.type === "plate" ? row.vin : row.plate).filter(Boolean))
    return visible.map((row) => ({
      title: region === "tatarstan" ? `Разрешение такси № ${row.number}` : `Запись такси № ${row.number}`,
      source, category: "taxi", status: "found", searchedBy: query.type,
      summary: region === "lipetsk" ? "Запись была действующей на дату регионального снимка. Текущий статус требует актуальной проверки."
        : "Автомобиль указан в датированной региональной выгрузке. Текущий статус записи требует сверки.",
      observedOn: snapshot,
      vehicleName: row.vehicleName,
      archivedVin: query.type === "plate" ? row.vin : undefined,
      archivedPlate: query.type === "vin" ? row.plate : undefined,
      moreMatches: identifiers.size !== visibleIdentifiers.size ? true : undefined,
      fields: [snapshotField, { label: region === "tatarstan" ? "Дата выдачи разрешения" : "Дата внесения записи", value: dateLabel(row.addedOn) },
        ...(row.vehicleName ? [{ label: "Автомобиль из выгрузки", value: row.vehicleName }] : []),
        ...(query.type === "plate" && row.vin ? [{ label: "VIN в реестре", value: row.vin }] : []),
        ...(query.type === "vin" ? [{ label: "Госномер на дату снимка", value: row.plate }] : [])],
      evidence: { href: sourceUrl, label: "Опубликованная выгрузка реестра" },
    }))
  }
}

async function loadRegistry(path: string, region: TaxiRegion) {
  const file = await open(path, "r")
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid taxi registry file")
    return createTaxiRegistry(JSON.parse(await file.readFile("utf8")), region)
  } finally {
    await file.close()
  }
}

const loadedRegistries = new Map<TaxiRegion, Promise<ReturnType<typeof createTaxiRegistry>>>()

async function findRegion(query: HistoryIdentifier, region: TaxiRegion): Promise<HistoryCheck[]> {
  const { title, source, pathSetting } = registries[region]
  const path = process.env[pathSetting]?.trim()
  if (!path) return []
  try {
    let registry = loadedRegistries.get(region)
    if (!registry) {
      registry = loadRegistry(path, region).catch((error) => {
        loadedRegistries.delete(region)
        throw error
      })
      loadedRegistries.set(region, registry)
    }
    return (await registry)(query)
  } catch {
    return [{ title, source, category: "taxi", status: "unavailable", summary: "Не удалось прочитать опубликованный снимок реестра." }]
  }
}

export async function findTaxiRegistry(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  return (await Promise.all((Object.keys(registries) as TaxiRegion[]).map((region) => findRegion(query, region)))).flat()
}
