import assert from "node:assert/strict"
import test from "node:test"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { REFERRAL_SHARE_TEXT, buildFuelReferralPost } from "../src/lib/fuel-referral-post.ts"

const POST = buildFuelReferralPost({ siteUrl: "https://lewheel.ru", botUsername: "lewheelbot" })

test("в сообщении есть ситуация, польза и просьба — в этом порядке", () => {
  const situation = POST.text.indexOf("Лимиты")
  const benefit = POST.text.indexOf("стал удобнее")
  const ask = POST.text.indexOf("Перешлите")
  assert.ok(situation > 0, "ситуация должна быть в начале")
  assert.ok(benefit > situation, "польза идёт после ситуации")
  assert.ok(ask > benefit, "просьба — в конце, когда польза уже понятна")
})

test("про улучшения сказано, но без источников данных", () => {
  assert.match(POST.text, /обновляется чаще/)
  assert.match(POST.text, /наличие, лимиты и цены/)
  // Названия источников и способы сбора — не для рассылки.
  for (const word of ["ГдеБЕНЗ", "ГдеЗаправка", "Т-Банк", "скрейпер", "парсер", "прокси"]) {
    assert.equal(POST.text.includes(word), false, `в тексте не должно быть «${word}»`)
  }
})

test("очередей касаемся дважды: в проблеме и в призыве", () => {
  assert.match(POST.text, /очереди впустую/)
  assert.match(POST.text, /убер[её]м|убер[её]ть/i)
  assert.match(POST.text, /пустые очереди/)
})

test("мини-приложение — первой кнопкой, сайт — второй", () => {
  assert.equal(POST.buttons[0].url, "https://t.me/lewheelbot?startapp=fuel")
  assert.equal(POST.buttons[1].url, "https://lewheel.ru/services/fuel-map?from=telegram")
})

test("кнопка пересылки несёт ссылку на карту и короткий текст", () => {
  const share = POST.buttons[2].url
  assert.ok(share.startsWith("https://t.me/share/url?"))
  assert.ok(share.includes(encodeURIComponent("https://lewheel.ru/services/fuel-map?from=telegram")))
  assert.ok(share.includes(encodeURIComponent(REFERRAL_SHARE_TEXT)))
})

test("без имени бота остаются сайт и пересылка", () => {
  const withoutBot = buildFuelReferralPost({ siteUrl: "https://lewheel.ru", botUsername: null })
  assert.equal(withoutBot.buttons.length, 2)
  assert.ok(withoutBot.buttons.every((button) => !button.url.includes("t.me/lewheelbot")))
})

test("текст влезает в лимит Telegram и не ломает HTML", () => {
  assert.ok(POST.text.length < 4_000)
  // Угловые скобки допустимы только в тегах <b>.
  const withoutTags = POST.text.replace(/<\/?b>/g, "")
  assert.equal(withoutTags.includes("<"), false)
  assert.equal(withoutTags.includes(">"), false)
})

test("каждая кнопка подписана и ведёт по https", () => {
  for (const button of POST.buttons) {
    assert.ok(button.text.trim().length > 0)
    assert.ok(button.url.startsWith("https://"))
  }
})
