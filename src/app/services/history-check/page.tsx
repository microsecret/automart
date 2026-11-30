"use client"

import Link from "next/link"
import Image from "next/image"
import { useSession } from "next-auth/react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { createPortal } from "react-dom"
import {
  IconArrowDown, IconArrowRight, IconCar, IconClipboardList, IconFileDescription, IconFingerprint,
  IconGavel, IconInfoCircle, IconListDetails, IconSearch, IconShieldCheck, IconShieldSearch,
} from "@tabler/icons-react"
import { ApiClientError, fetchJson, getApiClientErrorMessage } from "@/lib/api-client"
import {
  historyDamageParts, historyDemo, historyHighlights, historyMileageLabels, historySectionIds, historySectionLabel, historySections, historyStatusLabels,
  parseHistoryIdentifier, reportSectionChecks, reportVehicleEvidence, sectionStatus, type HistoryCheck, type HistoryDamagePart,
  type HistoryHighlight, type HistoryReport, type HistorySection,
} from "@/lib/vehicle-history"
import styles from "./page.module.css"

const sectionIcons = {
  identity: IconFingerprint, traffic: IconShieldSearch, insurance: IconShieldCheck,
  listings: IconListDetails, finance: IconGavel, specs: IconClipboardList,
}
const printOrder = ["identity", "specs", "traffic", "finance", "insurance", "listings"] as const
type FormIssue = { kind: "input" | "plate" | "request"; message: string }

function reportTime(report: HistoryReport) {
  if (!report.checkedAt) return "Демонстрационный отчёт"
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Moscow",
  }).format(new Date(report.checkedAt)) + " МСК"
}

function archivePlatesLabel(details: NonNullable<HistoryReport["archivePlateDetails"]>) {
  return [details.plate, ...(details.additionalPlates ?? [])].join(", ")
}

function reportName(report: HistoryReport) {
  const vehicle = [...reportSectionChecks(report, "identity"), ...reportSectionChecks(report, "specs")]
    .find(({ status, vehicleName }) => status === "found" && vehicleName)
  if (vehicle?.vehicleName) {
    if (vehicle.archiveIdentifier) return vehicle.vehicleName + " (по найденному VIN)"
    return vehicle.observedOn ? vehicle.vehicleName + " (из выписки)" : vehicle.vehicleName
  }
  const publications = report.vin ? reportSectionChecks(report, "listings").filter((check) => !check.matchScope && (!check.archivedVin || check.archivedVin === report.vin))
    : report.archiveVinDetails?.checks ?? []
  const fromListings = new Set(publications.flatMap((check) =>
    check.status === "found" && check.vehicleName ? [check.vehicleName] : []))
  if (fromListings.size === 1) return `${[...fromListings][0]} (из публикации)`
  const fromTaxi = new Set(report.sections.traffic.flatMap((check) => check.status === "found" && !check.matchScope &&
    check.category === "taxi" && check.vehicleName && (!report.vin || check.searchedBy === "vin" || check.archivedVin === report.vin)
    ? [check.vehicleName] : []))
  return fromTaxi.size === 1 ? `${[...fromTaxi][0]} (из реестра такси)` : undefined
}

function CheckDetails({ check }: { check: HistoryCheck }) {
  return (
    <div className={styles.check}>
      <span className={styles.status} data-status={check.status}>
        {check.status === "not_checked" && check.searchedBy ? "Совпадение не подтверждено" : historyStatusLabels[check.status]}
      </span>
      <h3>{check.title}</h3>
      <p>{check.summary}</p>
      {check.matchScope === "plate" && <p className={styles.archiveProvenance}>Совпадение только по госномеру. Связь с проверяемым автомобилем не подтверждена.</p>}
      {check.archiveIdentifier && <p className={styles.archiveProvenance}>
        По {check.archiveIdentifier.type === "vin" ? "VIN из публикации" : "госномеру из публикации"} <b>{check.archiveIdentifier.value}</b>
      </p>}
      {check.fields?.length ? (
        <dl className={styles.facts}>{check.fields.map(({ label, value }, index) => (
          <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>
        ))}</dl>
      ) : null}
      {check.evidence && <PublicationLink href={check.evidence.href}>{check.evidence.label}</PublicationLink>}
      <p className={styles.sourceName}>{check.source}</p>
    </div>
  )
}

