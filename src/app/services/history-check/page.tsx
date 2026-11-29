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
  historyDemo, historySectionIds, historySections, historyStatusLabels, parseHistoryIdentifier, sectionStatus,
  type HistoryCheck, type HistoryReport, type HistorySection,
} from "@/lib/vehicle-history"
import styles from "./page.module.css"

const sectionIcons = {
  identity: IconFingerprint, traffic: IconShieldSearch, insurance: IconShieldCheck,
  listings: IconListDetails, finance: IconGavel, specs: IconClipboardList,
}
const printOrder = ["identity", "specs", "traffic", "finance", "insurance", "listings"] as const
type FormIssue = { kind: "input" | "plate" | "request"; message: string }
const sourceLinks: Partial<Record<HistorySection, { href: string; label: string }>> = {
  traffic: { href: "https://www.gosuslugi.ru/600308/1/form", label: "Проверить ДТП на Госуслугах" },
  insurance: { href: "https://nsis.ru/products/osago/", label: "Проверить факт страхования в НСИС" },
  finance: { href: "https://www.reestr-zalogov.ru/search/index", label: "Открыть реестр залогов ФНП" },
  specs: { href: "https://easy.gost.ru/", label: "Реестр отзывных кампаний Росстандарта" },
}

function reportTime(report: HistoryReport) {
  if (!report.checkedAt) return "Демонстрационный отчёт"
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Moscow",
  }).format(new Date(report.checkedAt)) + " МСК"
}

function CheckDetails({ check }: { check: HistoryCheck }) {
  return (
    <div className={styles.check}>
      <span className={styles.status} data-status={check.status}>{historyStatusLabels[check.status]}</span>
      <h3>{check.title}</h3>
      <p>{check.summary}</p>
      {check.fields?.length ? (
        <dl className={styles.facts}>{check.fields.map(({ label, value }, index) => (
          <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>
        ))}</dl>
      ) : null}
      {check.evidence?.photo && <figure className={styles.evidencePhoto}>
        <Image src={check.evidence.photo.src} alt={check.evidence.photo.caption} width={480} height={300} unoptimized
          loading="eager" referrerPolicy="no-referrer" />
        <figcaption>{check.evidence.photo.caption}</figcaption>
      </figure>}
      {check.evidence && (check.evidence.href.startsWith("/") ?
        <Link className={styles.evidenceLink} href={check.evidence.href} prefetch={false}>{check.evidence.label}</Link> :
        <a className={styles.evidenceLink} href={check.evidence.href} target="_blank" rel="noreferrer">{check.evidence.label}</a>)}
      <p className={styles.sourceName}>{check.source}</p>
    </div>
  )
}

