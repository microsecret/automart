import assert from "node:assert/strict"
import test from "node:test"
// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { collectRegionCells, splitIntoGrid, splitIntoQuarters } from "../src/lib/fuel-region-cells.ts"

// Размеры регионов — из боевого списка: Уфа, «Юг России», «Север Сибири».

const UFA = { lat1: 54.50, lon1: 55.60, lat2: 55.00, lon2: 56.40 }
const NORTH = { lat1: 58.00, lon1: 60.00, lat2: 67.00, lon2: 95.00 }

test("прямоугольник режется на клетки не длиннее заданной стороны", () => {
  const cells = splitIntoGrid(NORTH, 12)
  assert.equal(cells.length, 3) // 9° по широте и 35° по долготе → одна полоса и три клетки
  for (const cell of cells) {
    assert.ok(cell.lat2 - cell.lat1 <= 12.0001)
    assert.ok(cell.lon2 - cell.lon1 <= 12.0001)
  }
})

test("маленький город остаётся одной клеткой", () => {
  assert.deepEqual(splitIntoGrid(UFA, 12), [UFA])
})

test("четверти покрывают клетку без дыр", () => {
  const quarters = splitIntoQuarters({ lat1: 0, lon1: 0, lat2: 1, lon2: 2 })
  assert.equal(quarters.length, 4)
  const area = quarters.reduce((sum, part) => sum + (part.lat2 - part.lat1) * (part.lon2 - part.lon1), 0)
  assert.equal(area, 2)
})

/* Источник с потолком выдачи: отдаёт регулярную сетку точек и обрезает её
   до maxItems — ровно как ГдеБЕНЗ на шести тысячах и Т-Банк на трёхстах.
   Сетка привязана к глобальным индексам, а не к углу клетки: иначе при
   дроблении точки на границе получали бы разные ключи и считались
   разными. */
function makeSource(options: { maxItems: number; step: number }) {
  const requests: Array<{ lat1: number; lon1: number; lat2: number; lon2: number }> = []
  const epsilon = 1e-9

  const fetchCell = async (cell: { lat1: number; lon1: number; lat2: number; lon2: number }) => {
    requests.push(cell)
    const items: Array<{ id: string; lat: number; lon: number }> = []
    const latFrom = Math.ceil(cell.lat1 / options.step - epsilon)
    const latTo = Math.floor(cell.lat2 / options.step + epsilon)
    const lonFrom = Math.ceil(cell.lon1 / options.step - epsilon)
    const lonTo = Math.floor(cell.lon2 / options.step + epsilon)
    for (let latIndex = latFrom; latIndex <= latTo; latIndex += 1) {
      for (let lonIndex = lonFrom; lonIndex <= lonTo; lonIndex += 1) {
        items.push({
          id: `${latIndex}:${lonIndex}`,
          lat: latIndex * options.step,
          lon: lonIndex * options.step,
        })
      }
    }
    return { items: items.slice(0, options.maxItems), saturated: items.length > options.maxItems }
  }

  return { requests, fetchCell }
}

test("ответ, упёршийся в потолок, дробится до полного покрытия", async () => {
  const source = makeSource({ maxItems: 300, step: 0.05 })

  const result = await collectRegionCells({
    box: { lat1: 55.0, lon1: 55.0, lat2: 55.5, lon2: 55.5 },
    maxSpanDegrees: 0.5,
    maxItems: 300,
    maxDepth: 4,
    fetchCell: source.fetchCell,
    keyOf: (item) => item.id,
  })

  assert.equal(result.complete, true)
  assert.equal(result.failedCells, 0)
  assert.equal(result.saturatedCells, 0)
  // 0,5° с шагом 0,05 — это 11 × 11 = 121 точка, и в одну клетку она влезает.
  assert.equal(result.items.length, 121)
  assert.ok(source.requests.length >= 1)
})

test("густая клетка дробится на четверти, и ни одна точка не теряется", async () => {
  // Шаг 0,02° даёт 51 × 51 = 2601 точки на клетку — втрое больше потолка.
  const source = makeSource({ maxItems: 300, step: 0.02 })

  const result = await collectRegionCells({
    box: { lat1: 55.0, lon1: 55.0, lat2: 55.5, lon2: 55.5 },
    maxSpanDegrees: 0.5,
    maxItems: 300,
    maxDepth: 4,
    fetchCell: source.fetchCell,
    keyOf: (item) => item.id,
  })

  assert.equal(result.complete, true)
  assert.equal(result.items.length, 26 * 26)
  assert.ok(source.requests.length > 1)
})

test("сорванная клетка не отменяет регион, но делает ответ неполным", async () => {
  const source = makeSource({ maxItems: 300, step: 0.05 })
  let calls = 0

  const result = await collectRegionCells<{ id: string; lat: number; lon: number }>({
    box: { lat1: 55.0, lon1: 55.0, lat2: 55.5, lon2: 56.0 },
    maxSpanDegrees: 0.5,
    maxItems: 300,
    maxDepth: 2,
    keyOf: (item) => item.id,
    fetchCell: async (cell) => {
      calls += 1
      if (calls === 1) throw new Error("Источник не ответил вовремя")
      return source.fetchCell(cell)
    },
  })

  assert.equal(result.complete, false)
  assert.equal(result.failedCells, 1)
  assert.deepEqual(result.errors, ["Источник не ответил вовремя"])
  // Вторая половина региона собрана: пустой ответ не должен стирать всё.
  assert.ok(result.items.length > 0)
})

test("пустой регион считается полным ответом", async () => {
  const result = await collectRegionCells<{ id: string }>({
    box: UFA,
    maxSpanDegrees: 12,
    maxItems: 6000,
    keyOf: (item) => item.id,
    fetchCell: async () => ({ items: [], saturated: false }),
  })

  assert.equal(result.complete, true)
  assert.equal(result.items.length, 0)
  assert.equal(result.cells, 1)
})
