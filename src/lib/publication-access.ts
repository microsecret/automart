import type { Prisma } from "@prisma/client"
import { normalizeListingCity } from "@/lib/listing-city"
import { prisma } from "@/lib/prisma"
import { packageBalance, moscowDayStart, PUBLICATION_PERIOD, publicationAccessEnabled, publicationPlan, ledgerScope, publicationCities, type PublicationCity, type LedgerScope } from "./publication-plans"

function orderOwner(scope: LedgerScope, subject: string) {
  return scope.endsWith("chat") ? { telegramId: subject } : { userId: subject }
}

export async function publicationAllowance(tx: Prisma.TransactionClient, scope: LedgerScope, subject: string, now: Date) {
  const order = await tx.publicationOrder.findFirst({
    where: { scope, ...orderOwner(scope, subject), startsAt: { lte: now }, expiresAt: { gt: now } },
    orderBy: { startsAt: "desc" },
  })
  const plan = publicationPlan(order?.plan)
  if (order?.startsAt && order.expiresAt && plan) {
    const dayStart = moscowDayStart(now.getTime())
    const usedAt = scope.endsWith("chat") ? new Date(Math.max(dayStart, order.startsAt.getTime())) : order.startsAt
    const used = await tx.publicationUse.count({ where: { scope, subject, allowed: true, usedAt: { gte: usedAt } } })
    // A rolling 30-day period can intersect 31 Moscow calendar dates.
    const periodUsed = plan.scope === "chat"
      ? await tx.publicationUse.count({ where: { scope, subject, allowed: true, usedAt: { gte: order.startsAt, lt: order.expiresAt } } })
      : used
    const { periodRemaining, remaining } = packageBalance(plan, used, periodUsed)
    const reset = plan.scope === "chat" && periodRemaining > 0
      ? new Date(Math.min(dayStart + 86_400_000, order.expiresAt.getTime()))
      : order.expiresAt
    return { periodRemaining, remaining, retryAt: reset, expiresAt: order.expiresAt, free: false }
  }
  const last = await tx.publicationUse.findFirst({
    where: { scope, subject, allowed: true, free: true, usedAt: { gt: new Date(now.getTime() - PUBLICATION_PERIOD) } },
    orderBy: { usedAt: "desc" },
  })
  return { remaining: last ? 0 : 1, retryAt: last ? new Date(last.usedAt.getTime() + PUBLICATION_PERIOD) : null, expiresAt: null, free: true }
}

export async function recordPublication(tx: Prisma.TransactionClient, scope: LedgerScope, subject: string, key: string) {
  // First take the SQLite write lock, then calculate the budget in that transaction.
  // All updates of a Telegram album read the original decision.
  const inserted = await tx.$executeRaw`
    INSERT INTO "PublicationUse" ("key", "scope", "subject", "usedAt", "allowed", "free")
    VALUES (${key}, ${scope}, ${subject}, ${new Date()}, false, false)
    ON CONFLICT ("key") DO NOTHING
  `
  if (!inserted) return tx.publicationUse.findUniqueOrThrow({ where: { key } })
  const now = new Date()
  const allowance = await publicationAllowance(tx, scope, subject, now)
  const allowed = allowance.remaining > 0
  return tx.publicationUse.update({
    where: { key },
    data: { allowed, free: allowance.free, usedAt: now, retryAt: allowed ? null : allowance.retryAt },
  })
}

export class PublicationLimitError extends Error {
  constructor(readonly retryAt: Date | null, readonly city: PublicationCity) {
    super(`Лимит публикаций для города ${publicationCities[city].name} исчерпан. Чтобы разместить больше объявлений, выберите тариф.`)
  }
}

export async function recordSitePublication(tx: Prisma.TransactionClient, userId: string, city: string | null, listingId: string) {
  const normalized = normalizeListingCity(city)
  const region = (Object.keys(publicationCities) as PublicationCity[]).find(key => publicationCities[key].name === normalized)
  if (!region || !publicationAccessEnabled(region)) return
  const scope = ledgerScope(region, "site")
  const decision = await recordPublication(tx, scope, userId, `${scope}:${listingId}`)
  if (!decision.allowed) throw new PublicationLimitError(decision.retryAt, region)
}

export async function activatePublicationOrder(id: string, paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.publicationOrder.updateMany({
      where: { id, startsAt: null, OR: [{ paymentId }, { paymentId: null }] },
      data: { paymentId },
    })
    if (!claimed.count) return false
    const order = await tx.publicationOrder.findUniqueOrThrow({ where: { id } })
    const owner = order.scope.endsWith("chat") ? { telegramId: order.telegramId } : { userId: order.userId }
    const latest = await tx.publicationOrder.findFirst({
      where: { ...owner, scope: order.scope, expiresAt: { gt: new Date() } },
      orderBy: { expiresAt: "desc" },
    })
    const startsAt = new Date(Math.max(Date.now(), latest?.expiresAt?.getTime() ?? 0))
    await tx.publicationOrder.update({
      where: { id },
      data: { startsAt, expiresAt: new Date(startsAt.getTime() + PUBLICATION_PERIOD) },
    })
    return true
  })
}
