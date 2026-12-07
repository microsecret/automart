import { prisma } from "@/lib/prisma"
import { telegramApi } from "@/lib/telegram"
import { markTelegramContactBlocked } from "@/lib/telegram-contacts"
import { audienceWhere, type BroadcastAudience } from "@/lib/telegram-broadcast-audience"

/**
 * Массовая рассылка по всем, кто открывал бота.
 *
 * Отправляет тем, кто нажал «Начать», даже если регистрацию не закончил —
 * ради этой аудитории учёт и вводился.
 *
 * Telegram ограничивает ботов примерно тридцатью сообщениями в секунду и
 * жёстко наказывает за превышение: сначала 429 с retry_after, затем временная
 * блокировка бота целиком. Поэтому отправка идёт пачками с паузой, а не
 * параллельно.
 */

/** User policy: at most five campaign messages per second. */
const MESSAGES_PER_SECOND = 5

/** Размер пачки: столько уходит, потом пауза. */
const BATCH_SIZE = 5

/**
 * Пауза между сообщениями.
 *
 * Пять сообщений в секунду — темп, который Telegram держит без
 * ограничений: это ровно двести миллисекунд между отправками. Раньше
 * пачка из пяти уходила очередью, и в секунду выходило то пять, то
 * двадцать; ровный шаг выглядит спокойнее и не упирается в лимит.
 * Небольшой джиттер оставляет интервалы неровными — так отправляет и
 * человек, нажимающий «переслать».
 */
const DEFAULT_MESSAGE_PAUSE_MS = 200

function nextMessagePause(pauseMs: number) {
  return pauseMs + Math.round(Math.random() * pauseMs * 0.2)
}

export type { BroadcastAudience }

/** Кнопка под сообщением. Ведёт наружу — на сайт или в мини-приложение. */
export type BroadcastButton = { text: string; url: string }

export type BroadcastResult = {
  audience: BroadcastAudience
  total: number
  delivered: number
  blocked: number
  failed: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Каждая кнопка — отдельный ряд: в узком экране телефона они не сжимаются. */
function buildInlineKeyboard(buttons: BroadcastButton[] | undefined) {
  if (!buttons?.length) return undefined
  return {
    inline_keyboard: buttons.map((button) => [{ text: button.text, url: button.url }]),
  }
}

export async function sendTelegramBroadcast(input: {
  text: string
  audience: BroadcastAudience
  /** Ограничение на число получателей — для пробной отправки. */
  limit?: number
  /** Пропустить первых получателей: большая база уходит несколькими пачками. */
  skip?: number
  /** Кнопки под сообщением: карта, сайт, пересылка. */
  buttons?: BroadcastButton[]
  /**
   * Пауза после каждого сообщения, миллисекунды. 0 — отправлять пачками
   * на пределе допустимого темпа (для служебных уведомлений).
   */
  pauseMs?: number
  /** Кто отправил: рассылка доступна нескольким администраторам. */
  sentBy?: { id?: string | null; name?: string | null }
}): Promise<BroadcastResult> {
  const text = input.text.trim()
  if (!text) throw new Error("Пустое сообщение")

  /* Telegram не примет ни непроверенную ссылку, ни слишком длинную
     подпись — и молча отклонит всю пачку. Проверяем до первого запроса:
     ошибка одного получателя не должна выглядеть как ошибка всех. */
  for (const button of input.buttons ?? []) {
    if (!/^https:\/\//i.test(button.url)) throw new Error(`Кнопка «${button.text}» должна вести по https`)
    if (button.text.length > 64) throw new Error(`Подпись кнопки длиннее 64 символов: «${button.text}»`)
  }

  const contacts = await prisma.telegramContact.findMany({
    where: audienceWhere(input.audience),
    select: { telegramId: true },
    orderBy: { lastSeenAt: "desc" },
    ...(input.skip ? { skip: input.skip } : {}),
    ...(input.limit ? { take: input.limit } : {}),
  })

  let delivered = 0
  let blocked = 0
  let failed = 0
  const now = new Date()
  const keyboard = buildInlineKeyboard(input.buttons)
  const pauseMs = Math.max(0, input.pauseMs ?? DEFAULT_MESSAGE_PAUSE_MS)

  for (let index = 0; index < contacts.length; index += BATCH_SIZE) {
    const batch = contacts.slice(index, index + BATCH_SIZE)

    for (const contact of batch) {
      try {
        await telegramApi("sendMessage", {
          chat_id: contact.telegramId,
          text,
          parse_mode: "HTML",
          // Ссылки в тексте не разворачиваются: превью растягивает рассылку
          // и часто подтягивает не ту картинку.
          disable_web_page_preview: true,
          ...(keyboard ? { reply_markup: keyboard } : {}),
        })
        delivered += 1
        await prisma.telegramContact.updateMany({
          where: { telegramId: contact.telegramId },
          data: { lastBroadcastAt: now },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/blocked by the user|chat not found|user is deactivated/i.test(message)) {
          // Больше не пишем: человек закрыл диалог или удалил аккаунт.
          await markTelegramContactBlocked(contact.telegramId)
          blocked += 1
        } else {
          console.error(`[broadcast] Не доставлено ${contact.telegramId}:`, message)
          failed += 1
        }
      }

      /* Пауза после каждого сообщения, а не только между пачками: волна
         должна идти ровно, а не рывками по пять штук. */
      if (pauseMs > 0) await sleep(nextMessagePause(pauseMs))
    }

    // Если пауза задана на сообщение, межпачечная больше не нужна.
    if (pauseMs === 0 && index + BATCH_SIZE < contacts.length) {
      await sleep(Math.ceil((BATCH_SIZE / MESSAGES_PER_SECOND) * 1000))
    }
  }

  const result = { audience: input.audience, total: contacts.length, delivered, blocked, failed }

  // Запись в журнал не должна ронять уже выполненную рассылку: сообщения
  // отправлены, и потеря строки в истории — меньшая беда, чем ошибка 500
  // в ответе, после которой администратор нажмёт «Отправить» ещё раз.
  try {
    await prisma.telegramBroadcast.create({
      data: {
        text,
        audience: input.audience,
        total: result.total,
        delivered,
        blocked,
        failed,
        sentById: input.sentBy?.id || null,
        sentByName: input.sentBy?.name || null,
      },
    })
  } catch (error) {
    console.error("[broadcast] Не удалось записать в журнал:", error)
  }

  return result
}
