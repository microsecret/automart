import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { handleFuelCallback, handleFuelLocation, handleLiveLocation } from "@/lib/fuel-bot-handler"
import {
  canModerateTelegramChat,
  completeTelegramRegistration,
  getTelegramBotUsername,
  getTelegramMiniAppUrl,
  getTelegramRegistrationStep,
  isTelegramUserRegistered,
  linkTelegramIdentity,
  normalizePhone,
  saveTelegramRegistrationEmail,
  TelegramIdentityConflictError,
  TelegramRegistrationError,
  telegramApi,
  telegramPhotoApi,
  type TelegramRegistrationStep,
} from "@/lib/telegram"
import { prisma } from "@/lib/prisma"
import { scheduleTelegramMessageCleanup } from "@/lib/telegram-message-cleanup"
import { registerTelegramGroup, setTelegramChatMarketing } from "@/lib/telegram-marketing"
import { moderationAuthorizationText, moderationShareUrl } from "@/lib/telegram-moderation-notice"
import { touchTelegramContact } from "@/lib/telegram-contacts"
import { setWeeklyDigestOptOut } from "@/lib/telegram-weekly-digest"
import { WEEKLY_DIGEST_OFF_CALLBACK } from "@/lib/telegram-weekly-digest-message"
import { absoluteUrl } from "@/lib/site-url"
import { chatCity } from "@/lib/publication-plans"
import { forwardNoticeText, isChannelForward } from "@/lib/telegram-forward-guard"
import { rememberUserChat } from "@/lib/listing-chat-autopost"
import { moderateTelegramBotUpdate } from "@/lib/telegram-bot-admission"
import { readLocalPhotos, photoMime } from "@/lib/telegram-photo-files"
import { handlePublicationCheckout, handlePublicationPayment, moderateCityPublication, type PublicationCheckout } from "@/lib/telegram-publications"

export const dynamic = "force-dynamic"

type TelegramMessage = {
  new_chat_members?: Array<{ id: number | string; is_bot?: boolean }>
  message_id: number
  date?: number
  media_group_id?: string
  successful_payment?: Parameters<typeof handlePublicationPayment>[0]
  text?: string
  caption?: string
  from?: { id: number | string; is_bot?: boolean; first_name?: string; last_name?: string; username?: string }
  chat: { id: number | string; type: string; title?: string; username?: string }
  contact?: { phone_number?: string; user_id?: number | string; first_name?: string; last_name?: string }
  photo?: unknown
  video?: unknown
  animation?: unknown
  document?: unknown
  audio?: unknown
  voice?: unknown
  sticker?: unknown
  video_note?: unknown
  location?: unknown
  venue?: unknown
  poll?: unknown
  dice?: unknown

  /* Пересылка приходит двумя способами: forward_origin в новом формате
     Bot API и forward_from_chat в старом. Клиенты обновляются вразнобой,
     поэтому смотрим оба. */
  forward_origin?: {
    type?: string
    chat?: { id?: number | string; type?: string; title?: string; username?: string }
    sender_chat?: { id?: number | string; type?: string; title?: string; username?: string }
    sender_user_name?: string
  }
  forward_from_chat?: { id?: number | string; type?: string; title?: string; username?: string }
  /** Собственный канал группы: его посты пересылать можно. */
  sender_chat?: { id?: number | string; type?: string }
  is_automatic_forward?: boolean
}

/* Нажатия на кнопки отбрасывались вовсе: бот их не понимал, и любая
   кнопка с callback_data молча ничего не делала. Отметка топлива из бота
   без них невозможна. */
type TelegramCallbackQuery = {
  id: string
  data?: string
  from?: { id: number }
  message?: { message_id: number; chat: { id: number } }
}

type TelegramUpdate = { message?: TelegramMessage; callback_query?: TelegramCallbackQuery; chat_member?: unknown; pre_checkout_query?: PublicationCheckout }
type TelegramSentMessage = { message_id: number }

const MODERATION_NOTICE_COOLDOWN_MS = 60 * 60 * 1000
const moderationNoticeTimes = new Map<string, number>()

function hasValidWebhookSecret(request: NextRequest, secret: string) {
  const received = request.headers.get("x-telegram-bot-api-secret-token") || ""
  const expectedBuffer = Buffer.from(secret)
  const receivedBuffer = Buffer.from(received)
  return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
}

function canSendModerationNotice(chatId: string, telegramId: string) {
  const now = Date.now()
  const key = `${chatId}:${telegramId}`
  const lastSentAt = moderationNoticeTimes.get(key)
  if (lastSentAt && now - lastSentAt < MODERATION_NOTICE_COOLDOWN_MS) return false
  moderationNoticeTimes.set(key, now)
  if (moderationNoticeTimes.size > 2_000) {
    for (const [noticeKey, sentAt] of moderationNoticeTimes) {
      if (now - sentAt > MODERATION_NOTICE_COOLDOWN_MS) moderationNoticeTimes.delete(noticeKey)
    }
  }
  return true
}

function getBotStartUrl() {
  const username = getTelegramBotUsername()
  return username ? `https://t.me/${username}?start=register` : null
}

