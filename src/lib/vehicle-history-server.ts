// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { historyRiskTitles as registryTitles, parseHistoryIdentifier, type HistoryCheck, type HistoryIdentifier, type HistoryReport, type HistorySection } from "./vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { configuredHistoryProxy, readHistoryCurlJson } from "./vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { nsisEvidence, parseVehiclePolicies, parseVehicleRegistration, registrationSource, vehicleHistoryIsoDate } from "./vehicle-history-registration.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { findRegistrationSnapshot } from "./vehicle-history-registration-archive.ts"

const MAX_SOURCE_BYTES = 256 * 1024
const PROVIDER = "AvtoVinCod"
const pledgeEvidence = { href: "https://www.reestr-zalogov.ru/state/index", label: "Проверить VIN в реестре ФНП" }
type ProviderMethod = "gos2vin" | "accidents" | "pledge" | "score" | "vin" | "osago-history"
type JsonRecord = Record<string, unknown>
type HistorySources = {
  russianRecalls?: (vin: string) => Promise<string>
  publications?: (vin: string) => Promise<HistoryCheck[]>
  platePublications?: (plate: HistoryIdentifier) => Promise<HistoryCheck[]>
  taxiRegistry?: (query: HistoryIdentifier) => Promise<HistoryCheck[]>
  courts?: (query: HistoryIdentifier) => Promise<HistoryCheck[]>
  publicFinance?: (vin: string) => Promise<HistoryCheck[]>
  publicRegistration?: (vin: string) => Promise<HistoryCheck | undefined>
  registry?: (method: ProviderMethod, identifier: string) => Promise<unknown>
  registrationEnabled?: boolean
  policyHistoryEnabled?: boolean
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
  russianRecalls: (vin) => readSource(new URL("https://easy.gost.ru/"), 8_000, undefined, new URLSearchParams({ vin })),
  publicRegistration: findRegistrationSnapshot,
}

export function historyRegistryEnabled() {
  return process.env.VEHICLE_HISTORY_REGISTRY === "avtovincod" && Boolean(process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim())
}

