import { scraperGetText } from "@/lib/fuel-scraper-http"
import { parseReportedPrice } from "@/lib/fuel-price-reports"
import { resolveTargetRegions, type FuelTargetRegion } from "@/lib/fuel-target-regions"
import { createFuelImportRun, finishFuelImportRun, logFuelRunEvent, upsertImportedStations, type ImportedStation } from "@/lib/fuel-import-store"

/**
 * Сбор АЗС и цен с gdezapravka.ru.
 *
 * Источник отдаёт точки и цены двумя запросами по прямоугольнику:
 * /api/stations?bbox=lat1,lon1,lat2,lon2 отдаёт справочник с наличием,
 * /api/prices?bbox= — цены по станциям и медиану по брендам. Цена станции
 * берётся из её собственных отметок; если их нет, подставляется брендовая
 * медиана, чтобы карта не оставалась пустой там, где отмечали мало.
 */

const DEFAULT_GDEZAPRAVKA_BASE = "https://gdezapravka.ru"
const STATIONS_LIMIT = 2000
const DEFAULT_PAUSE_MS = 1_200

/* Проверка «источник вообще жив» перед обходом регионов.

   Домен ГдеЗаправки сломался на уровне делегирования: оба её неймсервера
   отвечают REFUSED на запрос A-записи, и браузер не открывает даже
   главную. Раньше это выяснялось тринадцать раз подряд — по разу на
   каждый регион, — и в админке прогон выглядел как «13 ошибок, все
   регионы не ответили», хотя запросов к источнику не было ни одного:
   имя не разрешалось. Одна проверка отделяет «источник мёртв» от
   «регион не ответил» и не тратит двадцать минут на повторы. */
const PROBE_TIMEOUT_MS = 8_000

/**
 * Базовый адрес источника.
 *
 * Задан переменной окружения, потому что домен уже переезжал на запасной
 * (`t.gdezapravka.ru` в их новостях) и может переехать снова. Переключить
 * адрес без выпуска новой сборки дешевле, чем ждать релиза.
 */
function gdezapravkaBaseUrl(): string {
  const configured = process.env.FUEL_GDEZAPRAVKA_BASE_URL?.trim()
  return (configured || DEFAULT_GDEZAPRAVKA_BASE).replace(/\/+$/, "")
}

/* Коды марок источника — строчные; у нас они внутренние коды площадки. */
const GDEZAPRAVKA_FUEL_MAP: Readonly<Record<string, string>> = {
  ai92: "AI92",
  ai95: "AI95",
  ai98: "AI98",
  ai100: "AI100",
  dt: "DT",
  gas: "GAS",
}

/* Наличие на карте: available — есть, unavailable — нет, limited —
   ограниченный ассортимент, unknown — не отмечали. */
const GDEZAPRAVKA_STATUS_MAP: Readonly<Record<string, string>> = {
  available: "yes",
  unavailable: "no",
  limited: "low",
}

/* Ярлыки марок для строки fuelsNow — тем же видом, что у ГдеБЕНЗ. */
const GDEZAPRAVKA_FUEL_LABELS: Readonly<Record<string, string>> = {
  ai92: "92",
  ai95: "95",
  ai98: "98",
  ai100: "100",
  dt: "ДТ",
  gas: "Газ",
}

type GdezapravkaStation = {
  id?: string | number
  name?: string
  brand?: string
  lat?: number
  lng?: number
  status?: string | null
  /* Колонки, которые на станции стоят: ai92, ai95, dt, gas. */
  fuel_types?: unknown
  /* Марки, наличие которых подтверждено прямо сейчас. Обычно пусто. */
  available_fuels?: unknown
  address?: string
}

type GdezapravkaPriceEntry = {
  price?: number
  updated?: string
  trend?: string
  source?: string
  votes?: number
}

type GdezapravkaPrices = {
  brands?: Record<string, Record<string, GdezapravkaPriceEntry>>
  stations?: Record<string, Record<string, GdezapravkaPriceEntry>>
}

function asNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function asText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/** «31.08.2026» → полночь московского времени. */
function parseUpdatedAt(value: unknown): Date | null {
  const text = asText(value)
  if (!text) return null
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})/)
  if (!match) return null
  const date = new Date(`${match[3]}-${match[2]}-${match[1]}T00:00:00+03:00`)
  return Number.isNaN(date.getTime()) ? null : date
}

function buildBbox(region: FuelTargetRegion) {
  return `${region.lat1.toFixed(5)},${region.lon1.toFixed(5)},${region.lat2.toFixed(5)},${region.lon2.toFixed(5)}`
}

