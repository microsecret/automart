export type Offer = { id: string; year: number; finalPrice: number; mileage: number | null }
// Normalize only known supplier labels. Ambiguous transcriptions stay in the catalogue.
const labels = new Map([
  ["daihatsu tanto", "Tanto"], ["daihatsu muvukiyanbasu", "Move Canbus"],
  ["daihatsu tafuto", "Taft"], ["daihatsu miraisu", "Mira e:S"],
  ["daihatsu muvu", "Move"], ["daihatsu haizettotorakku", "Hijet Truck"],
  ["chevrolet korubetto", "Corvette"], ["citroen berurango", "Berlingo"],
  ["fiat 500(chinkuechiento)", "500"], ["hyundai кона (sx2)", "Kona (SX2)"],
])
export function guideLabel(make: string, name: string | null) {
  if (!name) return null
  const known = labels.get((make + " " + name).toLowerCase())
  if (known) return known
  if (name.length > 65 || /^(unknown|other|прочее|другое|нет данных|-)$/i.test(name)
    || /haizetto|eakurosu|chinkuechiento|korubetto|berurango|canival|ильректырик|ди етчи|гиа |каго/i.test(name)
    || !/[a-zа-я0-9]/i.test(name)) return null
  return name
}

export function enoughYears(counts: number[]) {
  return counts.filter(n => n >= 5).length >= 2 && counts.reduce((sum, n) => sum + n, 0) >= 25
}

function median(sorted: number[]) {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

export function sampleSummary(offers: Offer[]) {
  const sorted = offers.filter(o => o.finalPrice > 0 && Number.isFinite(o.finalPrice)).sort((a,b) => a.finalPrice - b.finalPrice)
  if (!sorted.length) return null
  const prices = sorted.map(o => o.finalPrice)
  const km = sorted.flatMap(o => o.mileage && o.mileage > 0 ? [o.mileage] : []).sort((a,b) => a-b)
  return {
    size: prices.length, price: median(prices),
    low: prices[Math.floor((prices.length - 1) / 4)],
    high: prices[Math.ceil((prices.length - 1) * 0.75)],
    mileage: km.length >= 5 ? median(km) : null, mileageCount: km.length,
    example: sorted[Math.floor(prices.length / 2)],
  }
}
