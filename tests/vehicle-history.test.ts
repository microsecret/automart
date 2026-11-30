import assert from "node:assert/strict"
import test from "node:test"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { historyDemo, historyHighlights, historySectionLabel, parseHistoryIdentifier, reportSectionChecks, reportVehicleEvidence, sectionStatus } from "../src/lib/vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { collectVehicleHistory } from "../src/lib/vehicle-history-server.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { createRegistryProxyPool, parseRegistryProxies, readHistoryCurlJson, registryConnectionFailed, RegistryConnectionError } from "../src/lib/vehicle-history-proxy.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseTypeApprovals } from "../src/lib/vehicle-history-otts.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseRuTradePublicationDate, parseRuTradeSearch } from "../src/lib/vehicle-history-ru-trade.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseTorgiPublications } from "../src/lib/vehicle-history-torgi.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { createVehicleArchive } from "../src/lib/vehicle-history-archive.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseMetsSearch } from "../src/lib/vehicle-history-auction-search.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { matchPublicVehicle, plateSearchKeys } from "../src/lib/vehicle-history-public-identifiers.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { createTaxiRegistry } from "../src/lib/vehicle-history-taxi.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseMoscowCourtSearch, verifyCourtDocument } from "../src/lib/vehicle-history-courts.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseVtbLeasingSearch, vtbLeasingCardMatches } from "../src/lib/vehicle-history-vtb.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseFabrikantSearch, parseRtsSearch } from "../src/lib/vehicle-history-auction-catalogs.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseRshbListings } from "../src/lib/vehicle-history-rshb.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseVehiclePolicies, parseVehicleRegistration } from "../src/lib/vehicle-history-registration.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { createRegistrationArchive } from "../src/lib/vehicle-history-registration-archive.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { atcSearchUrl, parseAtcSearch } from "../src/lib/vehicle-history-atc.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseRadSearch } from "../src/lib/vehicle-history-rad.ts"

const vin = "1HGCM82633A004352"
const plate = "А123ВС77"
const noRecall = (value: string) => `<p>VIN код ${value} не найден среди отзывных кампаний</p>`

test("Ru-Trade24 finds exact pairs within a lot and detects incomplete results", () => {
  const lookup = { type: "plate", value: plate } as const
  const lookupVin = { type: "vin", value: vin } as const
  const page = (key: string, body: string, paging = "") =>
    `<h1>Результат поиска</h1><input name="searchbox" value="${key}"><div id="taball">${body}<div class="paging">${paging}</div></div>`
  const lot = (id: number, description: string) =>
    `<div data-target="#desc${id}">Лот № ${id}</div><div id="desc${id}" class="collapse apparent">${description}</div>`
  const trade = (lots: string) =>
    `<div class="row trade-card"><a href="/bidding/AnounsmentDetails/123">Извещение</a>${lots}</div>`
  const pair = trade(lot(11, `регистрационный знак ${plate}. VIN ${vin}`) + lot(12, "VIN WAUZZZ8T3DA062733"))
  const active = '<a class="paging__link paging__link--active">1</a>'
  const [match] = parseRuTradeSearch(page(plate, pair, active), lookup, plate)
  assert.equal(match.archivedVin, vin)
  assert.equal(match.moreMatches, undefined)
  assert.equal(match.evidence?.href, "https://ru-trade24.ru/bidding/AnounsmentDetails/123")
  assert.equal(parseRuTradeSearch(page(vin, pair, active), lookupVin, vin)[0].archivedPlate, plate)
  const splitPair = trade(lot(11, `госномер ${plate}`) + lot(12, `VIN ${vin}`))
  assert.equal(parseRuTradeSearch(page(plate, splitPair, active), lookup, plate)[0].archivedVin, undefined)
  assert.equal(parseRuTradeSearch(page(plate, pair, active + '<a class="paging__link">2</a>'), lookup, plate)[0].moreMatches, true)
  const placeholders = "<div>Здесь будут актуальные торги</div><div>Здесь будут старые торги</div>"
  assert.equal(parseRuTradeSearch(page(plate, placeholders), lookup, plate)[0].status, "empty")
  assert.equal(parseRuTradeSearch(page(plate, ""), lookup, plate)[0].status, "unavailable")
  assert.equal(parseRuTradeSearch(page(plate, "Попробуйте позже"), lookup, plate)[0].status, "unavailable")
  assert.equal(parseRuTradeSearch(page("Другой запрос", pair), lookup, plate)[0].status, "unavailable")
  assert.equal(parseRuTradePublicationDate('<label for="MsgPublishDateEfr">Размещено</label><div>25.11.2026</div>'), "2026-11-25")
  assert.equal(parseRuTradePublicationDate('<label for="MsgPublishDateEfr">Размещено</label><div>31.02.2026</div>'), undefined)
})

test("external history requests require an explicitly configured proxy", async () => {
  const keys = ["VEHICLE_HISTORY_REGISTRY_PROXIES", "VEHICLE_HISTORY_REGISTRY_PROXY"]
  const saved = keys.map((key) => process.env[key])
  keys.forEach((key) => { delete process.env[key] })
  try {
    await assert.rejects(readHistoryCurlJson(new URL("https://example.invalid"), 1_000, "registry"), {
      message: "Vehicle history proxy is not configured",
    })
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] !== undefined) process.env[key] = saved[index]
    })
  }
})

test("missing registry data links to the official check without creating a clean result", async () => {
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {})
  const official = [...report.sections.identity, ...report.sections.traffic]
    .filter((check) => check.source === "МВД · Госуслуги")
  assert.equal(official.length, 3)
  assert.ok(official.every((check) => check.status === "not_checked" &&
    check.evidence?.href === "https://www.gosuslugi.ru/600308/1/form"))
})