/**
 * Ссылка на быструю подачу объявления в Mini App.
 *
 * Сообщение о регистрации видят как раз те, кто пришёл что-то продать или
 * купить. Одна кнопка «зарегистрируйтесь» объясняет требование, но не даёт
 * повода его пройти — вторая показывает, ради чего это делается.
 */
function getBotCreateUrl() {
  const username = getTelegramBotUsername()
  return username ? `https://t.me/${username}?startapp=create` : null
}

/** Чат с отчётами о проверке автомобилей. */
const VEHICLE_REPORTS_CHAT_URL = "https://t.me/autoproverka"

/**
 * Клавиатура системных сообщений: регистрация, размещение и отчёты.
 *
 * Третья кнопка ведёт в чат с проверками: человек, которому только что скрыли
 * сообщение, чаще всего выбирает машину — ему полезнее увидеть отчёты, чем
 * просто требование зарегистрироваться.
 */
function registrationKeyboard(chatUsername?: string, authorizationOnly = false) {
  const startUrl = getBotStartUrl()
  if (!startUrl) return undefined
  if (authorizationOnly) return {
    inline_keyboard: [
      [{ text: "🔐 Пройти авторизацию", url: startUrl }],
      [{ text: "📲 Мини‑апп", url: "https://t.me/" + getTelegramBotUsername() + "?startapp" },
       { text: "🌐 Регистрация на сайте", url: absoluteUrl("/auth/signup") }],
    ],
  }
  const createUrl = getBotCreateUrl()
  const shareUrl = moderationShareUrl(chatUsername, getTelegramBotUsername() ?? undefined)
  return {
    inline_keyboard: [
      [{ text: "🔐 Пройти авторизацию", url: startUrl }],
      ...(createUrl ? [[{ text: "🚗 Разместить объявление", url: createUrl }]] : []),
      /* Карта АЗС отдельной кнопкой: в дефицит топлива это самое частое,
         зачем открывают приложение, и человек не должен искать её в меню.

         Вход не нужен — карта открыта всем, отметить наличие можно и без
         учётной записи. Поэтому кнопка стоит выше отчётов, которые без
         регистрации бесполезны. */
      [{ text: "⛽ Где есть бензин", url: absoluteUrl("/services/fuel-map?from=telegram") }],
      [{ text: "📋 Отчёты об авто", url: VEHICLE_REPORTS_CHAT_URL }],
      ...(shareUrl ? [[{ text: "📤 Рассказать другу", url: shareUrl }]] : []),
    ],
  }
}

function telegramUserMention(from: NonNullable<TelegramMessage["from"]>) {
  const fullName = [from.first_name, from.last_name].filter(Boolean).join(" ").trim() || "пользователь Telegram"
  let displayName = "", escapedLength = 0
  // Bound before escaping, preserving complete Unicode points and entities.
  for (const point of fullName) {
    const length = escapeTelegramHtml(point).length
    if (escapedLength + length > 140) { displayName += "…"; break }
    displayName += point
    escapedLength += length
  }
  const mention = `<a href="tg://user?id=${encodeURIComponent(String(from.id))}">${escapeTelegramHtml(displayName)}</a>`
  const username = from.username?.trim().replace(/^@/, "")
  return username && /^[A-Za-z0-9_]{5,32}$/.test(username) ? `${mention} (@${username})` : mention
}

/**
 * Системное сообщение бота.
 *
 * Существующая обложка используется по file_id. Для временных уведомлений
 * модерации TELEGRAM_MODERATION_IMAGE задаёт отдельный файл из /uploads,
 * который отправляется байтами; при недоступности остаётся прежняя обложка.
 * Ранее загружать
 * файл при каждой отправке нельзя: с этого сервера выгрузка в Telegram не
 * проходит — проверено на 310 КБ и на 32 КБ, обрывается даже за четыре минуты,
 * хотя обычные запросы идут за две секунды. Из-за этого каждое сообщение
 * сначала ждало таймаут, а картинку всё равно не получало (51 отказ за шесть
 * часов в логах).
 *
 * Готовый file_id обходит выгрузку целиком: Telegram берёт картинку из своего
 * хранилища. Получить его можно, отправив файл боту вручную с любой машины,
 * у которой выгрузка работает.
 */
const BRANDED_PHOTO_FILE_ID = process.env.TELEGRAM_BRANDED_PHOTO_ID?.trim()

async function sendBrandedMessage(
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
  moderationNotice = false,
) {
  // Only temporary moderation notices use this cover; private onboarding
  // retains its existing artwork. Local bytes go directly to Telegram.
  const moderationImage = moderationNotice ? process.env.TELEGRAM_MODERATION_IMAGE?.trim() : undefined
  if (moderationImage?.startsWith("/uploads/")) {
    try {
      const data = (await readLocalPhotos([moderationImage])).get(moderationImage)
      if (data) {
        return await telegramPhotoApi<TelegramSentMessage>({
          chat_id: chatId, caption: text, parse_mode: "HTML", reply_markup: replyMarkup,
        }, { uploads: [{ field: "photo", filename: moderationImage.slice(moderationImage.lastIndexOf("/") + 1),
          contentType: photoMime(moderationImage), data }] })
      }
    } catch {
      // The upload may have been accepted before its response was lost.
      // Never create a second notice whose ID alone would enter cleanup.
      console.warn("Telegram moderation cover delivery uncertain; not sending another notice")
      return null
    }
  }
  if (BRANDED_PHOTO_FILE_ID) {
    try {
      return await telegramApi<TelegramSentMessage>("sendPhoto", {
        chat_id: chatId,
        photo: BRANDED_PHOTO_FILE_ID,
        caption: text,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      })
    } catch (error) {
      console.error("Telegram branded photo failed; sending text:", error)
    }
  }

  return telegramApi<TelegramSentMessage>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    reply_markup: replyMarkup,
  })
}

