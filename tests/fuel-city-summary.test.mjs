import test from "node:test"
import assert from "node:assert/strict"
import { summarizeFuelPrices } from "../src/lib/fuel-city-summary.ts"

const sample = (priceRub, fuel = "AI92", observedAt = null) => ({ priceRub, fuel, observedAt })

test("Only positive supported observations contribute to totals and dates", () => {
  const date = new Date("2026-12-05")
  const result = summarizeFuelPrices([
    { brand: "A", prices: [sample(6200), sample(7000, "AI95", date)] },
    { brand: " A ", prices: [sample(6400)] },
    { brand: "B", prices: [sample(15000, "AI92", new Date("2026-12-15")), sample(0), sample(-1), sample(3000, "unknown")] },
    { brand: "C", prices: [] },
  ])
  assert.equal(result.count, 3)
  assert.deepEqual(result.brands, ["A"])
  assert.deepEqual(result.observedAt, date)
  assert.deepEqual(result.prices.map(p => [p.label, p.averageRub, p.count]), [["АИ-92", 63, 2], ["АИ-95", 70, 1]])
})

test("No inferred price, date or brand when data is missing", () => {
  assert.deepEqual(summarizeFuelPrices([{brand: "A", prices: []}]), { prices: [], brands: [], count: 0, observedAt: null })
})