test("type approvals match factory masks without treating them as a vehicle identity", () => {
  const row = (cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`
  const table = (body: string) => `<table data-column-table="otts_columns">${row(["", "", "", "", "", "", "", "VIN-код"])}${body}</table>`
  const approval = (number: string, category: string, masks: string) =>
    row([`${number} LADA`, "LADA VESTA", "GF", category, "", "", masks, "", "", ""])
  const number = "ТС RU E-RU.МТ02.00245"
  const vestaVin = "XTAGFL110R0773739"
  const result = parseTypeApprovals(table(
    approval(number, "M1 / 5", "XTAGFL1?0????????") +
    approval(number, "M1 / 4", "XTAGFL??0????????, XWWGFL??0????????") +
    approval(`${number}.Р5`, "M1 / 5", "XTAGFL??0????????") +
    approval(`${number}.Р6`, "M1 / 5", "XTAGFL??1????????"),
  ), vestaVin)
  assert.equal(result.status, "found")
  assert.equal(result.archivedVin, undefined)
  assert.equal(result.vehicleName, undefined)
  assert.deepEqual(result.fields, [
    { label: "ОТТС", value: number },
    { label: "ОТТС · категория и экокласс M1 / 5", value: `${number}.Р5` },
  ])
  assert.equal(parseTypeApprovals(table(approval(number, "M1 / 5", "XTAGFL??1????????")), vestaVin).status, "empty")
  assert.equal(parseTypeApprovals(table(row(["По вашему запросу ничего не найдено. Измените параметры поиска."])), vestaVin).status, "empty")
  assert.equal(parseTypeApprovals(table(approval("Нераспознанная запись", "", "XTAGFL??0????????")), vestaVin).status, "unavailable")
  assert.equal(parseTypeApprovals("<h1>Service unavailable</h1>", vestaVin).status, "unavailable")
})

test("registration snapshots require exact VIN and expose dates and owner types only", async () => {
  const periods = [{ from: "2021-06-01", to: "2023-04-10", personType: "Юридическое лицо", name: "private name" }]
  const v = { model: "LADA Vesta", year: "2021", color: "Белый", pts: { num: "private PTS" } }
  const entry = { vin, href: "https://atctrade.ru/files/download/105276128/8_4.%20TS.pdf", observedOn: "2025-08-20", vehicle: v, periods }
  const archive = createRegistrationArchive([entry, { ...entry, vin: "1HGCM82633A004353", href: "https://example.invalid/test.pdf" }])
  assert.equal(archive("1HGCM82633A004353"), undefined)
  assert.equal(archive(vin)?.registrationPeriods?.[0].owner, "Юридическое лицо")
  assert.equal(archive(vin)?.observedOn, "2025-08-20")
  assert.doesNotMatch(JSON.stringify(archive(vin)), /private/)
  const nis = createRegistrationArchive([entry, { ...entry, observedOn: "2025-09-01", href: "https://nistp.ru/files/402183/1201098.pdf" }])
  assert.equal(nis(vin)?.source, "Выписка Госавтоинспекции, опубликованная на ЭТП «НИС»")
  assert.equal(nis(vin)?.observedOn, "2025-09-01")
  const center = createRegistrationArchive([{ ...entry, href: "https://bankrupt.centerr.ru/public/attachments/file/2723448/4.2%20TS.pdf" }])
  assert.equal(center(vin)?.source, "Выписка Госавтоинспекции, опубликованная на ЭТП «Центр реализации»")
  assert.throws(() => createRegistrationArchive([{ ...entry, href: "https://nistp.ru/files/402183/1201098.pdf?redirect=1" }]))
  const report = await collectVehicleHistory({ type: "vin", value: vin }, { publicRegistration: async (value) => archive(value) })
  assert.equal(report.sections.identity.find((check) => check.observedOn)?.vehicleName, "LADA Vesta · 2021")
  assert.equal(parseVehicleRegistration({ success: 1, testMode: true, record: { vin, ownershipPeriods: periods } }, vin).status, "unavailable")
})

test("insurance records require document VIN and keep insurer, dates and purpose", async () => {
  const policy = { vin, startDate: "2024-11-08", endDate: "2025-11-07", companyName: "АО «Пример»", purposeType: "PERSONAL", policyNumber: "hidden-policy" }
  const doc = { success: 1, query: { vin }, found: 2, policies: [policy, { ...policy, vin: "1HGCM82633A004353" }] }
  const checks = parseVehiclePolicies(doc, vin)
  assert.equal(checks.length, 1)
  assert.equal(checks[0].status, "found")
  assert.match(JSON.stringify(checks), /08.11.2024/)
  assert.doesNotMatch(JSON.stringify(checks), /hidden-policy/)
  assert.equal(parseVehiclePolicies({ ...doc, found: 0, policies: [] }, vin)[0].status, "empty")
  const methods: string[] = []
  const report = await collectVehicleHistory({ type: "vin", value: vin }, {
    registrationEnabled: true, policyHistoryEnabled: true,
    registry: async (method) => { methods.push(method); return method === "osago-history" ? doc : {} },
  })
  assert.ok(methods.includes("vin") && methods.includes("osago-history"))
  assert.equal(report.sections.insurance[0].status, "found")
  assert.equal(report.sections.insurance.find(({ title }) => title.includes("выплаты"))?.status, "not_checked")
})

test("only adjacent labelled identifiers in the full act feed the court lookup", () => {
  const query = { type: "plate", value: plate } as const
  const document = { href: "https://mos-gorsud.ru/mgs/cases/docs/content/107a3dde-fad1-4212-a12b-cab3030ef121", snippet: "" }
  const line = `В акте указан автомобиль (гос.рег.знак ${plate}, идентификационный номер (VIN) ${vin}). Имена в отчёт не попадают.`
  const check = verifyCourtDocument(document, [line], query)
  assert.equal(check?.archivedVin, vin)
  assert.doesNotMatch(JSON.stringify(check), /Имена/)
  assert.equal(verifyCourtDocument(document, [line], { type: "vin", value: vin })?.archivedPlate, plate)
  assert.equal(verifyCourtDocument(document, [line], query, false)?.archivedVin, undefined)
  assert.equal(verifyCourtDocument(document, [`Госномер ${plate}`, `VIN ${vin}`], query)?.archivedVin, undefined)
  assert.equal(verifyCourtDocument(document, [`Госномер ${plate}. Другой автомобиль VIN ${vin}`], query)?.archivedVin, undefined)
  assert.equal(verifyCourtDocument(document, [line, line.replace(vin, "1HGCM82633A004353")], query)?.moreMatches, true)
})

test("court linkage starts the public VIN checks including leasing without a registry account", async () => {
  const input = { type: "plate", value: plate } as const
  const steps: string[] = []
  const report = await collectVehicleHistory(input, {
    courts: async (query) => query.type === "plate"
      ? [{ title: "Акт", source: "Суды Москвы", status: "found", summary: "Точная пара", archivedVin: vin }] : [],
    publications: async (value) => { steps.push("publications:" + value); return [] },
    publicFinance: async (value) => { steps.push("leasing:" + value); return [{ title: "Витрина", source: "ВТБ Лизинг", summary: "", status: "found" }] },
  })
  assert.equal(report.vin, null)
  assert.equal(report.archiveVinDetails?.vin, vin)
  assert.deepEqual(steps, ["publications:" + vin, "leasing:" + vin])
  assert.equal(historyHighlights(report).find(({ title }) => title === "Лизинг")?.fromArchive, true)
})

test("VTB leasing requires a VIN inside the lot preview and its public card", () => {
  const head = "<title>Поиск по сайту</title>"
  const publication = `<div class='t-search-item'><a href='/market/car-123/'>Автомобиль</a><div class='t-search-item-preview'>VIN <b>${vin}</b></div></div>`
  assert.deepEqual(parseVtbLeasingSearch(head + publication, vin), { links: ["https://www.vtb-leasing.ru/market/car-123/"], empty: false })
  assert.deepEqual(parseVtbLeasingSearch(head + publication, "1HGCM82633A004353"), { links: [], empty: false })
  assert.deepEqual(parseVtbLeasingSearch(head + "Ничего не найдено", vin), { links: [], empty: true })
  assert.throws(() => parseVtbLeasingSearch("<title>Security check</title>Ничего не найдено", vin))
  assert.equal(vtbLeasingCardMatches(`<meta name="description" content="Проверенный VIN ${vin}">`, vin), true)
  assert.equal(vtbLeasingCardMatches(`<meta name="description" content="Проверенный VIN 1HGCM82633A004353. Текст ${vin}">`, vin), false)
})

test("a bank listing confirms only a dated VIN match and leaves borrower fields out", () => {
  const data = [{ code: "00023", description: "Автомобиль VIN " + vin, publishDate: "2026-06-04T12:00:00Z", price: 100_000,
    ownerInn: "sample-owner", address: "sample-address", isCourtBail: true }]
  const [check] = parseRshbListings({ success: true, page: { totalElements: 1 }, data }, vin)
  assert.equal(check.status, "found")
  assert.equal(check.fields?.find(({ label }) => label === "Опубликовано")?.value, "04.06.2026")
  assert.doesNotMatch(JSON.stringify(check), /sample-owner|sample-address|isCourtBail/)
  assert.equal(parseRshbListings({ success: true, page: { totalElements: 1 }, data }, "1HGCM82633A004353")[0].status, "not_checked")
  assert.equal(parseRshbListings({ success: true, page: { totalElements: 0 }, data: [] }, vin)[0].status, "empty")
  assert.equal(parseRshbListings({ success: true, page: { totalElements: 0 }, content: [] }, vin)[0].status, "unavailable")
})

test("buyer summary distinguishes missing, empty and positive values", () => {
  const byTitle = new Map(historyHighlights(historyDemo).map((fact) => [fact.title, fact]))
  assert.equal(byTitle.get("ДТП")?.value, "1 в архиве")
  assert.equal(byTitle.get("Залоги")?.status, "empty")
  assert.equal(byTitle.get("Ограничения и розыск")?.status, "not_checked")
  assert.equal(byTitle.get("Пробег")?.value.replace(/\s/g, ""), "82000км")
  const noVin = historyHighlights({ ...historyDemo, vin: null })
  assert.equal(noVin.find(({ title }) => title === "Пробег")?.status, "not_checked")
})

test("published inspection resolves the historical plate and keeps the dated mileage once", async () => {
  const plate = "А123ВС102"
  const vin = "XTA21043000001234"
  const row = { source: "nis_inspection", vin, plate, indexedOn: "2026-10-30", inspectedOn: "2023-07-20",
    url: "https://nistp.ru/files/com/PH/upload/19/22/102212219.pdf#page=29", vehicle: { mileage: 117_135 },
    damagedParts: ["hood", "rear-left-door", "rear-left-door", "not-a-body-part"] }
  const archive = createVehicleArchive([row])
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    platePublications: async (query) => archive(query),
    publications: async (value) => archive({ type: "vin", value }),
  })
  assert.equal(report.archiveVinDetails?.vin, vin)
  assert.equal(report.vin, null)
  assert.deepEqual(reportVehicleEvidence(report).mileage.map(({ reading }) => reading), [
    { km: 117_135, kind: "inspection", date: "2023-07-20" },
  ])
  assert.deepEqual(reportVehicleEvidence(report).mileage[0].check.damagedParts, ["hood", "rear-left-door"])
  assert.equal(historyHighlights(report).find(({ title }) => title === "ДТП")?.status, "not_checked")
  assert.throws(() => createVehicleArchive([{ ...row, url: row.url.replace("#page=29", "#page=121") }]))
  assert.throws(() => createVehicleArchive([{ ...row, inspectedOn: "2023-02-30" }]))
  assert.throws(() => createVehicleArchive([{ ...row, vin: undefined }]))
})

test("links to the Federal Notary Chamber and ignores provider demo records", async () => {
  const vin = "XTA21043000001234"
  const report = await collectVehicleHistory({ type: "vin", value: vin }, {
    registry: async () => ({ success: 1, testMode: true, query: { vin }, found: 1, active_count: 1, hasAccidents: true }),
  })
  assert.equal(report.sections.finance[0].status, "unavailable")
  assert.equal(report.sections.finance[0].evidence?.href, "https://www.reestr-zalogov.ru/state/index")
  assert.equal(report.sections.traffic[0].status, "unavailable")
})

test("shows pledge registration and end dates without exposing persons or contradictory detail", async () => {
  const vin = "XTA21043000001234"
  const notice = { number: "2023-011-584944-137", status: "terminated", register_date: "2023-07-29", start_date: "2023-07-28",
    end_date: "2025-09-30", pledgors: [{ name: "hidden name" }], pledgees: [{ name: "hidden address" }] }
  const get = async (active: number) => (await collectVehicleHistory({ type: "vin", value: vin }, {
    registry: async () => ({ success: 1, query: { vin }, found: 1, active_count: active, records: [notice] }),
  })).sections.finance[0]
  const confirmed = await get(0)
  assert.deepEqual(confirmed.fields?.at(-1), { label: "ФНП № 2023-011-584944-137",
    value: "Прекращён · уведомление от 29.07.2023 · начало по реестру 28.07.2023 · прекращён 30.09.2025" })
  assert.doesNotMatch(JSON.stringify(confirmed), /hidden/)
  assert.equal((await get(1)).fields?.length, 2)
})

test("puts an exact VIN in an insurance dispute with no inferred payment or personal data", async () => {
  const query = { type: "vin", value: "XTA21043000001234" } as const
  const doc = { href: "https://mos-gorsud.ru/rs/test/cases/docs/content/12345678-1234-1234-1234-123456789012", date: "20.09.2025", snippet: "" }
  const paragraphs = [`Транспортное средство, VIN ${query.value}.`,
    "Рассмотрев дело по иску Скрытого к страховщику о взыскании страхового возмещения.",
    "Истец просил взыскать 185 000 рублей."]
  assert.equal(verifyCourtDocument(doc, paragraphs, query, false)?.category, undefined)
  assert.equal(verifyCourtDocument(doc, paragraphs, { type: "vin", value: "XTA21043000001235" }), null)
  const found = verifyCourtDocument(doc, paragraphs, query)
  assert.equal(found?.category, "insurance_dispute")
  const report = await collectVehicleHistory(query, { courts: async () => found ? [found] : [] })
  assert.ok(report.sections.insurance.some((check) => check.category === "insurance_dispute"))
  assert.equal(historyHighlights(report).find(({ title }) => title === "Страховые случаи и выплаты")?.status, "not_checked")
  assert.equal(historyHighlights(report).find(({ title }) => title === "Полисы ОСАГО")?.status, "not_checked")
  assert.doesNotMatch(JSON.stringify(report), /185 000|Скрытого/)
})

test("preserves photographs and seller mileage by plate without merging records for a different VIN", async () => {
  const vin = "XTA21043000001234"
  const entry = {
    title: "Объявление", source: "Объявления LeWheel", summary: "Госномер из объявления", status: "found", searchedBy: "plate",
    mileage: { km: 123_456, kind: "listing" }, evidence: { href: "/listings/vehicle/1", label: "Карточка",
      photos: [{ src: "/uploads/one.jpg", caption: "Фото 1" }, { src: "/uploads/two.jpg", caption: "Фото 2" }] },
  } as const
  const check = { ...entry, evidence: { ...entry.evidence, photos: [...entry.evidence.photos] } }
  const report = await collectVehicleHistory({ type: "plate", value: "А123ВС102" }, {
    platePublications: async () => [check],
  })
  const evidence = reportVehicleEvidence(report)
  assert.equal(evidence.mileage[0]?.reading.km, 123_456)
  assert.equal(evidence.photos.length, 2)
  const anotherCar = { ...report, vin, plateChecks: [{ ...check, archivedVin: "XTA21043000001235" }] }
  assert.deepEqual(reportVehicleEvidence(anotherCar), { mileage: [], photos: [] })
})

test("graph distinguishes a partial check from a completed empty section", () => {
  const taxi = { title: "Такси", source: "Реестр такси", summary: "Нет совпадений", status: "empty", searchedBy: "plate" } as const
  const accident = { title: "Архив ДТП", source: "ГИБДД", summary: "Доступ недоступен", status: "not_checked" } as const
  const court = { title: "Упоминания в судебных актах", source: "Суды", summary: "Есть похожие акты", status: "not_checked", searchedBy: "plate" } as const
  assert.equal(historySectionLabel([taxi, accident, court]), "Проверено частично")
  assert.equal(historySectionLabel([taxi]), "В источниках записей нет")
  assert.equal(historySectionLabel([court]), "Совпадение не подтверждено")
  assert.equal(historySectionLabel([accident]), "Не проверено")
})

test("Fabrikant and RTS use public lots without joining identifiers across cards", () => {
  const query = { type: "plate", value: plate } as const
  const head = "<title>Поиск электронных торгов</title>"
  const href = "https://fabrikant.ru/v2/trades/procedure/view/public-lot-123456"
  const text = `Автомобиль, гос.рег.знак ${plate}, VIN ${vin}, личные данные скрыты`
  const result = parseFabrikantSearch(`${head}<a href="${href}">${text}</a>`, query)
  assert.equal(result[0].archivedVin, vin)
  assert.equal(result[0].evidence?.href, href)
  assert.doesNotMatch(JSON.stringify(result), /личные данные/)
  assert.equal(parseFabrikantSearch(head + "Ничего не найдено", query)[0].status, "empty")
  assert.equal(parseFabrikantSearch("<title>Проверка</title>Ничего не найдено", query)[0].status, "unavailable")
  const lot = { lotId: "123456", lotDescription: text }
  assert.equal(parseRtsSearch({ result: [lot], totalCount: 1 }, query)[0].archivedVin, vin)
  assert.equal(parseRtsSearch({ result: [lot], totalCount: 2 }, query)[0].moreMatches, true)
  const split = [{ lotId: "123", lotName: `Госномер ${plate}` }, { lotId: "124", lotName: `VIN ${vin}` }]
  assert.equal(parseRtsSearch({ result: split, totalCount: 2 }, query)[0].archivedVin, undefined)
})

test("RAD pairs explicit identifiers inside one public lot and tracks an incomplete response", () => {
  const query = { type: "plate", value: plate } as const
  const url = "https://auction-house.ru/catalog/dvizhimoe/transport/legkovye-avto/" + "a".repeat(245)
  const offer = { name: `Легковой автомобиль, государственный номер  ${plate}, VIN: ${vin}, имя скрыто`, url, price: 150_000, currency: "RUR" }
  const [check] = parseRadSearch({ hits: 1, offers: [offer] }, query)
  assert.equal(check.status, "found")
  assert.equal(check.archivedVin, vin)
  assert.equal(check.evidence?.href, url)
  assert.equal(check.fields?.length, 2)
  assert.doesNotMatch(JSON.stringify(check), /имя скрыто/)
  assert.equal(parseRadSearch({ hits: 1, offers: [offer] }, { type: "vin", value: vin })[0].archivedPlate, plate)
  assert.equal(parseRadSearch({ hits: 2, offers: [offer] }, query)[0].moreMatches, true)
  assert.equal(parseRadSearch({ hits: 1, offers: [{ ...offer, name: `Совпадение строк ${plate} VIN: ${vin}` }] }, query)[0].status, "not_checked")
  assert.equal(parseRadSearch({ hits: 1, offers: [{ ...offer, url: "https://other.invalid/" }] }, query)[0].evidence, undefined)
  assert.equal(parseRadSearch({ hits: 0, offers: [] }, query)[0].status, "empty")
  assert.equal(parseRadSearch({ hits: 0 }, query)[0].status, "unavailable")
})

test("ATC searches in Windows-1251 and pairs identifiers within one lot", () => {
  const query = { type: "plate", value: "Н673АА102" } as const
  assert.match(atcSearchUrl(query).search, /^\?subject=%CD673%C0%C0102&eventSubmit_doList=y$/)
  const head = '<title>Аукционный тендерный центр</title><input name="subject">'
  const html = `${head}<table><tr onclick="window.location='/trade/view/purchase/general.html?id=85215';">
    <td>1</td><td>Организатор скрыт</td><td>
    <div>Лот № 1. Государственный регистрационный знак: А124ВС77. Идентификационный номер (VIN): 1HGCM82633A004353.</div>
    <div>Лот № 2. Государственный номер: Н673 АА/102. Идентификационный номер (VIN): ${vin}.</div>
    </td><td>Завершены</td><td></td></tr></table>`
  const checks = parseAtcSearch(html, query)
  assert.equal(checks[0].archivedVin, vin)
  assert.equal(checks[0].evidence?.href, "https://atctrade.ru/trade/view/purchase/general.html?id=85215")
  assert.equal(parseAtcSearch(html, { type: "vin", value: vin })[0].archivedPlate, query.value)
  assert.doesNotMatch(JSON.stringify(checks), /скрыт|1HGCM82633A004353/)
  assert.equal(parseAtcSearch(`${head}<p>Нет торгов в данной категории</p>`, query)[0].status, "empty")
  assert.equal(parseAtcSearch(`${head}<p>Доступ ограничен</p>`, query)[0].status, "unavailable")
})

test("court hits require the complete identifier and expose only date and document link", () => {
  const query = { type: "plate", value: plate } as const
  const doc = "/mgs/cases/docs/content/107a3dde-fad1-4212-a12b-cab3030ef121"
  const document = { url: doc, date: { snippetText: "2020-02-03" }, snippet: { snippetText: "Указан <span>А</span>123<span>ВС</span>&nbsp;77. Имя и сумма скрыты." } }
  const { matches } = parseMoscowCourtSearch({ success: true, total: "1", message: [{ actDocuments: [document, document, {
    ...document, url: "https://other.invalid/act",
  }] }] }, query)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].evidence?.href, `https://mos-gorsud.ru${doc}`)
  assert.deepEqual(matches[0].fields, [{ label: "Дата акта", value: "03.02.2020" }])
  assert.ok(!JSON.stringify(matches).includes("скрыты"))
  assert.equal(matches[0].archivedVin, undefined)
  const fuzzy = parseMoscowCourtSearch({ success: true, total: "1", message: [{ actDocuments: [{
    ...document, snippet: { snippetText: "А123ВС770 и А123ВС отдельно, число 77" },
  }] }] }, query)
  assert.equal(fuzzy.total, 1)
  assert.deepEqual(fuzzy.matches, [])
  assert.throws(() => parseMoscowCourtSearch({ success: false, total: 0, message: [] }, query), /Invalid court search response/)
})

test("checks court documents by plate and by resolved VIN and deduplicates the stronger match", async () => {
  const input = { type: "plate", value: plate } as const
  const called: string[] = []
  const report = await collectVehicleHistory(input, {
    registry: async (method) => method === "gos2vin" ? { success: 1, licensePlate: plate, vin } : {},
    courts: async (query) => {
      called.push(query.type)
      return [{ title: "Акт", source: "Суды Москвы", status: "found", summary: query.type, evidence: { href: "https://example.invalid/act", label: "Акт" } }]
    },
  })
  assert.deepEqual(called, ["plate", "vin"])
  assert.deepEqual(report.sections.traffic.filter((check) => check.title === "Акт").map((check) => check.summary), ["vin"])
})

test("enriches a plate from a dated taxi record and never publishes unrelated fields", async () => {
  const findTaxi = createTaxiRegistry({ snapshotOn: "2026-11-01", records: [{
    number: "48_123", plate, vin, addedOn: "2026-10-24", privateName: "hidden",
  }] })
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    taxiRegistry: async (query) => findTaxi(query), russianRecalls: async (value) => noRecall(value),
  })
  assert.equal(report.vin, null)
  assert.equal(report.archiveVinDetails?.vin, vin)
  assert.ok(report.archiveVinDetails?.checks.some((check) => check.source === "Росстандарт"))
  assert.equal(report.sections.traffic.at(-1)?.status, "found")
  assert.match(report.sections.traffic.at(-1)?.summary ?? "", /на дату регионального снимка/)
  assert.ok(!JSON.stringify(report).includes("hidden"))
  assert.equal(findTaxi({ type: "vin", value: vin })[0].status, "found")
  assert.equal(findTaxi({ type: "plate", value: "А000АА00" })[0].status, "out_of_scope")
  assert.throws(() => createTaxiRegistry({ snapshotOn: "2026-11-31", records: [{}] }), /Invalid taxi registry/)
})