async function scheduleTemporarySystemMessage(chatId: string, message: TelegramSentMessage | null) {
  if (!message) return
  try {
    await scheduleTelegramMessageCleanup(chatId, message.message_id)
  } catch (error) {
    console.error("Telegram system message cleanup could not be scheduled:", error)
  }
}

async function sendMiniAppEntry(chatId: string, greeting: string) {
  const miniAppUrl = getTelegramMiniAppUrl()
  if (!miniAppUrl) {
    await telegramApi("sendMessage", { chat_id: chatId, text: greeting, parse_mode: "HTML" })
    return
  }

  const catalogueUrl = new URL("/auctions", miniAppUrl).toString()
  // Через точку входа Mini App, а не напрямую на форму: страница подачи
  // закрыта middleware, и гость улетел бы на форму пароля прямо внутри
  // Telegram. Точка входа авторизует по Telegram ID и сама доведёт до формы.
  const createUrl = new URL("/telegram?start=create", miniAppUrl).toString()

  await sendBrandedMessage(chatId, greeting, {
      inline_keyboard: [
        [{ text: "🚘 Открыть LeWheel", web_app: { url: miniAppUrl } }],
        // Большинство приходит продавать, а не смотреть, — размещение должно
        // быть на виду сразу после регистрации.
        [{ text: "🚗 Разместить объявление", web_app: { url: createUrl } }],
        [{ text: "🌍 Смотреть автомобили", url: catalogueUrl }],
      ],
  })
}

/**
 * Анимированные стикеры на ключевых шагах.
 *
 * Обычные эмодзи в тексте Telegram не оживляет — движутся только премиум-эмодзи,
 * а для них боту нужен Premium. Стикер работает у всех и даёт то самое живое
 * движение в чате.
 *
 * Отправка не критична: если стикер недоступен (набор удалён, сеть подвела),
 * регистрация продолжается молча — ронять шаг из-за украшения нельзя.
 */
const REGISTRATION_STICKERS = {
  // Приветствие в начале регистрации.
  welcome: process.env.TELEGRAM_STICKER_WELCOME?.trim(),
  // Празднование после третьего шага.
  done: process.env.TELEGRAM_STICKER_DONE?.trim(),
}

async function sendStickerIfConfigured(chatId: string, sticker?: string) {
  if (!sticker) return
  try {
    await telegramApi("sendSticker", { chat_id: chatId, sticker })
  } catch (error) {
    console.warn("Telegram sticker delivery skipped:", error)
  }
}

async function sendContactRequest(chatId: string, firstName?: string) {
  const safeName = escapeTelegramHtml(firstName?.trim() || "друг")
  await sendStickerIfConfigured(chatId, REGISTRATION_STICKERS.welcome)
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: [
      `🚘 <b>Добро пожаловать в LeWheel, ${safeName}!</b>`,
      "",
      "Регистрация займёт около минуты — всего <b>3 простых шага</b>.",
      "",
      "<b>Шаг 1 из 3 — подтвердите телефон</b> 📱",
      "Нажмите кнопку ниже и отправьте свой контакт. Номер будет привязан к вашему Telegram ID.",
      "",
      "🔒 <i>Мы принимаем только ваш собственный контакт.</i>",
    ].join("\n"),
    parse_mode: "HTML",
    reply_markup: {
      keyboard: [[{ text: "📱 Отправить мой контакт", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
      input_field_placeholder: "Нажмите кнопку для шага 1",
    },
  })
}

async function sendEmailRequest(chatId: string) {
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: [
      "📧 <b>Шаг 2 из 3 — укажите почту</b>",
      "",
      "<b>Просто напишите свой email в этот чат</b> — обычным сообщением, как пишете друзьям.",
      "",
      /* Зачем почта — главный вопрос на этом шаге: человек уже в
         Telegram, его опознали, и просьба выглядит лишней. Из ста
         шестидесяти двух открывших бота двадцать четыре бросают именно
         здесь, получив по три напоминания. */
      "Она нужна, чтобы вы могли войти с компьютера и вернуть доступ, если потеряете Telegram. Рассылок не будет.",
      "",
      "<i>Например: ivan@mail.ru</i>",
    ].join("\n"),
    parse_mode: "HTML",
    reply_markup: {
      force_reply: true,
      // selective действует только в группах, а в приватном чате мешает
      // force_reply открыть поле ввода.
      input_field_placeholder: "ivan@mail.ru",
    },
  })
}

