import test from "node:test"
import assert from "node:assert/strict"
import { checkPromotionOrder } from "../src/lib/check-promotion-order.ts"

test("Повторная проверка использует конкретный заказ без создания платежа", async t => {
  const signal = new AbortController().signal
  const mock = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/payment/check")
    assert.equal(init.method, "POST")
    assert.equal(init.signal, signal)
    assert.deepEqual(JSON.parse(init.body), { listingId: "car", orderId: "older" })
    return Response.json({ status: "activated" })
  })
  assert.equal(await checkPromotionOrder("car", "", signal), "unknown")
  assert.equal(mock.mock.callCount(), 0)
  assert.equal(await checkPromotionOrder("car", "older", signal), "activated")
  assert.equal(mock.mock.callCount(), 1)
})

test("Ошибки проверки не превращаются в подтверждение оплаты", async t => {
  const signal = new AbortController().signal
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new Error("offline") })
  const check = () => checkPromotionOrder("car", "order", signal)
  assert.equal(await check(), "unavailable")
  for (const [code, status] of [[401, "sign_in"], [429, "limited"], [500, "unavailable"]]) {
    mock.mock.mockImplementation(async () => Response.json({ status: "activated" }, { status: code }))
    assert.equal(await check(), status)
  }
  for (const status of ["pending", "canceled", "review_required", "unknown", "unexpected"]) {
    mock.mock.mockImplementation(async () => Response.json({ status }))
    assert.equal(await check(), status === "unexpected" ? "unknown" : status)
  }
})