test("keeps taxi and publication clues separate when their VINs disagree", async () => {
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    russianRecalls: async () => assert.fail("Different VIN clues must not start VIN checks"),
    taxiRegistry: async () => [{ title: "Такси", summary: "Снимок", source: "Реестр", status: "found", archivedVin: vin }],
    platePublications: async () => [{ title: "Лот", summary: "Архив", source: "Архив", status: "found", archivedVin: "1HGCM82633A004353" }],
  })
  assert.equal(report.archiveVinDetails, undefined)
  assert.equal(report.sections.traffic.at(-1)?.archivedVin, vin)
  assert.equal(report.plateChecks?.[0].archivedVin, "1HGCM82633A004353")
})

test("checks an archival plate discovered by VIN without pivoting to a different car", async () => {
  const original = "1HGCM82633A004352"
  const unrelated = "1HGCM82633A004353"
  const listing = { title: "Лот", source: "Архив", status: "found", summary: "Архив" } as const
  const calls: string[] = []
  const report = await collectVehicleHistory({ type: "vin", value: original }, {
    publications: async (key) => {
      assert.equal(key, original)
      calls.push("VIN")
      return [{ ...listing, archivedPlate: plate }]
    },
    platePublications: async ({ value }) => {
      assert.equal(value, plate)
      calls.push("plate")
      return [{ ...listing, archivedVin: original }, { ...listing, archivedVin: unrelated }]
    },
    courts: async ({ type }) => [{ ...listing, title: `Суды по ${type}`, ...(type === "plate" ? { archivedVin: original } : {}) },
      ...(type === "plate" ? [{ ...listing, title: "Судебный акт только по номеру" }] : [])],
  })
  assert.deepEqual(calls, ["VIN", "plate"])
  assert.equal(report.vin, original)
  assert.equal(report.archiveVinDetails, undefined)
  assert.equal(report.archivePlateDetails?.plate, plate)
  assert.deepEqual(report.archivePlateDetails?.checks.map(({ title }) => title), ["Лот", "Суды по plate"])
  assert.ok(!JSON.stringify(report).includes(unrelated))
})

