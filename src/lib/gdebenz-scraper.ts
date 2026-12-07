import { scraperGetText } from "@/lib/fuel-scraper-http"
import { parseReportedPrice } from "@/lib/fuel-price-reports"
import { resolveTargetRegions } from "@/lib/fuel-target-regions"
import { collectRegionCells } from "@/lib/fuel-region-cells"
import { createFuelImportRun, finishFuelImportRun, logFuelRunEvent, upsertImportedStations, type ImportedStation } from "@/lib/fuel-import-store"

/**
 * Сбор АЗС и цен с gdebenz.ru.
 *
 * Источник отдаёт готовый список точек с ценами и наличием одним запросом
 * по прямоугольнику: /api/stations?lat1=&lon1=&lat2=&lon2=. Поэтому сбор
 * города — это один запрос, а не обход десятков страниц. Паузы между
 * запросами и прокси-пул защищают от блокировки.
 *
 * Два потолка источника пришлось учитывать явно. Прямоугольник длиннее
 * тринадцати градусов он не принимает вовсе: отвечает HTTP 400 с телом
 * `bbox_too_large`. А на шести тысячах станций обрезает ответ — и молча,
 * без признака обрезки. Раньше регион запрашивался целиком, и оба
 * случая выглядели одинаково: «Частично» в админке, 1 ошибка в прогоне и
 * потерянные заправки. Теперь регион идёт клетками, а клетка, упёршаяся
 * в шеститысячный потолок, дробится на четверти.
 *
 * Данные складываются в FuelStationImport и FuelPriceImport — отдельно от
 * отметок водителей, чтобы импортированная цена не смешивалась с живой.
 */

const GDEBENZ_API = "https://gdebenz.ru/api/stations"

/* Потолок стороны прямоугольника: на 13 градусах источник ещё отвечает,
   на 14 — уже 400. Двенадцать оставляют запас на округление координат. */
const GDEBENZ_MAX_SPAN_DEGREES = 12

/* Потолок выдачи: ответ ровно на шесть тысяч станций — это признак
   обрезки, а не совпадение. Ровно столько пришло на прямоугольнике
   12 × 12 градусов, и в базе после такого прогона недосчитывались точек. */
const GDEBENZ_MAX_ITEMS = 6_000

/** Целевые города и области — общий список для всех источников. */
export const GDEBENZ_TARGET_REGIONS = resolveTargetRegions()

/* Коды марок у ГдеБЕНЗ совпадают с внутренними кодами площадки, кроме
   дизеля: у источника он «ДТ», у нас — «DT». Газ и метан источник в ценах
   не отдаёт, поэтому в списке их нет. */
const GDEBENZ_FUEL_MAP: Readonly<Record<string, string>> = {
  "92": "AI92",
  "95": "AI95",
  "98": "AI98",
  "100": "AI100",
  "ДТ": "DT",
}

type RawGdebenzStation = {
  osm_id?: string
  name?: string
  brand?: string
  lat?: number
  lon?: number
  addr?: string
  status?: string | null
  fuels_now?: string
  dt_only?: number
  conflict?: string | null
  prices_now?: Record<string, { p?: number; n?: number; t?: string }>
}

function asFiniteNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseObservedAt(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null
  /* Источник отдаёт московское время без часового пояса: «2026-08-25
     17:17:40». Добавляем пояс явно, чтобы сервер в UTC не сдвинул цену
     на три часа в прошлое. */
  const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/)
  if (!match) return null
  const date = new Date(`${match[1]}T${match[2]}+03:00`)
  return Number.isNaN(date.getTime()) ? null : date
}

function normalizeStation(raw: RawGdebenzStation, city: string): ImportedStation | null {
  const latitude = asFiniteNumber(raw.lat)
  const longitude = asFiniteNumber(raw.lon)
  if (latitude === null || longitude === null) return null
  if (latitude < 41 || latitude > 82 || longitude < 19 || longitude > 190) return null

  const sourceId = String(raw.osm_id ?? `${latitude.toFixed(6)}:${longitude.toFixed(6)}`)
  if (!sourceId) return null

  const status = raw.status && ["yes", "low", "no"].includes(raw.status) ? raw.status : null

  const prices = Object.entries(raw.prices_now ?? {}).flatMap(([fuelCode, priceRecord]) => {
    const fuel = GDEBENZ_FUEL_MAP[fuelCode]
    if (!fuel) return []
    const priceRub = priceRecord?.p !== undefined ? parseReportedPrice(priceRecord.p) : null
    if (priceRub === null) return []
    const confirmations = Math.max(0, Math.round(asFiniteNumber(priceRecord.n) ?? 0))
    return [{ fuel, priceRub, confirmations, observedAt: parseObservedAt(priceRecord.t) }]
  })

  return {
    source: "GDEBENZ",
    sourceId,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : null,
    brand: typeof raw.brand === "string" && raw.brand.trim() ? raw.brand.trim() : null,
    address: typeof raw.addr === "string" && raw.addr.trim() ? raw.addr.trim() : null,
    city,
    latitude,
    longitude,
    status,
    fuelsNow: typeof raw.fuels_now === "string" && raw.fuels_now.trim() ? raw.fuels_now.trim() : null,
    dtOnly: raw.dt_only === 1,
    prices,
  }
}

/* Границы клетки источник приводит к двум знакам после запятой.

   Нарезка даёт 71.66667, а API отвечает 301 на канонический адрес с
   71.70 — и без перехода по редиректу ответом приходила пустая страница.
   Округляем наружу сами: клетки на стыке перекрываются на сотую градуса,
   дубли отсеиваются по osm_id, зато лишнего перехода на каждую клетку
   нет. Внутрь округлять нельзя — между клетками остались бы дыры. */