function PublicationResults({ checks, print = false }: { checks: HistoryCheck[]; print?: boolean }) {
  const found = checks.filter(({ status }) => status === "found")
  const other = checks.filter(({ status }) => status !== "found")
  return <>
    {found.length ? <div className={styles.checks}>{found.map((check, index) => (
      <CheckDetails check={check} key={`${check.title}-${index}`} />
    ))}</div> : <p className={styles.publicationSummary}>
      {other.some(({ status }) => status === "empty") ? "В проверенных источниках публикаций по этому автомобилю не найдено."
        : "Поиск по публикациям не дал проверяемого результата."}
      {other.some(({ status }) => status === "unavailable") && " Часть источников недоступна."}
    </p>}
    {!print && other.length > 0 && <details className={styles.sourceDisclosure}>
      <summary>Результаты по источникам</summary>
      <ul>{other.map((check, index) => <li key={`${check.title}-${index}`}>
        <span>{check.source}</span><span>{historyStatusLabels[check.status]}</span>
      </li>)}</ul>
    </details>}
  </>
}

const registrationDayFormat = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "day", unitDisplay: "long" })
const formatRegistrationDate = (iso: string) => iso.split("-").reverse().join(".")
const mileageFormat = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "kilometer" })
const mileageDateLabels = { inspection: "Осмотр", auction: "Извещение", archive: "Сохранено", listing: "Публикация" }

function PublicationLink({ href, children }: { href: string; children: string }) {
  return href.startsWith("/") ? <Link className={styles.evidenceLink} href={href} prefetch={false}>{children}</Link>
    : <a className={styles.evidenceLink} href={href} target="_blank" rel="noreferrer">{children}</a>
}

const bodyLayout = [
  "front-bumper",
  "front-left-fender", "hood", "front-right-fender",
  "front-left-door", null, "front-right-door",
  "rear-left-door", null, "rear-right-door",
  "rear-left-fender", null, "rear-right-fender",
  "rear-bumper",
] as const satisfies readonly (HistoryDamagePart | null)[]

function InspectionDamage({ check }: { check: HistoryCheck }) {
  if (!check.damagedParts?.length || !check.evidence || !check.mileage?.date) return null
  const damaged = new Set(check.damagedParts)
  return <figure className={styles.damage}>
    <div className={styles.damageMap} aria-hidden="true">
      {bodyLayout.map((part, index) => part
        ? <span key={part} data-bumper={part.endsWith("bumper")} data-damaged={damaged.has(part)}>{historyDamageParts[part]}</span>
        : <span key={index} className={styles.damageCabin} />)}
    </div>
    <figcaption>
      <strong>Повреждения по акту осмотра</strong>
      <span>{check.source} · <time dateTime={check.mileage.date}>{formatRegistrationDate(check.mileage.date)}</time></span>
      <p>{check.damagedParts.map((part) => historyDamageParts[part]).join(", ")}.</p>
      <p>Схема показывает отмеченные в акте детали. Причина повреждений в этом отчёте не установлена.</p>
      <PublicationLink href={check.evidence.href}>{check.evidence.label}</PublicationLink>
    </figcaption>
  </figure>
}