function ReportPrint({ report }: { report: HistoryReport }) {
  return createPortal(
    <article className={styles.printReport} aria-hidden="true">
      <header className={styles.printHeader}>
        <strong>LeWheel</strong>
        <h1>Отчёт о проверке авто</h1>
        <p>{report.query.type === "plate" ? "Госномер" : "VIN"} <b>{report.query.value}</b></p>
        {report.query.type === "plate" && report.vin && <p>VIN по данным источника <b>{report.vin}</b></p>}
        <p>{reportTime(report)}</p>
      </header>
      {report.demo && <p className={styles.printNote}>Демонстрация с вымышленными данными.</p>}
      {report.plateChecks?.length ? <section className={styles.printSection}>
        <h2>Публикации по госномеру</h2>
        {report.plateChecks.map((check) => <CheckDetails check={check} key={check.title} />)}
      </section> : null}
      {report.archiveVinDetails && <section className={styles.printSection}>
        <h2>Сведения по VIN из публикации</h2>
        <p>{report.archiveVinDetails.vin}. Текущая связь с госномером требует сверки с документами.</p>
        {report.archiveVinDetails.checks.map((check) => <CheckDetails check={check} key={check.title} />)}
      </section>}
      {printOrder.map((id) => (
        <section key={id} className={styles.printSection}>
          <h2>{historySections[id].title}</h2>
          {report.sections[id].map((check) => <CheckDetails check={check} key={check.title} />)}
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
  const graphRef = useRef<HTMLDivElement>(null)
  const identifierRef = useRef<HTMLInputElement>(null)
  useEffect(() => setCanPrint(typeof window.print === "function"), [])

  function selectSection(id: HistorySection, reveal: boolean) {
    setActive(id)
    if (reveal) requestAnimationFrame(() => {
      detailRef.current?.focus({ preventScroll: true })
      detailRef.current?.scrollIntoView({ block: "nearest" })
    })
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
        setActive("identity")
        setIssue({ kind: "plate", message: "Текущий VIN по госномеру не подтверждён." })
      } else {
        setActive(sectionStatus(next.sections.traffic) === "not_checked" ? "specs" : "traffic")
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

  const linkedSource = sourceLinks[active]
  const activeSection = historySections[active]
  const isDemo = Boolean(report?.demo)
  const archiveVins = Array.from(new Set(report?.plateChecks?.flatMap(({ archivedVin }) => archivedVin ? [archivedVin] : [])))
    .filter((vin) => vin !== report?.vin)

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
            graphRef.current?.focus({ preventScroll: true })
            graphRef.current?.scrollIntoView({ block: "nearest" })
          })
        }}>
          <IconFileDescription size={19} aria-hidden />Пример отчёта
        </button>
      </form>
      {issue && (issue.kind === "plate" ? (
        <div className={styles.plateNotice}>
          <p id="history-error" role="status">{issue.message} VIN указан в СТС и ПТС.</p>
          <div className={styles.plateActions}>
            {report?.query.type === "plate" && <a className={styles.secondary} target="_blank" rel="noreferrer"
              href={`https://vin.drom.ru/report/${encodeURIComponent(report.query.value)}/`}>Открыть превью на Дроме</a>}
            <button className={styles.secondary} type="button" onClick={() => {
              setValue("")
              setIssue(null)
              setReport(null)
              identifierRef.current?.focus()
            }}>Ввести VIN</button>
          </div>
        </div>
      ) : <p className={styles.error} id="history-error" role="alert">{issue.message}</p>)}
      {signInHref && <p className={styles.hint} role="status"><Link href={signInHref}>Войдите в LeWheel</Link>, чтобы проверить автомобиль.</p>}
      {pending && <p className={styles.hint} role="status">Запрашиваем сведения. Это может занять до минуты.</p>}

      {report && <>
      {report.plateChecks?.length ? <section className={styles.plateResults} aria-labelledby="history-plate-results">
        <h2 id="history-plate-results">Публикации по госномеру</h2>
        <div className={styles.checks}>{report.plateChecks.map((check) => <CheckDetails check={check} key={check.title} />)}</div>
        {archiveVins.length > 0 && <>
          <p className={styles.hint}>Сверьте VIN из публикации с документами. Для каждого VIN можно открыть отдельный отчёт.</p>
          <div className={styles.plateActions}>{archiveVins.map((vin) => (
            <button className={styles.secondary} key={vin} type="button" disabled={pending || status === "loading"} onClick={() => {
              setValue(vin)
              void checkVehicle(vin)
            }}>Проверить VIN {vin}</button>
          ))}</div>
        </>}
      </section> : null}
      {report.archiveVinDetails && <section className={styles.plateResults} aria-labelledby="history-archive-vin-details">
        <h2 id="history-archive-vin-details">Сведения по VIN из публикации</h2>
        <p className={styles.hint}><b>{report.archiveVinDetails.vin}</b> · Связь с текущим госномером требует сверки с документами.</p>
        <div className={styles.checks}>{report.archiveVinDetails.checks.map((check) => <CheckDetails check={check} key={check.title} />)}</div>
      </section>}
      <div className={styles.workspace}>
        <div className={styles.graphColumn} ref={graphRef} tabIndex={-1}>
          <div className={styles.graphHeader}>
            <div>
              <h2>{isDemo ? "Пример отчёта" : report.vin ? "Отчёт о проверке" : "Результаты проверки по госномеру"}</h2>
              <p role="status">{isDemo ? "Пример с вымышленными данными" : reportTime(report)}</p>
              {!isDemo && report.query.type === "plate" && report.vin && <p>VIN по данным источника <b>{report.vin}</b></p>}
            </div>
            <button type="button" className={styles.pdf} disabled={!canPrint || pending} onClick={() => window.print()}>
              <IconFileDescription size={18} aria-hidden /> Сохранить PDF
            </button>
          </div>
          <div className={styles.graph} aria-label="Связи автомобиля с источниками">
            <svg className={styles.edges} viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">
              <path d="M50 50 C100 50 90 150 150 150 M250 50 C200 50 210 150 150 150 M50 150 H250 M50 250 C100 250 90 150 150 150 M250 250 C200 250 210 150 150 150" />
            </svg>
            <div className={styles.vehicle}>
              <IconCar size={29} stroke={1.5} aria-hidden />
              <b>{report.query.value}</b>
              <span>{report.query.type === "plate" ? "Госномер" : "VIN"}</span>
            </div>
            {historySectionIds.map((id) => {
              const Icon = sectionIcons[id]
              const section = historySections[id]
              const result = sectionStatus(report.sections[id])
              return (
                <button type="button" className={styles.node} key={id} data-node={id} data-status={result}
                  aria-pressed={active === id} aria-controls="history-source-details"
                  onClick={() => selectSection(id, true)}>
                  <Icon size={23} stroke={1.65} aria-hidden />
                  <span><b>{section.title}</b><small>{!isDemo && !report.vin && id !== "identity" && id !== "insurance" && result === "not_checked" ? "Требуется VIN" : historyStatusLabels[result]}</small></span>
                </button>
              )
            })}
          </div>
        </div>

        <aside className={styles.sourceList} ref={sourceListRef} tabIndex={-1}>
          <h2>Откуда сведения</h2>
          <p>Откройте раздел, чтобы увидеть источник и результат проверки.</p>
          <ul>
            {historySectionIds.map((id) => {
              const Icon = sectionIcons[id]
              return (
                <li key={id}>
                  <button type="button" className={styles.sourceButton} aria-pressed={active === id} aria-controls="history-source-details" onClick={() => selectSection(id, true)}>
                    <Icon size={21} stroke={1.65} aria-hidden />
                    <span><b>{historySections[id].title}</b><small>{historySections[id].hint}</small></span>
                    <IconArrowRight size={16} aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </aside>
        <section className={styles.detail} ref={detailRef} id="history-source-details" tabIndex={-1} aria-labelledby="history-details-title">
          <div className={styles.detailHeader}>
            <h2 id="history-details-title">{activeSection.title}</h2>
            {linkedSource && !isDemo && <a href={linkedSource.href} target="_blank" rel="noreferrer">{linkedSource.label} <IconArrowRight size={16} aria-hidden /></a>}
          </div>
          <div className={styles.checks}>{report.sections[active].map((check) => <CheckDetails check={check} key={check.title} />)}</div>
        </section>
      </div>
      <p className={styles.note}><IconInfoCircle size={18} aria-hidden />
        {isDemo ? "Выберите раздел на графе, чтобы посмотреть, как устроен отчёт." : "Отчёт отражает ответы доступных источников на момент запроса. Перед покупкой сверьте VIN и документы автомобиля."}
      </p>
      {canPrint && <ReportPrint report={report} />}
      </>}
    </section>
  )
}