function normalizeStation(raw: GdezapravkaStation, city: string, pricesByStation: Record<string, Record<string, GdezapravkaPriceEntry>>, pricesByBrand: Record<string, Record<string, GdezapravkaPriceEntry>>): ImportedStation | null {
  const latitude = asNumber(raw.lat)
  const longitude = asNumber(raw.lng)
  if (latitude === null || longitude === null) return null
  if (latitude < 41 || latitude > 82 || longitude < 19 || longitude > 190) return null

  const sourceId = asText(raw.id ?? `${latitude.toFixed(6)}:${longitude.toFixed(6)}`) || `${latitude.toFixed(6)}:${longitude.toFixed(6)}`
  const brand = asText(raw.brand)

  const ownPrices = pricesByStation[sourceId] ?? {}
  const brandPrices = brand ? pricesByBrand[brand] ?? {} : {}

  /* Ассортимент станции — fuel_types, а не available_fuels.
     Первое перечисляет колонки, которые на точке стоят («ai92, ai95, dt»
     у Башнефти), второе — марки, наличие которых подтвердили только что,
     и у большинства точек оно пустое. Спутать их значит либо оставить
     станцию совсем без цен, либо приписать ей чужие. */
  const stationFuelCodes = Array.isArray(raw.fuel_types) && raw.fuel_types.length
    ? new Set(raw.fuel_types.map((value) => String(value)))
    : null

  /* Цена берётся с самой станции, а прайс сети только дополняет её — и
     лишь по тем маркам, которые на станции есть.

     Раньше прайс сети приписывался точке целиком, и на Башнефти
     появлялся газ по 43,97: сеть отдаёт средний прайс по региону сразу
     на все марки, включая те, которых на конкретной колонке нет. Из
     сорока тысяч собранных цен тридцать пять тысяч пришли так — без
     единого подтверждения, и человек ехал за топливом, которого там
     не бывает.

     Когда источник про ассортимент молчит, чужой прайс не подставляется
     вовсе: своя цена станции честнее выдуманной. */
  const mergedPrices: Record<string, GdezapravkaPriceEntry> = { ...ownPrices }
  /* Прайс сети подставляется, только когда известен ассортимент точки.

     Пустой fuel_types значит «источник не знает, что здесь за колонки», и
     тогда любая марка из прайса сети — догадка. Именно так на Башнефти с
     Дёмского шоссе оставался газ по 43,97 даже после фильтра: у неё
     ассортимент пуст, и раньше это читалось как «фильтровать нечем,
     ставим всё». Молчание источника — причина не показывать чужое, а не
     разрешение. */
  if (stationFuelCodes) {
    for (const [fuelCode, entry] of Object.entries(brandPrices)) {
      if (!stationFuelCodes.has(fuelCode)) continue
      if (mergedPrices[fuelCode] === undefined) mergedPrices[fuelCode] = entry
    }
  }

  const prices = Object.entries(mergedPrices).flatMap(([fuelCode, entry]) => {
    const fuel = GDEZAPRAVKA_FUEL_MAP[fuelCode]
    if (!fuel) return []
    /* Марка, которой на станции нет, не показывается даже со своей ценой:
       ассортимент точки важнее любого прайса.

       Газ — отдельный случай. Он бывает на АГЗС, а не на бензиновой
       колонке, и ошибка тут дороже прочих: человек с газобаллонным
       оборудованием едет туда, где заправиться нечем. У всех десяти
       нормальных Башнефтей Уфы ассортимент заполнен и газа в нём нет; газ
       вылезал ровно на одной точке с пустым fuel_types — пользовательской
       записи источника с шестизначным id. Поэтому газ без подтверждения
       ассортимента не принимается вовсе. */
    if (stationFuelCodes && !stationFuelCodes.has(fuelCode)) return []
    if (!stationFuelCodes && fuel === "GAS") return []
    const priceRub = entry?.price !== undefined ? parseReportedPrice(entry.price) : null
    if (priceRub === null) return []
    return [{
      fuel,
      priceRub,
      confirmations: Math.max(0, Math.round(asNumber(entry.votes) ?? 0)),
      observedAt: parseUpdatedAt(entry.updated),
    }]
  })

  const availableFuels = Array.isArray(raw.available_fuels)
    ? raw.available_fuels.map((value) => GDEZAPRAVKA_FUEL_LABELS[String(value)]).filter(Boolean).join(",") || null
    : null

  return {
    source: "GDEZAPRAVKA",
    sourceId,
    name: asText(raw.name),
    brand,
    address: asText(raw.address),
    city,
    latitude,
    longitude,
    status: (raw.status && GDEZAPRAVKA_STATUS_MAP[String(raw.status)]) || null,
    fuelsNow: availableFuels,
    dtOnly: false,
    prices,
  }
}

export type GdezapravkaCollectOptions = {
  regionKeys?: string[]
  pauseMs?: number
}

export type GdezapravkaRegionResult = {
  key: string
  city: string
  fetched: number
  saved: number
  error: string | null
  complete?: boolean
}

export type GdezapravkaCollectResult = {
  runId: string | null
  status: "SUCCEEDED" | "PARTIAL" | "FAILED"
  regions: GdezapravkaRegionResult[]
  fetched: number
  saved: number
  failed: number
  message: string | null
  /** Домен не разрешился или не принял соединение — обход регионов не начинался. */
  unreachable?: boolean
}

/**
 * Быстрая проверка доступности источника.
 *
 * Один запрос с одной попыткой и коротким таймаутом: цель — отличить
 * мёртвый домен от медленного ответа, а не собрать данные. Возвращает
 * причину отказа, а не бросает: вызывающему нужен текст для админки.
 */