test("does not follow two conflicting archival plates", async () => {
  const match = { title: "Лот", source: "Архив", status: "found", summary: "Архив" } as const
  const report = await collectVehicleHistory({ type: "vin", value: vin }, {
    publications: async () => [{ ...match, archivedPlate: plate }, { ...match, archivedPlate: "К100УК102" }],
    platePublications: async () => assert.fail("Ambiguous plate must not start a new lookup"),
  })
  assert.equal(report.archivePlateDetails, undefined)
})

test("normalizes a VIN and a Russian plate and rejects malformed input", () => {
  assert.deepEqual(parseHistoryIdentifier(" 1hgcm82633a004352 "), { type: "vin", value: vin })
  assert.deepEqual(parseHistoryIdentifier("a123 bc 77"), { type: "plate", value: plate })
  assert.deepEqual(parseHistoryIdentifier("H647CP102"), { type: "plate", value: "Н647СР102" })
  assert.equal(parseHistoryIdentifier("../api"), null)
  assert.equal(parseHistoryIdentifier("1HGCM82633A00435I"), null)
  assert.equal(parseHistoryIdentifier("Z123BC77"), null)
})

test("a plate does not trigger technical or registry requests unless its VIN is matched", async () => {
  for (const result of [
    { success: 1, licensePlate: "А123ВС78", vin },
    { success: 1, licensePlate: plate, vin: "wrong" },
    { success: 0, status: "not_found" },
  ]) {
    const calls: string[] = []
    const report = await collectVehicleHistory({ type: "plate", value: plate }, {
      russianRecalls: async (value) => { calls.push("recall"); return noRecall(value) },
      registry: async (method) => { calls.push(method); return result },
    })
    assert.equal(report.vin, null)
    assert.equal(sectionStatus(report.sections.traffic), "not_checked")
    assert.deepEqual(calls, ["gos2vin"])
  }
})

