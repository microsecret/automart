import fs from "node:fs"
import path from "node:path"
import { scraperGetText } from "@/lib/fuel-scraper-http"
import { resolveTargetRegions } from "@/lib/fuel-target-regions"
import { collectRegionCells } from "@/lib/fuel-region-cells"
import { createFuelImportRun, finishFuelImportRun, logFuelRunEvent, upsertImportedStations, type ImportedStation } from "@/lib/fuel-import-store"

/**
 * Сбор наличия топлива из сервиса «Топливо» Т-Банка.
 *
 * Источник другого рода, чем остальные. ГдеБЕНЗ и ГдеЗаправка отвечают на
 * вопрос «сколько стоит», а этот — «что залито прямо сейчас», и знает он
 * это не со слов водителей, а по совершённым через банк оплатам: если за
 * последний час на колонке платили за девяносто пятый, значит он есть.
 *
 * Цен он не отдаёт вовсе — на выборке по Екатеринбургу поле цен пустое у
 * всех двухсот шестидесяти девяти точек. Поэтому источник дополняет
 * остальные, а не заменяет: цену дают одни, наличие — другой, и на карте
 * они склеиваются в одну заправку.
 *
 * Ключа не требует: сервис отдаёт данные тому же публичному запросу,
 * которым пользуется его собственная карта.
 */

const TBANK_STATIONS_API = "https://toplivo.tbank.ru/api/v1/stations"

/* Потолок выдачи сервиса — триста точек на ответ.

   Раньше регион резался на клетки по шесть десятых градуса. Это было
   подобрано на глаз и не проверялось: Екатеринбург в клетке 1 × 0,5°
   отдаёт 256 точек и уже почти упирается в потолок, а плотный центр
   Москвы — за ним. Теперь потолок известен и указан явно, а клетка,
   пришедшая ровно на триста, дробится на четверти. */
const TBANK_MAX_ITEMS = 300

/* Стартовая клетка. Два градуса дают на плотном городе насыщение сразу,
   а на области — несколько запросов вместо сотни: дальше клетки дробятся
   только там, где источник действительно обрезал ответ. */
const TBANK_MAX_SPAN_DEGREES = 2

const DEFAULT_PAUSE_MS = 400

/* Корневые сертификаты Т-Банка.

   Сертификат сервиса выпущен российским УЦ Минцифры (Russian Trusted
   Root CA), а в бандл Node этот корень не входит. Node отвечает
   «self-signed certificate in certificate chain», хотя цепочка валидна:
   её признаёт системное хранилище российских ОС, но не Mozilla-бандл,
   на котором стоит Node.

   Поэтому корень читается из файла в репозитории (`ops/fuel/tbank-ca.pem`)
   и передаётся только запросам Т-Банка. Глобально доверять этому корню
   незачем: остальные источники живут на обычных сертификатах. Файл —
   публичные сертификаты, не секрет. */
const DEFAULT_TBANK_CA_FILES = [
  path.join(process.cwd(), "ops", "fuel", "tbank-ca.pem"),
  "/etc/lewheel/fuel/tbank-ca.pem",
]
let cachedTbankCa: string[] | null | undefined

function tbankTrustedCa(): string[] | undefined {
  if (cachedTbankCa !== undefined) return cachedTbankCa ?? undefined
  const configured = process.env.FUEL_TBANK_CA_FILE?.trim()
  const candidates = configured ? [configured] : DEFAULT_TBANK_CA_FILES
  for (const file of candidates) {
    try {
      const pem = fs.readFileSync(file, "utf8")
      if (!pem.includes("BEGIN CERTIFICATE")) continue
      cachedTbankCa = [pem]
      return cachedTbankCa
    } catch {
      /* Файла нет — попробуем следующий путь. */
    }
  }
  cachedTbankCa = null
  return undefined
}

type TbankStation = {
  id?: string
  name?: string | null
  brand?: string | null
  addr?: string | null
  lat?: number
  lon?: number
  status?: string | null
  statusByFuelType?: Record<string, string> | null
  lastTransactionAt?: string | null
}

type TbankResponse = {
  status?: string
  payload?: TbankStation[]
}

/* Марки топлива сервиса — в наши коды. «diesel» приходит словом, бензины
   числами, газ отдельными обозначениями. */
const TBANK_FUEL_MAP: Readonly<Record<string, string>> = {
  "92": "AI92",
  "95": "AI95",
  "98": "AI98",
  "100": "AI100",
  diesel: "DT",
  dt: "DT",
  gas: "GAS",
  lpg: "GAS",
  propane: "GAS",
  methane: "GAS",
}

/* Наличие у сервиса трёхступенчатое, и средняя ступень значит «скорее
   всего есть»: оплаты были, но давно или редко. Наша карта различает
   ровно те же три состояния, поэтому перевод прямой. */
const TBANK_STATUS_MAP: Readonly<Record<string, string>> = {
  available: "yes",
  maybe_available: "low",
  not_available: "no",
}

function asText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function asNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Сводит наличие по маркам к одному состоянию заправки.
 *
 * Карта показывает точку одним цветом, а марок на ней до шести. Правило
 * простое: есть хоть одна доступная марка — заправка работает; все марки
 * пусты — она пустая; посередине — топливо на исходе.
 */