async function sendPasswordRequest(chatId: string) {
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text: [
      "🔐 <b>Шаг 3 из 3 — придумайте пароль</b>",
      "",
      "<b>Напишите пароль в этот чат</b> — от <b>8 символов</b>. С ним и почтой вы будете входить на сайте.",
      "",
      "🛡 <i>В базе хранится только защищённый хэш пароля.</i>",
    ].join("\n"),
    parse_mode: "HTML",
    reply_markup: {
      force_reply: true,
      // selective действует только в группах и мешает force_reply в личке.
      input_field_placeholder: "Минимум 8 символов",
    },
  })
}

async function sendRegistrationComplete(chatId: string, name?: string | null) {
  const safeName = escapeTelegramHtml(name?.trim() || "друг")
  await sendStickerIfConfigured(chatId, REGISTRATION_STICKERS.done)
  await sendMiniAppEntry(chatId, [
    `🎉 <b>${safeName}, добро пожаловать в LeWheel!</b>`,
    "",
    "✅ Телефон подтверждён",
    "✅ Почта сохранена",
    "✅ Пароль защищён",
    "",
    "🚗 <b>Разместите первое объявление — это бесплатно</b>",
    "Прямо здесь, в приложении: фото, цена, пара характеристик — и машина на витрине.",
    "",
    "🌍 Объявление появится сразу в двух местах:",
    "• в приложении LeWheel — его видят все, кто заходит из Telegram;",
    "• на сайте <b>lewheel.ru</b> — туда приходят из поиска Яндекса и Google.",
    "",
    "🔑 Входить больше не нужно: приложение узнаёт вас по Telegram.",
    "На сайте — почта или телефон и ваш пароль.",
    "",
    /* Про карту АЗС здесь, а не отдельным сообщением: человек только что
       прошёл регистрацию и читает это письмо внимательнее, чем будет
       читать что-либо от нас в ближайший месяц.

       Просьба позвать друзей стоит рядом с пользой, а не отдельно: карта
       наличия работает ровно настолько, насколько людей на ней. Пустая
       карта не поможет никому, и объяснить это надо в тот момент, когда
       человек понял, зачем она ему самому. */
    "⛽ <b>А ещё у нас карта: где сейчас есть бензин</b>",
    "Наличие отмечают сами водители — кто заправился, отметил за две секунды.",
    "",
    "📍 <b>Отметить можно прямо отсюда:</b> пришлите точку скрепкой, стоя на заправке,",
    "и бот спросит кнопками, что там есть. Открывать карту не нужно.",
    "",
    "🔔 Можно подписаться: сообщим, когда на нужной АЗС появится 92-й.",
    "",
    "👥 <b>Расскажите знакомым автомобилистам.</b> Чем больше нас, тем точнее карта —",
    "и тем меньше все стоим в очередях впустую.",
  ].join("\n"))
}

function escapeTelegramHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function hasModeratableContent(message: TelegramMessage) {
  return Boolean(
    message.text || message.caption || message.photo || message.video || message.animation ||
    message.document || message.audio || message.voice || message.sticker || message.video_note ||
    message.contact || message.location || message.venue || message.poll || message.dice,
  )
}

async function getTelegramUser(telegramId: string) {
  return prisma.user.findUnique({
    where: { telegramId },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      phone: true,
      telegramVerifiedAt: true,
      hashedPassword: true,
    },
  })
}

async function sendRegistrationStep(chatId: string, step: TelegramRegistrationStep, firstName?: string, accountName?: string | null) {
  if (step === "contact") return sendContactRequest(chatId, firstName)
  if (step === "email") return sendEmailRequest(chatId)
  if (step === "password") return sendPasswordRequest(chatId)
  return sendRegistrationComplete(chatId, accountName || firstName)
}

