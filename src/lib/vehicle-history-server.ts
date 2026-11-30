// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier, type HistoryReport } from "./vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlJson } from "./vehicle-history-proxy.ts"

const MAX_SOURCE_BYTES = 256 * 1024
const PROVIDER = "AvtoVinCod"
type ProviderMethod = "gos2vin" | "accidents" | "pledge" | "score"
type JsonRecord = Record<string, unknown>
type ModelIdentity = { make: string; model: string; modelYear: string }
type HistorySources = {
  decode: (vin: string) => Promise<unknown>
  recalls?: (identity: ModelIdentity) => Promise<unknown>
  russianRecalls?: (vin: string) => Promise<string>
  safetyRatings?: (identity: ModelIdentity) => Promise<HistoryCheck>
  publications?: (vin: string) => Promise<HistoryCheck[]>
  platePublications?: (plate: HistoryIdentifier) => Promise<HistoryCheck[]>
  taxiRegistry?: (query: HistoryIdentifier) => Promise<HistoryCheck[]>
  courts?: (query: HistoryIdentifier) => Promise<HistoryCheck[]>
  registry?: (method: ProviderMethod, identifier: string) => Promise<unknown>
  registryPaused?: boolean
}

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {}
}

function shortText(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 120) : Number.isFinite(value) ? String(value) : ""
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

