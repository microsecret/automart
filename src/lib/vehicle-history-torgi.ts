// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier } from "./vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { vehicleHistoryIsoDate } from "./vehicle-history-registration.ts"

const source = "ГИС «Торги»"
const title = "Публикации государственных торгов"
const maxBytes = 512 * 1024

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function unavailable(): HistoryCheck {
  return { title, source, status: "unavailable", summary: "ГИС «Торги» не вернула подтверждённый результат." }
}

export function parseTorgiPublications(input: unknown, query: HistoryIdentifier): HistoryCheck[] {
  const data = record(input)
  if (!Array.isArray(data.content) || typeof data.totalElements !== "number" || !Number.isSafeInteger(data.totalElements)
    || data.totalElements < data.content.length) return [unavailable()]

  const code = query.type === "vin" ? "vin" : "regNumber"
  const label = query.type === "vin" ? "VIN" : "госномер"
  const exact = data.content.map(record).filter((row) => {
    const facts = Array.isArray(row.characteristics) ? row.characteristics.map(record) : []
    const identifiers = facts.filter((fact) => fact.code === code).map(({ characteristicValue }) => parseHistoryIdentifier(characteristicValue))
    return identifiers.length > 0 && identifiers.every((value) => value?.type === query.type && value.value === query.value)
      && typeof row.id === "string" && /^\d{10,32}_\d{1,10}$/.test(row.id)
  })
  if (!exact.length) {
    return [{
      title, source, status: data.totalElements === 0 ? "empty" : "not_checked",
      summary: data.totalElements === 0 ? `Официальный каталог не вернул лотов по этому ключу (${label}).`
        : `Полнотекстовый поиск вернул кандидатов. Точное совпадение (${label}) в просмотренных карточках не подтверждено.`,
    }]
  }
  const moreMatches = exact.length > 3 || data.totalElements > data.content.length ? true : undefined
  return exact.slice(0, 3).map((row) => {
    const fields: NonNullable<HistoryCheck["fields"]> = [{ label: "Карточка лота", value: String(row.id) }]
    const date = row.noticeFirstVersionPublicationDate
    const observedOn = typeof date === "string" && /^\d{4}-\d{2}-\d{2}T/.test(date) ? vehicleHistoryIsoDate(date.slice(0, 10)) ?? undefined : undefined
    if (observedOn) fields.push({ label: "Дата извещения", value: observedOn.split("-").reverse().join(".") })
    const facts = Array.isArray(row.characteristics) ? row.characteristics.map(record) : []
    const property = (codes: string[], pattern: RegExp) => {
      const values = new Set(facts.filter(({ code }) => typeof code === "string" && codes.includes(code))
        .map(({ characteristicValue }) => typeof characteristicValue === "string" || typeof characteristicValue === "number"
          ? String(characteristicValue).trim() : ""))
      const [value] = values
      return values.size === 1 && pattern.test(value) ? value : undefined
    }
    const namePattern = /^[\p{L}\d][\p{L}\d .()/-]{0,47}$/u
    const make = property(["carMarka", "busMarka"], namePattern)
    const model = property(["carModel", "busModel"], namePattern)
    const year = property(["yearProduction"], /^(?:19|20)\d{2}$/)
    const mileage = property(["mileage"], /^\d{1,7}$/)
    if (make) fields.push({ label: "Марка из извещения", value: make })
    if (model) fields.push({ label: "Модель из извещения", value: model })
    if (year) fields.push({ label: "Год выпуска из извещения", value: year })
    if (mileage) fields.push({ label: "Пробег из извещения", value: `${Number(mileage).toLocaleString("ru-RU")} км` })
    const relatedType = query.type === "plate" ? "vin" : "plate"
    const candidates = facts.filter(({ code }) => code === (relatedType === "vin" ? "vin" : "regNumber"))
      .map(({ characteristicValue }) => parseHistoryIdentifier(characteristicValue))
    const related = candidates[0]
    const paired = related?.type === relatedType && candidates.every((value) => value?.type === relatedType && value.value === related.value)
      ? related : undefined
    if (paired) fields.push({ label: paired.type === "vin" ? "VIN, указанный в извещении" : "Госномер из извещения", value: paired.value })
    return {
      title: `Лот государственных торгов ${row.id}`, source, status: "found", fields,
      searchedBy: query.type, observedOn,
      mileage: mileage ? { km: Number(mileage), kind: "auction", date: observedOn } : undefined,
      vehicleName: make && model && year ? `${make} ${model} · ${year}` : undefined,
      archivedVin: paired?.type === "vin" ? paired.value : undefined,
      archivedPlate: paired?.type === "plate" ? paired.value : undefined,
      moreMatches,
      summary: query.type === "vin"
        ? "Структурированное поле VIN совпало в публичном извещении. Карточка фиксирует публикацию лота."
        : "Госномер совпал в публичном извещении. Запись относится к дате публикации лота. Сверьте текущий VIN с документами.",
      evidence: { href: `https://torgi.gov.ru/new/public/lots/lot/${row.id}`, label: "Открыть официальную карточку лота" },
    }
  })
}

export async function findTorgiPublications(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const certificatePath = process.env.VEHICLE_HISTORY_TORGI_CA?.trim()
  if (!certificatePath) return [{ title, source, status: "not_checked", summary: "Подключение к ГИС «Торги» пока не настроено." }]
  try {
    const url = new URL("https://torgi.gov.ru/new/api/public/lotcards/search")
    url.search = new URLSearchParams({ text: query.value, size: "6" }).toString()
    const pool = configuredHistoryProxy("torgi")
    const options = { caPath: certificatePath, maxBytes }
    const payload = pool ? await pool(9_000, (proxy, remaining) => readHistoryCurlJson(url, remaining, proxy, options))
      : await readHistoryCurlJson(url, 9_000, null, options)
    return parseTorgiPublications(payload, query)
  } catch {
    return [unavailable()]
  }
}
