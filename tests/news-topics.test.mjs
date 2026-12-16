import assert from "node:assert/strict"
import test from "node:test"
import { articleTitle, articleSummary, articleRevision, buildTopicIndex } from "../src/lib/news-topics.ts"

const rows = (n, tags, prefix = "a") => Array.from({length:n}, (_,i)=>({id:prefix+i, tags:JSON.stringify({ tags })}))

test("archive topics remain available outside the most recent 600 posts", () => {
  const topics = buildTopicIndex([...rows(601, ["авто"]), ...rows(4, ["Rivian"], "r")])
  assert.equal(topics.size, 1)
  assert.deepEqual(topics.get("rivian").ids, ["r0","r1","r2","r3"])
})

test("count each article once, preserve the common label and restrict the page to 40", () => {
  const topics = buildTopicIndex([...rows(48, ["BMW","bmw"]), ...rows(3, ["Kia","KIA"], "k")])
  assert.equal(topics.size, 1)
  assert.deepEqual(topics.get("bmw").tag, { tag: "BMW", count: 48, slug: "bmw" })
  assert.equal(topics.get("bmw").ids.length, 40)
  assert.equal(topics.get("bmw").ids.at(-1), "a39")
})

test("legacy arrays and malformed tags do not break the index", () => {
  const rows = ["null","{",null,...Array(4).fill('["Audi",false]')].map((tags,id)=>({id:String(id),tags}))
  assert.equal(buildTopicIndex(rows).get("audi").tag.count, 4)
})

test("metadata preserves editorial titles, figures and punctuation", () => {
  assert.equal(articleTitle("BMW", "BMW — автоновости"), "BMW")
  assert.equal(articleTitle("BMW", "Обзор BMW"), "Обзор BMW")
  assert.equal(articleSummary("⚡️  10 км — 5%"), "10 км — 5%")
  assert.equal(articleSummary("−30 °C"), "−30 °C")
})

test("legacy view timestamps are excluded from publication revisions", () => {
  const publishedAt = new Date("2026-01-01")
  assert.equal(articleRevision({publishedAt, updatedAt:new Date("2026-12-16")}), undefined)
  const updatedAt = new Date("2027-02-02")
  assert.equal(articleRevision({publishedAt,updatedAt}), updatedAt)
})
