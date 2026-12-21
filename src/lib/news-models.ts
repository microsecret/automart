// @ts-expect-error Node strip-types tests require an explicit extension.
import { ALL_BRANDS } from "./catalog.ts"

const aliases = new Map(Object.entries({
  лада: "lada", ваз: "lada", веста: "vesta", гранта: "granta", нива: "niva",
  ларгус: "largus", тойота: "toyota", камри: "camry",
  королла: "corolla", киа: "kia", рио: "rio", хендай: "hyundai", хёндэ: "hyundai",
  хундай: "hyundai", солярис: "solaris", бмв: "bmw", хавал: "haval", хавейл: "haval",
  джили: "geely", чери: "chery", рено: "renault", логан: "logan", дастер: "duster",
  шкода: "skoda", октавия: "octavia", фольксваген: "volkswagen", ниссан: "nissan",
}))

function words(text: string) {
  return (text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).map(w => aliases.get(w) ?? w)
}

type Match = { label: string; brand: string; model: string; tokens: string[] }
const byFirst = new Map<string, Match[]>()
for (const { name, models, category } of ALL_BRANDS) {
  if (category !== "cars") continue
  for (const model of models) {
    const label = name.split(" (")[0] + " " + model
    const tokens = words(label)
    const group = byFirst.get(tokens[0]) ?? []
    group.push({ label, brand: name, model, tokens })
    byFirst.set(tokens[0], group)
  }
}
for (const group of byFirst.values()) group.sort((a,b) => b.tokens.length - a.tokens.length)

export function headlineModels(headline: string) {
  const tokens = words(headline)
  const found = new Map<string, Match>()
  for (let i = 0; i < tokens.length && found.size < 3; i++) {
    const match = byFirst.get(tokens[i])?.find(m => m.tokens.every((word, j) => tokens[i+j] === word))
    if (match) {
      found.set(match.label, match)
      i += match.tokens.length - 1
    }
  }
  return [...found.values()]
}
