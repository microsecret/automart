import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { prisma } from "@/lib/prisma"
import { telegramApi, telegramPhotoApi } from "@/lib/telegram"
import { scheduleTelegramMessageCleanup } from "@/lib/telegram-message-cleanup"
import { activatePublicationOrder, recordPublication } from "./publication-access"
import { chatCity, PUBLICATION_PLANS, ledgerScope, publicationCities, type PublicationCity, PUBLICATION_ACCESS_PATH, publicationAccessEnabled } from "./publication-plans"

const site = "https://lewheel.ru"
function noticeContent(city: PublicationCity) {
  const tariffs = `${site}${PUBLICATION_ACCESS_PATH}?city=${city}`
  const miniApp = "https://t.me/lewheelbot?startapp="
  const buttons = {
    inline_keyboard: [
      [{ text: "📲 Подать в мини‑аппе", url: miniApp + city + "_post" }, { text: "🌐 Подать на сайте", url: `${site}/listings/create/vehicle?city=${city}` }],
      [{ text: "⭐ Тарифы в Telegram", url: miniApp + city + "_tariffs" }, { text: "💳 Тарифы на сайте", url: tariffs }],
    ],
  }
  const caption = [
    `🚘 <b>Авторынок ${publicationCities[city].name} · правила размещения</b>`,
    "",
    "🎁 <b>Бесплатно раз в 30 дней</b>",
    `• Одно объявление в чате ${publicationCities[city].genitive}.`,
    "• Одно объявление на сайте LeWheel. Его можно подать и через мини‑апп.",
    "",
    "📸 Фото с подписью или альбом считаются одним объявлением.",
    "🚫 Репосты из Telegram-каналов удаляются автоматически.",
    "",
    "📣 <b>Хотите разместить больше?</b>",
    "Единые пакеты на <b>30 дней</b>\n• 1 в сутки — до 30 объявлений\n• 3 в сутки — до 90\n• 5 в сутки — до 150\nОдин лимит на чат, сайт и мини‑апп в выбранном городе.",
  ].join("\n")
  return { buttons, caption }
}

type Payment = {
  invoice_payload?: string
  currency?: string
  total_amount?: number
  telegram_payment_charge_id?: string
}
export type PublicationCheckout = Payment & { id: string; from: { id: number | string } }

export async function handlePublicationCheckout(query: PublicationCheckout) {
  const id = query.invoice_payload?.match(/^pub:([0-9a-f-]{36})$/i)?.[1]
  if (!id) return false
  const claim = query.currency === "XTR" && await prisma.publicationOrder.updateMany({
    where: {
      id, telegramId: String(query.from.id), startsAt: null, currency: "XTR", amount: query.total_amount ?? -1,
      OR: [{ checkoutId: null }, { checkoutId: query.id }],
    },
    data: { checkoutId: query.id },
  })
  const ok = Boolean(claim && claim.count === 1)
  await telegramApi("answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id, ok,
    ...(ok ? {} : { error_message: "Счёт уже обработан или устарел. Откройте тарифы и создайте новый счёт." }),
  })
  return true
}

export async function handlePublicationPayment(payment: Payment, telegramId: string) {
  const id = payment.invoice_payload?.match(/^pub:([0-9a-f-]{36})$/i)?.[1]
  if (!id) return false
  const order = await prisma.publicationOrder.findUnique({ where: { id } })
  if (order?.currency === "XTR" && order.telegramId === telegramId && order.checkoutId
    && payment.currency === "XTR" && order.amount === payment.total_amount && payment.telegram_payment_charge_id) {
    await activatePublicationOrder(id, `xtr:${payment.telegram_payment_charge_id}`)
  }
  return true
}

const adminCache = new Map<string, { admin: boolean; expires: number }>()
async function isChatAdmin(chatId: string, userId: string) {
  const cacheKey = `${chatId}:${userId}`
  const current = adminCache.get(cacheKey)
  if (current && current.expires > Date.now()) return current.admin
  if (adminCache.size >= 2000) adminCache.clear()
  const member = await telegramApi<{ status: string }>("getChatMember", { chat_id: chatId, user_id: userId })
  const admin = member.status === "administrator" || member.status === "creator" || member.status === "owner"
  adminCache.set(cacheKey, { admin, expires: Date.now() + 60_000 })
  return admin
}