test("matching a plate fans out four VIN checks without waiting for each result", async () => {
  const calls: string[] = []
  let complete!: () => void
  let resolvePlate!: () => void
  const barrier = new Promise<void>((resolve) => { complete = resolve })
  const identityBarrier = new Promise<void>((resolve) => { resolvePlate = resolve })
  const pending = collectVehicleHistory({ type: "plate", value: plate }, {
    platePublications: async ({ value }) => {
      assert.equal(value, plate)
      calls.push("platePublications")
      await barrier
      return [{ title: "Старое извещение", source: "ГИС «Торги»", status: "found", summary: "Поиск по госномеру", archivedVin: "WVWZZZ1JZ3W386752" }]
    },
    russianRecalls: async (value) => {
      assert.equal(value, vin)
      calls.push("recall")
      await barrier
      return noRecall(value)
    },
    registry: async (method, value) => {
      calls.push(method)
      if (method === "gos2vin") {
        assert.equal(value, plate)
        await identityBarrier
        return { success: 1, licensePlate: "A123BC77", vin, sts: "never shared" }
      }
      assert.equal(value, vin)
      await barrier
      if (method === "accidents") return { success: 1, query: { vin }, hasAccidents: true, found: 1, records: [{ date: "2020-12-24", type: "Столкновение" }] }
      if (method === "pledge") return { success: 1, query: { vin }, found: 0, active_count: 0 }
      throw new Error("registry timeout")
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  try {
    assert.deepEqual(calls, ["gos2vin", "platePublications"])
    resolvePlate()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(calls, ["gos2vin", "platePublications", "recall", "accidents", "score", "pledge"])
  } finally {
    resolvePlate()
    complete()
  }
  const report = await pending
  assert.equal(report.vin, vin)
  assert.equal(report.plateChecks?.[0].archivedVin, "WVWZZZ1JZ3W386752")
  assert.doesNotMatch(JSON.stringify(report.sections), /WVWZZZ1JZ3W386752/)
  assert.deepEqual(report.sections.traffic.map((check) => check.status), ["found", "unavailable"])
  assert.deepEqual(report.sections.finance.map((check) => check.status), ["empty", "not_checked"])
  assert.doesNotMatch(JSON.stringify(report), /never shared|registry timeout/)
})

test("never marks absent, mismatched or failed source responses as clean", async () => {
  const report = await collectVehicleHistory({ type: "vin", value: vin }, {
    russianRecalls: async () => "<p>VIN код WVWZZZ1JZ3W386752 не найден среди отзывных кампаний</p>",
    registry: async (method) => {
      if (method === "score") return { success: 1, found: 0, restrictions: [], searches: [] }
      if (method === "accidents") return { success: 1, query: { vin }, notInArchive: true, found: 0, hasAccidents: false }
      return { success: 1, query: { vin }, found: 0, active_count: 1 }
    },
  })
  assert.equal(sectionStatus(report.sections.specs), "unavailable")
  assert.equal(sectionStatus(report.sections.traffic), "unavailable")
  assert.equal(report.sections.finance[0].status, "unavailable")
  assert.equal(sectionStatus([]), "not_checked")
  assert.equal(historyDemo.demo, true)
})

test("publications and Russian campaigns use the resolved VIN", async () => {
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    registry: async (method) => method === "gos2vin" ? { success: 1, licensePlate: plate, vin } : { success: 0 },
    publications: async (value) => {
      assert.equal(value, vin)
      return [{
        title: "Публичная карточка", source: "LeWheel", status: "found", summary: "Точное совпадение по VIN",
        evidence: { href: "/listings/vehicle/test", label: "Объявление" },
      }]
    },
    russianRecalls: async (value) => {
      assert.equal(value, vin)
      return noRecall(value)
    },
  })
  assert.equal(report.sections.listings[0].evidence?.href, "/listings/vehicle/test")
  assert.deepEqual(report.sections.specs.map(({ source }) => source), ["Росстандарт"])
})

test("official auction results require an exact, unambiguous structured VIN", () => {
  const id = "24000001340000000121_1"
  const matching = { id, characteristics: [
    { code: "vin", characteristicValue: vin.toLowerCase() }, { code: "regNumber", characteristicValue: plate },
    { code: "carMarka", characteristicValue: "ЛАДА" }, { code: "carModel", characteristicValue: "Веста" },
    { code: "yearProduction", characteristicValue: 2018 }, { code: "mileage", characteristicValue: 50000 },
    { code: "ownerName", characteristicValue: "hidden" },
  ] }
  const loose = { id, lotDescription: `Автомобиль, VIN ${vin}`, characteristics: [{ code: "vin", characteristicValue: "JTDKBRFU503012345" }] }
  const conflicting = { ...matching, characteristics: [...matching.characteristics, ...loose.characteristics] }
  const query = { type: "vin", value: vin } as const
  const report = parseTorgiPublications({ content: [matching, loose, conflicting], totalElements: 3 }, query)
  assert.equal(report.length, 1)
  assert.equal(report[0].evidence?.href, `https://torgi.gov.ru/new/public/lots/lot/${id}`)
  assert.equal(report[0].archivedPlate, plate)
  assert.equal(report[0].vehicleName, "ЛАДА Веста · 2018")
  assert.doesNotMatch(JSON.stringify(report), /hidden/)
  assert.equal(parseTorgiPublications({ content: [loose], totalElements: 1 }, query)[0].status, "not_checked")
  assert.equal(parseTorgiPublications({ content: [], totalElements: 0 }, query)[0].status, "empty")
  assert.equal(parseTorgiPublications({ content: [matching], totalElements: 0 }, query)[0].status, "unavailable")
})

test("an exact archived plate match is reported without resolving the current VIN", async () => {
  const query = { type: "plate", value: plate } as const
  const base = { id: "24000001340000000121_1", characteristics: [
    { code: "regNumber", characteristicValue: "a123 bc 77" },
    { code: "vin", characteristicValue: vin },
  ] }
  const conflict = { ...base, characteristics: [...base.characteristics, { code: "regNumber", characteristicValue: "А123ВС78" }] }
  const queries: string[] = []
  const report = await collectVehicleHistory(query, {
    russianRecalls: async (identifier) => { queries.push(identifier); return noRecall(identifier) },
    registry: async (method, identifier) => {
      queries.push(method)
      if (method === "accidents") {
        assert.equal(identifier, vin)
        return { success: 1, query: { vin }, found: 1, hasAccidents: true }
      }
      return { success: 0, status: "not_found" }
    },
    publications: async (identifier) => {
      queries.push(identifier)
      return [{ title: "Архив по VIN", source: "Архив", status: "found", summary: "Совпадение по VIN" }]
    },
    platePublications: async (identifier) => parseTorgiPublications({ content: [base, conflict], totalElements: 2 }, identifier),
  })
  assert.equal(report.vin, null)
  assert.deepEqual(queries, ["gos2vin", vin, vin, "accidents", "score", "pledge"])
  assert.equal(report.archiveVinDetails?.vin, vin)
  const accident = reportSectionChecks(report, "traffic").find(({ status }) => status === "found")
  assert.equal(accident?.archiveIdentifier?.value, vin)
  assert.equal(historyHighlights(report).find(({ title }) => title === "ДТП")?.fromArchive, true)
  assert.equal(report.plateChecks?.length, 1)
  assert.equal(report.plateChecks?.[0].status, "found")
  assert.equal(report.plateChecks?.[0].archivedVin, vin)
  assert.equal(report.plateChecks?.[0].fields?.find(({ label }) => label === "VIN, указанный в извещении")?.value, vin)
  assert.equal(sectionStatus(report.sections.listings), "not_checked")
  assert.ok(report.sections.traffic.every(({ status }) => status === "not_checked"))
})

test("open checks continue by plate and by a VIN from a verified publication", async () => {
  const seen: string[] = []
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    platePublications: async () => [{ title: "Лот", source: "АТЦ", status: "found", summary: "Архив", archivedVin: vin }],
    russianRecalls: async (identifier) => { seen.push(`recall:${identifier}`); return noRecall(identifier) },
    taxiRegistry: async ({ type }) => { seen.push(`taxi:${type}`); return [] },
    courts: async ({ type }) => { seen.push(`court:${type}`); return [] },
    publications: async (identifier) => { seen.push(`listings:${identifier}`); return [] },
  })
  assert.equal(report.archiveVinDetails?.vin, vin)
  assert.deepEqual(seen.sort(), ["taxi:plate", "taxi:vin", "court:plate", "court:vin", `recall:${vin}`, `listings:${vin}`].sort())
})

