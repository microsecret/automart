/**
 * Справочники источника «Где бензин?» (map.benzin-status.tech).
 *
 * Отдельным модулем без импортов, чтобы правила проверялись тестом без
 * базы и сети — как у остальных скрейперов.
 */

/** Коды марок источника — в наши внутренние коды. */
export const BENZIN_FUEL_MAP: Readonly<Record<string, string>> = {
  ai92: "AI92",
  ai95: "AI95",
  ai98: "AI98",
  ai100: "AI100",
  dt: "DT",
  gas: "GAS",
}

/** Ярлыки для строки наличия — тем же видом, что у ГдеБЕНЗ и ГдеЗаправки. */
export const BENZIN_FUEL_LABELS: Readonly<Record<string, string>> = {
  ai92: "92",
  ai95: "95",
  ai98: "98",
  ai100: "100",
  dt: "ДТ",
  gas: "Газ",
}

/**
 * Наличие на карте: available — есть, limited — ограничено.
 *
 * «none» и «unknown» в наш статус не переводятся. Сайт различает их
 * между собой, но ни в одном описании нет, что «none» значит именно «нет
 * топлива»: у части таких точек стоит цена, а значит заправка работала.
 * Показать по ним «нет» — значит отправить человека мимо заправки,
 * которая на самом деле заправляет. Молчание источника честнее догадки.
 */
export function mapBenzinStatus(value: unknown): string | null {
  if (value === "available") return "yes"
  if (value === "limited") return "low"
  return null
}

export function mapBenzinFuel(value: unknown): string | null {
  if (typeof value !== "string") return null
  return BENZIN_FUEL_MAP[value.trim().toLowerCase()] ?? null
}

/** Марки, которые на точке стоят, — списком кодов источника. */
export function benzinFuelCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => String(entry).trim().toLowerCase())
    .filter((entry) => entry in BENZIN_FUEL_MAP)
}

/** Строка наличия для карточки: «92,95,ДТ». */
export function benzinFuelsNow(value: unknown): string | null {
  const labels = benzinFuelCodes(value).map((code) => BENZIN_FUEL_LABELS[code]).filter(Boolean)
  return labels.length ? labels.join(",") : null
}
