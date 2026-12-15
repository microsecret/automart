import test from "node:test"
import assert from "node:assert/strict"
import { paymentDraft, openPaymentSupport } from "../src/lib/payment-support.ts"

const orderId = "a1234567-1234-1234-1234-123456789012"

test("Черновик содержит только тип услуги и номер заказа", () => {
  const promotion = paymentDraft({ kind: "promotion", orderId, email: "hidden@example.org" })
  assert.equal(promotion, `Оператор, прошу проверить оплату продвижения объявления. Заказ № ${orderId}.`)
  assert.match(paymentDraft({ kind: "package", orderId }), /оплату пакета публикаций/)
  for (const item of [null, "advertising", { kind: "invalid", orderId }, { kind: "package", orderId: orderId + "\nтекст" }]) {
    assert.equal(paymentDraft(item), null)
  }
})

test("Ссылка остаётся рабочей, пока виджет не принял запрос", () => {
  const original = globalThis.window
  try {
    globalThis.window = new EventTarget()
    let handled = false
    const click = () => openPaymentSupport({ preventDefault: () => { handled = true } }, { kind: "package", orderId })
    click()
    assert.equal(handled, false)
    window.addEventListener("lewheel:open-support", event => {
      assert.equal(event.detail.orderId, orderId)
      event.preventDefault()
    })
    click()
    assert.equal(handled, true)
  } finally {
    if (original === undefined) delete globalThis.window
    else globalThis.window = original
  }
})