test("conflicting or truncated archival candidates never start VIN checks", async () => {
  const check = { title: "Лот", status: "found", source: "Архив", summary: "Архив", archivedVin: vin } as const
  for (const matches of [[check, { ...check, archivedVin: "WVWZZZ1JZ3W386752" }], [{ ...check, moreMatches: true as const }]]) {
    const queried: string[] = []
    const report = await collectVehicleHistory({ type: "plate", value: plate }, {
      russianRecalls: async (value) => { queried.push(value); return noRecall(value) },
      platePublications: async () => matches,
    })
    assert.equal(report.archiveVinDetails, undefined)
    assert.equal(report.vin, null)
    assert.deepEqual(queried, [])
  }
})

test("walks initial plate, discovered VIN and another plate exactly once and shows the linked findings", async () => {
  const older = "В456ОР102"
  const order: string[] = []
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    platePublications: async (input) => {
      order.push(input.value)
      return input.value === plate
        ? [{ title: "Лот", source: "Торги", status: "found", summary: "Лот с VIN", archivedVin: vin }]
        : [{ title: "Прежнее объявление", source: "Архив", status: "found", summary: "Совпадение", archivedVin: vin },
          { title: "Только номер", source: "Архив", status: "found", summary: "Совпадение номера" }]
    },
    publications: async (value) => {
      order.push(value)
      return [
        { title: "Первая публикация", source: "Архив", status: "found", summary: "Совпадение", archivedPlate: plate },
        { title: "Другая публикация", source: "Архив", status: "found", summary: "Совпадение", archivedPlate: older },
      ]
    },
  })
  assert.deepEqual(order, [plate, vin, older])
  assert.equal(report.vin, null)
  assert.equal(report.archivePlateDetails?.plate, older)
  assert.equal(report.sections.identity.find(({ title }) => title === "VIN в записи по госномеру")?.source, "Торги")
  assert.equal(reportSectionChecks(report, "listings").find((check) => check.title === "Прежнее объявление")?.archiveIdentifier?.value, older)
  assert.ok(!reportSectionChecks(report, "listings").some((check) => check.title === "Только номер"))
})

