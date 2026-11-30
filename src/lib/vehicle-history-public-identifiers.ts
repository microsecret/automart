// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { parseHistoryIdentifier, type HistoryIdentifier } from "./vehicle-history.ts"

const plates = /(?<![\p{L}\p{N}])[АВЕКМНОРСТУХABEKMHOPCTYX]\s*\d{3}\s*[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[/–-]?\s*\d{2,3}(?![\p{L}\p{N}])/giu
const vins = /(?<![\p{L}\p{N}])[A-HJ-NPR-Z0-9]{17}(?![\p{L}\p{N}])/giu
const plateLabel = /(?<!\p{L})(?:гос\.?\s*номер|гос\.?\s*рег\.?\s*знак|грз|регистрационный\s+знак|государственный\s+(?:регистрационный\s+)?(?:номер|знак)|г\s*[/.]\s*н\.?)\s*[:№#-]{0,2}\s*$/iu
const vinLabel = /(?<!\p{L})(?:идентификационный\s+номер\s*)?(?:\(\s*(?:vin|вин)\s*\)|vin|вин)\s*[:№#-]?\s*$/iu

export function plateSearchKeys(plate: string): string[] {
  const cyrillic = "АВЕКМНОРСТУХ"
  const latin = "ABEKMHOPCTYX"
  const translation = plate.replace(/[АВЕКМНОРСТУХ]/g, (letter) => latin[cyrillic.indexOf(letter)])
  return [...new Set([plate, translation].flatMap((key) => {
    const spaced = key.replace(/^(.)(\d{3})(..)(\d{2,3})$/, "$1 $2 $3 $4")
    const grouped = key.replace(/^(.\d{3}..)(\d{2,3})$/, "$1 $2")
    const withSlash = grouped.replace(" ", "/")
    return [key, spaced, grouped, withSlash].flatMap((value) => [value, value.toLowerCase()])
  }))]
}

function findInText(text: string, pattern: RegExp, label: RegExp, type: HistoryIdentifier["type"]) {
  const values = new Set<string>()
  const labeled = new Set<string>()
  for (const match of text.matchAll(pattern)) {
    const identifier = parseHistoryIdentifier(match[0])
    if (identifier?.type !== type || type === "vin" && (!/[A-Z]/.test(identifier.value) || !/\d/.test(identifier.value))) continue
    values.add(identifier.value)
    if (label.test(text.slice(Math.max(0, match.index - 75), match.index))) labeled.add(identifier.value)
  }
  return { values, labeled }
}

export function matchPublicVehicle(text: string, query: HistoryIdentifier, publishedVin?: string | null): { archivedVin?: string; archivedPlate?: string } | null {
  const plateMatches = findInText(text, plates, plateLabel, "plate")
  const vinMatches = findInText(text, vins, vinLabel, "vin")
  const structuredVin = parseHistoryIdentifier(publishedVin)
  if (structuredVin?.type === "vin" && /[A-Z]/.test(structuredVin.value) && /\d/.test(structuredVin.value)) {
    vinMatches.values.add(structuredVin.value)
    vinMatches.labeled.add(structuredVin.value)
  }
  const match = query.type === "plate" ? plateMatches.labeled : vinMatches.labeled
  if (!match.has(query.value)) return null
  if (plateMatches.values.size === 1 && vinMatches.values.size === 1) {
    if (query.type === "plate" && vinMatches.labeled.size === 1) return { archivedVin: [...vinMatches.labeled][0] }
    if (query.type === "vin" && plateMatches.labeled.size === 1) return { archivedPlate: [...plateMatches.labeled][0] }
  }
  return {}
}

export function mentionsVehicleIdentifier(text: string, query: HistoryIdentifier): boolean {
  const pattern = query.type === "plate" ? plates : vins
  for (const match of text.matchAll(pattern)) {
    if (parseHistoryIdentifier(match[0])?.value === query.value) return true
  }
  return false
}
