import assert from "node:assert/strict"
import test from "node:test"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { historyDemo, parseHistoryIdentifier, sectionStatus } from "../src/lib/vehicle-history.ts"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { collectVehicleHistory } from "../src/lib/vehicle-history-server.ts"

const vin = "1HGCM82633A004352"
const plate = "А123ВС77"
const vpic = { Results: [{
  VIN: vin, Make: "HONDA", Model: "Accord", ModelYear: "2003", DisplacementL: "2.998832712", ErrorCode: "0", ownerName: "hidden",
}] }

test("normalizes a VIN and a Russian plate and rejects malformed input", () => {
  assert.deepEqual(parseHistoryIdentifier(" 1hgcm82633a004352 "), { type: "vin", value: vin })
  assert.deepEqual(parseHistoryIdentifier("a123 bc 77"), { type: "plate", value: plate })
  assert.equal(parseHistoryIdentifier("../api"), null)
  assert.equal(parseHistoryIdentifier("1HGCM82633A00435I"), null)
  assert.equal(parseHistoryIdentifier("Z123BC77"), null)
})

test("provides technical facts in the public profile and distinguishes unchecked history", async () => {
  const report = await collectVehicleHistory({ type: "vin", value: vin }, { decode: async () => vpic })
  assert.equal(report.sections.specs[0].status, "found")
  assert.deepEqual(report.sections.specs[0].fields?.find(({ label }) => label === "Объём двигателя, л"), {
    label: "Объём двигателя, л", value: "3",
  })
  assert.equal(sectionStatus(report.sections.traffic), "not_checked")
  assert.equal(sectionStatus(report.sections.finance), "not_checked")
  assert.doesNotMatch(JSON.stringify(report), /ownerName|hidden/)
})

test("a plate does not trigger technical or registry requests unless its VIN is matched", async () => {
  for (const result of [
    { success: 1, licensePlate: "А123ВС78", vin },
    { success: 1, licensePlate: plate, vin: "wrong" },
    { success: 0, status: "not_found" },
  ]) {
    const calls: string[] = []
    const report = await collectVehicleHistory({ type: "plate", value: plate }, {
      decode: async () => { calls.push("decode"); return vpic },
      registry: async (method) => { calls.push(method); return result },
    })
    assert.equal(report.vin, null)
    assert.equal(sectionStatus(report.sections.traffic), "not_checked")
    assert.deepEqual(calls, ["gos2vin"])
  }
})

test("matching a plate fans out four VIN checks without waiting for each result", async () => {
  const calls: string[] = []
  let complete!: () => void
  const barrier = new Promise<void>((resolve) => { complete = resolve })
  const pending = collectVehicleHistory({ type: "plate", value: plate }, {
    decode: async (value) => {
      assert.equal(value, vin)
      calls.push("decode")
      await barrier
      return vpic
    },
    registry: async (method, value) => {
      calls.push(method)
      if (method === "gos2vin") {
        assert.equal(value, plate)
        return { success: 1, licensePlate: "A123BC77", vin, sts: "never shared" }
      }
      assert.equal(value, vin)
      await barrier
      if (method === "accidents") return { success: 1, query: { vin }, hasAccidents: true, found: 1, records: [{ date: "2020-12-24", type: "Столкновение" }] }
      if (method === "pledge") return { success: 1, query: { vin }, found: 0, active_count: 0 }
      throw new Error("registry timeout")
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  try {
    assert.deepEqual(calls, ["gos2vin", "decode", "accidents", "score", "pledge"])
  } finally {
    complete()
  }
  const report = await pending
  assert.equal(report.vin, vin)
  assert.deepEqual(report.sections.traffic.map((check) => check.status), ["found", "unavailable"])
  assert.deepEqual(report.sections.finance.map((check) => check.status), ["empty", "not_checked"])
  assert.doesNotMatch(JSON.stringify(report), /never shared|registry timeout/)
})

test("never marks absent, mismatched or failed source responses as clean", async () => {
  const report = await collectVehicleHistory({ type: "vin", value: vin }, {
    decode: async () => ({ Results: [{ ...vpic.Results[0], VIN: "WVWZZZ1JZ3W386752" }] }),
    registry: async (method) => {
      if (method === "score") return { success: 1, found: 0, restrictions: [], searches: [] }
      if (method === "accidents") return { success: 1, query: { vin }, notInArchive: true, found: 0, hasAccidents: false }
      return { success: 1, query: { vin }, found: 0, active_count: 1 }
    },
  })
  assert.equal(sectionStatus(report.sections.specs), "unavailable")
  assert.equal(sectionStatus(report.sections.traffic), "unavailable")
  assert.equal(report.sections.finance[0].status, "unavailable")
  assert.equal(sectionStatus([]), "not_checked")
  assert.equal(historyDemo.demo, true)
})
