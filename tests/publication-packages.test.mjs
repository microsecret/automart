import test from "node:test"
import assert from "node:assert/strict"
import { PUBLICATION_PLANS, packageSize, packageBalance, packageState } from "../src/lib/publication-plans.ts"
import { createYookassaPayment, successfulPayments } from "../src/lib/yookassa.ts"

test("Период пакета включает начало, исключает конец и не подтверждает пустой заказ", () => {
  const start = new Date("2026-12-01T00:00:00Z")
  const end = new Date("2026-12-31T00:00:00Z")
  assert.equal(packageState(null, null, start), "unconfirmed")
  assert.equal(packageState(start, null, start), "unconfirmed")
  assert.equal(packageState(start, end, new Date(+start - 1)), "scheduled")
  assert.equal(packageState(start, end, start), "active")
  assert.equal(packageState(start, end, new Date(+end - 1)), "active")
  assert.equal(packageState(start, end, end), "expired")
})

test("Chat day 31 cannot extend a fully used 30-day package", () => {
  for (const [plan, total] of [[PUBLICATION_PLANS.chat1, 30], [PUBLICATION_PLANS.chat3, 90], [PUBLICATION_PLANS.chat5, 150]]) {
    assert.equal(packageSize(plan), total)
    assert.equal(packageBalance(plan, 0, 0).remaining, plan.limit)
    assert.equal(packageBalance(plan, plan.limit, plan.limit).remaining, 0)
    assert.equal(packageBalance(plan, 0, total - 1).remaining, 1)
    assert.equal(packageBalance(plan, 0, total).remaining, 0)
  }
  assert.deepEqual(Object.keys(PUBLICATION_PLANS), ["chat1", "chat3", "chat5"])
})

test("RUB redirect keeps the city, order metadata and idempotency key", async t => {
  const returnUrl = "https://lewheel.ru/services/publication-access?city=ufa&order=test"
  const metadata = { publicationOrderId: "test", userId: "customer" }
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const body = JSON.parse(options.body)
    assert.deepEqual(body.amount, { value: "300.00", currency: "RUB" })
    assert.deepEqual(body.metadata, metadata)
    assert.equal(options.headers["Idempotence-Key"], "test")
    assert.deepEqual(body.confirmation, { type: "redirect", return_url: returnUrl })
    return Response.json({ id: "pay" })
  })
  const result = await createYookassaPayment({ shopId: "test", secretKey: "test" },
    { amountRub: 300, description: "30 days", returnUrl, metadata, idempotenceKey: "test" })
  assert.equal(result.id, "pay")
})

test("Reconciliation follows YooKassa cursors and preserves the time window", async t => {
  const since = new Date(0)
  t.mock.method(globalThis, "fetch", async url => {
    const query = new URL(url).searchParams
    assert.equal(query.get("created_at.gte"), since.toISOString())
    assert.equal(query.get("status"), "succeeded")
    return Response.json(query.get("cursor") === "next"
      ? { items: [{ id: "b" }] } : { items: [{ id: "a" }], next_cursor: "next" })
  })
  const items = await Array.fromAsync(successfulPayments({ shopId: "test", secretKey: "test" }, since))
  assert.deepEqual(items.map(item => item.id), ["a", "b"])
})