export function summarizeFuelStatus(byFuel: Record<string, string>): string | null {
  const values = Object.values(byFuel).map((value) => TBANK_STATUS_MAP[value] ?? null).filter(Boolean)
  if (!values.length) return null
  if (values.includes("yes")) return "yes"
  if (values.includes("low")) return "low"
  return "no"
}

/** Марки, которые на заправке сейчас есть, — строкой для карточки точки. */
export function listAvailableFuels(byFuel: Record<string, string>): string | null {
  const available = Object.entries(byFuel)
    .filter(([, state]) => state === "available" || state === "maybe_available")
    .map(([fuel]) => TBANK_FUEL_MAP[fuel.toLowerCase()] ?? null)
    .filter((fuel): fuel is string => Boolean(fuel))

  return available.length ? [...new Set(available)].join(",") : null
}

function normalizeStation(raw: TbankStation, city: string): ImportedStation | null {
  const latitude = asNumber(raw.lat)
  const longitude = asNumber(raw.lon)
  if (latitude === null || longitude === null) return null
  /* Границы России с запасом: сервис изредка отдаёт точки за пределами
     запрошенного прямоугольника. */
  if (latitude < 41 || latitude > 82 || longitude < 19 || longitude > 190) return null

  const byFuel = raw.statusByFuelType ?? {}
  const sourceId = asText(raw.id) ?? `${latitude.toFixed(6)}:${longitude.toFixed(6)}`

  return {
    source: "TBANK",
    sourceId,
    name: asText(raw.name),
    brand: asText(raw.brand),
    address: asText(raw.addr),
    city,
    latitude,
    longitude,
    status: summarizeFuelStatus(byFuel),
    fuelsNow: listAvailableFuels(byFuel),
    dtOnly: false,
    /* Цен у источника нет — их дают другие. Пустой список здесь не
       затирает чужие цены: склейка на карте берёт цену у того, кто её
       видит. */
    prices: [],
  }
}

export type TbankCollectOptions = {
  regionKeys?: string[]
  pauseMs?: number
}

export type TbankRegionResult = {
  key: string
  city: string
  fetched: number
  saved: number
  error: string | null
  complete: boolean
}

export type TbankCollectResult = {
  runId: string | null
  status: "SUCCEEDED" | "PARTIAL" | "FAILED"
  regions: TbankRegionResult[]
  fetched: number
  saved: number
  failed: number
  message: string | null
}

export async function collectTbank(options: TbankCollectOptions = {}): Promise<TbankCollectResult> {
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const regions = resolveTargetRegions(options.regionKeys)
  const run = await createFuelImportRun("TBANK", regions.length)

  const regionResults: TbankRegionResult[] = []
  let fetchedTotal = 0
  let savedTotal = 0
  let failedTotal = 0
  let completeTotal = 0

  for (const region of regions) {
    let fetched = 0
    let saved = 0
    let complete = false
    let error: string | null = null

    await logFuelRunEvent(run.id, { source: "TBANK", kind: "REGION", city: region.city, message: `Собираем наличие: ${region.city}` })

    try {
      const collected = await collectRegionCells<ImportedStation>({
        box: region,
        maxSpanDegrees: TBANK_MAX_SPAN_DEGREES,
        maxItems: TBANK_MAX_ITEMS,
        maxDepth: 4,
        delayMs: pauseMs,
        keyOf: (station) => station.sourceId,
        fetchCell: async (cell) => {
          const query = new URLSearchParams({
            minLat: cell.lat1.toFixed(4),
            maxLat: cell.lat2.toFixed(4),
            minLon: cell.lon1.toFixed(4),
            maxLon: cell.lon2.toFixed(4),
          })
          const response = await scraperGetText(`${TBANK_STATIONS_API}?${query.toString()}`, {
            /* Сервис банка не отвечает через прокси-провайдера вовсе:
               соединение устанавливается, ответа нет. Проверено на всех
               четырёх адресах при живом прямом ответе за секунду. */
            direct: true,
            /* Сертификат банка подписан российским УЦ, которого нет в
               бандле Node: без явного корня запрос падает на проверке
               цепочки, хотя она валидна. */
            ca: tbankTrustedCa(),
          })
          if (!response.ok) throw new Error(`Источник ответил HTTP ${response.status}`)
          const parsed = JSON.parse(response.text) as TbankResponse
          const payload = Array.isArray(parsed.payload) ? parsed.payload : []
          const stations = payload
            .map((item) => normalizeStation(item, region.city))
            .filter((station): station is ImportedStation => station !== null)
          return { items: stations, saturated: payload.length >= TBANK_MAX_ITEMS }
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
        await logFuelRunEvent(run.id, { source: "TBANK", kind: "ERROR", city: region.city, message: error })
      }

      fetchedTotal += fetched
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Источник не ответил"
      failedTotal += 1
      await logFuelRunEvent(run.id, { source: "TBANK", kind: "ERROR", city: region.city, message: error })
    }

    savedTotal += saved
    regionResults.push({ key: region.key, city: region.city, fetched, saved, error, complete })
  }

  const status: TbankCollectResult["status"] = completeTotal === regions.length
    ? "SUCCEEDED"
    : completeTotal === 0
      ? "FAILED"
      : "PARTIAL"

  await finishFuelImportRun(run.id, { status, fetched: fetchedTotal, upserted: savedTotal, failed: failedTotal })

  return {
    runId: run.id,
    status,
    regions: regionResults,
    fetched: fetchedTotal,
    saved: savedTotal,
    failed: failedTotal,
    message: null,
  }
}
