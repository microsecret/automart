import { prisma } from "@/lib/prisma"
import { activatePublicationOrder } from "./publication-access"
import { successfulPayments, yookassaConfig, paymentMatchesAmount, type YookassaPayment } from "./yookassa"

export async function reconcilePublicationYookassa(payment: YookassaPayment) {
  const id = payment.metadata?.publicationOrderId
  if (!id) return false
  const order = await prisma.publicationOrder.findUnique({ where: { id } })
  if (order?.currency === "RUB" && order.userId === payment.metadata?.userId
    && (!order.paymentId || order.paymentId === payment.id)
    && payment.status === "succeeded" && payment.paid && paymentMatchesAmount(payment, order.amount)) {
    await activatePublicationOrder(id, payment.id)
  }
  return true
}

// Also recovers orders where checkout timed out before we persisted paymentId.
export async function reconcilePublicationPackages() {
  const config = yookassaConfig()
  if (!config) return 0
  const since = new Date(Date.now() - 72 * 3_600_000)
  const pending = await prisma.publicationOrder.findMany({
    where: { currency: "RUB", startsAt: null, createdAt: { gte: since } }, select: { id: true },
  })
  if (!pending.length) return 0
  const ids = new Set(pending.map(order => order.id))
  let checked = 0
  for await (const payment of successfulPayments(config, since)) {
    if (payment.metadata?.publicationOrderId && ids.has(payment.metadata.publicationOrderId)) {
      await reconcilePublicationYookassa(payment)
      checked++
    }
  }
  return checked
}
