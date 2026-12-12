import type { Prisma } from "@prisma/client"
import { normalizeListingCity } from "@/lib/listing-city"
import { prisma } from "@/lib/prisma"
import { packageBalance, moscowDayStart, PUBLICATION_PERIOD, publicationAccessEnabled, publicationPlan, ledgerScope, publicationCities, type PublicationCity, type LedgerScope } from "./publication-plans"

export async function publicationAllowance(tx: Prisma.TransactionClient, scope: LedgerScope, subject: string, now: Date) {
  // Resolve the current linked account on every chat write. Paid usage follows
  // the account even after a Telegram relink. Free slots keep their old keys.
  const userId = scope.endsWith("chat")
    ? (await tx.user.findUnique({ where: { telegramId: subject }, select: { id: true } }))?.id
    : subject
  const shared = ledgerScope(scope.startsWith("ufa.") ? "ufa" : "kazan", "all")
  const order = userId ? await tx.publicationOrder.findFirst({
    where: { scope: shared, userId, startsAt: { lte: now }, expiresAt: { gt: now } },
    orderBy: { startsAt: "desc" },
  }) : null
  const plan = publicationPlan(order?.plan)
  if (userId && order?.startsAt && order.expiresAt && plan) {
    const dayStart = moscowDayStart(now.getTime())
    const ledger = { scope: shared, subject: userId }
    const uses = await tx.publicationUse.findMany({
      where: { ...ledger, allowed: true, usedAt: { gte: order.startsAt, lt: order.expiresAt } },
      select: { usedAt: true },
    })
    const today = uses.filter(use => use.usedAt.getTime() >= dayStart).length
    const balance = packageBalance(plan, today, uses.length)
    const retryAt = balance.periodRemaining
      ? new Date(Math.min(dayStart + 86_400_000, order.expiresAt.getTime()))
      : order.expiresAt
    return { ...balance, retryAt, expiresAt: order.expiresAt, free: false, ledger }
  }
  const last = await tx.publicationUse.findFirst({
    where: { scope, subject, allowed: true, free: true, usedAt: { gt: new Date(now.getTime() - PUBLICATION_PERIOD) } },
    orderBy: { usedAt: "desc" },
  })
  return { ledger: undefined, remaining: last ? 0 : 1, retryAt: last ? new Date(last.usedAt.getTime() + PUBLICATION_PERIOD) : null, expiresAt: null, free: true }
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
    data: { ...allowance.ledger, allowed, free: allowance.free, usedAt: now, retryAt: allowed ? null : allowance.retryAt },
  })
}

export class PublicationLimitError extends Error {
  constructor(readonly retryAt: Date | null, readonly city: PublicationCity) {
    super(`Лимит публикаций для города ${publicationCities[city].name} исчерпан. Проверьте остаток и дату обновления в разделе «Оплаты и тарифы».`)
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
