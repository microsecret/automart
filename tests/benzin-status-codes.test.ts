import assert from "node:assert/strict"
import test from "node:test"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { benzinFuelCodes, benzinFuelsNow, mapBenzinFuel, mapBenzinStatus } from "../src/lib/benzin-status-codes.ts"

// Значения — из живого ответа карты «Где бензин?» по Екатеринбургу и Уфе.

test("есть и ограничено переводятся в наши статусы", () => {
  assert.equal(mapBenzinStatus("available"), "yes")
  assert.equal(mapBenzinStatus("limited"), "low")
})

test("«none» не превращается в «нет топлива»", () => {
  // У части таких точек стоит цена: значит заправка работала, и «нет»
  // отправило бы водителя мимо. Незнание остаётся незнанием.
  assert.equal(mapBenzinStatus("none"), null)
  assert.equal(mapBenzinStatus("unknown"), null)
  assert.equal(mapBenzinStatus(null), null)
  assert.equal(mapBenzinStatus("отметка"), null)
})

test("марки источника переводятся в наши коды независимо от регистра", () => {
  assert.equal(mapBenzinFuel("ai95"), "AI95")
  assert.equal(mapBenzinFuel("AI95"), "AI95")
  assert.equal(mapBenzinFuel("dt"), "DT")
  assert.equal(mapBenzinFuel("gas"), "GAS")
  assert.equal(mapBenzinFuel("methane"), null)
})

test("ассортимент станции читается списком строкой", () => {
  assert.deepEqual(benzinFuelCodes(["ai92", "ai95", "dt"]), ["ai92", "ai95", "dt"])
  assert.equal(benzinFuelsNow(["ai92", "ai95", "dt"]), "92,95,ДТ")
  assert.equal(benzinFuelsNow(["gas"]), "Газ")
  assert.equal(benzinFuelsNow([]), null)
  assert.equal(benzinFuelsNow("ai95"), null)
})

test("незнакомые марки выбрасываются, а не ломают список", () => {
  // У источника бывают марки, которых у нас нет: не выдумываем им код.
  assert.deepEqual(benzinFuelCodes(["ai92", "cng", "unknown"]), ["ai92"])
  assert.equal(benzinFuelsNow(["cng"]), null)
})