test("does not combine mileage, photos or insurance when the same plate appears with different VINs", async () => {
  const oldVin = "WVWZZZ1JZ3W386752"
  const publication = { title: "Лот", status: "found", source: "Архив", summary: "Совпадение",
    mileage: { kind: "archive", km: 134_000 } } as const
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    platePublications: async () => [{ ...publication, archivedVin: oldVin }, { ...publication, archivedVin: vin }],
    courts: async () => [{ ...publication, category: "insurance_dispute", archivedVin: oldVin }],
  })
  assert.equal(report.plateConflict, true)
  assert.ok(report.plateChecks?.every(({ matchScope }) => matchScope === "plate"))
  assert.deepEqual(reportVehicleEvidence(report), { mileage: [], photos: [] })
  assert.ok(!report.sections.insurance.some(({ category }) => category === "insurance_dispute"))
  assert.equal(report.archiveVinDetails, undefined)
})

test("follows separately dated plates in parallel while a slow VIN check runs", async () => {
  const older = "В456ОР102"
  const newer = "Е321КХ02"
  const plateCalls: string[] = []
  let release: () => void = () => {}
  const recallPending = new Promise<void>((resolve) => { release = resolve })
  const pending = collectVehicleHistory({ type: "plate", value: plate }, {
    russianRecalls: async (value) => { await recallPending; return noRecall(value) },
    platePublications: async (input) => {
      plateCalls.push(input.value)
      return [{ title: "Лот", source: "Торги", status: "found", summary: "Публикация",
        archivedVin: input.value === older ? "WVWZZZ1JZ3W386752" : vin }]
    },
    publications: async () => [
      { title: "Старая карточка", source: "Архив", status: "found", summary: "Карточка", archivedPlate: older, observedOn: "2022-01-01" },
      { title: "Новая карточка", source: "Архив", status: "found", summary: "Карточка", archivedPlate: newer, observedOn: "2024-01-01" },
    ],
  })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.deepEqual(plateCalls, [plate, newer, older])
  } finally {
    release()
  }
  const report = await pending
  assert.equal(report.archivePlateDetails?.plate, newer)
  assert.deepEqual(report.archivePlateDetails?.additionalPlates, [older])
  assert.equal(report.archivePlateDetails?.checks.some(({ archivedVin }) => archivedVin === "WVWZZZ1JZ3W386752"), false)
})

test("regional snapshots recognize a Bashkortostan plate without confusing issuing regions", () => {
  const query = { type: "plate", value: "В456ОР102" } as const
  const find = createTaxiRegistry({ region: "bashkiria", snapshotOn: "2024-05-14",
    records: [{ number: "102_12345", plate: query.value, vin, addedOn: "2024-05-14", vehicleName: "Lada Vesta · 2021" }],
  }, "bashkiria")
  assert.equal(find(query)[0].archivedVin, vin)
  assert.equal(find(query)[0].vehicleName, "Lada Vesta · 2021")
  assert.equal(find({ type: "vin", value: vin })[0].archivedPlate, query.value)
  assert.equal(find({ type: "plate", value: "А123ВС102" })[0].status, "empty")
  assert.equal(find({ type: "plate", value: "А123ВС48" })[0].status, "out_of_scope")
})

test("Crimea taxi snapshot links both identifiers even when the plate was issued outside the region", () => {
  const plate = "В456ОР102"
  const search = createTaxiRegistry({ region: "crimea", snapshotOn: "2026-11-30", records: [
    { number: "820001", plate, vin, addedOn: "2026-11-15" },
  ] }, "crimea")
  assert.equal(search({ type: "plate", value: plate })[0].archivedVin, vin)
  assert.equal(search({ type: "vin", value: vin })[0].archivedPlate, plate)
  assert.equal(search({ type: "plate", value: "Н633АА102" })[0].status, "out_of_scope")
})

test("queries the public archive by exact plate and VIN without exposing raw listing fields", () => {
  const row = { source: "sberbank_ast", url: "https://utp.sberbank-ast.ru/Catalog/NBT/GoodsView/1/2/3/4", vin, plate, indexedOn: "2026-09-01", lot_name: "hidden" }
  const lookup = createVehicleArchive([
    row, row, { ...row, url: "https://another.example/item?id=7" },
    { ...row, source: "tbankrot", url: "https://tbankrot.ru/item?id=123" },
    { ...row, source: "alfaleasing", plate: null, url: "https://alfaleasing.ru/rasprodazha-avto-s-probegom/legkovye/",
      vehicle: { make: "LADA", model: "Vesta", year: 2020, mileage: 17300, price: 700000, ownerName: "hidden" } },
  ])
  const plateHits = lookup({ type: "plate", value: plate })
  assert.equal(plateHits.length, 1)
  assert.equal(plateHits[0].archivedVin, vin)
  const noPlate = lookup({ type: "plate", value: "А123ВС78" })[0]
  assert.equal(noPlate.status, "empty")
  assert.equal(noPlate.fields, undefined)
  const vinHits = lookup({ type: "vin", value: vin })
  assert.deepEqual(vinHits.map(({ source }) => source.split(" · ")[0]), ["Сбербанк-АСТ", "Альфа-Лизинг"])
  assert.equal(vinHits[1].vehicleName, "LADA Vesta · 2020")
  assert.deepEqual(vinHits[1].fields?.slice(-2).map(({ label }) => label), ["Пробег из публикации", "Цена на дату сохранения"])
  assert.doesNotMatch(JSON.stringify(vinHits), /ownerName|hidden/)
  assert.doesNotMatch(JSON.stringify(plateHits), /lot_name|hidden|another.example/)
})

test("scans all archived matches for identity before limiting visible publications", async () => {
  const row = { source: "torgi_gov", plate, indexedOn: "2026-09-01" }
  const lots = Array.from({ length: 10 }, (_, i) => ({ ...row, url: `https://torgi.gov.ru/new/public/lots/lot/24000001340000000${i}_1` }))
  const run = (rows: Record<string, unknown>[]) => {
    const lookup = createVehicleArchive(rows)
    return collectVehicleHistory({ type: "plate", value: plate }, {
      platePublications: async (identifier) => lookup(identifier), russianRecalls: async (identifier) => noRecall(identifier),
    })
  }
  const report = await run([...lots.slice(0, 9), { ...lots[9], vin }])
  assert.equal(report.plateChecks?.length, 7)
  assert.equal(report.plateChecks?.[0].archivedVin, vin)
  assert.equal(report.archiveVinDetails?.vin, vin)
  const conflict = await run([...lots.slice(0, 8), { ...lots[8], vin: "1HGCM82633A004353" }, { ...lots[9], vin }])
  assert.equal(conflict.archiveVinDetails, undefined)
  assert.ok(conflict.plateChecks?.some((check) => check.archivedVin === "1HGCM82633A004353"))
})

test("online auction search distinguishes empty, ambiguous and invalid pages", () => {
  const query = { type: "plate", value: plate } as const
  const heading = "<title>МЭТС | Торги по банкротству | Коммерческие торги</title>"
  const [empty] = parseMetsSearch(heading + "<p>По Вашему запросу ничего не найдено!</p>", query)
  assert.equal(empty.status, "empty")
  assert.equal(empty.evidence, undefined)
  const [possible] = parseMetsSearch(heading + "<p>Найдено лотов: <b>3</b></p>", query)
  assert.equal(possible.status, "not_checked")
  assert.equal(possible.fields?.[0].value, "3")
  assert.equal(possible.archivedVin, undefined)
  assert.equal(possible.evidence, undefined)
  assert.equal(parseMetsSearch(heading + "<script>ничего не найдено</script>", query)[0].status, "unavailable")
  assert.equal(parseMetsSearch("<html>Ничего не найдено</html>", query)[0].status, "unavailable")
  assert.equal(parseMetsSearch(heading + "<p>Найдено лотов: 0</p>", query)[0].status, "empty")
})

