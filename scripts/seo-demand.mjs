import { readFile } from "node:fs/promises"
import { modelQuery } from "./editorial-core.mjs"

export function mentions(title, model) {
  const words = s => " " + s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " "
  return words(title).includes(words(model))
}

export function articleDemand(headlines, visits, guides) {
  const entries = headlines.map(row => {
    const path = "/news/" + (row.slug || row.id)
    return { path, title: row.title, organicEvents: visits.get(path) || 0 }
  })
  const demand = new Map()
  for (const guide of guides) {
    const model = modelQuery(guide.car)
    if (demand.has(model)) continue
    const related = entries.filter(row => mentions(row.title, model))
    demand.set(model, {
      model, articles: related.length,
      organicEvents: related.reduce((n, row) => n + row.organicEvents, 0),
      ideas: ["сколько стоит " + model, "как выбрать " + model + " с пробегом", "запчасти для " + model],
    })
  }
  return { generated: Date.now(), models: [...demand.values()], entries }
}

export async function demandScores(path = "/var/lib/lewheel-seo/news.json") {
  try {
    const report = JSON.parse(await readFile(path, "utf8"))
    const age = Date.now() - report.generated
    if (!(age >= 0 && age < 3 * 86400000)) return new Map()
    return new Map(report.models.filter(m => Number.isSafeInteger(m.organicEvents) && m.organicEvents > 0)
      .map(m => [m.model, Math.min(4, Math.log1p(m.organicEvents))]))
  } catch {
    return new Map()
  }
}
