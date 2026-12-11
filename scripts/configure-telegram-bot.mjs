#!/usr/bin/env node

/**
 * Configures the production Telegram bot from server environment variables.
 * No token is stored in the repository or printed by this script.
 *
 * Required: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, TELEGRAM_MINI_APP_URL
 */

const token = process.env.TELEGRAM_BOT_TOKEN
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET
const miniAppUrl = process.env.TELEGRAM_MINI_APP_URL

if (!token || !webhookSecret || !miniAppUrl) {
  throw new Error("TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and TELEGRAM_MINI_APP_URL must be configured")
}

const miniApp = new URL(miniAppUrl)
if (miniApp.protocol !== "https:") throw new Error("TELEGRAM_MINI_APP_URL must use HTTPS")
const webhookUrl = new URL("/api/telegram/webhook", miniApp).toString()

async function api(method, payload) {
  // Без ограничения по времени скрипт настройки зависал бы навсегда, если
  // Telegram не отвечает: запуск идёт вручную и оборвать его некому.
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body?.ok) throw new Error(body?.description || `Telegram API ${response.status}`)
  return body.result
}

const bot = await api("getMe", {})
await api("setMyCommands", {
  commands: [
    { command: "start", description: "🚀 Регистрация и вход в LeWheel" },
    { command: "help", description: "💬 Продолжить регистрацию или открыть приложение" },
  ],
})
await api("setMyDescription", {
  description: "🚘 LeWheel — автомобильная площадка. Регистрация за 3 шага: телефон, почта и пароль. После неё Mini App входит автоматически по Telegram ID.",
})
await api("setMyShortDescription", {
  short_description: "🚘 Автомобили, аукционы и сделки в одном Mini App.",
})
await api("setChatMenuButton", {
  menu_button: { type: "web_app", text: "🚘 Открыть LeWheel", web_app: { url: miniApp.toString() } },
})
await api("setWebhook", {
  url: webhookUrl,
  secret_token: webhookSecret,
  // Membership events are required to remove non-admin bots immediately;
  // callbacks must remain enabled for the existing interactive bot controls.
  allowed_updates: ["message", "callback_query", "chat_member", "pre_checkout_query"],
  drop_pending_updates: false,
})

console.log(JSON.stringify({ configured: true, botUsername: bot.username || null, webhookUrl }, null, 2))
