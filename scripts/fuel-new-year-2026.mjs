import { likeAction } from "./fuel-campaign-like.mjs"
import { setTimeout as sleep } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { PrismaClient } from "@prisma/client"

export const campaignId = "fuel-new-year-2026-12"
const map = "https://lewheel.ru/services/fuel-map"
const app = "https://t.me/lewheelbot?startapp=fuel"
const share = "Где есть бензин и какая очередь на АЗС? Посмотри свежие отметки водителей на карте LeWheel и добавь свою."
const encode = encodeURIComponent

export const message = {
  text: [
    "🎄 <b>Перед Новым годом поможем друг другу на заправках!</b>",
    "",
    "⛽ Водители уже делятся обстановкой на карте LeWheel. Если вы сегодня на АЗС, расскажите, какой бензин есть и большая ли очередь. Ваша отметка поможет кому-то выбрать заправку и сэкономить время перед праздниками.",
    "",
    "<b>Как оставить отметку</b>",
    "1️⃣ Остановитесь в безопасном месте. Откройте карту и войдите через Telegram.",
    "2️⃣ Выберите свою АЗС и нажмите <b>«Внести данные»</b>.",
    "3️⃣ Нажмите на марку топлива один раз, если оно есть, два раза, если нет. Отмечайте только то, что проверили сами.",
    "4️⃣ Откройте <b>«Добавить цены, очередь и снимок»</b>, укажите очередь и нажмите <b>«Отправить»</b>.",
    "",
    "Если всё совпадает и видите кнопку <b>«Да, подтверждаю»</b>, достаточно одного нажатия. Перед поездкой смотрите, когда обновлялись сведения.",
    "",
    "🤝 <b>Расскажите о карте</b> друзьям, коллегам, родным и соседям по очереди. Чем больше свежих отметок, тем проще найти нужное топливо и выбрать АЗС, где меньше машин.",
    "",
    "Спасибо за помощь! С наступающим и доброй дороги! 🚗",
  ].join("\n"),
  parse_mode: "HTML",
  disable_web_page_preview: true,
  reply_markup: { inline_keyboard: [
    [{ text: "⛽ Открыть карту АЗС в Telegram", url: app }],
    [{ text: "🌐 Карта на сайте LeWheel", url: map }],
    [{ text: "📲 Рассказать другу в Telegram", url: `https://t.me/share/url?url=${encode(app)}&text=${encode(share)}` }],
    [
      { text: "WhatsApp", url: `https://wa.me/?text=${encode(share + " " + map)}` },
      { text: "ВКонтакте", url: `https://vk.com/share.php?url=${encode(map)}&title=${encode(share)}` },
    ],
    [{ text: "👍 Полезно", callback_data: likeAction }],
  ] },
}

export function pacedSender(send, now = () => performance.now(), wait = sleep) {
  let next = 0
  return async id => {
    for (let attempt = 0; attempt < 3; attempt++) {
      while (now() < next) await wait(Math.ceil(next - now()))
      next = now() + 201
      const response = await send(id)
      if (response.ok) return "delivered"
      if (response.error_code === 429) {
        next = now() + Math.max(1, Number(response.parameters?.retry_after) || 30) * 1000
        continue
      }
      if (/blocked by the user|user is deactivated|chat not found/i.test(response.description ?? "")) return "blocked"
      return "failed"
    }
    throw new Error("Telegram rate limit persisted")
  }
}

async function main() {
  const client = new PrismaClient()
  const eligible = { blocked: false, weeklyOptOut: false }
  const token = process.env.TELEGRAM_BOT_TOKEN
  async function call(method, body) {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000), redirect: "error",
    })
    return response.json()
  }
  try {
    const contacts = await client.telegramContact.findMany({ where: eligible, select: { telegramId: true }, orderBy: { lastSeenAt: "desc" } })
    const ids = contacts.map(c => c.telegramId).filter(id => /^[1-9]\d+$/.test(id))
    if (process.argv[2] !== "--send") return console.log("Preview", ids.length, message.text)
    if (!token || (await call("getMe", {})).result?.username !== "lewheelbot") throw new Error("Wrong bot")
    if (new Date().toISOString().slice(0,7) !== "2026-12") throw new Error("Outside campaign window")
    // A unique reservation prevents accidental restarts and concurrent launches.
    const where = { id: campaignId }
    const counts = { delivered: 0, blocked: 0, failed: 0 }
    await client.telegramBroadcast.create({ data: {
      ...where, audience: "all", text: message.text, total: ids.length, ...counts, sentByName: "LeWheel",
    } })
    console.log("Started", ids.length)
    let skipped = 0
    const checkpoint = async () => {
      await client.telegramBroadcast.update({ where, data: { ...counts, total: ids.length - skipped } })
      console.log("Progress", JSON.stringify(counts))
    }
    let errors = 0
    const send = pacedSender(async chat_id => {
      try { return await call("sendMessage", { chat_id, ...message }) }
      catch { return { ok: false } } // Delivery may have succeeded. Never retry an ambiguous response.
    })
    try {
      for (const [i, telegramId] of ids.entries()) {
        const active = await client.telegramContact.count({ where: { telegramId, ...eligible } })
        if (!active) {
          skipped++
          continue
        }
        const outcome = await send(telegramId)
        counts[outcome]++
        errors = outcome === "failed" ? errors + 1 : 0
        if (errors >= 3) throw new Error("Consecutive delivery errors")
        if (outcome !== "failed") await client.telegramContact.updateMany({
          where: { telegramId }, data: outcome === "blocked" ? { blocked: true } : { lastBroadcastAt: new Date() },
        })
        if ((i+1) % 100 === 0) await checkpoint()
      }
    } finally { await checkpoint() }
    console.log("Completed", campaignId, "skipped", skipped)
  } finally { await client.$disconnect() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error("Campaign stopped", error.code === "P2002" ? "already reserved" : error.name)
    process.exitCode = 1
  })
}