async function handleMessage(message: TelegramMessage) {
  if (await moderateTelegramBotUpdate({ message })) return
  if (!message.from || message.from.is_bot) return
  const telegramId = String(message.from.id)
  const chatId = String(message.chat.id)

  // Отмечаем контакт при любом личном сообщении, включая самое первое
  // «Начать». До этого человек, не подтвердивший телефон, нигде не
  // сохранялся — а таких большинство, и именно они аудитория рассылки.
  if (message.chat.type === "private") {
    const touched = touchTelegramContact({
      telegramId,
      username: message.from.username,
      firstName: message.from.first_name,
      lastName: message.from.last_name,
    })
    if (message.text?.trim().toLowerCase() === "/start register_search") await touched
  }

  if (message.chat.type === "group" || message.chat.type === "supergroup") {
    await registerTelegramGroup(message.chat)

    /* Запоминаем, что этот человек пишет здесь: по этой связи его
       объявление уйдёт именно в этот чат, а не в общий поток. Ждать
       ответа незачем — обработка сообщения от неё не зависит. */
    void rememberUserChat({ telegramId, chatId })
    const command = message.text?.trim().toLowerCase().split(/\s+/)[0]?.split("@")[0]
    if (command === "/promo_on" || command === "/promo_off") {
      const member = await telegramApi<{ status: string }>("getChatMember", { chat_id: chatId, user_id: message.from.id }).catch(() => null)
      const allowed = member?.status === "creator" || member?.status === "owner" || member?.status === "administrator"
      const enabled = command === "/promo_on"
      const sentMessage = await telegramApi<TelegramSentMessage>("sendMessage", {
        chat_id: chatId,
        text: allowed
          ? enabled ? "✅ <b>Новости LeWheel включены.</b> Приглашение для друзей выходит раз в день в обед." : "🔕 <b>Новости LeWheel отключены для этого чата.</b> Включить снова можно командой /promo_on."
          : "⚠️ Управлять рассылкой LeWheel могут только администраторы этого чата.",
        parse_mode: "HTML",
      })
      if (allowed) await setTelegramChatMarketing(chatId, enabled)
      await scheduleTemporarySystemMessage(chatId, sentMessage)
      return
    }
  }

  /* Подписка на еженедельное письмо — командами, если кнопку уже нажали
     или сообщение потерялось. */
  const digestCommand = message.text?.trim().toLowerCase().match(/^\/digest_(on|off)/)
  if (digestCommand && message.chat.type === "private") {
    const off = digestCommand[1] === "off"
    await setWeeklyDigestOptOut(telegramId, off)
    await telegramApi("sendMessage", {
      chat_id: chatId,
      text: off
        ? "🔕 Еженедельное письмо отключено. Включить снова: /digest_on"
        : "🔔 Раз в неделю пришлём коротко: цены на АЗС, новое на площадке. Отключить: /digest_off",
    })
    return
  }

  if (message.text?.trim().toLowerCase().startsWith("/start")) {
    if (message.chat.type === "private") {
      const user = await getTelegramUser(telegramId)
      if (!user && /^\/start register_search$/i.test(message.text.trim())) {
        await prisma.$executeRaw`UPDATE "TelegramContact" SET searchStartedAt = ${new Date()}
          WHERE telegramId = ${telegramId} AND registered = 0 AND searchStartedAt IS NULL`
          .catch(() => console.warn("Search start attribution unavailable"))
      }
      await sendRegistrationStep(chatId, getTelegramRegistrationStep(user), message.from.first_name, user?.name)
    }
    else {
      const sentMessage = await telegramApi<TelegramSentMessage>("sendMessage", {
        chat_id: chatId,
        text: "🔐 <b>Авторизация проходит в личном чате с ботом.</b>\n\nПодтвердите телефон, укажите почту и задайте пароль — после этого доступ к чату откроется автоматически.\n\n⏳ Это системное сообщение исчезнет через 5 минут.",
        parse_mode: "HTML",
        reply_markup: registrationKeyboard(message.chat.username),
      })
      await scheduleTemporarySystemMessage(chatId, sentMessage)
    }
    return
  }

  /* Рассказ про трансляцию геопозиции.

     Возможность есть, но о ней никто не знает: человек не догадается,
     что если включить трансляцию, площадка сама спросит его на заправке.
     А это единственный способ получить отметку от того, кто за рулём, —
     сайт он не откроет. */
  if (message.text?.trim().toLowerCase().match(/^\/(fuel|benzin|бензин)/) && message.chat.type === "private") {
    await telegramApi("sendMessage", {
      chat_id: chatId,
      text: [
        "⛽ <b>Отмечайте заправки, не отвлекаясь от дороги</b>",
        "",
        "Включите трансляцию геопозиции: скрепка → «Геопозиция» → «Транслировать».",
        "",
        /* Сказано ровно то, что бот умеет.

           Раньше обещалось «спрошу, какое там топливо и почём», но цену
           бот записать не может: он пишет только наличие, а форма цены
           живёт на карте. Обещание, которого не выполняют, обходится
           дороже несделанного — человек ждёт вопроса про цену, не
           получает его и перестаёт верить остальному. */
        "Дальше ничего делать не нужно. Когда вы постоите у заправки — я спрошу, какое там топливо есть. Одно нажатие, и другие водители не поедут туда впустую.",
        "",
        "Цену можно отметить на карте: там же видно, у кого дешевле.",
        "",
        "Можно и разово: пришлите точку скрепкой, и я найду ближайшую АЗС.",
      ].join("\n"),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [{ text: "🗺 Карта заправок", url: absoluteUrl("/services/fuel-map") }],
          [{
            text: "📤 Рассказать друзьям",
            url: `https://t.me/share/url?url=${encodeURIComponent(absoluteUrl("/services/fuel-map"))}`
              + `&text=${encodeURIComponent("Где сейчас есть бензин — карта отметок водителей")}`,
          }],
        ],
      },
    })
    return
  }

  if (message.text?.trim().toLowerCase().startsWith("/help") && message.chat.type === "private") {
    const user = await getTelegramUser(telegramId)
    await sendRegistrationStep(chatId, getTelegramRegistrationStep(user), message.from.first_name, user?.name)
    return
  }

  if (message.contact) {
    if (message.chat.type !== "private" || String(message.contact.user_id) !== telegramId) {
      await telegramApi("sendMessage", {
        chat_id: chatId,
        text: "⚠️ Отправьте именно <b>свой контакт</b> из личного чата с ботом.",
        parse_mode: "HTML",
      reply_markup: {
        keyboard: [[{ text: "📱 Отправить мой контакт", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
        input_field_placeholder: "Нажмите кнопку для шага 1",
      },
      })
      return
    }
    const phone = normalizePhone(message.contact.phone_number)
    if (!phone) {
      await telegramApi("sendMessage", {
        chat_id: chatId,
        text: "⚠️ Не удалось распознать номер. Попробуйте отправить контакт ещё раз.",
      reply_markup: {
        keyboard: [[{ text: "📱 Отправить мой контакт", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
        input_field_placeholder: "Нажмите кнопку для шага 1",
      },
      })
      return
    }

    try {
      const user = await linkTelegramIdentity({
        telegramId,
        phone,
        username: message.from.username,
        name: [message.contact.first_name || message.from.first_name, message.contact.last_name || message.from.last_name].filter(Boolean).join(" "),
      })
      const step = getTelegramRegistrationStep(user)
      if (step === "complete") {
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text: "✅ <b>Контакт подтверждён.</b> Ваш Telegram ID уже связан с аккаунтом.",
          parse_mode: "HTML",
          reply_markup: { remove_keyboard: true },
        })
        await sendRegistrationComplete(chatId, user.name)
        return
      }
      await telegramApi("sendMessage", {
        chat_id: chatId,
        text: "✅ <b>Шаг 1 выполнен!</b> Телефон подтверждён и Telegram ID сохранён.",
        parse_mode: "HTML",
        reply_markup: { remove_keyboard: true },
      })
      await sendEmailRequest(chatId)
    } catch (error) {
      if (error instanceof TelegramIdentityConflictError) {
        /* Конфликт личности — тупик, из которого человек сам не выйдет.

           Раньше здесь было «напишите в поддержку» без адреса: куда именно
           писать, не сказано. Даём кнопку — иначе человек со сменившимся
           номером телефона просто теряет доступ к своему аккаунту. */
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text: [
            "⚠️ <b>Этот Telegram и номер относятся к разным аккаунтам.</b>",
            "",
            "Так бывает после смены номера или переустановки Telegram.",
            "Объединить данные может только поддержка — напишите нам, и мы всё восстановим.",
          ].join("\n"),
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [[{ text: "💬 Написать в поддержку", url: absoluteUrl("/help/support") }]],
          },
        })
        return
      }
      throw error
    }
    return
  }

  if (message.chat.type === "private" && message.text) {
    const user = await getTelegramUser(telegramId)
    const step = getTelegramRegistrationStep(user)
    if (step === "email") {
      try {
        await saveTelegramRegistrationEmail(telegramId, message.text)
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text: "✅ <b>Шаг 2 выполнен!</b> Почта сохранена.",
          parse_mode: "HTML",
        })
        await sendPasswordRequest(chatId)
      } catch (error) {
        const text = error instanceof TelegramRegistrationError
          ? `⚠️ ${escapeTelegramHtml(error.message)}\n\nНапишите другой email в этот чат.`
          : "⚠️ Не удалось сохранить почту. Попробуйте ещё раз немного позже."
        // Поле ввода открывается снова: без него человек упирается в ту же
        // стену, что и в первый раз, и бросает регистрацию на этом шаге.
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          reply_markup: { force_reply: true, input_field_placeholder: "ivan@mail.ru" },
        })
      }
      return
    }
    if (step === "password") {
      /* Сообщение с паролем удаляется сразу, до попытки сохранения.

         Раньше удаление стояло внутри успешной ветки: если пароль оказывался
         короче восьми символов или база была недоступна, сообщение с ним
         оставалось в переписке навсегда. Telegram хранит историю в облаке и
         синхронизирует на все устройства, а человек обычно вводит один и тот
         же пароль повторно — то есть в чате оставался рабочий пароль. */
      await telegramApi("deleteMessage", {
        chat_id: chatId,
        message_id: message.message_id,
      }).catch(() => undefined)

      try {
        await completeTelegramRegistration(telegramId, message.text.trim())
        const finished = new Date()
        await prisma.$executeRaw`UPDATE "TelegramContact" SET searchCompletedAt = ${finished}
          WHERE telegramId = ${telegramId} AND searchCompletedAt IS NULL
          AND searchStartedAt BETWEEN ${new Date(finished.getTime() - 7 * 86400000)} AND ${finished}`
          .catch(() => console.warn("Search completion attribution unavailable"))
        // Отмечаем в учёте контактов: в рассылке эти люди отделяются от тех,
        // кто открыл бота и до конца не дошёл.
        void touchTelegramContact({
          telegramId,
          username: message.from.username,
          firstName: message.from.first_name,
          lastName: message.from.last_name,
        }, true)
        const completedUser = await getTelegramUser(telegramId)
        await sendRegistrationComplete(chatId, completedUser?.name)
      } catch (error) {
        const text = error instanceof TelegramRegistrationError
          ? `⚠️ ${escapeTelegramHtml(error.message)}. Напишите другой пароль в этот чат.`
          : "⚠️ Не удалось сохранить пароль. Попробуйте ещё раз немного позже."
        // Поле ввода открывается заново, иначе человек упирается в ту же стену.
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          reply_markup: { force_reply: true, input_field_placeholder: "Минимум 8 символов" },
        })
      }
      return
    }
    await sendRegistrationStep(chatId, step, message.from.first_name, user?.name)
    return
  }

  const user = await getTelegramUser(telegramId)
  const pendingStep = getTelegramRegistrationStep(user)
  /* Личное сообщение без текста — фото, голосовое, стикер, документ.

     Раньше такие сообщения проваливались мимо всех веток, и бот молчал.
     Человек на шаге «поделитесь контактом» часто не понимает, что нужна
     кнопка, и присылает скриншот или голосовое — в ответ была тишина, из
     которой не выбраться.

     Напоминаем, чего бот ждёт сейчас. */
  if (message.chat.type === "private" && !message.text) {
    const currentUser = await getTelegramUser(telegramId)
    const currentStep = getTelegramRegistrationStep(currentUser)
    if (currentStep !== "complete") {
      await sendRegistrationStep(chatId, currentStep, message.from?.first_name, currentUser?.name)
      return
    }
  }

  /* Администраторы группы под модерацию не попадают.

     Роль отправителя раньше не проверялась вовсе: владелец чата, который сам
     не проходил регистрацию на площадке, молча терял собственные сообщения
     от собственного бота. Это самое болезненное из ложных срабатываний.

     Запрос роли делается последним — только когда все остальные условия уже
     совпали, чтобы не ходить в Telegram на каждое сообщение чата. */
  const isChatAdmin = async () => {
    if (message.chat.type !== "group" && message.chat.type !== "supergroup") return false
    // Сообщение может прийти от имени канала — тогда отправителя нет.
    if (!message.from?.id) return false
    const member = await telegramApi<{ status: string }>("getChatMember", {
      chat_id: chatId,
      user_id: message.from.id,
    }).catch(() => null)
    return member?.status === "creator" || member?.status === "owner" || member?.status === "administrator"
  }

  const isGroupChat = message.chat.type === "group" || message.chat.type === "supergroup"

  /* Пересылка из чужого канала удаляется у всех, кроме администраторов.

     Это реклама независимо от того, кто её прислал: зарегистрированный
     человек так же может закинуть чужой пост. Поэтому проверка отдельна
     от проверки регистрации. */
  if (
    isGroupChat &&
    isChannelForward(message) &&
    await canModerateTelegramChat(chatId) &&
    !(await isChatAdmin())
  ) {
    let wasDeleted = false
    try {
      await telegramApi("deleteMessage", { chat_id: chatId, message_id: message.message_id })
      wasDeleted = true
    } catch (error) {
      console.error("Telegram forward deletion failed:", error)
    }
    if (wasDeleted && canSendModerationNotice(chatId, telegramId)) {
      const sentMessage = await sendBrandedMessage(
        chatId,
        forwardNoticeText(telegramUserMention(message.from)),
        registrationKeyboard(message.chat.username),
        true,
      )
      await scheduleTemporarySystemMessage(chatId, sentMessage)
    }
    return
  }

  if (
    isGroupChat &&
    hasModeratableContent(message) &&
    !isTelegramUserRegistered(user) &&
    await canModerateTelegramChat(chatId) &&
    !(await isChatAdmin())
  ) {
    let wasDeleted = false
    try {
      await telegramApi("deleteMessage", { chat_id: chatId, message_id: message.message_id })
      wasDeleted = true
    } catch (error) {
      if (!/message to delete not found/i.test(String(error))) console.error("Telegram message deletion failed:", error)
    }
    if (wasDeleted && canSendModerationNotice(chatId, telegramId)) {
      const userMention = telegramUserMention(message.from)
      const sentMessage = await sendBrandedMessage(chatId,
        moderationAuthorizationText(userMention, pendingStep),
        registrationKeyboard(message.chat.username, true), true)
      await scheduleTemporarySystemMessage(chatId, sentMessage)
    }
  }
}

