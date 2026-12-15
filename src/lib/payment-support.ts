export type PaymentContext = { kind: "package" | "promotion"; orderId: string }

export function paymentDraft(context: unknown): string | null {
  if (!context || typeof context !== "object") return null
  const { kind, orderId } = context as Partial<PaymentContext>
  if (kind !== "package" && kind !== "promotion") return null
  if (typeof orderId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(orderId)) return null
  const service = kind === "package" ? "пакета публикаций" : "продвижения объявления"
  return `Оператор, прошу проверить оплату ${service}. Заказ № ${orderId}.`
}

export function openPaymentSupport(event: { preventDefault(): void }, detail: PaymentContext) {
  const request = new CustomEvent("lewheel:open-support", { cancelable: true, detail })
  if (!window.dispatchEvent(request)) event.preventDefault()
}