async function readSource(url: URL, timeout: number, token?: string, form?: URLSearchParams): Promise<string> {
  const response = await fetch(url, {
    method: form ? "POST" : "GET",
    body: form,
    headers: { Accept: form ? "text/html" : "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error("Source request failed")
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_SOURCE_BYTES) {
      await reader.cancel()
      throw new Error("Source response exceeds limit")
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

async function readJson(url: URL, timeout: number, token?: string): Promise<unknown> {
  return JSON.parse(await readSource(url, timeout, token))
}

export const vehicleHistorySources: HistorySources = {
  decode: (vin) => readJson(new URL(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`), 9_000),
  recalls(identity) {
    const url = new URL("https://api.nhtsa.gov/recalls/recallsByVehicle")
    url.search = new URLSearchParams(identity).toString()
    return readJson(url, 7_000)
  },
  russianRecalls: (vin) => readSource(new URL("https://easy.gost.ru/"), 8_000, undefined, new URLSearchParams({ vin })),
  safetyRatings: nhtsaSafetyRatings,
}

export function historyRegistryEnabled() {
  return process.env.VEHICLE_HISTORY_REGISTRY === "avtovincod" && Boolean(process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim())
}

export function configuredHistorySources(): HistorySources {
  const token = process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim()
  if (!historyRegistryEnabled() || !token) return vehicleHistorySources
  return {
    ...vehicleHistorySources,
    registry(method, identifier) {
      const url = new URL(`https://api.avtovincod.ru/${method}`)
      url.searchParams.set(method === "gos2vin" ? "plate" : "vin", identifier)
      const timeout = method === "gos2vin" ? 21_000 : 27_000
      const pool = configuredHistoryProxy("registry")
      return pool ? pool(timeout, (proxy, remaining) => readHistoryCurlJson(url, remaining, proxy, { token })) : readJson(url, timeout, token)
    },
  }
}

function unavailable(title: string, source: string, summary = "Источник не вернул подтверждённый результат.") : HistoryCheck {
  return { title, source, status: "unavailable", summary }
}

function unchecked(title: string, summary: string, source = "Источник не подключён"): HistoryCheck {
  return { title, source, status: "not_checked", summary }
}

async function decodeVin(vin: string, sources: HistorySources): Promise<{ check: HistoryCheck; identity?: ModelIdentity }> {
  const title = "Расшифровка VIN"
  const source = "NHTSA vPIC"
  try {
    const { Results } = record(await sources.decode(vin))
    const row = record(Array.isArray(Results) ? Results[0] : null)
    if (row.VIN !== vin) return { check: unavailable(title, source) }
    const keys = {
      Make: "Марка", Model: "Модель", ModelYear: "Модельный год",
      BodyClass: "Кузов", FuelTypePrimary: "Топливо", DisplacementL: "Объём двигателя, л", PlantCountry: "Страна сборки",
    }
    const fields = Object.entries(keys).flatMap(([key, label]) => {
      const value = shortText(row[key])
      const volume = key === "DisplacementL" ? Number(value) : NaN
      if (Number.isFinite(volume) && volume > 0) {
        return [{ label, value: new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(volume) }]
      }
      return value ? [{ label, value }] : []
    })
    if (!fields.length) return { check: { title, source, status: "empty", summary: "В каталоге vPIC нет характеристик для этого VIN." } }
    const identity = { make: shortText(row.Make), model: shortText(row.Model), modelYear: shortText(row.ModelYear) }
    const modelMatches = row.ErrorCode === "0" && identity.make && identity.model && /^\d{4}$/.test(identity.modelYear)
    return {
      identity: modelMatches ? identity : undefined,
      check: {
        title, source, status: "found", fields,
        vehicleName: modelMatches ? `${identity.make} ${identity.model} · ${identity.modelYear}` : undefined,
        summary: row.ErrorCode === "0" ? "Характеристики из каталога производителя." : "Расшифровка частичная. Сверьте характеристики с документами.",
      },
    }
  } catch {
    return { check: unavailable(title, source) }
  }
}

const US_RECALLS = "Отзывные кампании по модели в США"
const RU_RECALLS = "Отзывные кампании по VIN в России"
const NCAP_TITLE = "Краш-тесты модели в США"

async function nhtsaSafetyRatings(identity: ModelIdentity): Promise<HistoryCheck> {
  const source = "NHTSA NCAP"
  try {
    const { make, model, modelYear } = identity
    const path = [modelYear, make, model].map(encodeURIComponent)
    const data = record(await readJson(new URL(`https://api.nhtsa.gov/SafetyRatings/modelyear/${path[0]}/make/${path[1]}/model/${path[2]}?format=json`), 5_000))
    if (!Array.isArray(data.Results) || data.Count !== data.Results.length) return unavailable(NCAP_TITLE, source)
    const samples = data.Results.map(record)
    const fields = samples.slice(0, 3).flatMap((sample) => {
      const value = shortText(sample.VehicleDescription)
      return value ? [{ label: "Модификация из каталога", value }] : []
    })
    const evidence: NonNullable<HistoryCheck["evidence"]> = {
      href: "https://www.nhtsa.gov/ratings", label: "Каталог краш-тестов NHTSA",
    }
    const variant = samples[0]
    if (samples.length === 1 && count(variant.VehicleId) && variant.VehicleId > 0) {
      const detail = record(await readJson(new URL(`https://api.nhtsa.gov/SafetyRatings/VehicleId/${variant.VehicleId}?format=json`), 5_000))
      const item = record(Array.isArray(detail.Results) ? detail.Results[0] : null)
      if (item.VehicleId !== variant.VehicleId) return unavailable(NCAP_TITLE, source)
      const rating = shortText(item.OverallRating)
      if (/^[1-5]$/.test(rating)) fields.push({ label: "Оценка испытанной модификации", value: `${rating} из 5` })
      const photo = shortText(item.FrontCrashPicture)
      if (/^https:\/\/static\.nhtsa\.gov\/crashTest\/images\/(?:[\w-]+\/)*[\w-]+\.jpe?g$/i.test(photo)) {
        evidence.photo = { src: photo, caption: "Фото краш-теста NHTSA. На снимке испытательный автомобиль." }
      }
    }
    return {
      title: NCAP_TITLE, source, status: samples.length ? "found" : "empty", fields, evidence,
      summary: samples.length
        ? "Оценки относятся к испытанным модификациям американского рынка. Сверьте комплектацию в каталоге."
        : "Для этого модельного года, марки и модели в каталоге NCAP нет результатов.",
    }
  } catch {
    return unavailable(NCAP_TITLE, source)
  }
}

async function modelRecalls(identity: ModelIdentity | undefined, recalls: NonNullable<HistorySources["recalls"]>): Promise<HistoryCheck> {
  const source = "NHTSA Recalls"
  if (!identity) return unchecked(US_RECALLS, "Для поиска нужно подтвердить марку, модель и модельный год.", source)
  try {
    const data = record(await recalls(identity))
    if (!Array.isArray(data.results) || data.Count !== data.results.length) return unavailable(US_RECALLS, source)
    const entries = data.results.map(record)
    const same = (left: unknown, right: string) => shortText(left).toUpperCase() === right.toUpperCase()
    if (entries.some((entry) => !same(entry.Make, identity.make) || !same(entry.Model, identity.model)
      || !same(entry.ModelYear, identity.modelYear))) return unavailable(US_RECALLS, source)
    const fields = [
      { label: "Модель", value: `${identity.make} ${identity.model} · ${identity.modelYear}` },
      { label: "Найдено кампаний", value: String(entries.length) },
    ]
    const shown = new Set<string>()
    for (const entry of entries) {
      const id = shortText(entry.NHTSACampaignNumber)
      if (!/^[A-Z0-9-]{5,24}$/.test(id) || shown.has(id)) continue
      fields.push({ label: id, value: shortText(entry.Component) || "Отзывная кампания" })
      shown.add(id)
      if (shown.size === 4) break
    }
    return {
      title: US_RECALLS, source, fields, status: entries.length ? "found" : "empty",
      summary: "Сведения по марке, модели и году для рынка США. Применимость к этому VIN и выполнение работ нужно проверять отдельно.",
    }
  } catch {
    return unavailable(US_RECALLS, source)
  }
}

async function russianRecallCheck(vin: string, recall: NonNullable<HistorySources["russianRecalls"]>): Promise<HistoryCheck> {
  const source = "Росстандарт"
  try {
    const html = await recall(vin)
    const noResults = /^\s*<p>\s*VIN код ([A-HJ-NPR-Z0-9]{17}) не найден среди отзывных кампаний\s*<\/p>\s*$/i.exec(html)
    if (noResults?.[1] === vin) {
      return { title: RU_RECALLS, source, status: "empty", summary: "Росстандарт вернул ответ без записей по этому VIN." }
    }
    const campaigns = html.match(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bview-revocamp\b[^"']*["'][^>]*>/gi)?.length ?? 0
    if (!campaigns) return unavailable(RU_RECALLS, source)
    return {
      title: RU_RECALLS, source, status: "found", summary: "В реестре есть кампании по VIN. Статус работ можно сверить в карточках Росстандарта.",
      fields: [{ label: "Найдено кампаний", value: String(campaigns) }],
    }
  } catch {
    return unavailable(RU_RECALLS, source)
  }
}

async function technicalChecks(vin: string | null, sources: HistorySources) {
  const noVin = "Для проверки нужен VIN из документов."
  const specifications = vin ? decodeVin(vin, sources) : Promise.resolve({ check: unchecked("Расшифровка VIN", noVin, "NHTSA vPIC"), identity: undefined })
  const recalls = sources.recalls
  const safety = sources.safetyRatings
  const [decoded, russian, us, ratings] = await Promise.all([
    specifications,
    sources.russianRecalls && (vin ? russianRecallCheck(vin, sources.russianRecalls) : unchecked(RU_RECALLS, noVin, "Росстандарт")),
    recalls && specifications.then(({ identity }) => modelRecalls(identity, recalls)),
    safety && specifications.then(({ identity }) => identity ? safety(identity) : unchecked(NCAP_TITLE, "Для поиска нужно подтвердить марку, модель и модельный год.", "NHTSA NCAP")),
  ])
  const checks = [decoded.check]
  if (russian) checks.push(russian)
  if (us) checks.push(us)
  if (ratings) checks.push(ratings)
  return checks
}

async function resolvePlate(plate: string, registry: NonNullable<HistorySources["registry"]>) {
  const title = "Связь госномера и VIN"
  try {
    const data = record(await registry("gos2vin", plate))
    if (data.success === 0 && data.status === "not_found") {
      return { vin: null, check: { title, source: PROVIDER, status: "empty", summary: "Источник не нашёл VIN по этому номеру. Введите VIN из документов." } as HistoryCheck }
    }
    const plateMatch = parseHistoryIdentifier(data.licensePlate)
    const vinMatch = parseHistoryIdentifier(data.vin)
    if (data.success === 1 && plateMatch?.type === "plate" && plateMatch.value === plate && vinMatch?.type === "vin") {
      const brand = shortText(data.brand)
      const model = shortText(data.model)
      const year = shortText(data.year)
      return { vin: vinMatch.value, check: {
        title, source: PROVIDER, status: "found", summary: "Источник связал госномер с VIN. Сверьте VIN с документами автомобиля.",
        vehicleName: brand && model && /^\d{4}$/.test(year) ? `${brand} ${model} · ${year}` : undefined,
        fields: [{ label: "Связанный VIN", value: vinMatch.value }],
      } as HistoryCheck }
    }
  } catch { /* A lookup failure never starts VIN queries. */ }
  return { vin: null, check: unavailable(title, PROVIDER, "Источник не подтвердил соответствие госномера и VIN. Введите VIN из документов.") }
}

const registryTitles = { accidents: "Архив ДТП", score: "Ограничения и розыск", pledge: "Реестр залогов" } as const

async function checkRegistry(method: keyof typeof registryTitles, vin: string, registry: NonNullable<HistorySources["registry"]>): Promise<HistoryCheck> {
  const title = registryTitles[method]
  const source = method === "pledge" ? "ФНП через AvtoVinCod" : PROVIDER
  try {
    const data = record(await registry(method, vin))
    if (data.success !== 1) return unavailable(title, source)
    if (method === "score") {
      if (data.found === 0) return unavailable(title, source, "VIN отсутствует в базе источника. Ограничения и розыск не проверены.")
      const status = record(data.status)
      if (data.found !== 1 || record(data.record).vin !== vin ||
        typeof status.restricted !== "boolean" || typeof status.wanted !== "boolean" || typeof status.spec_wanted !== "boolean" ||
        !Array.isArray(data.restrictions) || !Array.isArray(data.searches)) return unavailable(title, source)
      const restricted = status.restricted || data.restrictions.length > 0
      const wanted = status.wanted || status.spec_wanted || data.searches.length > 0
      return {
        title, source, status: restricted || wanted ? "found" : "empty",
        summary: restricted || wanted ? "В источнике есть отметки, которые стоит сверить перед покупкой." : "В ответе источника нет сведений об ограничениях или розыске.",
        fields: [{ label: "Ограничения", value: restricted ? "Есть отметка" : "Нет записей" }, { label: "Розыск", value: wanted ? "Есть отметка" : "Нет записей" }],
      }
    }
    if (record(data.query).vin !== vin) return unavailable(title, source)
    if (method === "pledge") {
      if (!count(data.found) || !count(data.active_count) || data.active_count > data.found) return unavailable(title, source)
      return {
        title, source, status: data.found > 0 ? "found" : "empty",
        summary: "Сведения относятся к реестру уведомлений о залоге. Наличие кредита проверяется отдельно.",
        fields: [{ label: "Всего уведомлений", value: String(data.found) }, { label: "Действующих залогов", value: String(data.active_count) }],
      }
    }
    if (data.notInArchive === true) return unavailable(title, source, "По этому VIN в архиве нет предыдущей проверки.")
    if (typeof data.hasAccidents !== "boolean" || !count(data.found) || data.hasAccidents !== (data.found > 0)) return unavailable(title, source)
    const fields = [{ label: "Записей о ДТП в архиве", value: String(data.found) }]
    if (typeof data.checkedAt === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(data.checkedAt)) {
      fields.push({ label: "Дата проверки источником", value: data.checkedAt })
    }
    if (Array.isArray(data.records)) {
      data.records.slice(0, 5).forEach((entry, index) => {
        const event = record(entry)
        const details = [event.date, event.type, event.region].map(shortText).filter(Boolean).join(" · ")
        if (details) fields.push({ label: `ДТП ${index + 1}`, value: details })
      })
    }
    return {
      title, source, status: data.hasAccidents ? "found" : "empty", fields,
      summary: "Источник вернул архивные данные. Новые или незарегистрированные аварии могут отсутствовать.",
    }
  } catch {
    return unavailable(title, source)
  }
}

async function publicationChecks(vin: string | null, getPublications: HistorySources["publications"]): Promise<HistoryCheck[]> {
  if (vin && getPublications) {
    try {
      return await getPublications(vin)
    } catch {
      return [unavailable("Публичные карточки", "Поиск публикаций")]
    }
  }
  return [unchecked("Публичные карточки по VIN", vin ? "Каталог публикаций недоступен." : "Для проверки нужен VIN из документов.", "LeWheel")]
}

async function courtChecks(query: HistoryIdentifier, courts: HistorySources["courts"]): Promise<HistoryCheck[]> {
  try {
    return courts ? await courts(query) : []
  } catch {
    return [unavailable("Упоминания в судебных актах", "Суды общей юрисдикции Москвы")]
  }
}

async function getArchiveVinDetails(checks: HistoryCheck[], sources: HistorySources): Promise<HistoryReport["archiveVinDetails"]> {
  if (checks.some((check) => check.moreMatches)) return undefined
  const candidates = new Set(checks.flatMap((check) => {
    const identifier = parseHistoryIdentifier(check.archivedVin)
    return check.status === "found" && identifier?.type === "vin" ? [identifier.value] : []
  }))
  if (candidates.size !== 1) return undefined
  const [vin] = candidates
  const [specs, publications, court] = await Promise.all([
    technicalChecks(vin, sources), publicationChecks(vin, sources.publications), courtChecks({ type: "vin", value: vin }, sources.courts),
  ])
  return { vin, checks: [...specs, ...publications, ...court] }
}

export async function collectVehicleHistory(query: HistoryIdentifier, sources: HistorySources): Promise<HistoryReport> {
  const { registry, platePublications, taxiRegistry } = sources
  const plateChecks = query.type === "plate" && platePublications
    ? Promise.resolve().then(() => platePublications(query)).catch(() => [unavailable("Публикации по госномеру", "Поиск публикаций")])
    : undefined
  const taxiChecks = (identifier: HistoryIdentifier) => Promise.resolve().then(() => taxiRegistry?.(identifier) ?? [])
    .catch(() => [unavailable("История такси", "Региональный реестр легковых такси")])
  const taxiByInput = taxiChecks(query)
  const courtsByInput = courtChecks(query, sources.courts)
  const missingRegistry = sources.registryPaused
    ? "Дневной лимит этого источника исчерпан."
    : "Автоматический доступ к этому источнику пока недоступен."
  const sections: HistoryReport["sections"] = {
    identity: [], traffic: [], insurance: [
      unchecked("Факт страхования ОСАГО", "Автоматический доступ к сведениям о полисах пока недоступен.", "НСИС"),
      unchecked("Страховые случаи и выплаты", "Для проверки требуется источник страховых событий по этому автомобилю."),
    ],
    listings: [],
    finance: [], specs: [],
  }
  let vin = query.type === "vin" ? query.value : null
  if (query.type === "vin") {
    sections.identity.push(unchecked("Госномер", "Проверка началась по VIN, указанному вами.", "Ввод пользователя"))
  } else if (registry) {
    const result = await resolvePlate(query.value, registry)
    vin = result.vin
    sections.identity.push(result.check)
  } else {
    sections.identity.push(unchecked("Связь госномера и VIN", missingRegistry, PROVIDER))
  }

  const noVin = "Для проверки нужен VIN из документов."
  const [specs, accidents, restrictions, pledge, publications, plateResults, inputTaxi, confirmedTaxi, inputCourt, vinCourt] = await Promise.all([
    technicalChecks(vin, sources),
    vin && registry ? checkRegistry("accidents", vin, registry) : unchecked(registryTitles.accidents, vin ? missingRegistry : noVin),
    vin && registry ? checkRegistry("score", vin, registry) : unchecked(registryTitles.score, vin ? missingRegistry : noVin),
    vin && registry ? checkRegistry("pledge", vin, registry) : unchecked(registryTitles.pledge, vin ? missingRegistry : noVin, "Реестр уведомлений ФНП"),
    publicationChecks(vin, sources.publications),
    plateChecks,
    taxiByInput,
    query.type === "plate" && vin ? taxiChecks({ type: "vin", value: vin }) : undefined,
    courtsByInput,
    query.type === "plate" && vin ? courtChecks({ type: "vin", value: vin }, sources.courts) : [],
  ])
  sections.specs.push(...specs)
  sections.listings.push(...publications)
  const vinCourtLinks = new Set(vinCourt.map(({ evidence }) => evidence?.href))
  sections.traffic.push(accidents, restrictions, ...(confirmedTaxi ?? inputTaxi), ...vinCourt,
    ...inputCourt.filter(({ evidence }) => !evidence || !vinCourtLinks.has(evidence.href)))
  sections.finance.push(pledge, unchecked("Лизинг и обременения", vin ? "Автоматический доступ к сообщениям реестра пока недоступен." : noVin, "Федресурс"))
  const archiveVinDetails = !vin ? await getArchiveVinDetails([...(plateResults ?? []), ...inputTaxi], sources) : undefined
  return { query, vin, checkedAt: new Date().toISOString(), sections, plateChecks: plateResults, archiveVinDetails }
}
