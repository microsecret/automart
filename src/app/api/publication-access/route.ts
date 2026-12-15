import { NextRequest, NextResponse } from "next/server"
import { requireUser } from "@/lib/api-session-guard"
import { prisma } from "@/lib/prisma"
import { publicationAllowance } from "@/lib/publication-access"
import { packageSize, PUBLICATION_ACCESS_PATH, ledgerScope, publicationCities, publicationAccessEnabled, publicationPlan } from "@/lib/publication-plans"
import { reconcilePublicationYookassa } from "@/lib/publication-payments"
import { telegramApi, verifyTelegramInitData } from "@/lib/telegram"
import { createYookassaPayment, fetchYookassaPayment, yookassaConfig } from "@/lib/yookassa"
import { rateLimit } from "@/lib/rate-limit"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  const city = request.nextUrl.searchParams.get("city") ?? "kazan"
  if (city !== "ufa" && city !== "kazan") return NextResponse.json({ error: "Неизвестный город" }, { status: 400 })
  if (!publicationAccessEnabled(city)) return NextResponse.json({ enabled: false })
  const auth = await requireUser()
  if (auth.denied) return auth.denied
  const userId = auth.session.user.id
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { telegramId: true } })
  const orderId = request.nextUrl.searchParams.get("order")
  let order = orderId ? await prisma.publicationOrder.findFirst({ where: { id: orderId, userId, scope: ledgerScope(city, "all") } }) : null
  let canceled = false
  const config = yookassaConfig()
  if (order?.currency === "RUB" && !order.startsAt && order.paymentId && config) {
    try {
      const payment = await fetchYookassaPayment(config, order.paymentId)
      await reconcilePublicationYookassa(payment)
      if (payment.status === "succeeded") order = await prisma.publicationOrder.findUnique({ where: { id: order.id } })
      if (payment.status === "canceled") canceled = true
    } catch (error) {
      console.error("Publication payment refresh:", error instanceof Error ? error.name : "UnknownError")
    }
  }
  const now = new Date()
  const { ledger, ...site } = await publicationAllowance(prisma, ledgerScope(city, "site"), userId, now)
  const chat = user.telegramId && !ledger
    ? await publicationAllowance(prisma, ledgerScope(city, "chat"), user.telegramId, now)
    : null
  return NextResponse.json({ enabled: true, linked: Boolean(user.telegramId), site, chat: chat && { remaining: chat.remaining, retryAt: chat.retryAt }, canceled,
    order: order && { plan: order.plan, amount: order.amount, currency: order.currency, startsAt: order.startsAt, expiresAt: order.expiresAt },
  }, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(request: NextRequest) {
  const city = request.nextUrl.searchParams.get("city") ?? "kazan"
  if (city !== "ufa" && city !== "kazan") return NextResponse.json({ error: "Неизвестный город" }, { status: 400 })
  if (!publicationAccessEnabled(city)) return NextResponse.json({ error: "Тарифы пока недоступны" }, { status: 503 })
  const auth = await requireUser()
  if (auth.denied) return auth.denied
  if (!rateLimit(`publication-order:${auth.userId}`, { windowMs: 60_000, maxRequests: 8 }).success) {
    return NextResponse.json({ error: "Слишком много попыток оплаты. Повторите через минуту" }, { status: 429 })
  }
  const body = await request.json().catch(() => null)
  const plan = publicationPlan(body?.plan)
  if (!plan || typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id)) {
    return NextResponse.json({ error: "Выберите тариф" }, { status: 400 })
  }
  const userId = auth.session.user.id
  const { telegramId } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { telegramId: true } })
  const stars = typeof body.initData === "string" && Boolean(body.initData)
  if (stars) {
    const token = process.env.TELEGRAM_BOT_TOKEN
    const identity = token && verifyTelegramInitData(body.initData, token)
    if (!identity || String(identity.id) !== telegramId) {
      return NextResponse.json({ error: "Откройте мини‑апп заново и войдите через Telegram" }, { status: 403 })
    }
  }
  const currency = stars ? "XTR" : "RUB"
  const amount = stars ? plan.stars : plan.rub
  const config = stars ? null : yookassaConfig()
  if (!stars && !config) return NextResponse.json({ error: "Оплата на сайте временно недоступна" }, { status: 503 })
  try {
    const order = await prisma.publicationOrder.upsert({
      where: { id: body.id },
      create: { id: body.id, userId, telegramId, plan: body.plan, scope: ledgerScope(city, "all"), currency, amount },
      update: {},
    })
    if (order.userId !== userId || order.scope !== ledgerScope(city, "all") || order.telegramId !== telegramId || order.plan !== body.plan || order.currency !== currency || order.amount !== amount || order.startsAt) {
      return NextResponse.json({ error: "Этот заказ уже обработан. Обновите страницу тарифов" }, { status: 409 })
    }
    const title = `${publicationCities[city].name} · до ${packageSize(plan)} за 30 дней`
    const description = `${title}. Общий лимит для чата, сайта и мини‑аппа — ${plan.limit} в сутки.`
    if (stars) {
      const url = await telegramApi<string>("createInvoiceLink", {
        title, description, payload: `pub:${order.id}`,
        currency, provider_token: "", prices: [{ label: title, amount }],
      })
      return NextResponse.json({ url, order: order.id })
    }
    const payment = order.paymentId
      ? await fetchYookassaPayment(config!, order.paymentId)
      : await createYookassaPayment(config!, {
          amountRub: amount, description, idempotenceKey: order.id,
          returnUrl: `https://lewheel.ru${PUBLICATION_ACCESS_PATH}?city=${city}&order=${order.id}`,
          metadata: { publicationOrderId: order.id, userId },
        })
    await prisma.publicationOrder.updateMany({ where: { id: order.id, paymentId: null }, data: { paymentId: payment.id } })
    await reconcilePublicationYookassa(payment)
    if (payment.status === "canceled") return NextResponse.json({ error: "Платёж отменён. Выберите тариф повторно" }, { status: 409 })
    return NextResponse.json({
      url: payment.confirmation?.confirmation_url || `${PUBLICATION_ACCESS_PATH}?city=${city}&order=${order.id}`,
      order: order.id,
    })
  } catch (error) {
    console.error("Publication checkout:", error instanceof Error ? error.name : "UnknownError")
    return NextResponse.json({ error: "Не удалось открыть оплату. Повторите попытку" }, { status: 502 })
  }
}
