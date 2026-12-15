import test from "node:test"
import assert from "node:assert/strict"
import { hasUnreadSupport, isCurrentSupportSnapshot } from "../src/lib/support-inbox.ts"

const latest = new Date("2026-12-01T00:00:00.001Z")
const iso = latest.toISOString()
const earlier = new Date(+latest - 1).toISOString()

test("Пустые и закрытые обращения не создают уведомлений", () => {
  assert.equal(hasUnreadSupport("OPEN", 0, iso, null), false)
  assert.equal(hasUnreadSupport("CLOSED", 2, iso, null), false)
  assert.equal(hasUnreadSupport("OPEN", 2, iso, null), true)
  assert.equal(hasUnreadSupport("IN_PROGRESS", 2, iso, iso), false)
  assert.equal(hasUnreadSupport("WAITING_OPERATOR", 3, iso, earlier), true)
})

test("Нельзя подтвердить более новое сообщение старой отметкой", () => {
  assert.equal(isCurrentSupportSnapshot(iso, latest), true)
  for (const value of [earlier, undefined, null, "bad", new Date(+latest + 1).toISOString()]) {
    assert.equal(isCurrentSupportSnapshot(value, latest), false)
  }
})
