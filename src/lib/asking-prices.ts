/** Asking prices for a single public selection. Zero means no quoted price. */
export function askingPrices(rows: ReadonlyArray<{ price: number }>) {
  const prices = rows.map(row => row.price).filter(p => Number.isFinite(p) && p > 0).sort((a, b) => a - b)
  const n = prices.length
  if (n < 3) return null
  const middle = Math.floor(n / 2)
  return {
    count: n, min: prices[0], max: prices[n - 1],
    median: n % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2,
  }
}