function VehicleEvidence({ report, print = false }: { report: HistoryReport; print?: boolean }) {
  const { mileage, photos } = reportVehicleEvidence(report)
  const titleId = print ? "history-print-evidence" : "history-evidence"
  if (!mileage.length && !photos.length) return null
  const matchedBy = (check: HistoryCheck) => check.archiveIdentifier?.type === "vin" ? "По VIN из публикации"
    : check.archiveIdentifier?.type === "plate" ? `Архивный номер ${check.archiveIdentifier.value}`
      : check.searchedBy === "plate" ? check.archivedVin ? `По госномеру · VIN из записи ${check.archivedVin}` : "По госномеру" : undefined
  return <section className={styles.vehicleEvidence} aria-labelledby={titleId} tabIndex={print ? undefined : -1} id={titleId + "-section"}>
    <h2 id={titleId}>Пробег и фотографии</h2>
    {mileage.length > 0 && <ol className={styles.mileageList}>
      {mileage.map(({ reading, check }) => <li key={[check.evidence?.href ?? check.source, reading.km, reading.date].join("|")}>
        <strong>{mileageFormat.format(reading.km)}</strong>
        <span>{historyMileageLabels[reading.kind]}</span>
        {reading.date && <span>{mileageDateLabels[reading.kind]} <time dateTime={reading.date}>{formatRegistrationDate(reading.date)}</time></span>}
        <span>{check.source}{matchedBy(check) && <> · {matchedBy(check)}</>}</span>
        {check.evidence && <PublicationLink href={check.evidence.href}>{check.evidence.label}</PublicationLink>}
      </li>)}
    </ol>}
    {mileage.filter(({ check }) => check.damagedParts?.length).map(({ check }) => (
      <InspectionDamage key={check.evidence?.href} check={check} />
    ))}
    {photos.length > 0 && <ul className={styles.evidencePhotos}>
      {photos.map(({ src, caption, href, check }) => <li key={src}>
        <figure className={styles.evidencePhoto}>
          <Image src={src} alt={caption} width={480} height={300} unoptimized loading={print ? "eager" : "lazy"} referrerPolicy="no-referrer" />
          <figcaption><PublicationLink href={href}>{caption}</PublicationLink>
            {check.observedOn && <span>Объявление от {formatRegistrationDate(check.observedOn)}</span>}
            {matchedBy(check) && <span>{matchedBy(check)}</span>}
          </figcaption>
        </figure>
      </li>)}
    </ul>}
  </section>
}

function RegistrationTimeline({ report, print = false }: { report: HistoryReport; print?: boolean }) {
  const check = [...report.sections.identity, ...(report.archiveVinDetails?.checks ?? [])]
    .find(({ registrationPeriods }) => registrationPeriods?.length)
  if (!check?.registrationPeriods) return null
  const titleId = print ? "history-print-ownership" : "history-ownership"
  const asOf = check.observedOn ?? report.checkedAt?.slice(0, 10)
  return <section className={styles.registration} aria-labelledby={titleId}>
    <h2 id={titleId}>Периоды регистрации <span className={styles.registrationCount}>{check.registrationPeriods.length}</span></h2>
    <p>{check.source}{check.observedOn && " · " + formatRegistrationDate(check.observedOn)}.
      {check.evidence && <> <a className={styles.evidenceLink} href={check.evidence.href} target="_blank" rel="noreferrer">{check.evidence.label}</a></>}
    </p>
    <p>Один владелец может фигурировать в нескольких периодах.</p>
    <ol>{check.registrationPeriods.map(({ from, to, owner, ongoing }, index) => {
      const stop = to ?? (ongoing ? asOf : undefined)
      const days = stop ? (Date.parse(stop) - Date.parse(from)) / 86_400_000 : -1
      const end = to ? formatRegistrationDate(to) : ongoing && asOf ? "действовал на " + formatRegistrationDate(asOf) : "дата окончания не указана"
      return <li key={`${from}-${index}`}>
        <span><strong>{formatRegistrationDate(from)}</strong> — {end}</span>
        <span>{owner}</span>
        {days >= 0 && <span>{days === 0 ? "В тот же день" : registrationDayFormat.format(days)}</span>}
      </li>
    })}</ol>
  </section>
}

function ReportHighlights({ highlights, onOpen, titleId }: {
  highlights: HistoryHighlight[]; onOpen?: (highlight: HistoryHighlight) => void; titleId: string
}) {
  return <section className={styles.highlights} aria-labelledby={titleId}>
    <h3 id={titleId}>Основные проверки</h3>
    <ul>
      {highlights.map((highlight) => {
        const content = <>
          <span className={styles.highlightLabel}>{highlight.title}</span>
          <strong data-status={highlight.status}>{highlight.value}</strong>
          {highlight.note && <small>{highlight.note}</small>}
        </>
        return <li key={highlight.title}>
          {onOpen ? <button type="button" className={styles.highlight} onClick={() => onOpen(highlight)}
            aria-controls={highlight.status === "found" && (highlight.title === "Пробег" || highlight.title === "Фотографии")
              ? "history-evidence-section" : "history-source-details"}>{content}</button>
            : <div className={styles.highlight}>{content}</div>}
        </li>
      })}
    </ul>
  </section>
}

