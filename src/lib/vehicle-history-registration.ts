// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryRegistrationPeriod } from "./vehicle-history.ts"

const insurerSource = "История ОСАГО через AvtoVinCod"
export const registrationSource = "История регистрации через AvtoVinCod"
export const nsisEvidence = { href: "https://nsis.ru/products/osago/check/", label: "Проверить полис на сайте НСИС" }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function vehicleHistoryIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value)) return null
  const time = Date.parse(value + "T00:00:00Z")
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null
}

function matchesVin(input: unknown, vin: string) {
  const id = parseHistoryIdentifier(input)
  return id?.type === "vin" && id.value === vin
}

function vehicleText(value: unknown, limit: number) {
  if (typeof value !== "string") return undefined
  const name = value.trim()
  return name.length <= limit && /^[\p{L}\p{N} .«»"'(),/+-]+$/u.test(name) ? name : undefined
}

export function parseVehicleRegistration(payload: unknown, vin: string): HistoryCheck {
  const data = record(payload)
  const car = record(data.record)
  const title = "Периоды регистрации"
  if (data.success !== 1 || data.testMode === true || !matchesVin(car.vin, vin) || !Array.isArray(car.ownershipPeriods)) {
    return { title, source: registrationSource, status: "unavailable", summary: "Источник не подтвердил сведения о регистрации по этому VIN." }
  }
  const seen = new Set<string>()
  const periods: HistoryRegistrationPeriod[] = []
  for (const item of car.ownershipPeriods.slice(0, 60)) {
    const row = record(item)
    const from = vehicleHistoryIsoDate(row.from)
    const to = row.to === null || row.to === "" ? null : vehicleHistoryIsoDate(row.to)
    if (!from || (to ? to < from : row.to !== null && row.to !== "")) continue
    const owner = row.personType === "Физическое лицо" || row.personType === "Юридическое лицо" ? row.personType : "Тип не указан"
    const key = [from, to, owner].join("/")
    if (seen.has(key)) continue
    seen.add(key)
    const ongoing = !to && car.recordStatus === "действующая" ? true : undefined
    periods.push({ from, to, owner, ongoing })
  }
  periods.sort((a, b) => a.from.localeCompare(b.from))
  const model = vehicleText(car.model, 72)
  const year = typeof car.year === "number" || typeof car.year === "string" ? String(car.year) : ""
  const validYear = /^(?:19|20)\d{2}$/.test(year)
  const vehicleName = model && validYear ? model + " · " + year : model
  const color = vehicleText(car.color, 40)
  const fields: NonNullable<HistoryCheck["fields"]> = []
  if (validYear) fields.push({ label: "Год выпуска", value: year })
  if (color) fields.push({ label: "Цвет", value: color })
  const numericFields = [
    { raw: car.engineVolume, label: "Объём двигателя", unit: " см³", limit: 30_000 },
    { raw: car.powerHp, label: "Мощность", unit: " л. с.", limit: 5_000 },
  ]
  for (const { raw, label, unit, limit } of numericFields) {
    const number = typeof raw === "number" || typeof raw === "string" && /^\d{1,5}(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN
    if (Number.isFinite(number) && number > 0 && number <= limit) fields.push({ label, value: number.toLocaleString("ru-RU") + unit })
  }
  if (typeof car.category === "string" && /^[A-DM][1E]?$/.test(car.category)) fields.push({ label: "Категория ТС", value: car.category })
  const incomplete = car.ownershipPeriods.length > periods.length
  const summary = periods.length ? (incomplete ? "Показаны периоды, подтверждённые ответом источника." :
    "Источник подтвердил периоды регистрации по VIN. Один владелец может фигурировать в нескольких периодах.")
    : "Источник подтвердил автомобиль по VIN. Доступных периодов регистрации в ответе нет."
  return { title, source: registrationSource, status: "found", summary, vehicleName,
    fields: fields.length ? fields : undefined, registrationPeriods: periods }
}

export function parseVehiclePolicies(payload: unknown, vin: string): HistoryCheck[] {
  const data = record(payload)
  const title = "История полисов ОСАГО"
  if (data.success !== 1 || data.testMode === true || !matchesVin(record(data.query).vin, vin) ||
      typeof data.found !== "number" || !Number.isSafeInteger(data.found) || !Array.isArray(data.policies) || data.found < data.policies.length) {
    return [{ title, source: insurerSource, status: "unavailable", summary: "Источник не подтвердил историю полисов по этому VIN.", evidence: nsisEvidence }]
  }
  if (!data.found) return [{ title, source: insurerSource, status: "empty",
    summary: "Источник ответил без сведений о полисах по этому VIN.", evidence: nsisEvidence }]
  const checks = data.policies.flatMap((value): HistoryCheck[] => {
    const row = record(value)
    const from = vehicleHistoryIsoDate(row.startDate)
    const to = vehicleHistoryIsoDate(row.endDate)
    if (!matchesVin(row.vin, vin) || !from || !to || to < from) return []
    const fields = [{ label: "Срок страхования", value: [from, to].map((date) => date.split("-").reverse().join(".")).join(" — ") }]
    const company = vehicleText(row.companyName, 100)
    if (company) fields.push({ label: "Страховая компания", value: company })
    if (typeof row.isActive === "boolean") fields.push({ label: "Статус по источнику", value: row.isActive ? "Действует" : "Не действует" })
    if (row.purposeType === "TAXI" || row.purposeType === "PERSONAL") {
      fields.push({ label: "Цель использования", value: row.purposeType === "TAXI" ? "Такси" : "Личная" })
    }
    return [{ title: "Полис ОСАГО", source: insurerSource, status: "found", fields,
      summary: "Полис связан с полным VIN. Срок и статус указаны по данным источника." }]
  })
  return checks.length ? checks.slice(0, 8) : [{
    title, source: insurerSource, status: "not_checked", summary: "В ответившем источнике не удалось подтвердить полисы с полным совпадением VIN.",
    evidence: nsisEvidence,
  }]
}
