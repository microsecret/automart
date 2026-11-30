export const historySections = {
  identity: { title: "Идентификация", hint: "Госномер и VIN", relation: "Госномер" },
  traffic: { title: "ГИБДД, ДТП и такси", hint: "Аварии, ограничения, розыск, перевозки", relation: "VIN" },
  insurance: { title: "Страхование", hint: "Полисы и страховые случаи", relation: "VIN" },
  listings: { title: "Объявления и торги", hint: "Публичные карточки по госномеру и VIN", relation: "VIN" },
  finance: { title: "Залоги и лизинг", hint: "Записи реестра уведомлений", relation: "VIN" },
  specs: { title: "Характеристики", hint: "Марка, модель, отзывные кампании", relation: "VIN" },
} as const

export type HistorySection = keyof typeof historySections
export const historySectionIds = Object.keys(historySections) as HistorySection[]
export const historyRiskTitles = { accidents: "Архив ДТП", score: "Ограничения и розыск", pledge: "Реестр залогов" } as const

export type HistoryStatus = "found" | "empty" | "unavailable" | "not_checked" | "out_of_scope"
export const historyStatusLabels: Record<HistoryStatus, string> = {
  found: "Есть сведения",
  empty: "Нет записей в источнике",
  unavailable: "Проверка не удалась",
  not_checked: "Не проверено",
  out_of_scope: "Вне покрытия",
}

export type HistoryIdentifier = { type: "vin" | "plate"; value: string }
export type HistoryRegistrationPeriod = { from: string; to: string | null; owner: string; ongoing?: true }
export type HistoryCheck = {
  title: string
  source: string
  status: HistoryStatus
  summary: string
  vehicleName?: string
  archivedVin?: string
  archivedPlate?: string
  searchedBy?: HistoryIdentifier["type"]
  category?: "taxi"
  archiveSection?: HistorySection
  archiveIdentifier?: HistoryIdentifier
  moreMatches?: true
  fields?: { label: string; value: string }[]
  registrationPeriods?: HistoryRegistrationPeriod[]
  observedOn?: string
  evidence?: { href: string; label: string; photo?: { src: string; caption: string } }
}
export type HistoryReport = {
  query: HistoryIdentifier
  vin: string | null
  checkedAt: string | null
  demo?: boolean
  plateChecks?: HistoryCheck[]
  archiveVinDetails?: { vin: string; checks: HistoryCheck[] }
  archivePlateDetails?: { plate: string; additionalPlates?: string[]; checks: HistoryCheck[] }
  sections: Record<HistorySection, HistoryCheck[]>
}

const plateLetters = "АВЕКМНОРСТУХ"
const latinLetters = "ABEKMHOPCTYX"

export function parseHistoryIdentifier(input: unknown): HistoryIdentifier | null {
  if (typeof input !== "string" || input.length > 64) return null
  const value = input.trim().toUpperCase().replace(/\s/g, "")
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(value)) return { type: "vin", value }
  const plate = value.replace(/([А-ЯA-Z])[/–-](?=\d{2,3}$)/u, "$1")
    .replace(/[ABEKMHOPCTYX]/g, (letter) => plateLetters[latinLetters.indexOf(letter)])
  if (/^[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}$/.test(plate)) return { type: "plate", value: plate }
  return null
}

export function sectionStatus(checks: HistoryCheck[]): HistoryStatus {
  if (checks.some((check) => check.status === "found")) return "found"
  if (checks.some((check) => check.status === "unavailable")) return "unavailable"
  if (checks.length && checks.every((check) => check.status === "empty")) return "empty"
  return "not_checked"
}

export function historySectionLabel(checks: HistoryCheck[]): string {
  const status = sectionStatus(checks)
  if (status === "found" && checks.filter((check) => check.status === "found").every((check) => check.archiveIdentifier)) {
    return "По архивным данным"
  }
  if (status !== "found" && status !== "empty" && checks.some((check) => check.status === "empty")) {
    return "Проверено частично"
  }
  if (status === "not_checked" && checks.some((check) => check.searchedBy && check.status === "not_checked")) {
    return "Совпадение не подтверждено"
  }
  if (checks.length && checks.every((check) => check.status === "out_of_scope")) return historyStatusLabels.out_of_scope
  return status === "empty" ? "В источниках записей нет" : historyStatusLabels[status]
}

