// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
import type { HistoryCheck } from "./vehicle-history"

const source = "ГИС «Торги»"
const title = "Публикации государственных торгов"
const maxBytes = 512 * 1024

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function unavailable(): HistoryCheck {
  return { title, source, status: "unavailable", summary: "ГИС «Торги» не вернула подтверждённый результат." }
}

export function parseTorgiPublications(input: unknown, vin: string): HistoryCheck[] {
  const data = record(input)
  if (!Array.isArray(data.content) || typeof data.totalElements !== "number" || !Number.isSafeInteger(data.totalElements)
    || data.totalElements < data.content.length) return [unavailable()]

  const exact = data.content.map(record).filter((row) => {
    const facts = Array.isArray(row.characteristics) ? row.characteristics.map(record) : []
    const vins = facts.filter(({ code }) => code === "vin").map(({ characteristicValue }) =>
      typeof characteristicValue === "string" ? characteristicValue.trim().toUpperCase() : "",
    )
    return vins.length > 0 && vins.every((value) => value === vin)
      && typeof row.id === "string" && /^\d{10,32}_\d{1,10}$/.test(row.id)
  })
  if (!exact.length) {
    return [{
      title, source, status: data.totalElements === 0 ? "empty" : "not_checked",
      summary: data.totalElements === 0 ? "Официальный каталог не вернул лотов по этому VIN."
        : "Полнотекстовый поиск вернул кандидатов. Точное совпадение VIN в просмотренных карточках не подтверждено.",
    }]
  }
  return exact.slice(0, 3).map((row) => {
    const fields: NonNullable<HistoryCheck["fields"]> = [{ label: "Карточка лота", value: String(row.id) }]
    const date = row.noticeFirstVersionPublicationDate
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}T/.test(date)) {
      fields.push({ label: "Дата извещения", value: date.slice(0, 10).split("-").reverse().join(".") })
    }
    return {
      title: `Лот государственных торгов ${row.id}`, source, status: "found", fields,
      summary: "Структурированное поле VIN совпало в публичном извещении. Карточка фиксирует публикацию лота.",
      evidence: { href: `https://torgi.gov.ru/new/public/lots/lot/${row.id}`, label: "Открыть официальную карточку лота" },
    }
  })
}

export async function findTorgiPublications(vin: string): Promise<HistoryCheck[]> {
  const certificatePath = process.env.VEHICLE_HISTORY_TORGI_CA?.trim()
  if (!certificatePath) return [{ title, source, status: "not_checked", summary: "Подключение к ГИС «Торги» пока не настроено." }]
  try {
    const url = new URL("https://torgi.gov.ru/new/api/public/lotcards/search")
    url.search = new URLSearchParams({ text: vin, size: "6" }).toString()
    const pool = configuredHistoryProxy("torgi")
    const options = { caPath: certificatePath, maxBytes }
    const payload = pool ? await pool(9_000, (proxy, remaining) => readHistoryCurlJson(url, remaining, proxy, options))
      : await readHistoryCurlJson(url, 9_000, null, options)
    return parseTorgiPublications(payload, vin)
  } catch {
    return [unavailable()]
  }
}
