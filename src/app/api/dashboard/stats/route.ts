import { ledgerScope, packageState, publicationAccessEnabled } from "@/lib/publication-plans"
import { NextResponse } from "next/server"
import { requireUser } from "@/lib/api-session-guard"
import { prisma } from "@/lib/prisma"
import { LISTING_STATUS } from "@/lib/listing-lifecycle"
import { checkPartnerAccess } from "@/lib/partner-access"
import { CHAT_PROMOTION_TARIFF_IDS } from "@/lib/promotion-tariffs"

export const dynamic = "force-dynamic"

/** GET /api/dashboard/stats — статистика личного кабинета.
 *
 * `?scope=summary` — только счётчики. Боковое меню и шапка сайта вызывают
 * этот адрес на каждой странице у каждого вошедшего, а брали из ответа лишь
 * числа: непрочитанные, статусы объявлений, доступ партнёра. Полный ответ
 * при этом тянул десять объявлений с картинками, десять избранных с
 * машинами и список заказов продвижения — три тяжёлых запроса впустую.
 */
export async function GET(request: Request) {
  try {
    const guard = await requireUser()
    if (guard.denied) return guard.denied
    const { session, userId } = guard
    if (new URL(request.url).searchParams.get("scope") === "packages") {
      const now = new Date()
      const owner = { userId, scope: { in: [ledgerScope("kazan", "all"), ledgerScope("ufa", "all")] } }
      const select = {
        id: true, scope: true, plan: true, currency: true, amount: true,
        createdAt: true, startsAt: true, expiresAt: true,
      } as const
      const [current, past, recent] = await prisma.$transaction([
        prisma.publicationOrder.findMany({
          where: { ...owner, startsAt: { not: null }, expiresAt: { gt: now } },
          orderBy: { startsAt: "asc" }, select,
        }),
        prisma.publicationOrder.findMany({
          where: { ...owner, startsAt: { not: null }, expiresAt: { lte: now } },
          orderBy: { expiresAt: "desc" }, take: 10, select,
        }),
        prisma.publicationOrder.findMany({
          where: { ...owner, startsAt: null, createdAt: { gte: new Date(now.getTime() - 72 * 3600000) } },
          orderBy: { createdAt: "desc" }, take: 5, select,
        }),
      ])
      const rows = [...current, ...recent, ...past].map(({ scope, ...order }) => ({
        ...order,
        city: scope === ledgerScope("ufa", "all") ? "ufa" : "kazan",
        state: packageState(order.startsAt, order.expiresAt, now),
      }))
      return NextResponse.json(rows, { headers: { "Cache-Control": "private, no-store" } })
    }
    if (new URL(request.url).searchParams.get("scope") === "promotion") {
      const listings = await prisma.listing.findMany({
        where: {
          userId, deletedAt: null, status: LISTING_STATUS.ACTIVE,
          OR: [{ vehicleId: { not: null }, partId: null }, { partId: { not: null }, vehicleId: null }],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, title: true, price: true },
      })
      return NextResponse.json(listings, { headers: { "Cache-Control": "private, no-store" } })
    }
    const summaryOnly = new URL(request.url).searchParams.get("scope") === "summary"
    const promotionNow = new Date()

    const deliveryAccess = {
      OR: [
        { buyerId: userId },
        { partnerId: userId },
        { managerId: userId },
      ],
    }

    const [
      listings,
      favorites,
      reviews,
      garageVehicles,
      deliveryTotal,
      activeDeliveries,
      unreadMessages,
      unreadNotifications,
      promotionSummary,
      promotionOrders,
      listingTotals,
      listingsByStatus,
      activePromotions,
      favoritesCount,
    ] = await Promise.all([
      prisma.listing.findMany({
        /* Снятые объявления в список не попадают: они висели с пометкой
           «В архиве», а карандаш открывал «Объявление не найдено». */
        where: { userId, deletedAt: null },
        include: {
          vehicle: { select: { id: true, make: true, model: true, year: true, price: true, mileage: true, images: true, location: true, vehicleType: true, bodyType: true } },
          part: { select: { id: true, name: true, price: true, images: true } },
        },
        orderBy: { createdAt: "desc" },
        take: summaryOnly ? 0 : 10,
      }),
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          createdAt: true,
          favoriteListings: { take: summaryOnly ? 0 : 10, orderBy: { createdAt: "desc" }, include: { vehicle: { select: { id: true, make: true, model: true, year: true, price: true, images: true, mileage: true, vehicleType: true, bodyType: true } } } },
        },
      }),
      prisma.review.aggregate({
        where: { userId },
        _count: true,
        _avg: { rating: true },
      }),
      prisma.vehicle.count({ where: { userId, category: { name: "Личный гараж" } } }),
      prisma.deliveryOrder.count({ where: deliveryAccess }),
      prisma.deliveryOrder.count({
        where: {
          AND: [deliveryAccess, { status: { notIn: ["COMPLETED", "CANCELED"] } }],
        },
      }),
      prisma.message.count({ where: { receiverId: userId, isRead: false } }),
      prisma.notification.count({ where: { userId, isRead: false } }),
      prisma.promotionOrder.aggregate({
        where: { userId, status: "PAID" },
        _count: true,
        _sum: { amountRub: true },
      }),
      prisma.promotionOrder.findMany({
        where: { userId },
        select: {
          id: true,
          tariffId: true,
          amountRub: true,
          durationDays: true,
          status: true,
          provider: true,
          promoUntil: true,
          paidAt: true,
          createdAt: true,
          listing: { select: { id: true, title: true, status: true } },
          /* Число публикаций в чатах: продавец платит за охват и должен
             видеть, что размещение действительно состоялось. */
          _count: { select: { chatPosts: { where: { removedAt: null } } } },
        },
        orderBy: { createdAt: "desc" },
        take: summaryOnly ? 0 : 20,
      }),
      /* Сводки считает база, а не перебор всех объявлений в памяти.

         Кабинет показывает десять последних объявлений, но общее их
         число, сумма просмотров и разбивка по статусам нужны по всем.
         Раньше ради этого выбирались все объявления со связями. */
      prisma.listing.aggregate({
        where: { userId, deletedAt: null },
        _count: true,
        _sum: { views: true },
      }),
      prisma.listing.groupBy({
        by: ["status"],
        where: { userId, deletedAt: null },
        _count: true,
      }),
      prisma.listing.count({
        // Count placements, not payment renewals. Chat-only promotion is owned
        // by its paid order and need not replace a listing's premium fields.
        where: {
          userId, deletedAt: null, status: LISTING_STATUS.ACTIVE,
          OR: [
            { promoUntil: { gt: promotionNow } },
            { promotionOrders: { some: { userId, tariffId: { in: CHAT_PROMOTION_TARIFF_IDS }, status: "PAID", promoUntil: { gt: promotionNow } } } },
          ],
        },
      }),
      /* Число избранного считается запросом, а не по выборке.

         Выше избранное берётся с `take: 10` — для показа в кабинете, — и
         счётчик, построенный на длине этой выборки, у человека с
         пятьюдесятью сохранёнными объявлениями показывал десять. */
      prisma.listing.count({
        where: { favoritedBy: { some: { id: userId } } },
      }),
    ])

    // A daily repost is another publication, not another destination chat.
    // Only aggregate the owner's displayed orders, and never expose chat IDs.
    const promotionChatGroups = promotionOrders.length ? await prisma.chatPromotionPost.groupBy({
      by: ["orderId", "chatId"],
      where: { orderId: { in: promotionOrders.map((order) => order.id) }, order: { userId }, removedAt: null },
    }) : []
    const chatCountByOrder = new Map<string, number>()
    for (const group of promotionChatGroups) {
      chatCountByOrder.set(group.orderId, (chatCountByOrder.get(group.orderId) ?? 0) + 1)
    }

    const countByStatus = Object.fromEntries(
      listingsByStatus.map((row) => [row.status, row._count]),
    ) as Record<string, number>

    const totalViews = listingTotals._sum.views ?? 0
    const workflow = {
      drafts: countByStatus[LISTING_STATUS.DRAFT] || 0,
      pendingModeration: countByStatus[LISTING_STATUS.PENDING_MODERATION] || 0,
      active: countByStatus[LISTING_STATUS.ACTIVE] || 0,
      needsAttention: (countByStatus[LISTING_STATUS.REJECTED] || 0) + (countByStatus[LISTING_STATUS.PAUSED] || 0),
    }

    const partnerAccess = await checkPartnerAccess(userId, session.user.role)

    return NextResponse.json({
      publicationCities: { kazan: publicationAccessEnabled("kazan"), ufa: publicationAccessEnabled("ufa") },
      stats: {
        totalListings: listingTotals._count,
        totalViews,
        favoritesCount,
        reviewsCount: reviews._count,
        garageCount: garageVehicles,
        avgRating: reviews._avg.rating ? Math.round(reviews._avg.rating * 10) / 10 : 0,
        memberSince: favorites?.createdAt ?? null,
        deliveryTotal,
        activeDeliveries,
        unreadMessages,
        unreadNotifications,
        promotionPaidCount: promotionSummary._count,
        promotionSpentRub: promotionSummary._sum.amountRub ?? 0,
        activePromotions,
      },
      workflow,
      listings: listings.map((l) => ({
        id: l.id,
        title: l.title,
        price: l.price,
        status: l.status,
        statusReason: l.statusReason,
        isFeatured: l.isFeatured,
        views: l.views || 0,
        createdAt: l.createdAt,
        vehicle: l.vehicle,
        part: l.part,
      })),
      favorites: favorites?.favoriteListings || [],
      promotionOrders: promotionOrders.map((order) => ({
        ...order,
        // Keep _count.chatPosts unchanged for existing clients.
        chatPublicationCount: order._count.chatPosts,
        chatCount: chatCountByOrder.get(order.id) ?? 0,
      })),
      // Меню кабинета показывало партнёрские разделы всем подряд, поэтому
      // обычный продавец открывал магазин и упирался в отказ доступа.
      // Статус приходит вместе со статистикой, чтобы не звать отдельный запрос
      // на каждой странице.
      partnerAccess,
    })
  } catch (error) {
    console.error("Dashboard stats error:", error)
    return NextResponse.json({ error: "Failed to fetch stats" }, { status: 500 })
  }
}
