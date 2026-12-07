import { scraperGetText } from "@/lib/fuel-scraper-http"
import { parseReportedPrice } from "@/lib/fuel-price-reports"
import { resolveTargetRegions } from "@/lib/fuel-target-regions"
import { collectRegionCells } from "@/lib/fuel-region-cells"
import { benzinFuelCodes, benzinFuelsNow, mapBenzinFuel, mapBenzinStatus } from "@/lib/benzin-status-codes"
import { createFuelImportRun, finishFuelImportRun, logFuelRunEvent, upsertImportedStations, type ImportedStation } from "@/lib/fuel-import-store"

/**
 * Сбор АЗС, цен и наличия с карты «Где бензин?» (map.benzin-status.tech).
 *
 * Источник того же рода, что и мёртвая сейчас ГдеЗаправка: краудсорсинговая
 * карта, где водители отмечают наличие, ограничения и цены. Открытого API
 * у него нет в документации, но собственная карта ходит в тот же
 * /api/stations?bbox=, и этот запрос отдаёт JSON без ключа.
 *
 * Ценность источника — наличие, а не цена: у станции приходит одна
 * подтверждённая марка с ценой (остальные цены сайт не публикует), зато
 * статус «есть / ограничено» заполнен у большинства точек. У ГдеБЕНЗ
 * наличие заполнено меньше чем у половины.
 *
 * Потолка прямоугольника у API не видно (5 × 5 градусов отвечают
 * целиком), но регион всё равно идёт клетками: плотный город отдаёт
 * больше полутора тысяч станций, и резать их по городам дешевле, чем
 * держать один ответ на весь регион.
 */

const DEFAULT_BASE_URL = "https://map.benzin-status.tech"
const MAX_SPAN_DEGREES = 2
/* Явного потолка у выдачи нет; порог выбран с запасом, чтобы плотная
   клетка всё же дробилась, а не тянула мегабайты одним ответом. */
const MAX_ITEMS = 2_000

const DEFAULT_PAUSE_MS = 500

type RawBenzinStation = {
  id?: string | number
  name?: string | null
  brand?: string | null
  lat?: number
  lng?: number
  address?: string | null
  status?: string | null
  lastReportAt?: number | null
  fuelTypes?: unknown
  price?: string | number | null
  priceAt?: number | null
  priceFuel?: string | null
}

type BenzinResponse = { stations?: RawBenzinStation[] }

/* Коды марок источника — в наши внутренние коды, правила — в
   benzin-status-codes: их проверяет тест без базы и сети. */

function benzinBaseUrl(): string {
  const configured = process.env.FUEL_BENZINSTATUS_BASE_URL?.trim()
  return (configured || DEFAULT_BASE_URL).replace(/\/+$/, "")
}

function asText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function asNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function observedAt(value: unknown): Date | null {
  const ms = asNumber(value)
  if (ms === null || ms <= 0) return null
  /* Источник отдаёт время в миллисекундах. */
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? null : date
}

function normalizeStation(raw: RawBenzinStation, city: string): ImportedStation | null {
  const latitude = asNumber(raw.lat)
  const longitude = asNumber(raw.lng)
  if (latitude === null || longitude === null) return null
  if (latitude < 41 || latitude > 82 || longitude < 19 || longitude > 190) return null

  const sourceId = asText(String(raw.id ?? "")) || `${latitude.toFixed(6)}:${longitude.toFixed(6)}`

  const fuelCodes = benzinFuelCodes(raw.fuelTypes)
  const fuelsNow = benzinFuelsNow(raw.fuelTypes)

  const fuel = mapBenzinFuel(raw.priceFuel)
  const priceRub = raw.price !== null && raw.price !== undefined ? parseReportedPrice(raw.price) : null
  const prices = fuel && priceRub !== null
    ? [{ fuel, priceRub, confirmations: 0, observedAt: observedAt(raw.priceAt) }]
    : []

  return {
    source: "BENZINSTATUS",
    sourceId,
    name: asText(raw.name),
    brand: asText(raw.brand),
    address: asText(raw.address),
    city,
    latitude,
    longitude,
    status: mapBenzinStatus(raw.status),
    fuelsNow,
    dtOnly: fuelCodes.length === 1 && fuelCodes[0] === "dt",
    prices,
  }
}

