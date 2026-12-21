import test from "node:test"
import assert from "node:assert/strict"
import { headlineModels } from "../src/lib/news-models.ts"

const names = title => headlineModels(title).map(m => m.label)
test("model names require a matching brand and whole words", () => {
  assert.deepEqual(names("Рио и Веста, Kia RioX, BMW X55"), [])
  assert.deepEqual(names("Киа Рио или Toyota Camry? КИА РИО"), ["Kia Rio", "Toyota Camry"])
})
test("longest model and original catalog key", () => {
  const [match] = headlineModels("Лада Веста SW — обзор")
  assert.equal(match.label, "Lada Vesta SW")
  assert.equal(match.brand, "Lada (ВАЗ)")
})