function ReportPrint({ report }: { report: HistoryReport }) {
  return createPortal(
    <article className={styles.printReport} aria-hidden="true">
      <header className={styles.printHeader}>
        <strong>LeWheel</strong>
        <h1>Отчёт о проверке авто</h1>
        {reportName(report) && <p><b>{reportName(report)}</b></p>}
        <p>{report.query.type === "plate" ? "Госномер" : "VIN"} <b>{report.query.value}</b></p>
        {report.query.type === "plate" && report.vin && <p>VIN по данным источника <b>{report.vin}</b></p>}
        <p>{reportTime(report)}</p>
      </header>
      {report.demo && <p className={styles.printNote}>Демонстрация с вымышленными данными.</p>}
      {report.plateConflict && <p className={styles.printNote}>В записях по этому госномеру встречаются разные VIN.</p>}
      <ReportHighlights highlights={historyHighlights(report)} titleId="history-print-highlights" />
      <VehicleEvidence report={report} print />
      <RegistrationTimeline report={report} print />
      {report.archiveVinDetails && <section className={styles.printSection}>
        <h2>Связь по публикации</h2>
        <p>{report.archiveVinDetails.vin}. Текущая связь с госномером требует сверки с документами.</p>
        {report.archiveVinDetails.checks.filter((check) => !check.archiveSection)
          .map((check, index) => <CheckDetails check={check} key={`${check.title}-${index}`} />)}
      </section>}
      {report.archivePlateDetails && <section className={styles.printSection}>
        <h2>Проверки по архивным госномерам</h2>
        <p>{archivePlatesLabel(report.archivePlateDetails)}. Текущую связь с автомобилем можно сверить с документами.</p>
        {report.archivePlateDetails.checks.filter((check) => !check.archiveSection)
          .map((check, index) => <CheckDetails check={check} key={`${check.title}-${index}`} />)}
      </section>}
      {printOrder.map((id) => (
        <section key={id} className={styles.printSection}>
          <h2>{historySections[id].title}</h2>
          {id === "listings" ? <PublicationResults checks={reportSectionChecks(report, id)} print />
            : reportSectionChecks(report, id).map((check, index) => <CheckDetails check={check} key={`${check.title}-${index}`} />)}
        </section>
      ))}
    </article>,
    document.body,
  )
}

