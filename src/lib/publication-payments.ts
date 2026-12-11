import { prisma } from "@/lib/prisma"
import { activatePublicationOrder } from "./publication-access"
import { paymentMatchesAmount, type YookassaPayment } from "./yookassa"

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
