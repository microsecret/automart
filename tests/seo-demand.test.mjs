import test from "node:test"
import assert from "node:assert/strict"
import { articleDemand, mentions, demandScores } from "../scripts/seo-demand.mjs"

test("only exact model mentions receive organic events, once per article", () => {
  assert.equal(mentions("BMW X50", "BMW X5"), false)
  const report = articleDemand([{id:"x",title:"Сравнение BMW X5 и BMW X5"}, {id:"y",title:"BMW X50"}],
    new Map([["/news/x",3],["/news/y",9]]), [{car:"BMW X5 3.0"}, {car:"BMW X5 Diesel"}])
  assert.equal(report.models.length, 1)
  assert.equal(report.models[0].organicEvents, 3)
})
test("editor works without a snapshot", async () => {
  assert.equal((await demandScores("missing-snapshot.json")).size, 0)
})