export type BenzinStatusCollectOptions = {
  regionKeys?: string[]
  pauseMs?: number
}

export type BenzinStatusRegionResult = {
  key: string
  city: string
  fetched: number
  saved: number
  error: string | null
  complete: boolean
}

export type BenzinStatusCollectResult = {
  runId: string | null
  status: "SUCCEEDED" | "PARTIAL" | "FAILED"
  regions: BenzinStatusRegionResult[]
  fetched: number
  saved: number
  failed: number
  message: string | null
}

export async function collectBenzinStatus(options: BenzinStatusCollectOptions = {}): Promise<BenzinStatusCollectResult> {
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const regions = resolveTargetRegions(options.regionKeys)
  const base = benzinBaseUrl()
  const run = await createFuelImportRun("BENZINSTATUS", regions.length)

  const regionResults: BenzinStatusRegionResult[] = []
  let fetchedTotal = 0
  let savedTotal = 0
  let failedTotal = 0
  let completeTotal = 0

  for (const region of regions) {
    let fetched = 0
    let saved = 0
    let complete = false
    let error: string | null = null

    await logFuelRunEvent(run.id, { source: "BENZINSTATUS", kind: "REGION", city: region.city, message: `Собираем ${region.city}` })

    try {
      const collected = await collectRegionCells<ImportedStation>({
        box: region,
        maxSpanDegrees: MAX_SPAN_DEGREES,
        maxItems: MAX_ITEMS,
        maxDepth: 4,
        delayMs: pauseMs,
        keyOf: (station) => station.sourceId,
        fetchCell: async (cell) => {
          const bbox = `${cell.lat1.toFixed(5)},${cell.lon1.toFixed(5)},${cell.lat2.toFixed(5)},${cell.lon2.toFixed(5)}`
          const response = await scraperGetText(`${base}/api/stations?bbox=${encodeURIComponent(bbox)}&limit=${MAX_ITEMS}`, {
            headers: { Referer: `${base}/` },
          })
          if (!response.ok) throw new Error(`Источник ответил HTTP ${response.status}`)
          const parsed = JSON.parse(response.text) as BenzinResponse
          const payload = Array.isArray(parsed.stations) ? parsed.stations : []
          const stations = payload
            .map((item) => normalizeStation(item, region.city))
            .filter((station): station is ImportedStation => station !== null)
          return { items: stations, saturated: payload.length >= MAX_ITEMS }
        },
      })

      complete = collected.complete
      if (complete) completeTotal += 1
      fetched = collected.items.length
      saved = await upsertImportedStations(collected.items, run.id)

      if (!complete) {
        error = collected.errors.length
          ? `Неполный ответ: ${collected.errors[0]}`
          : `Источник обрезал ответ (обрезано клеток: ${collected.saturatedCells})`
        failedTotal += 1
        await logFuelRunEvent(run.id, { source: "BENZINSTATUS", kind: "ERROR", city: region.city, message: error })
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Источник не ответил"
      failedTotal += 1
      await logFuelRunEvent(run.id, { source: "BENZINSTATUS", kind: "ERROR", city: region.city, message: error })
    }

    fetchedTotal += fetched
    savedTotal += saved
    regionResults.push({ key: region.key, city: region.city, fetched, saved, error, complete })
  }

  const status: BenzinStatusCollectResult["status"] = completeTotal === regions.length
    ? "SUCCEEDED"
    : completeTotal === 0
      ? "FAILED"
      : "PARTIAL"

  await finishFuelImportRun(run.id, {
    status,
    fetched: fetchedTotal,
    upserted: savedTotal,
    failed: failedTotal,
    error: status === "FAILED" ? "Все регионы не ответили" : null,
  })

  return { runId: run.id, status, regions: regionResults, fetched: fetchedTotal, saved: savedTotal, failed: failedTotal, message: null }
}
