import test from "node:test"
import assert from "node:assert/strict"
import { buyerGuides } from "../src/lib/buyer-guides.ts"
import { enoughYears, guideLabel, sampleSummary } from "../src/lib/market-sample.ts"
import { searchSignup } from "../src/lib/search-entry.ts"

test("independent questions and routes", () => {
  assert.equal(new Set(buyerGuides.map(g => g.slug)).size, 5)
  assert.equal(new Set(buyerGuides.flatMap(g => g.questions.map(q => q[0]))).size, 25)
})
test("sample cutoff applies to distinct years", () => {
  assert.equal(enoughYears([100,4]), false)
  assert.equal(enoughYears([10,14]), false)
  assert.equal(enoughYears([20,5]), true)
  assert.equal(guideLabel("Daihatsu","tanto"), "Tanto")
  assert.equal(guideLabel("Daihatsu","haizettokago"), null)
})
test("medians use priced offers only and suppress small mileage groups", () => {
  const offers = [40,10,30,20,0,50,60].map((finalPrice,i) => ({ finalPrice, id: String(i), year: 2024, mileage: i*100 }))
  assert.equal(sampleSummary([]), null)
  assert.equal(sampleSummary(offers.slice(0,5))?.price, 25)
  assert.equal(sampleSummary(offers.slice(0,5))?.mileage, null)
  assert.equal(sampleSummary(offers)?.mileage, 300)
  assert.equal(sampleSummary(offers)?.size, 6)
  assert.equal(sampleSummary(offers)?.example.finalPrice, 40)
})
test("attribution excludes fake domains, paid campaigns and broken storage", () => {
  for (const referer of ["https://www.google.ru/", "https://yandex.ru/search/"]) {
    assert.equal(searchSignup(JSON.stringify({ referer })), true)
    assert.equal(searchSignup(JSON.stringify({ referer, utmSource: "paid" })), false)
  }
  for (const referer of ["https://notgoogle.com", "https://yandex.ru.example.org", "https://lewheel.ru"]) {
    assert.equal(searchSignup(JSON.stringify({ referer })), false)
  }
  assert.equal(searchSignup("{"), false)
})
