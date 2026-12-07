import { prisma } from "@/lib/prisma"
import { absoluteUrl } from "@/lib/site-url"
import { telegramApi, getTelegramBotUsername } from "@/lib/telegram"
import { sendTelegramBroadcast, type BroadcastResult } from "@/lib/telegram-broadcast"
import { buildFuelReferralPost } from "@/lib/fuel-referral-post"

/**
 * Рекламная рассылка карты АЗС по личным чатам бота.
 *
 * В отличие от приглашения в чаты, здесь пишут тем, кто уже открывал бота:
 * им не нужно объяснять, что это за сервис, — нужно напомнить, что карта
 * стала лучше, и попросить привести знакомых.
 *
 * Рассылка идёт пачками: у Telegram лимит на отправку и наказание за его
 * превышение. Скрипт запускает её несколькими вызовами подряд, пока
 * `total` не станет нулём.
 */

/** Защита от второй волны по тому же тексту в течение суток. */
const REPEAT_GUARD_MS = 24 * 60 * 60_000
/** Порог, ниже которого рассылка считается пробной и не блокирует повтор. */
const MASS_BROADCAST_THRESHOLD = 50

export type FuelReferralOptions = {
  /** Сколько человек обработать за один вызов. */
  limit?: number
  /** Сколько первых получателей пропустить — для следующей пачки. */
  skip?: number
  /** Отправить, даже если по этому тексту уже была массовая рассылка. */
  force?: boolean
}

export type FuelReferralResult = BroadcastResult & {
  /** Смещение, с которого продолжать следующую пачку. */
  nextSkip: number
  /** Пачка была последней: получателей больше нет. */
  done: boolean
}

export async function broadcastFuelReferral(options: FuelReferralOptions = {}): Promise<FuelReferralResult> {
  const bot = getTelegramBotUsername()
  if (!bot) throw new Error("Не задан username бота: кнопка мини-приложения не соберётся")

  const post = buildFuelReferralPost({ siteUrl: absoluteUrl("/"), botUsername: bot })
  const skip = Math.max(0, options.skip ?? 0)

  /* Повторная волна по тому же тексту — почти всегда двойное нажатие или
     забытый запуск. Проверяем только начало рассылки: пачки идут тем же
     текстом и не должны упираться в собственный журнал. */
  if (skip === 0 && !options.force) {
    const recent = await prisma.telegramBroadcast.findFirst({
      where: {
        text: post.text,
        createdAt: { gte: new Date(Date.now() - REPEAT_GUARD_MS) },
        delivered: { gte: MASS_BROADCAST_THRESHOLD },
      },
      select: { createdAt: true, delivered: true },
    })
    if (recent) {
      throw new Error(
        `Приглашение уже рассылали ${recent.createdAt.toLocaleString("ru-RU")} (${recent.delivered} доставлено). ` +
        "Повторить принудительно — force: true",
      )
    }
  }

  const result = await sendTelegramBroadcast({
    text: post.text,
    audience: "all",
    buttons: post.buttons,
    limit: options.limit,
    skip: skip > 0 ? skip : undefined,
    sentBy: { name: "Карта АЗС: приглашение водителей" },
  })

  return {
    ...result,
    nextSkip: skip + result.total,
    done: !options.limit || result.total < options.limit,
  }
}

/** Текст и кнопки без отправки — для предпросмотра в админке. */
export function previewFuelReferral() {
  return buildFuelReferralPost({ siteUrl: absoluteUrl("/"), botUsername: getTelegramBotUsername() })
}

/**
 * Пробная отправка одному человеку.
 *
 * Нужна перед волной: если кнопка ведёт не туда или Telegram не принимает
 * разметку, это лучше увидеть на себе, чем на двух тысячах человек.
 */
export async function sendFuelReferralTo(chatId: string) {
  const bot = getTelegramBotUsername()
  if (!bot) throw new Error("Не задан username бота: кнопка мини-приложения не соберётся")
  const post = buildFuelReferralPost({ siteUrl: absoluteUrl("/"), botUsername: bot })
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: post.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: post.buttons.map((button) => [{ text: button.text, url: button.url }]) },
  })
  return { sent: true, to: chatId }
}