export async function moderateCityPublication(input: {
  mention: string
  eligible: () => Promise<boolean>
  chatId: string; userId: string; messageId: number; sentAt?: number; album?: string; text?: string; anonymousAdmin: boolean
}) {
  const city = chatCity(input.chatId)
  if (!city || !publicationAccessEnabled(city)) return false
  const { caption, buttons } = noticeContent(city)
  const cutoff = Number((city === "ufa" ? process.env.UFA_PUBLICATION_START_AT : process.env.KAZAN_PUBLICATION_START_AT) || 0)
  if (input.sentAt && input.sentAt < cutoff) return false
  const admin = input.anonymousAdmin || await isChatAdmin(input.chatId, input.userId)
  if (admin) {
    if (input.text?.toLowerCase().replace(/@lewheelbot$/, "") === `/${city}_rules`) {
      await sendCityNotice(city, buttons, caption)
      return true
    }
    return false
  }
  if (!await input.eligible()) return false
  const key = `chat:${input.chatId}:${input.userId}:${input.album ? `album:${input.album}` : `message:${input.messageId}`}`
  const result = await prisma.$transaction(tx => recordPublication(tx, ledgerScope(city, "chat"), input.userId, key))
  if (result.allowed) return false
  await telegramApi("deleteMessage", { chat_id: input.chatId, message_id: input.messageId }).catch(error => {
    if (!/message to delete not found/i.test(String(error))) throw error
  })
  const noticeKey = `notice:${input.chatId}:${input.userId}:${Math.floor(result.usedAt.getTime() / 3_600_000)}`
  const locked = await prisma.$executeRaw`
      INSERT INTO "PublicationUse" ("key", "scope", "subject", "usedAt", "allowed", "free")
      VALUES (${noticeKey}, 'notice', ${input.userId}, ${new Date()}, false, false)
      ON CONFLICT ("key") DO NOTHING
  `
  if (locked) {
    const available = result.retryAt?.toLocaleString("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" })
    const note = [
      '🚗 ' + input.mention + ', <b>объявление удалено</b>.',
      result.free
        ? 'Вы уже использовали бесплатное размещение в этом чате. Доступно одно объявление раз в 30 дней.'
        : 'Лимит публикаций по вашему пакету исчерпан.',
      available ? 'Повторите попытку после ' + available + ' МСК.' : '',
      result.free
        ? 'Можно купить пакет на <b>30 дней от ' + PUBLICATION_PLANS.chat1.rub + ' ₽</b>. На выбор 1, 3 или 5 объявлений в сутки.'
        : 'Проверьте срок пакета и остаток в разделе «Оплаты и тарифы».',
      '⏳ Уведомление исчезнет через 5 минут.',
    ].filter(Boolean).join('\n\n')
    try {
      const sent = await telegramApi<{ message_id: number }>("sendMessage", {
        chat_id: input.chatId, text: note, parse_mode: "HTML",
        reply_markup: { inline_keyboard: buttons.inline_keyboard.slice(1) },
      })
      await scheduleTelegramMessageCleanup(input.chatId, sent.message_id, Date.now() + 300_000)
    } catch (error) {
      console.error("City notice:", error instanceof Error ? error.name : "UnknownError")
    }
  }
  return true
}

async function sendCityNotice(city: PublicationCity, buttons: ReturnType<typeof noticeContent>["buttons"], text: string) {
  const chatId = publicationCities[city].chatId
  const filename = `lewheel-${city}-telegram.png`
  const data = await readFile(join(process.cwd(), "public", "images", filename))
  return telegramPhotoApi<{ message_id: number }>({
    chat_id: chatId,
    caption: text, parse_mode: "HTML", reply_markup: buttons,
  }, {
    uploads: [{ field: "photo", filename, contentType: "image/png", data }],
  })
}
