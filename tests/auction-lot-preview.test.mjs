import test from "node:test"
import assert from "node:assert/strict"
import { lotPreview, rentalTransfer } from "../src/lib/auction-lot-preview.ts"

const lot = { year: 2023, mileage: 12345, finalPrice: 1200000, priceRub: 1100000, conditionInfo: null }
const preview = changes => lotPreview({ ...lot, ...changes }, "Honda Fit", "CarSensor", "Япония")

test("Search titles distinguish price and mileage without inventing a total import cost", () => {
  const result = preview({})
  assert.notEqual(result.title, preview({ mileage: 5000 }).title)
  assert.notEqual(result.title, preview({ finalPrice: 1200100 }).title)
  assert.match(result.description, /CarSensor, Япония/)
  assert.match(result.description, /Доставка и пошлина рассчитываются отдельно/)
  assert.equal(result.salePrice, lot.finalPrice)
  assert.equal(lotPreview(lot, "Sagitar 2023 1.5T", "iAutos", "Китай").title.match(/2023/g).length, 1)
})

test("Missing amounts do not generate offers and zero mileage stays distinct", () => {
  const empty = preview({ finalPrice: 0, mileage: null })
  assert.equal(empty.salePrice, null)
  assert.doesNotMatch(empty.title, /км|₽/)
  assert.match(preview({ mileage: 0 }).title, /0 км/)
  assert.equal(preview({ finalPrice: -1 }).price, null)
})

test("Transfers never expose a purchase offer or markup", () => {
  const conditionInfo = JSON.stringify({verifiedItems: [null, {label: "Тип предложения", status: "Переоформление долгосрочной аренды"}]})
  const transfer = preview({ conditionInfo })
  assert.equal(transfer.salePrice, null)
  assert.equal(transfer.price, lot.priceRub)
  assert.match(transfer.title, /аренды/)
  assert.doesNotMatch(transfer.description, /комисси|1\s200\s000/)
  for (const raw of [null, "null", "{", '{"verifiedItems":{}}']) assert.equal(rentalTransfer(raw), false)
})
