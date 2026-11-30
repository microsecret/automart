import { open } from "node:fs/promises"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseVehicleRegistration, vehicleHistoryIsoDate } from "./vehicle-history-registration.ts"
import type { HistoryCheck } from "./vehicle-history"

const archiveSource = "Архив опубликованных выписок Госавтоинспекции"
const maxBytes = 1024 * 1024
const platforms = [
  [/^https:\/\/atctrade\.ru\/files\/download\/\d{1,15}\/(?:[a-zA-Z0-9_.-]|%[0-9a-fA-F]{2})+\.pdf$/i, "АТЦ"],
  [/^https:\/\/nistp\.ru\/files\/\d{1,15}\/\d{1,15}\.pdf$/i, "ЭТП «НИС»"],
  [/^https:\/\/bankrupt\.centerr\.ru\/(?:login|public)\/attachments\/file\/\d{1,15}\/(?:[a-zA-Z0-9_.-]|%[0-9a-fA-F]{2})+\.pdf$/i, "ЭТП «Центр реализации»"],
] as const

export function createRegistrationArchive(payload: unknown) {
  if (!Array.isArray(payload) || !payload.length) throw new Error("Missing registration snapshots")
  const records = new Map<string, HistoryCheck>()
  for (const row of payload) {
    if (typeof row?.vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(row.vin) ||
      typeof row?.href !== "string" || row.href.length > 512) continue
    const platform = platforms.find(([url]) => url.test(row.href))?.[1]
    if (!platform) continue
    const observedOn = vehicleHistoryIsoDate(row.observedOn)
    if (!observedOn || observedOn > new Date().toISOString().slice(0, 10)) continue
    const check = parseVehicleRegistration({ success: 1, record: { ...row.vehicle, vin: row.vin, ownershipPeriods: row.periods } }, row.vin)
    const periods = check.registrationPeriods?.filter(({ from, to }) => from <= observedOn && (!to || to <= observedOn))
    if (!periods?.length) continue
    if ((records.get(row.vin)?.observedOn ?? "") >= observedOn) continue
    records.set(row.vin, {
      ...check, source: `Выписка Госавтоинспекции, опубликованная на ${platform}`, observedOn, registrationPeriods: periods,
      summary: "Характеристики и периоды приведены по датированной выписке в открытом лоте. Текущий статус регистрации требует отдельной проверки.",
      evidence: { href: row.href, label: "Опубликованная выписка" },
    })
  }
  if (!records.size) throw new Error("No valid registration snapshots")
  return (vin: string) => records.get(vin)
}

let index: Promise<ReturnType<typeof createRegistrationArchive>> | undefined

async function load(path: string) {
  const file = await open(path, "r")
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid registration archive")
    return createRegistrationArchive(JSON.parse(await file.readFile("utf8")))
  } finally {
    await file.close()
  }
}

export async function findRegistrationSnapshot(vin: string): Promise<HistoryCheck | undefined> {
  const path = process.env.VEHICLE_HISTORY_REGISTRATION_ARCHIVE?.trim()
  if (!path) return undefined
  index ??= load(path).catch((error) => {
    index = undefined
    throw error
  })
  try {
    return (await index)(vin)
  } catch {
    return { title: "Периоды регистрации", source: archiveSource, status: "unavailable",
      summary: "Не удалось проверить опубликованные выписки по этому VIN." }
  }
}
