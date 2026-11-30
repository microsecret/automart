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
  archivePlateDetails?: { plate: string; checks: HistoryCheck[] }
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

export function reportSectionChecks(report: HistoryReport, section: HistorySection): HistoryCheck[] {
  if (section !== "listings" || !report.plateChecks?.length) return report.sections[section]
  if (!report.vin) return report.plateChecks
  const primary = report.sections.listings
  const links = new Set(primary.flatMap((check) => check.evidence ? [check.evidence.href] : []))
  return [...primary, ...report.plateChecks.filter((check) =>
    !check.evidence || !links.has(check.evidence.href) || Boolean(check.archivedVin && check.archivedVin !== report.vin))]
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
    assessment("ДТП", "traffic", report.sections.traffic.find(({ title }) => title === historyRiskTitles.accidents), "Записей о ДТП в архиве"),
    assessment("Ограничения и розыск", "traffic", report.sections.traffic.find(({ title }) => title === historyRiskTitles.score)),
    assessment("Залоги", "finance", report.sections.finance.find(({ title }) => title === historyRiskTitles.pledge), "Действующих залогов"),
    {
      title: "Пробег", section: "listings", status: observations.length ? "found" : "not_checked", fromArchive,
      value: min === null || max === null ? "Нет подтверждённых записей" : (min === max ? format(min) : format(min) + "–" + format(max)) + " км",
      note: observations.length ? fromArchive ? "Публикации по архивному VIN" : "По открытым публикациям" : undefined,
    },
    assessment("Страхование", "insurance", report.sections.insurance.find(({ title }) => title !== "Страховые случаи и выплаты")),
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