export async function probeGdezapravka(timeoutMs: number = PROBE_TIMEOUT_MS): Promise<{ ok: boolean; reason: string | null }> {
  const base = gdezapravkaBaseUrl()
  try {
    const response = await scraperGetText(`${base}/api/stations?bbox=55.60,48.80,56.00,49.60&limit=1`, {
      headers: { Referer: `${base}/` },
      timeoutMs,
      attempts: 1,
      pauseMs: 1_000,
    })
    if (!response.ok) return { ok: false, reason: `источник ответил HTTP ${response.status}` }
    return { ok: true, reason: null }
  } catch (caught) {
    return { ok: false, reason: caught instanceof Error ? caught.message : "источник не принял соединение" }
  }
}

export async function collectGdezapravka(options: GdezapravkaCollectOptions = {}): Promise<GdezapravkaCollectResult> {
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const regions = resolveTargetRegions(options.regionKeys)
  const base = gdezapravkaBaseUrl()

  /* Сначала — жив ли источник. Мёртвый домен не заслуживает тринадцати
     записей «регион не ответил»: это один и тот же отказ, повторённый по
     числу регионов, и он прячет настоящие проблемы. */
  const probe = await probeGdezapravka()
  if (!probe.ok) {
    const run = await createFuelImportRun("GDEZAPRAVKA", 1)
    const message = `Источник недоступен: ${probe.reason}`
    await logFuelRunEvent(run.id, { source: "GDEZAPRAVKA", kind: "ERROR", message })
    await finishFuelImportRun(run.id, { status: "FAILED", fetched: 0, upserted: 0, failed: 1, error: message })
    return { runId: run.id, status: "FAILED", regions: [], fetched: 0, saved: 0, failed: 1, message, unreachable: true }
  }

  const run = await createFuelImportRun("GDEZAPRAVKA", regions.length)

  const regionResults: GdezapravkaRegionResult[] = []
  let fetchedTotal = 0
  let savedTotal = 0
  let failedTotal = 0

  for (let index = 0; index < regions.length; index += 1) {
    const region = regions[index]
    let fetched = 0
    let saved = 0
    let complete = false
    let error: string | null = null

    /* Отметка в ленте до запроса: администратор видит, что скрейпер
       дошёл до города, ещё до того, как оттуда приедут заправки. */
    await logFuelRunEvent(run.id, { source: "GDEZAPRAVKA", kind: "REGION", city: region.city, message: `Собираем ${region.city}` })

    try {
      const bbox = buildBbox(region)
      const stationsResponse = await scraperGetText(`${base}/api/stations?bbox=${encodeURIComponent(bbox)}&limit=${STATIONS_LIMIT}`, {
        headers: { Referer: `${base}/` },
        pauseMs: Math.max(8_000, pauseMs * 4),
      })
      if (!stationsResponse.ok) throw new Error(`ГдеЗаправка ответил HTTP ${stationsResponse.status}`)

      const stations = JSON.parse(stationsResponse.text) as GdezapravkaStation[]
      if (!Array.isArray(stations)) throw new Error("Неожиданный формат списка станций")

      const pricesResponse = await scraperGetText(`${base}/api/prices?bbox=${encodeURIComponent(bbox)}`, {
        headers: { Referer: `${base}/` },
        pauseMs: Math.max(8_000, pauseMs * 4),
      })
      const prices = pricesResponse.ok
        ? JSON.parse(pricesResponse.text) as GdezapravkaPrices
        : { brands: {}, stations: {} }

      const pricesByStation = prices.stations ?? {}
      const pricesByBrand = prices.brands ?? {}

      fetched = stations.length
      /* Ответ меньше потолка — значит регион отдан целиком. Ровно на
         потолке источник обрезал список, и по нему нельзя чистить
         пропавшие точки: они могли не влезть. */
      complete = stations.length < STATIONS_LIMIT && pricesResponse.ok
      const imported = stations
        .map((raw) => normalizeStation(raw, region.city, pricesByStation, pricesByBrand))
        .filter((station): station is ImportedStation => station !== null)
      saved = await upsertImportedStations(imported, run.id)
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Не удалось собрать регион"
      failedTotal += 1
      await logFuelRunEvent(run.id, { source: "GDEZAPRAVKA", kind: "ERROR", city: region.city, message: error })
    }

    fetchedTotal += fetched
    savedTotal += saved
    regionResults.push({ key: region.key, city: region.city, fetched, saved, error, complete })

    if (index < regions.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }

  const status: GdezapravkaCollectResult["status"] = failedTotal === 0 ? "SUCCEEDED" : failedTotal === regions.length ? "FAILED" : "PARTIAL"
  await finishFuelImportRun(run.id, {
    status,
    fetched: fetchedTotal,
    upserted: savedTotal,
    failed: failedTotal,
    error: status === "FAILED" ? "Все регионы не ответили" : null,
  })

  return { runId: run.id, status, regions: regionResults, fetched: fetchedTotal, saved: savedTotal, failed: failedTotal, message: null }
}