export async function POST(request: NextRequest) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: "Telegram webhook is not configured" }, { status: 503 })
  if (!hasValidWebhookSecret(request, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let update: TelegramUpdate
  try {
    update = await request.json() as TelegramUpdate
  } catch (error) {
    console.error("Telegram webhook payload error:", error)
    return NextResponse.json({ ok: true })
  }

  if (update.pre_checkout_query && await handlePublicationCheckout(update.pre_checkout_query)) {
    return NextResponse.json({ ok: true })
  }
  const message = update.message
  if (message?.successful_payment && message.from && await handlePublicationPayment(message.successful_payment, String(message.from.id))) {
    return NextResponse.json({ ok: true })
  }
  if (message?.chat.type === "private" && /^\/paysupport(?:@lewheelbot)?$/i.test(message.text || "")) {
    await telegramApi("sendMessage", {
      chat_id: message.chat.id,
      text: "Если возник вопрос об оплате, напишите в поддержку LeWheel. Укажите дату, тариф и номер заказа. https://lewheel.ru/help/support",
    })
    return NextResponse.json({ ok: true })
  }
  // Handle every album member, including anonymous senders, before quota or registration.
  if (message && chatCity(String(message.chat.id)) && isChannelForward(message)) {
    const chatId = String(message.chat.id)
    try {
      await telegramApi("deleteMessage", { chat_id: chatId, message_id: message.message_id })
    } catch (error) {
      // A redelivery may refer to a post already removed. Never stall the shared polling queue.
      if (!/message to delete not found/i.test(String(error))) {
        console.error("City channel forward deletion failed", chatId, message.message_id)
      }
      return NextResponse.json({ ok: true })
    }
    if (message.from && !message.from.is_bot && canSendModerationNotice(chatId, String(message.from.id))) {
      void sendBrandedMessage(chatId, forwardNoticeText(telegramUserMention(message.from), true),
        registrationKeyboard(message.chat.username), true)
        .then(sent => scheduleTemporarySystemMessage(chatId, sent))
        .catch(() => console.error("City forward notice failed", chatId))
    }
    return NextResponse.json({ ok: true })
  }
  if (message?.from && !message.is_automatic_forward && hasModeratableContent(message)) {
    const anonymousAdmin = String(message.sender_chat?.id) === String(message.chat.id)
    if ((!message.from.is_bot || anonymousAdmin) && await moderateCityPublication({
      chatId: String(message.chat.id), userId: String(message.from.id), messageId: message.message_id,
      mention: telegramUserMention(message.from),
      eligible: async () => {
        if (!await canModerateTelegramChat(String(message.chat.id))) return false
        if (isChannelForward(message)) return false
        return isTelegramUserRegistered(await getTelegramUser(String(message.from!.id)))
      },
      sentAt: message.date, album: message.media_group_id, text: message.text, anonymousAdmin,
    })) return NextResponse.json({ ok: true })
  }

  /* Нажатие кнопки: отвечаем сразу, обработку не ждём — Telegram крутит
     кнопку у человека, пока не получит ответ. */
  if (update.callback_query) {
    const query = update.callback_query
    const chatId = query.message?.chat?.id
    const messageId = query.message?.message_id
    const telegramId = query.from?.id

    /* «Не присылать» под еженедельным письмом: отписка сразу и кнопка
       меняется на подтверждение, чтобы человек видел, что его услышали. */
    if (query.data === WEEKLY_DIGEST_OFF_CALLBACK && chatId && messageId && telegramId) {
      void (async () => {
        await setWeeklyDigestOptOut(String(telegramId), true)
        await telegramApi("answerCallbackQuery", { callback_query_id: query.id, text: "Больше не пришлём. Вернуть: /digest_on" }).catch(() => undefined)
        await telegramApi("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined)
      })().catch((error) => console.error("Weekly digest opt-out error:", error))
      return NextResponse.json({ ok: true })
    }

    if (query.data && chatId && messageId && telegramId) {
      void handleFuelCallback({
        callbackId: query.id,
        chatId: String(chatId),
        messageId,
        telegramId: String(telegramId),
        data: query.data,
      }).catch((error) => console.error("Telegram callback error:", error))
    }

    return NextResponse.json({ ok: true })
  }

  /* Обновление живой геолокации приходит правкой прежнего сообщения.

     Человек включает трансляцию один раз, а дальше Telegram присылает
     новую точку раз в минуту-две — как edited_message, не как новое
     сообщение. Без этой ветки трансляция была для площадки невидима:
     приходила только первая точка, и всё. */
  const editedLocation = (update as { edited_message?: { chat?: { id?: number | string; type?: string }; location?: { latitude?: number; longitude?: number } } }).edited_message
  if (
    editedLocation?.chat?.type === "private"
    && typeof editedLocation.location?.latitude === "number"
    && typeof editedLocation.location?.longitude === "number"
  ) {
    void handleLiveLocation(String(editedLocation.chat.id), {
      latitude: editedLocation.location.latitude,
      longitude: editedLocation.location.longitude,
    }).catch((error) => console.error("Telegram live location error:", error))

    return NextResponse.json({ ok: true })
  }

  if (update.chat_member) {
    void moderateTelegramBotUpdate(update).catch((error) => console.error("Telegram bot admission failed:", error instanceof Error ? error.name : "UnknownError"))
    return NextResponse.json({ ok: true })
  }

  if (!update.message) return NextResponse.json({ ok: true })

  /* Присланная точка — это отметка наличия топлива на ближайшей АЗС.
     Человек за рулём шлёт её скрепкой одним нажатием, и это единственный
     способ отметить, не открывая карту. */
  const location = update.message.location as { latitude?: number; longitude?: number } | undefined
  if (
    update.message.chat?.type === "private"
    && typeof location?.latitude === "number"
    && typeof location?.longitude === "number"
  ) {
    void handleFuelLocation(String(update.message.chat.id), {
      latitude: location.latitude,
      longitude: location.longitude,
    }).catch((error) => console.error("Telegram location error:", error))

    return NextResponse.json({ ok: true })
  }

  // Обработка запускается, но ответ не ждёт её завершения.
  //
  // Раньше здесь стоял await: отправка инфографики к уведомлению о модерации
  // занимает до 30 секунд (картинка 1.5 МБ, до трёх повторов), а мост
  // long-polling ждёт локальный вебхук только 15. Ответ не приходил, offset не
  // двигался, и одно и то же сообщение обрабатывалось по кругу — очередь
  // вставала, а остальные сообщения в чатах оставались без модерации.
  //
  // Удаление сообщения нарушителя — первое, что делает handleMessage, поэтому
  // модерация от этого не замедляется; в фоне остаётся только доставка
  // уведомления.
  void handleMessage(update.message).catch((error) => {
    console.error("Telegram webhook error:", error)
  })

  return NextResponse.json({ ok: true })
}