export function reportSectionChecks(report: HistoryReport, section: HistorySection): HistoryCheck[] {
  const primary = section === "listings" && report.plateChecks?.length && !report.vin
    ? report.plateChecks : report.sections[section]
  const links = new Set(primary.flatMap((check) => check.evidence ? [check.evidence.href] : []))
  const initialPlate = section === "listings" && report.vin ? (report.plateChecks ?? []).filter((check) =>
    !check.evidence || !links.has(check.evidence.href) || Boolean(check.archivedVin && check.archivedVin !== report.vin)) : []
  const recordKey = (check: HistoryCheck) => check.evidence
    ? section === "listings" ? check.evidence.href : [check.source, check.title, check.evidence.href].join("\n") : undefined
  const seen = new Set([...primary, ...initialPlate].map(recordKey))
  const additional = [...(report.archiveVinDetails?.checks ?? []), ...(report.archivePlateDetails?.checks ?? [])]
    .filter((check) => {
      if (check.status !== "found" || check.archiveSection !== section || !check.archiveIdentifier) return false
      const key = recordKey(check)
      if (!key) return true
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return [...primary, ...initialPlate, ...additional]
}

export type HistoryHighlight = {
  title: string; value: string; note?: string; status: HistoryStatus; section: HistorySection; fromArchive?: true
}

export function historyHighlights(report: HistoryReport): HistoryHighlight[] {
  const assessment = (title: string, section: HistorySection, check?: HistoryCheck, countLabel?: string): HistoryHighlight => {
    const status = check?.status ?? "not_checked"
    const count = check?.fields?.find(({ label }) => label === countLabel)?.value
    const fallback = status === "empty" ? "Записей в источнике нет" : historyStatusLabels[status]
    const value = status === "found" && count ? count + (title === "ДТП" ? " в архиве" : " действующих") : fallback
    return { title, section, status, value, note: check?.source }
  }
  const publications = reportSectionChecks(report, "listings").filter((check) => check.status === "found" &&
    (!check.archivedVin || !report.vin || check.archivedVin === report.vin))
  const primaryOrPublished = (section: HistorySection, title: string) => {
    const checks = reportSectionChecks(report, section).filter((check) => check.title === title)
    return checks.find(({ status }) => status === "found") ?? checks[0]
  }
  const risk = (title: string, section: HistorySection, check?: HistoryCheck, countLabel?: string): HistoryHighlight => {
    const entry = assessment(title, section, check, countLabel)
    return check?.archiveIdentifier ? { ...entry, fromArchive: true, note: check.source + " · по найденному VIN" } : entry
  }
  const registration = primaryOrPublished("identity", "Периоды регистрации")
  const traffic = reportSectionChecks(report, "traffic")
  const taxiChecks = traffic.filter((check) => check.category === "taxi" && (!report.vin ||
    check.status !== "found" || check.searchedBy === "vin" || check.archivedVin === report.vin))
  const taxi = taxiChecks.find(({ status }) => status === "found")
  const taxiStatus = sectionStatus(taxiChecks.filter(({ status }) => status !== "out_of_scope"))
  const policyChecks = reportSectionChecks(report, "insurance").filter(({ title }) => title !== "Страховые случаи и выплаты")
  const policy = policyChecks.find(({ status }) => status === "found") ?? policyChecks[0]
  const publicationStatus = publications.length ? "found" : sectionStatus(reportSectionChecks(report, "listings")
    .filter(({ status }) => status !== "found"))
  const archive = report.archiveVinDetails?.checks.filter(({ status }) => status === "found") ?? []
  const mileage = (checks: HistoryCheck[]) => checks.flatMap((check) => {
    const field = check.fields?.find(({ label, value }) => label.startsWith("Пробег ") && /^[\d\s]+ км$/u.test(value))
    const amount = field ? Number(field.value.replace(/[^\d]/g, "")) : NaN
    return Number.isSafeInteger(amount) && amount <= 9_999_999 ? [amount] : []
  })
  const publishedMileage = report.vin ? mileage(publications) : []
  const archivedMileage = mileage(archive)
  const fromArchive = !publishedMileage.length && archivedMileage.length > 0 ? true : undefined
  const observations = fromArchive ? archivedMileage : publishedMileage
  const min = observations.length ? Math.min(...observations) : null
  const max = observations.length ? Math.max(...observations) : null
  const format = (value: number) => value.toLocaleString("ru-RU")
  const leasing = [...report.sections.finance, ...archive].find(({ status, source }) => status === "found" && source === "ВТБ Лизинг")
  const leaseFromArchive = leasing && archive.includes(leasing) ? true : undefined
  return [
    risk("ДТП", "traffic", primaryOrPublished("traffic", historyRiskTitles.accidents), "Записей о ДТП в архиве"),
    risk("Ограничения и розыск", "traffic", primaryOrPublished("traffic", historyRiskTitles.score)),
    risk("Залоги", "finance", primaryOrPublished("finance", historyRiskTitles.pledge), "Действующих залогов"),
    {
      ...risk("Периоды регистрации", "identity", registration),
      ...(registration?.registrationPeriods?.length ? { value: format(registration.registrationPeriods.length) + " в источнике" } : {}),
    },
    {
      title: "Такси", section: "traffic", status: taxiStatus, fromArchive: taxi?.archiveIdentifier ? true : undefined,
      value: taxi ? "Есть запись в реестре" : taxiStatus === "empty" ? "Нет совпадений в выгрузках" : historyStatusLabels[taxiStatus],
      note: taxi ? taxi.source : undefined,
    },
    {
      title: "Пробег", section: "listings", status: observations.length ? "found" : "not_checked", fromArchive,
      value: min === null || max === null ? "Нет подтверждённых записей" : (min === max ? format(min) : format(min) + "–" + format(max)) + " км",
      note: observations.length ? fromArchive ? "Публикации по архивному VIN" : "По открытым публикациям" : undefined,
    },
    risk("Полисы ОСАГО", "insurance", policy),
    risk("Страховые случаи и выплаты", "insurance", primaryOrPublished("insurance", "Страховые случаи и выплаты")),
    {
      title: "История объявлений и торгов", section: "listings", status: publicationStatus,
      value: publications.length ? "Есть совпавшие публикации" : historyStatusLabels[publicationStatus],
    },
    {
      title: "Лизинг", section: "finance", status: leasing ? "found" : "not_checked", fromArchive: leaseFromArchive,
      value: leasing ? "Найдена публикация" : "Статус договора не проверен",
      note: leasing ? leaseFromArchive ? "ВТБ Лизинг · по архивному VIN" : leasing.source : undefined,
    },
  ]
}

export const historyDemo: HistoryReport = {
  demo: true,
  query: { type: "plate", value: "А000АА00" },
  vin: "X0DEMO00000000001",
  checkedAt: null,
  sections: {
    identity: [{ title: "Связь госномера и VIN", source: "Учебный пример", status: "found", summary: "Госномер связан с условным VIN." },
      { title: "Периоды регистрации", source: "Учебный пример", status: "found", summary: "Два вымышленных периода регистрации.",
        registrationPeriods: [{ from: "2021-04-14", to: "2023-10-02", owner: "Юридическое лицо" },
          { from: "2023-10-02", to: null, owner: "Физическое лицо" }] }],
    traffic: [
      { title: historyRiskTitles.accidents, source: "Учебный пример", status: "found", summary: "В архиве есть одна запись.", fields: [{ label: "Записей о ДТП в архиве", value: "1" }, { label: "Событие", value: "Столкновение · 14.05.2022" }] },
      { title: historyRiskTitles.score, source: "Учебный пример", status: "not_checked", summary: "Для этого примера проверка ограничений не выполнялась." },
    ],
    insurance: [{ title: "Страхование", source: "Учебный пример", status: "empty", summary: "Условный источник ответил без записей." }],
    listings: [{ title: "История объявлений", source: "Учебный пример", status: "found", summary: "Одна публикация в архиве.", fields: [{ label: "Публикация", value: "Июнь 2024 · 1 250 000 ₽" }, { label: "Пробег из публикации", value: "82 000 км" }] }],
    finance: [{ title: historyRiskTitles.pledge, source: "Учебный пример", status: "empty", summary: "Условный реестр ответил без записей о залоге." }],
    specs: [{ title: "Характеристики", source: "Учебный пример", status: "found", summary: "Расшифровка условного VIN.", fields: [{ label: "Год", value: "2021" }, { label: "Кузов", value: "Кроссовер" }, { label: "Двигатель", value: "Бензин · 2,0 л" }] }],
  },
}
