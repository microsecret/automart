import assert from "node:assert/strict"
import test from "node:test"
import { askingPrices } from "../src/lib/asking-prices.ts"

test("Hide statistics for sparse or missing quotes", () => {
  assert.equal(askingPrices([0, -1, NaN, 10, 20].map(price => ({price}))), null)
})
test("Median uses positive quotes only and preserves row order", () => {
  const rows = [90, 10, 0, 20, 25].map(price => ({price}))
  assert.deepEqual(askingPrices(rows), { min: 10, max: 90, median: 22.5, count: 4 })
  assert.equal(askingPrices(rows.slice(0,4)).median, 20)
  assert.equal(rows[0].price, 90)
})
