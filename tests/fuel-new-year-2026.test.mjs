import { test } from "node:test"
import assert from "node:assert/strict"
import { message, pacedSender } from "../scripts/fuel-new-year-2026.mjs"

test("Памятка и кнопки ведут на карту без персональных ссылок", () => {
  const keys = message.reply_markup.inline_keyboard.flat()
  assert.equal(keys.at(-1).callback_data, "fuel_ny26_like")
  const buttons = keys.filter(b => b.url).map(b => new URL(b.url))
  assert.equal(buttons.length, 5)
  assert.equal(buttons[0].href, "https://t.me/lewheelbot?startapp=fuel")
  assert.equal(buttons[1].href, "https://lewheel.ru/services/fuel-map")
  assert.equal(buttons[2].searchParams.get("url"), buttons[0].href)
  assert.ok(buttons[3].searchParams.get("text").includes(buttons[1].href))
  assert.equal(buttons[4].searchParams.get("url"), buttons[1].href)
  assert.ok(message.text.length < 4096)
  assert.equal(message.text.replace(/<b>[^<>]+<\/b>/g, "").includes("<"), false)
  for (const label of ["Внести данные", "Добавить цены, очередь и снимок", "Отправить"]) assert.ok(message.text.includes(label))
})

test("Лимит включает отказы и повтор после retry_after", async () => {
  let now = 0
  const starts = []
  const send = pacedSender(async () => {
    starts.push(now)
    if (starts.length === 6) return { error_code: 429, parameters: { retry_after: 3 } }
    if (starts.length === 8) return { description: "bot was blocked by the user" }
    if (starts.length === 10) return { ok: false }
    return { ok: true }
  }, () => now, async ms => { now += ms })
  const results = []
  for (let i=0; i<20; i++) results.push(await send(i))
  assert.equal(starts.length, 21)
  assert.ok(starts[6]-starts[5] >= 3000)
  for (let i=5; i<starts.length; i++) assert.ok(starts[i]-starts[i-5] >= 1000)
  assert.equal(results.filter(r=>r==="delivered").length, 18)
  assert.ok(results.includes("blocked"))
  assert.ok(results.includes("failed"))
})

import { handleFuelLike } from "../scripts/fuel-campaign-like.mjs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

test("Один голос на водителя в личке и группах при одновременных нажатиях", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "fuel-like-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const answers = []
  const query = { id: "a", data: "fuel_ny26_like", from: { id: 123 }, message: { chat: { type: "private", id: 123 } } }
  const run = q => handleFuelLike(q, dir, "test", async (method, body) => answers.push([method, body.text]))
  assert.equal(await run(undefined), false)
  assert.equal(await run({ ...query, data: "other" }), false)
  await run({ ...query, message: { chat: { type: "channel", id: -123 } } })
  await run({ ...query, from: { id: 124 } })
  assert.deepEqual(await readdir(dir), [])
  const group = { ...query, message: { chat: { type: "supergroup", id: -123 } } }
  await Promise.all([run(query), run(group)])
  assert.equal(answers.length, 4)
  assert.ok(answers.every(([m]) => m === "answerCallbackQuery"))
  assert.equal(answers.filter(([,s]) => s.includes("уже")).length, 1)
  assert.equal((await readdir(path.join(dir, query.data))).length, 1)
  await run({ ...group, from: { id: 124 } })
  await run({ ...query, message: { chat: { type: "group", id: -456 } } })
  assert.equal((await readdir(path.join(dir, query.data))).length, 2)
  assert.ok(answers.at(-1)[1].includes("уже"))
})
