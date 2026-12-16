const labels = { AI92: "АИ-92", AI95: "АИ-95", AI98: "АИ-98", AI100: "АИ-100", DT: "ДТ", GAS: "Газ" }

type Price = { fuel: string; priceRub: number; observedAt: Date | null }
type RecordWithPrices = { brand: string | null; prices: Price[] }

// Different providers can report the same filling station. Count observations,
// never infer a physical station count from import records.
export function summarizeFuelPrices(records: RecordWithPrices[]) {
  const brands = new Set<string>()
  let latest = 0
  const prices = Object.entries(labels).flatMap(([fuel, label]) => {
    const samples = records.flatMap(({ brand, prices }) => prices
      .filter(p => p.fuel === fuel && Number.isSafeInteger(p.priceRub) && p.priceRub > 0)
      .map(p => ({ ...p, brand })))
      .sort((a, b) => a.priceRub - b.priceRub)
    if (!samples.length) return []
    const median = samples[Math.floor(samples.length / 2)].priceRub
    const valid = samples.filter(p => Math.abs(p.priceRub - median) <= median * 0.35)
    let sum = 0
    for (const p of valid) {
      sum += p.priceRub
      const brand = p.brand?.trim()
      if (brand) brands.add(brand)
      const time = p.observedAt?.getTime()
      if (time && time > latest) latest = time
    }
    return [{
      fuel, label, count: valid.length, averageRub: sum / valid.length / 100,
      minRub: valid[0].priceRub / 100, maxRub: valid[valid.length - 1].priceRub / 100,
    }]
  })
  return {
    prices, brands: [...brands].sort((a,b) => a.localeCompare(b, "ru")).slice(0,8),
    observedAt: latest ? new Date(latest) : null,
    count: prices.reduce((total, row) => total + row.count, 0),
  }
}
