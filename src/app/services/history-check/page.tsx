"use client"

import Link from "next/link"
import { useSession } from "next-auth/react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { createPortal } from "react-dom"
import {
  IconArrowDown, IconArrowRight, IconCar, IconClipboardList, IconFileDescription, IconFingerprint,
  IconGavel, IconGitFork, IconInfoCircle, IconListDetails, IconSearch, IconShieldCheck, IconShieldSearch,
} from "@tabler/icons-react"
import { fetchJson, getApiClientErrorMessage } from "@/lib/api-client"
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
const sourceLinks: Partial<Record<HistorySection, { href: string; label: string }>> = {
  traffic: { href: "https://www.gosuslugi.ru/600308/1/form", label: "Проверить ДТП на Госуслугах" },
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
        <dl className={styles.facts}>{check.fields.map(({ label, value }) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}</dl>
      ) : null}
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
  const [report, setReport] = useState(historyDemo)
  const [active, setActive] = useState<HistorySection>("traffic")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [signInHref, setSignInHref] = useState("")
  const [canPrint, setCanPrint] = useState(false)
  const requestRunning = useRef(false)
  const detailRef = useRef<HTMLElement>(null)
  const sourceListRef = useRef<HTMLElement>(null)
  const graphRef = useRef<HTMLDivElement>(null)
  useEffect(() => setCanPrint(typeof window.print === "function"), [])

  function selectSection(id: HistorySection, reveal: boolean) {
    setActive(id)
    if (reveal) requestAnimationFrame(() => {
      detailRef.current?.focus({ preventScroll: true })
      detailRef.current?.scrollIntoView({ block: "nearest" })
    })
  }

  async function checkVehicle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (requestRunning.current) return
    setError("")
    const identifier = parseHistoryIdentifier(value)
    if (!identifier) {
      setError("Введите VIN из 17 символов или российский госномер легкового автомобиля.")
      return
    }
    if (status !== "authenticated") {
      const fromMiniApp = new URLSearchParams(window.location.search).get("from") === "telegram"
      const callback = "/services/history-check" + (fromMiniApp ? "?from=telegram" : "")
      setSignInHref("/auth/signin?callbackUrl=" + encodeURIComponent(callback))
      return
    }
    setSignInHref("")
    requestRunning.current = true
    setPending(true)
    try {
      const next = await fetchJson<HistoryReport>("/api/vehicle-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.value }),
      })
      setReport(next)
      setActive(identifier.type === "plate" && !next.vin ? "identity" : sectionStatus(next.sections.traffic) === "not_checked" ? "specs" : "traffic")
    } catch (caught) {
      setError(getApiClientErrorMessage(caught, "Не удалось получить отчёт. Повторите проверку позже."))
    } finally {
      requestRunning.current = false
      setPending(false)
    }
  }

  const linkedSource = sourceLinks[active]
  const activeSection = historySections[active]
  const isDemo = Boolean(report.demo)

  return (
    <section className={styles.page} aria-labelledby="vehicle-history-title">
      <div className={styles.heading}>
        <div>
          <h1 id="vehicle-history-title">Проверка авто</h1>
          <p>Введите VIN или госномер. Посмотрите, какие сведения нашлись об автомобиле и откуда они получены.</p>
        </div>
        <button className={styles.guide} type="button" onClick={() => {
          sourceListRef.current?.focus({ preventScroll: true })
          sourceListRef.current?.scrollIntoView({ block: "nearest" })
        }}>
          Источники <IconArrowDown size={16} aria-hidden />
        </button>
      </div>

      <form className={styles.form} onSubmit={checkVehicle} noValidate>
        <div className={styles.field}>
          <label htmlFor="history-identifier">VIN или госномер</label>
          <input id="history-identifier" type="text" value={value} onChange={(event) => {
            setValue(event.target.value)
            setError("")
          }} placeholder="17 символов VIN или А123ВС77" autoComplete="off" spellCheck={false} maxLength={32}
          autoCapitalize="characters" enterKeyHint="search" aria-describedby={error ? "history-error" : undefined}
          aria-invalid={Boolean(error)} disabled={pending} />
        </div>
        <button className={styles.primary} type="submit" disabled={pending || status === "loading"}>
          <IconSearch size={19} aria-hidden />{pending ? "Проверяем…" : "Проверить"}
        </button>
        <button className={styles.secondary} type="button" disabled={pending} onClick={() => {
          setReport(historyDemo)
          setActive("traffic")
          setError("")
          graphRef.current?.focus({ preventScroll: true })
          graphRef.current?.scrollIntoView({ block: "nearest" })
        }}>
          <IconGitFork size={19} aria-hidden />Пример графа
        </button>
      </form>
      {error && <p className={styles.error} id="history-error" role="alert">{error}</p>}
      {signInHref && <p className={styles.hint} role="status"><Link href={signInHref}>Войдите в LeWheel</Link>, чтобы проверить автомобиль.</p>}
      {pending && <p className={styles.hint} role="status">Запрашиваем сведения. Это может занять до минуты.</p>}

      <div className={styles.workspace} aria-busy={pending}>
        <div className={styles.graphColumn} ref={graphRef} tabIndex={-1}>
          <div className={styles.graphHeader}>
            <div>
              <h2>Граф данных</h2>
              <p role="status">{isDemo ? "Пример с вымышленными данными" : reportTime(report)}</p>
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
                  <span><b>{section.title}</b><small>{historyStatusLabels[result]}</small></span>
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
    </section>
  )
}