test("reads an exact vehicle pair in one METS publication without copying raw descriptions", () => {
  const query = { type: "plate", value: plate } as const
  const header = "<title>МЭТС | Торги</title><p>Найдено лотов: 2</p>"
  const card = (id: string, facts: string) => `<a href="${id}" class="card--shadow search-comp-item"><div class="description">${facts}</div></a>`
  const page = header + card("248129-1", `ГРЗ: A123BC77, VIN: <b>${vin}</b> — hidden`)
    + card("248130-2", "Госномер: А123ВС78")
  const hits = parseMetsSearch(page, query)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].archivedVin, vin)
  assert.equal(hits[0].evidence?.href, "https://m-ets.ru/248129-1")
  assert.doesNotMatch(JSON.stringify(hits), /hidden/)
  assert.equal(parseMetsSearch(header + card("248129-1", `ГРЗ: ${plate}, VIN: ${vin}`), query)[0].moreMatches, true)
  assert.equal(parseMetsSearch(page, { type: "vin", value: vin })[0].status, "found")
})

test("public text requires an explicit, complete identifier and an unambiguous pair", () => {
  const query = { type: "plate", value: plate } as const
  assert.ok(plateSearchKeys(plate).includes("a123bc 77"))
  assert.deepEqual(matchPublicVehicle(`Гос. номер: A 123 BC 77, VIN ${vin}`, query), { archivedVin: vin })
  assert.equal(matchPublicVehicle(`Подбор ${plate}. VIN: ${vin}`, query), null)
  assert.equal(matchPublicVehicle(`ГРЗ: ${plate}7, VIN: ${vin}`, query), null)
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}, VIN: ${vin}, также А124ВС77`, query), {})
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}, VIN: ${vin}, VIN: WVWZZZ1JZ3W386752`, query), {})
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}, VIN: 00000000000000000`, query), {})
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}`, query, vin), { archivedVin: vin })
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}`, { type: "vin", value: vin }, vin.toLowerCase()), { archivedPlate: plate })
  assert.deepEqual(matchPublicVehicle(`ГРЗ: ${plate}, VIN: WVWZZZ1JZ3W386752`, query, vin), {})
  assert.equal(matchPublicVehicle(`Подбор ${plate}`, query, vin), null)
})

test("the report shows checked plate sources and keeps conflicting evidence visible", () => {
  const entry = { title: "Публикация", status: "found", source: "Архив", summary: "Совпадение", evidence: { href: "/lot", label: "Карточка" } } as const
  const base = { ...historyDemo, demo: false, sections: { ...historyDemo.sections, listings: [entry] } }
  assert.deepEqual(reportSectionChecks({ ...base, vin: null, plateChecks: [entry] }, "listings"), [entry])
  assert.deepEqual(reportSectionChecks({ ...base, plateChecks: [entry] }, "listings"), [entry])
  const conflict = { ...entry, archivedVin: vin }
  assert.deepEqual(reportSectionChecks({ ...base, plateChecks: [conflict] }, "listings"), [entry, conflict])
})

test("keeps separate VIN clues and excludes conflicting VIN fields in a single lot", () => {
  const oldVin = "WVWZZZ1JZ3W386752"
  const base = { id: "24000001340000000121_1", characteristics: [
    { code: "regNumber", characteristicValue: plate },
    { code: "vin", characteristicValue: vin },
  ] }
  const previous = { id: "24000001340000000122_1", characteristics: [
    base.characteristics[0], { code: "vin", characteristicValue: oldVin },
  ] }
  const ambiguous = { id: "24000001340000000123_1", characteristics: [...base.characteristics, previous.characteristics[1]] }
  const matches = parseTorgiPublications({ content: [base, previous, ambiguous], totalElements: 3 }, { type: "plate", value: plate })
  assert.deepEqual(matches.map(({ status, archivedVin }) => [status, archivedVin]), [
    ["found", vin], ["found", oldVin], ["found", undefined],
  ])
})

test("preserves partial reports when an archive fails or the registry budget is exhausted", async () => {
  const report = await collectVehicleHistory({ type: "plate", value: plate }, {
    registryPaused: true,
    russianRecalls: async () => assert.fail("The report has no VIN"),
    platePublications: async () => { throw new Error("source timeout") },
  })
  assert.equal(report.vin, null)
  assert.equal(report.plateChecks?.[0].status, "unavailable")
  assert.equal(report.sections.identity[0].status, "not_checked")
  assert.match(report.sections.identity[0].summary, /лимит/)
  assert.doesNotMatch(JSON.stringify(report), /source timeout/)
})

test("an official campaign block is recognized and failed/mismatched recall responses never become empty", async () => {
  const build = (html: string) => collectVehicleHistory({ type: "vin", value: vin }, {
    russianRecalls: async () => html,
  })
  const found = await build('<div class="card view-revocamp">Кампания</div>')
  assert.equal(found.sections.specs[0].status, "found")
  const mismatch = await build("<p>VIN код X7TEST00000000001 не найден среди отзывных кампаний</p>")
  assert.equal(mismatch.sections.specs[0].status, "unavailable")
  const blocked = await build("<html><title>Service unavailable</title></html>")
  assert.equal(blocked.sections.specs[0].status, "unavailable")
})

test("registry proxy routes validate schemes and preserve explicit default ports", () => {
  const first = "http://audit:secret@localhost:80"
  const second = "socks5h://audit:secret@localhost:1080"
  assert.deepEqual(parseRegistryProxies(`${first}, ${second}, ${first}`, undefined), [first, second])
  assert.deepEqual(parseRegistryProxies("", second), [second])
  for (const raw of ["file:///tmp/x", "https://localhost", "http://localhost:80/api", "http://localhost:80?path"]) {
    assert.throws(() => parseRegistryProxies(raw, undefined), /^Error: Invalid registry proxy route$/)
  }
})

test("registry switches only for failures before TLS and pauses dead routes", async () => {
  let now = 1_000
  const request = createRegistryProxyPool(["primary", "secondary"], () => now)
  const attempts: [string, number][] = []
  const attempt = async (proxy: string, remaining: number) => {
    attempts.push([proxy, remaining])
    if (proxy === "primary") {
      now += 300
      throw new RegistryConnectionError()
    }
    return "ok"
  }
  assert.equal(await request(1_000, attempt), "ok")
  assert.deepEqual(attempts, [["primary", 1_000], ["secondary", 700]])
  await request(1_000, attempt)
  assert.deepEqual(attempts.at(-1), ["secondary", 1_000])
  now += 300_001
  const order: string[] = []
  await assert.rejects(request(1_000, async (proxy) => {
    order.push(proxy)
    throw new Error("upstream 429")
  }), /upstream 429/)
  assert.deepEqual(order, ["primary"])
  assert.equal(registryConnectionFailed(28, 0, 200, 0), true)
  assert.equal(registryConnectionFailed(56, 0, 407, 0), true)
  assert.equal(registryConnectionFailed(28, 0, 200, 0.04), false)
  assert.equal(registryConnectionFailed(22, 429, 200, 0.04), false)
  assert.equal(registryConnectionFailed(60, 0, 200, 0), false)
})