export default function HistoryCheckPage() {
  const { status } = useSession()
  const [value, setValue] = useState("")
  const [report, setReport] = useState<HistoryReport | null>(null)
  const [active, setActive] = useState<HistorySection>("traffic")
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState<FormIssue | null>(null)
  const [signInHref, setSignInHref] = useState("")
  const [canPrint, setCanPrint] = useState(false)
  const requestRunning = useRef(false)
  const detailRef = useRef<HTMLElement>(null)
  const sourceListRef = useRef<HTMLElement>(null)
  const overviewRef = useRef<HTMLElement>(null)
  const identifierRef = useRef<HTMLInputElement>(null)
  useEffect(() => setCanPrint(typeof window.print === "function"), [])

  function selectSection(id: HistorySection, reveal: boolean) {
    setActive(id)
    if (reveal) requestAnimationFrame(() => {
      detailRef.current?.focus({ preventScroll: true })
      detailRef.current?.scrollIntoView({ block: "nearest" })
    })
  }

  function openHighlight(highlight: HistoryHighlight) {
    const evidence = highlight.status === "found" && (highlight.title === "Пробег" || highlight.title === "Фотографии")
      ? document.getElementById("history-evidence-section") : null
    if (!evidence) return selectSection(highlight.section, true)
    evidence.focus({ preventScroll: true })
    evidence.scrollIntoView({ block: "start" })
  }

  function submitVehicle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void checkVehicle(value)
  }

  async function checkVehicle(input: string) {
    if (requestRunning.current) return
    setIssue(null)
    const identifier = parseHistoryIdentifier(input)
    if (!identifier) {
      setIssue({ kind: "input", message: "Введите VIN из 17 символов или российский госномер легкового автомобиля." })
      return
    }
    if (status !== "authenticated") {
      const fromMiniApp = new URLSearchParams(window.location.search).get("from") === "telegram"
      const callback = "/services/history-check" + (fromMiniApp ? "?from=telegram" : "")
      setSignInHref("/auth/signin?callbackUrl=" + encodeURIComponent(callback))
      return
    }
    setSignInHref("")
    setReport(null)
    requestRunning.current = true
    setPending(true)
    try {
      const next = await fetchJson<HistoryReport>("/api/vehicle-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.value }),
      })
      setReport(next)
      if (identifier.type === "plate" && !next.vin) {
        const firstMatch = (["identity", "traffic", "finance", "insurance", "listings", "specs"] as const)
          .find((section) => sectionStatus(reportSectionChecks(next, section)) === "found")
        setActive(firstMatch ?? "identity")
        setIssue({ kind: "plate", message: next.plateConflict
          ? "В записях по этому госномеру встречаются разные VIN. Введите VIN из документов, чтобы проверить нужный автомобиль."
          : next.archiveVinDetails
          ? "В открытых источниках найден VIN. Результаты дополнительных проверок есть в разделах отчёта."
          : "Подключённые источники не подтвердили полный VIN для этого госномера." })
      } else {
        setActive(sectionStatus(next.sections.traffic) === "not_checked" ? "specs" : "traffic")
        if (next.plateConflict) setIssue({ kind: "plate", message: "В архивных записях по госномеру есть другой VIN. Основной отчёт собран по VIN, который вернул источник идентификации." })
      }
    } catch (caught) {
      const useVin = caught instanceof ApiClientError && caught.payload && typeof caught.payload === "object"
        && "code" in caught.payload && caught.payload.code === "PLATE_LOOKUP_UNAVAILABLE"
      setIssue({
        kind: useVin ? "plate" : "request",
        message: getApiClientErrorMessage(caught, "Не удалось получить отчёт. Повторите проверку позже."),
      })
    } finally {
      requestRunning.current = false
      setPending(false)
    }
  }

  const activeSection = historySections[active]
  const sectionChecks = report ? historySectionIds.map((section) => {
    const checks = reportSectionChecks(report, section)
    return { section, checks, label: historySectionLabel(checks), status: sectionStatus(checks) }
  }) : []
  const activeChecks = sectionChecks.find(({ section }) => section === active)?.checks ?? []
  const orderedChecks = activeChecks.sort((first, second) => Number(second.status === "found") - Number(first.status === "found"))
  const isDemo = Boolean(report?.demo)
  const archivalChecks = report ? [...(report.plateChecks ?? []), ...report.sections.traffic] : []
  const archiveVins = Array.from(new Set(archivalChecks.flatMap(({ archivedVin }) => archivedVin ? [archivedVin] : [])))
    .filter((vin) => vin !== report?.vin && vin !== report?.archiveVinDetails?.vin)

  return (
    <section className={styles.page} aria-labelledby="vehicle-history-title">
      <div className={styles.heading}>
        <div>
          <h1 id="vehicle-history-title">Проверка авто</h1>
          <p>Введите VIN или госномер. Посмотрите, какие сведения нашлись об автомобиле и откуда они получены.</p>
        </div>
        {report && <button className={styles.guide} type="button" onClick={() => {
          sourceListRef.current?.focus({ preventScroll: true })
          sourceListRef.current?.scrollIntoView({ block: "nearest" })
        }}>
          Источники <IconArrowDown size={16} aria-hidden />
        </button>}
      </div>

      <form className={styles.form} onSubmit={submitVehicle} noValidate>
        <div className={styles.field}>
          <label htmlFor="history-identifier">VIN или госномер</label>
          <input id="history-identifier" ref={identifierRef} type="text" value={value} onChange={(event) => {
            setValue(event.target.value)
            setIssue(null)
          }} placeholder="17 символов VIN или А123ВС77" autoComplete="off" spellCheck={false} maxLength={32}
          autoCapitalize="characters" enterKeyHint="search" aria-describedby={issue ? "history-error" : undefined}
          aria-invalid={issue?.kind === "input"} disabled={pending} />
        </div>
        <button className={styles.primary} type="submit" disabled={pending || status === "loading"}>
          <IconSearch size={19} aria-hidden />{pending ? "Проверяем…" : "Проверить"}
        </button>
        <button className={styles.secondary} type="button" disabled={pending} onClick={() => {
          setReport(historyDemo)
          setActive("traffic")
          setIssue(null)
          requestAnimationFrame(() => {
            overviewRef.current?.focus({ preventScroll: true })
            overviewRef.current?.scrollIntoView({ block: "nearest" })
          })
        }}>
          <IconFileDescription size={19} aria-hidden />Пример отчёта
        </button>
      </form>
      {issue && (issue.kind === "plate" ? (
        <div className={styles.plateNotice}>
          <p id="history-error" role="status">{issue.message} VIN указан в СТС и ПТС.</p>
          <button className={styles.secondary} type="button" onClick={() => {
              setValue("")
              setIssue(null)
              setReport(null)
              identifierRef.current?.focus()
          }}>Ввести VIN</button>
        </div>
      ) : <p className={styles.error} id="history-error" role="alert">{issue.message}</p>)}
      {signInHref && <p className={styles.hint} role="status"><Link href={signInHref}>Войдите в LeWheel</Link>, чтобы проверить автомобиль.</p>}
      {pending && <p className={styles.hint} role="status">Запрашиваем сведения. Это может занять до минуты.</p>}

      {report && <>
      <section className={styles.reportOverview} aria-labelledby="history-report-title" ref={overviewRef} tabIndex={-1}>
        <div className={styles.reportHeader}>
          <div>
            <h2 id="history-report-title">{isDemo ? "Пример отчёта" : reportName(report) ?? "Результат проверки"}</h2>
            <p role="status">{reportTime(report)}</p>
          </div>
          <button type="button" className={styles.pdf} disabled={!canPrint || pending} onClick={() => window.print()}>
            <IconFileDescription size={18} aria-hidden /> Сохранить PDF
          </button>
        </div>
        <dl className={styles.reportPath}>
          <div><dt>{report.query.type === "plate" ? "Госномер" : "Запрошенный VIN"}</dt><dd>{report.query.value}</dd></div>
          {report.query.type === "plate" && <div>
            <dt>{report.archiveVinDetails ? "VIN из публикации" : "VIN автомобиля"}</dt>
            <dd>{report.vin ?? report.archiveVinDetails?.vin ?? "Не подтверждён"}</dd>
          </div>}
          {report.archivePlateDetails && <div>
            <dt>Архивные госномера</dt><dd>{archivePlatesLabel(report.archivePlateDetails)}</dd>
          </div>}
          <div>
            <dt>Дополнительные проверки</dt>
            <dd>{report.archiveVinDetails && report.archivePlateDetails ? "По госномеру, VIN и архивным номерам"
              : report.archiveVinDetails ? "По госномеру и VIN из публикации" : report.archivePlateDetails ? "Включая архивный госномер"
              : report.vin ? "По VIN" : "По госномеру"}</dd>
          </div>
        </dl>
        <ReportHighlights highlights={historyHighlights(report)} titleId="history-highlights" onOpen={openHighlight} />
      </section>
      <VehicleEvidence report={report} />
      <RegistrationTimeline report={report} />
      <div className={styles.workspace}>
        <aside className={styles.sourceList} ref={sourceListRef} tabIndex={-1}>
          <h2>Откуда сведения</h2>
          <p>Откройте раздел, чтобы увидеть источник и результат проверки.</p>
          <ul>
            {sectionChecks.map(({ section: id, label }) => {
              const Icon = sectionIcons[id]
              return (
                <li key={id}>
                  <button type="button" className={styles.sourceButton} aria-pressed={active === id} aria-controls="history-source-details" onClick={() => selectSection(id, true)}>
                    <Icon size={21} stroke={1.65} aria-hidden />
                    <span><b>{historySections[id].title}</b><small>{label}</small></span>
                    <IconArrowRight size={16} aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </aside>
        <div className={styles.graphColumn}>
          <div className={styles.graph} aria-label="Связи автомобиля с источниками">
            <svg className={styles.edges} viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">
              <path d="M50 50 C100 50 90 150 150 150 M250 50 C200 50 210 150 150 150 M50 150 H250 M50 250 C100 250 90 150 150 150 M250 250 C200 250 210 150 150 150" />
            </svg>
            <div className={styles.vehicle}>
              <IconCar size={29} stroke={1.5} aria-hidden />
              <b>{report.query.value}</b>
              <span>{report.query.type === "plate" ? "Госномер" : "VIN"}</span>
            </div>
            {sectionChecks.map(({ section: id, label, status: result }) => {
              const Icon = sectionIcons[id]
              const section = historySections[id]
              return (
                <button type="button" className={styles.node} key={id} data-node={id} data-status={result}
                  aria-pressed={active === id} aria-controls="history-source-details"
                  onClick={() => selectSection(id, true)}>
                  <Icon size={23} stroke={1.65} aria-hidden />
                  <span><b>{section.title}</b><small>{label}</small></span>
                </button>
              )
            })}
          </div>
        </div>

        <section className={styles.detail} ref={detailRef} id="history-source-details" tabIndex={-1} aria-labelledby="history-details-title">
          <div className={styles.detailHeader}>
            <h2 id="history-details-title">{activeSection.title}</h2>
          </div>
          {active === "listings" ? <PublicationResults key={report.checkedAt ?? "demo"} checks={orderedChecks} />
            : <div className={styles.checks}>{orderedChecks.map((check, index) => (
            <CheckDetails check={check} key={`${check.title}-${index}`} />
          ))}</div>}
        </section>
      </div>
      {archiveVins.length > 0 && !report.vin && <section className={styles.plateResults}>
        <h2>VIN в публикациях</h2>
        <p className={styles.hint}>Сверьте найденный VIN с документами автомобиля перед проверкой.</p>
        <div className={styles.plateActions}>{archiveVins.map((vin) => (
          <button className={styles.secondary} key={vin} type="button" disabled={pending || status === "loading"} onClick={() => {
            setValue(vin)
            void checkVehicle(vin)
          }}>Проверить VIN {vin}</button>
        ))}</div>
      </section>}
      {[report.archiveVinDetails, report.archivePlateDetails].flatMap((detail) => {
        if (!detail) return []
        const isVin = "vin" in detail
        const value = isVin ? detail.vin : archivePlatesLabel(detail)
        const details = detail.checks.filter((check) => !check.archiveSection || check.status !== "found")
        return [
          <details className={styles.sourceDisclosure} key={value}>
            <summary>Проверки по {isVin ? "VIN из публикации" : "архивным номерам"} · {value}</summary>
            <p className={styles.hint}>Связь с автомобилем на текущую дату требует сверки с документами.</p>
            {details.length > 0 && <ul>{details.map((check, index) => <li key={`${check.title}-${index}`}>
              <span>{check.title} · {check.source}{!isVin && check.archiveIdentifier && ` · ${check.archiveIdentifier.value}`}</span>
              <span>{historyStatusLabels[check.status]}</span>
            </li>)}</ul>}
          </details>,
        ]
      })}
      <p className={styles.note}><IconInfoCircle size={18} aria-hidden />
        {isDemo ? "Выберите раздел на графе, чтобы посмотреть, как устроен отчёт." : "Отчёт отражает ответы доступных источников на момент запроса. Перед покупкой сверьте VIN и документы автомобиля."}
      </p>
      {canPrint && <ReportPrint report={report} />}
      </>}
    </section>
  )
}