export function configuredHistorySources(): HistorySources {
  const token = process.env.VEHICLE_HISTORY_REGISTRY_TOKEN?.trim()
  if (!historyRegistryEnabled() || !token) return vehicleHistorySources
  const deadline = Date.now() + 49_000
  return {
    ...vehicleHistorySources,
    registrationEnabled: process.env.VEHICLE_HISTORY_REGISTRATION === "1",
    policyHistoryEnabled: process.env.VEHICLE_HISTORY_OSAGO_HISTORY === "1",
    registry(method, identifier) {
      const url = new URL(`https://api.avtovincod.ru/${method}`)
      url.searchParams.set(method === "gos2vin" ? "plate" : "vin", identifier)
      const methodTimeout = method === "gos2vin" ? 21_000 : method === "vin" ? 16_000 : method === "osago-history" ? 46_000 : 27_000
      const timeout = Math.min(methodTimeout, deadline - Date.now())
      if (timeout < 500) return Promise.reject(new Error("Vehicle registry deadline exceeded"))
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

const RU_RECALLS = "Отзывные кампании по VIN в России"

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

async function technicalChecks(vin: string | null, sources: HistorySources): Promise<HistoryCheck[]> {
  if (!sources.russianRecalls) return []
  return [vin ? await russianRecallCheck(vin, sources.russianRecalls)
    : unchecked(RU_RECALLS, "Для проверки нужен VIN из документов.", "Росстандарт")]
}

async function resolvePlate(plate: string, registry: NonNullable<HistorySources["registry"]>) {
  const title = "Связь госномера и VIN"
  try {
    const data = record(await registry("gos2vin", plate))
    if (data.testMode === true) return { vin: null, check: unchecked(title, "Поставщик вернул демонстрационный ответ.", PROVIDER) }
    if (data.success === 0 && data.status === "not_found") {
      return { vin: null, check: { title, source: PROVIDER, status: "empty", summary: "Источник не нашёл VIN по этому номеру. Введите VIN из документов." } as HistoryCheck }
    }
    const plateMatch = parseHistoryIdentifier(data.licensePlate)
    const vinMatch = parseHistoryIdentifier(data.vin)
    if (data.success === 1 && plateMatch?.type === "plate" && plateMatch.value === plate && vinMatch?.type === "vin" &&
      /[A-Z]/.test(vinMatch.value) && /\d/.test(vinMatch.value)) {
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

async function checkRegistry(method: keyof typeof registryTitles, vin: string, registry: NonNullable<HistorySources["registry"]>): Promise<HistoryCheck> {
  const title = registryTitles[method]
  const source = method === "pledge" ? "ФНП через AvtoVinCod" : PROVIDER
  try {
    const data = record(await registry(method, vin))
    if (data.success !== 1 || data.testMode === true) return unavailable(title, source)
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
      const fields = [{ label: "Всего уведомлений", value: String(data.found) }, { label: "Действующих залогов", value: String(data.active_count) }]
      if (Array.isArray(data.records) && data.records.length <= data.found &&
        data.records.filter((entry) => record(entry).status === "active").length <= data.active_count &&
        data.records.filter((entry) => record(entry).status === "terminated").length <= data.found - data.active_count) {
        const dateLabel = (date: string) => date.split("-").reverse().join(".")
        const seen = new Set<string>()
        for (const item of data.records.slice(0, 12)) {
          const entry = record(item)
          const number = entry.number
          const registered = vehicleHistoryIsoDate(entry.register_date)
          const start = vehicleHistoryIsoDate(entry.start_date)
          const end = vehicleHistoryIsoDate(entry.end_date)
          if (typeof number !== "string" || !/^\d{4}-(?:\d{1,12}-){2}\d{1,12}$/.test(number) || seen.has(number) ||
            !registered || (entry.status !== "active" && entry.status !== "terminated") ||
            (entry.status === "active" && entry.end_date !== null) || (entry.status === "terminated" && (!end || end < (start ?? registered)))) continue
          seen.add(number)
          const details = [entry.status === "active" ? "Действует" : "Прекращён", "уведомление от " + dateLabel(registered)]
          if (start) details.push("начало по реестру " + dateLabel(start))
          if (end) details.push("прекращён " + dateLabel(end))
          fields.push({ label: `ФНП № ${number}`, value: details.join(" · ") })
          if (seen.size >= 5) break
        }
      }
      return {
        title, source, status: data.found > 0 ? "found" : "empty",
        summary: "Сведения относятся к реестру уведомлений о залоге. Наличие кредита проверяется отдельно.",
        evidence: pledgeEvidence,
        fields,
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

async function checkTaxi(query: HistoryIdentifier, source: HistorySources["taxiRegistry"]): Promise<HistoryCheck[]> {
  try {
    return source ? await source(query) : []
  } catch {
    return [unavailable("История такси", "Региональный реестр легковых такси")]
  }
}

async function financePublications(vin: string | null, source: HistorySources["publicFinance"]): Promise<HistoryCheck[]> {
  if (!vin || !source) return []
  try {
    return await source(vin)
  } catch {
    return [unavailable("Публикации о продаже имущества", "Банковские и лизинговые витрины")]
  }
}

async function registrationHistory(vin: string | null, sources: HistorySources, missingVin: string): Promise<HistoryCheck> {
  const title = "Периоды регистрации"
  if (!vin || !sources.registry || !sources.registrationEnabled) {
    return unchecked(title, vin ? sources.registryPaused ? "Дневной лимит источника исчерпан." : "Автоматическая история регистрации пока недоступна." : missingVin,
      "История регистрации")
  }
  try {
    return parseVehicleRegistration(await sources.registry("vin", vin), vin)
  } catch {
    return unavailable(title, registrationSource, "Источник не успел или не смог вернуть периоды регистрации.")
  }
}

async function publicRegistration(vin: string | null, sources: HistorySources): Promise<HistoryCheck | undefined> {
  if (!vin || !sources.publicRegistration) return undefined
  try {
    return await sources.publicRegistration(vin)
  } catch {
    return unavailable("Периоды регистрации", "Архив опубликованных выписок")
  }
}

async function insuranceHistory(vin: string | null, sources: HistorySources): Promise<HistoryCheck[]> {
  const title = "История полисов ОСАГО"
  if (vin && sources.registry && sources.policyHistoryEnabled) {
    try {
      return parseVehiclePolicies(await sources.registry("osago-history", vin), vin)
    } catch {
      return [{ ...unavailable(title, "AvtoVinCod", "Источник не успел или не смог вернуть историю полисов."), evidence: nsisEvidence }]
    }
  }
  return [{
    title, source: "НСИС", status: "not_checked", evidence: nsisEvidence,
    summary: "На сайте НСИС можно проверить факт ОСАГО на выбранную дату. Автоматическая история полисов в этом отчёте недоступна.",
  }]
}

function archivedVins(checks: HistoryCheck[]) {
  return new Set(checks.flatMap((check) => {
    const identifier = parseHistoryIdentifier(check.archivedVin)
    return check.status === "found" && identifier?.type === "vin" ? [identifier.value] : []
  }))
}

function startArchiveVinChecks(checks: HistoryCheck[], sources: HistorySources, initialPlate?: string) {
  const candidates = archivedVins(checks)
  if (candidates.size !== 1 || checks.some((check) => check.moreMatches)) return undefined
  const [vin] = candidates
  const identifier = { type: "vin", value: vin } as const
  const registry = sources.registry
  const publications = publicationChecks(vin, sources.publications)
  const courts = courtChecks(identifier, sources.courts)
  const taxi = checkTaxi(identifier, sources.taxiRegistry)
  const nextPlates = Promise.all([publications, courts, taxi]).then(([lots, court, taxiRecords]) =>
    getArchivePlateDetails([...lots, ...court, ...taxiRecords], vin, sources, initialPlate))
  const details = Promise.all([
    technicalChecks(vin, sources), publications, courts, taxi, financePublications(vin, sources.publicFinance),
    publicRegistration(vin, sources),
    registry && sources.registrationEnabled ? registrationHistory(vin, sources, "") : undefined,
    registry && sources.policyHistoryEnabled ? insuranceHistory(vin, sources) : [],
    registry ? Promise.all([checkRegistry("accidents", vin, registry), checkRegistry("score", vin, registry)]) : [],
    registry ? checkRegistry("pledge", vin, registry) : undefined,
  ]).then(([specs, lots, court, taxiRecords, finance, registration, periods, policies, risks, pledge]) => ({
    vin, checks: [
      ...archivedChecks([periods, registration].filter((check): check is HistoryCheck => Boolean(check)), "identity", identifier),
      ...archivedChecks(specs, "specs", identifier), ...archivedChecks(lots, "listings", identifier),
      ...archivedChecks([...risks, ...court.filter(({ category }) => category !== "insurance_dispute"), ...taxiRecords], "traffic", identifier),
      ...archivedChecks(pledge ? [pledge, ...finance] : finance, "finance", identifier),
      ...archivedChecks([...policies, ...court.filter(({ category }) => category === "insurance_dispute")], "insurance", identifier),
    ],
  }))
  return { details, nextPlates }
}

function archivedChecks(checks: HistoryCheck[], archiveSection: HistorySection, archiveIdentifier: HistoryIdentifier) {
  return checks.map((check) => ({ ...check, archiveSection, archiveIdentifier }))
}

async function searchPlatePublications(plate: HistoryIdentifier, getPublications: HistorySources["platePublications"]) {
  try {
    return getPublications ? await getPublications(plate) : []
  } catch {
    return [unavailable("Публикации по госномеру", "Поиск публикаций")]
  }
}

async function getArchivePlateDetails(
  checks: HistoryCheck[], vin: string, sources: HistorySources, initialPlate?: string,
): Promise<HistoryReport["archivePlateDetails"]> {
  if (checks.some(({ moreMatches }) => moreMatches)) return undefined
  const dates = new Map<string, string>()
  for (const check of checks) {
    const candidate = parseHistoryIdentifier(check.archivedPlate)
    if (check.status !== "found" || candidate?.type !== "plate" || candidate.value === initialPlate) continue
    const date = vehicleHistoryIsoDate(check.observedOn) ?? ""
    if (!dates.has(candidate.value) || date > (dates.get(candidate.value) ?? "")) dates.set(candidate.value, date)
  }
  const observedDates = [...dates.values()]
  if (!dates.size || dates.size > 1 && (observedDates.includes("") || new Set(observedDates).size !== dates.size)) return undefined
  const [plate, ...additionalPlates] = [...dates].sort(([, a], [, b]) => b.localeCompare(a)).slice(0, 2).map(([value]) => value)
  const compatible = (check: HistoryCheck) => check.status === "found" && !check.moreMatches && check.archivedVin === vin
  const related = await Promise.all([plate, ...additionalPlates].map(async (value) => {
    const identifier = { type: "plate", value } as const
    const [publications, courts, taxi] = await Promise.all([
      searchPlatePublications(identifier, sources.platePublications), courtChecks(identifier, sources.courts),
      checkTaxi(identifier, sources.taxiRegistry),
    ])
    return [
      ...archivedChecks(publications.filter(compatible), "listings", identifier),
      ...archivedChecks([...courts.filter(({ category }) => category !== "insurance_dispute"), ...taxi].filter(compatible), "traffic", identifier),
      ...archivedChecks(courts.filter((check) => check.category === "insurance_dispute" && compatible(check)), "insurance", identifier),
    ]
  }))
  return { plate, ...(additionalPlates.length ? { additionalPlates } : {}), checks: related.flat() }
}

export async function collectVehicleHistory(query: HistoryIdentifier, sources: HistorySources): Promise<HistoryReport> {
  const { registry, platePublications, taxiRegistry } = sources
  const plateChecks = query.type === "plate" && platePublications
    ? Promise.resolve().then(() => searchPlatePublications(query, platePublications))
    : undefined
  const taxiByInput = checkTaxi(query, taxiRegistry)
  const courtsByInput = courtChecks(query, sources.courts)
  const missingRegistry = sources.registryPaused
    ? "Дневной лимит этого источника исчерпан."
    : "Автоматический доступ к этому источнику пока недоступен."
  const sections: HistoryReport["sections"] = {
    identity: [], traffic: [], insurance: [],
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
  const searchedVin = vin
  const publicationsByVin = publicationChecks(vin, sources.publications)
  const initialPlate = query.type === "plate" ? query.value : undefined
  const taxiByVin = initialPlate && vin ? checkTaxi({ type: "vin", value: vin }, taxiRegistry) : undefined
  const courtsByVin = initialPlate && vin ? courtChecks({ type: "vin", value: vin }, sources.courts) : undefined
  const archiveRun = !vin ? Promise.all([plateChecks, taxiByInput, courtsByInput])
    .then(([publications, taxi, court]) => startArchiveVinChecks([...(publications ?? []), ...taxi, ...court], sources, initialPlate)) : undefined
  const vinFollowUp = archiveRun?.then((run) => run?.details)
  const plateFollowUp = searchedVin ? Promise.all([publicationsByVin, taxiByVin ?? taxiByInput, courtsByVin ?? courtsByInput])
    .then(([publications, taxi, court]) => getArchivePlateDetails([...publications, ...taxi, ...court], searchedVin, sources, initialPlate))
    : archiveRun?.then((run) => run?.nextPlates)
  const [specs, accidents, restrictions, pledge, publications, plateResults, inputTaxi, confirmedTaxi, inputCourt, vinCourt, archiveVinDetails, archivePlateDetails, finance, registration, policies, snapshot] = await Promise.all([
    technicalChecks(vin, sources),
    vin && registry ? checkRegistry("accidents", vin, registry) : unchecked(registryTitles.accidents, registry ? noVin : missingRegistry),
    vin && registry ? checkRegistry("score", vin, registry) : unchecked(registryTitles.score, registry ? noVin : missingRegistry),
    vin && registry ? checkRegistry("pledge", vin, registry) : unchecked(registryTitles.pledge, registry ? noVin : missingRegistry, "Реестр уведомлений ФНП"),
    publicationsByVin,
    plateChecks,
    taxiByInput,
    taxiByVin,
    courtsByInput,
    courtsByVin ?? [],
    vinFollowUp,
    plateFollowUp,
    financePublications(vin, sources.publicFinance),
    registrationHistory(vin, sources, noVin),
    insuranceHistory(vin, sources),
    publicRegistration(vin, sources),
  ])
  const plateEvidence = [...(plateResults ?? []), ...inputTaxi, ...inputCourt]
  const candidates = initialPlate ? archivedVins(plateEvidence) : new Set<string>()
  const plateConflict = candidates.size > 1 || Boolean(vin && [...candidates].some((candidate) => candidate !== vin))
  const linkedVin = vin ?? archiveVinDetails?.vin
  const markPlateScope = (check: HistoryCheck): HistoryCheck => check.status === "found" &&
    (linkedVin ? check.archivedVin !== linkedVin || check.moreMatches : plateConflict)
    ? { ...check, matchScope: "plate" } : check
  if (archiveVinDetails) {
    const origin = plateEvidence
      .find((check) => check.status === "found" && check.archivedVin === archiveVinDetails.vin)
    if (origin) sections.identity.push({
      title: "VIN в записи по госномеру",
      source: origin.source,
      status: "found",
      summary: "В источнике указана эта пара. Текущую связь госномера и VIN можно сверить с документами.",
      fields: [{ label: "VIN из источника", value: archiveVinDetails.vin },
        ...(origin.observedOn ? [{ label: "Сведения на дату", value: origin.observedOn.split("-").reverse().join(".") }] : [])],
      searchedBy: "plate",
      observedOn: origin.observedOn,
      evidence: origin.evidence && { href: origin.evidence.href, label: origin.evidence.label },
    })
  }
  if (snapshot?.status === "found" && registration.status === "not_checked") sections.identity.push(snapshot)
  else sections.identity.push(registration, ...(snapshot ? [snapshot] : []))
  const directCourt = initialPlate ? vinCourt : inputCourt
  const directCourtLinks = new Set(directCourt.flatMap(({ evidence }) => evidence ? [evidence.href] : []))
  const extraCourt = initialPlate ? inputCourt.filter(({ evidence }) => !evidence || !directCourtLinks.has(evidence.href)).map(markPlateScope) : []
  const disputes = [...directCourt, ...extraCourt].filter((check) => check.category === "insurance_dispute" && Boolean(vin) && !check.matchScope)
  const disputeSet = new Set(disputes)
  sections.insurance.push(...policies, ...disputes, unchecked("Страховые случаи и выплаты", "Автоматический доступ к подтверждённой истории страховых событий и выплат пока недоступен.", "НСИС"))
  sections.specs.push(...specs)
  sections.listings.push(...publications)
  const taxiResults = confirmedTaxi ? [...confirmedTaxi, ...inputTaxi.filter((candidate) => candidate.status === "found" &&
    !confirmedTaxi.some((check) => check.status === "found" && check.source === candidate.source && check.title === candidate.title)).map(markPlateScope)]
    : initialPlate ? inputTaxi.map(markPlateScope) : inputTaxi
  sections.traffic.push(accidents, restrictions, ...taxiResults,
    ...[...directCourt, ...extraCourt].filter((check) => !disputeSet.has(check)))
  sections.finance.push({ ...pledge, evidence: pledgeEvidence },
    unchecked("Лизинг и обременения", "Автоматический доступ к сообщениям реестра пока недоступен.", "Федресурс"), ...finance)
  return { query, vin, checkedAt: new Date().toISOString(), sections, plateConflict: plateConflict ? true : undefined,
    plateChecks: plateResults?.map(markPlateScope), archiveVinDetails, archivePlateDetails }
}