function buildStationsUrl(box: { lat1: number; lon1: number; lat2: number; lon2: number }) {
  const params = new URLSearchParams({
    lat1: (Math.floor(box.lat1 * 100) / 100).toFixed(2),
    lon1: (Math.floor(box.lon1 * 100) / 100).toFixed(2),
    lat2: (Math.ceil(box.lat2 * 100) / 100).toFixed(2),
    lon2: (Math.ceil(box.lon2 * 100) / 100).toFixed(2),
  })
  return `${GDEBENZ_API}?${params.toString()}`
}

export type GdebenzCollectOptions = {
  /** Подмножество ключей регионов; пусто — все целевые. */
  regionKeys?: string[]
  /** Пауза между запросами к источнику, миллисекунды. */
  pauseMs?: number
}

export type GdebenzRegionResult = {
  key: string
  city: string
  fetched: number
  saved: number
  error: string | null
  /** Все клетки региона ответили, и ни одна не упёрлась в потолок выдачи. */
  complete: boolean
}

export type GdebenzCollectResult = {
  runId: string
  status: "SUCCEEDED" | "PARTIAL" | "FAILED"
  regions: GdebenzRegionResult[]
  fetched: number
  saved: number
  failed: number
}

/**
 * Один прогон сбора по целевым регионам.
 *
 * Регионы обходятся строго по одному: последовательные запросы с паузой
 * выглядят для защиты источника как обычный человек у карты, а не как
 * скрейпер с параллельным пулом.
 */
export async function collectGdebenz(options: GdebenzCollectOptions = {}): Promise<GdebenzCollectResult> {
  const pauseMs = options.pauseMs ?? 1_500
  const regions = resolveTargetRegions(options.regionKeys)

  const run = await createFuelImportRun("GDEBENZ", regions.length)

  const regionResults: GdebenzRegionResult[] = []
  let fetchedTotal = 0
  let savedTotal = 0
  let failedTotal = 0
  let completeTotal = 0

  for (let index = 0; index < regions.length; index += 1) {
    const region = regions[index]
    let fetched = 0
    let saved = 0
    let complete = false
    let error: string | null = null

    /* Отметка в ленте до запроса: администратор видит, что скрейпер
       дошёл до города, ещё до того, как оттуда приедут заправки. */
    await logFuelRunEvent(run.id, { source: "GDEBENZ", kind: "REGION", city: region.city, message: `Собираем ${region.city}` })

    try {
      const collected = await collectRegionCells<ImportedStation>({
        box: region,
        maxSpanDegrees: GDEBENZ_MAX_SPAN_DEGREES,
        maxItems: GDEBENZ_MAX_ITEMS,
        maxDepth: 3,
        /* Внутренняя пауза меньше межрегиональной: клетки одного региона —
           это один город, и держать между ними полторы секунды незачем.
           Прокси-пул всё равно разводит запросы по адресам. */
        delayMs: Math.max(400, Math.min(pauseMs, 1_500)),
        keyOf: (station) => station.sourceId,
        onCell: ({ index: cellIndex, items, total }) => logFuelRunEvent(run.id, {
          source: "GDEBENZ",
          kind: "REGION",
          city: region.city,
          message: `${region.city}: клетка ${cellIndex}, точек ${items}, всего ${total}`,
        }),
        fetchCell: async (cell) => {
          const response = await scraperGetText(buildStationsUrl(cell), {
            headers: { Referer: "https://gdebenz.ru/" },
            pauseMs: Math.max(8_000, pauseMs * 4),
          })
          if (!response.ok) throw new Error(`Источник ответил HTTP ${response.status}`)

          const payload = JSON.parse(response.text) as RawGdebenzStation[]
          if (!Array.isArray(payload)) throw new Error("Неожиданный формат ответа источника")

          const stations = payload
            .map((raw) => normalizeStation(raw, region.city))
            .filter((station): station is ImportedStation => station !== null)

          return {
            items: stations,
            /* Ровно потолок — значит источник обрезал ответ, и в клетке
               наверняка есть ещё точки. */
            saturated: payload.length >= GDEBENZ_MAX_ITEMS,
          }
        },
      })

      fetched = collected.items.length
      complete = collected.complete
      if (complete) completeTotal += 1

      saved = await upsertImportedStations(collected.items, run.id)

      if (!complete) {
        error = collected.errors.length
          ? `Неполный ответ: ${collected.errors[0]}`
          : `Источник обрезал ответ (клеток ${collected.cells}, обрезано ${collected.saturatedCells})`
        failedTotal += 1
        await logFuelRunEvent(run.id, { source: "GDEBENZ", kind: "ERROR", city: region.city, message: error })
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Не удалось собрать регион"
      failedTotal += 1
      await logFuelRunEvent(run.id, { source: "GDEBENZ", kind: "ERROR", city: region.city, message: error })
    }

    fetchedTotal += fetched
    savedTotal += saved
    regionResults.push({ key: region.key, city: region.city, fetched, saved, error, complete })

    if (index < regions.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }

  /* Статус считается по полным регионам, а не по числу ошибок. Регион,
     собранный клетками с одной сорванной клеткой, — это PARTIAL: данные
     пришли, но утверждать их полноту нельзя. */
  const status: GdebenzCollectResult["status"] = completeTotal === regions.length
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

  return { runId: run.id, status, regions: regionResults, fetched: fetchedTotal, saved: savedTotal, failed: failedTotal }
}
