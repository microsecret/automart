import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import ts from "typescript"

async function fixture(free) {
  const calls = [], claims = new Set()
  const source = readFileSync(new URL("../src/lib/telegram-publications.ts", import.meta.url), "utf8")
  const key = "notice" + Math.random()
  globalThis[key] = {
    chatCity: () => "ufa", publicationCities: { ufa: { name: "Уфа", genitive: "Уфы" } },
    PUBLICATION_PLANS: { chat1: { rub: 300 } }, publicationAccessEnabled: () => true, ledgerScope: () => "ufa.chat",
    prisma: {
      $transaction: fn => fn({}),
      $executeRaw: (_, key) => { if (claims.has(key)) return 0; claims.add(key); return 1 },
    },
    recordPublication: (_, scope, user, key) => {
      calls.push(["ledger", key])
      return { allowed: free === null, usedAt: new Date(0), free, retryAt: new Date("2026-12-24T09:00Z") }
    },
    telegramApi: async (method, payload) => { calls.push([method, payload]); return { status: "member", message_id: 42 } },
    scheduleTelegramMessageCleanup: (...args) => calls.push(["cleanup", ...args]),
  }
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText.replace(/^import (\{.*\}) from .*;$/gm, 'const $1 = globalThis["' + key + '"];')
  const mod = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"))
  delete globalThis[key]
  const run = (id, registered) => mod.moderateCityPublication({
    chatId: "-1", userId: "17", messageId: id, album: "a", mention: '<a href="tg://user?id=17">Иван</a>',
    eligible: async () => registered, anonymousAdmin: false,
  })
  return { run, calls }
}

test("registration gate precedes ledger and a permitted post stays in chat", async () => {
  const f = await fixture(null)
  assert.equal(await f.run(1, false), false)
  assert.deepEqual(f.calls.map(x => x[0]), ["getChatMember"])
  assert.equal(await f.run(2, true), false)
  assert.equal(f.calls.at(-1)[0], "ledger")
})

for (const free of [true, false]) test("rejected album has one addressed five-minute notice, free=" + free, async () => {
  const { run, calls } = await fixture(free)
  const start = Date.now()
  await Promise.all([run(1, true), run(2, true)])
  const select = name => calls.filter(x => x[0] === name)
  assert.equal(select("deleteMessage").length, 2)
  assert.equal(new Set(select("ledger").map(x => x[1])).size, 1)
  assert.equal(select("sendMessage").length, 1)
  const payload = select("sendMessage")[0][1]
  assert.ok(payload.text.includes("tg://user?id=17"))
  assert.equal(payload.text.includes("300 ₽"), free)
  assert.match(payload.text, /12:00 МСК/)
  assert.match(payload.reply_markup.inline_keyboard[0][0].url, /ufa_tariffs/)
  assert.equal(select("cleanup").length, 1)
  const [, chat, id, at] = select("cleanup")[0]
  assert.deepEqual([chat, id], ["-1", 42])
  assert.ok(at >= start + 300000 && at <= Date.now() + 300000)
})
