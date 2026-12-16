// @ts-expect-error Node's strip-types test runner requires the explicit extension.
import { slugify } from "./news.ts"

const generic = new Set(["авто", "автоновости", "автомобили", "авторынок", "новинки", "автомобиль"].map(slugify))

export type NewsTag = { tag: string; slug: string; count: number }

export function parseNewsTags(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw)
    const tags: unknown = Array.isArray(value) ? value : value?.tags
    return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string" && !!tag.trim()) : []
  } catch {
    return []
  }
}

// Input is ordered newest first. Keep only IDs needed for the first page,
// but count matching articles across the entire published archive.
export function buildTopicIndex(rows: { id: string; tags: string | null }[]) {
  const buckets = new Map<string, { ids: string[]; names: Map<string, number>; count: number }>()
  for (const row of rows) {
    const seen = new Set<string>()
    for (const raw of parseNewsTags(row.tags)) {
      const tag = raw.trim().replace(/^#/, "")
      const slug = slugify(tag)
      if (!slug || seen.has(slug) || generic.has(slug)) continue
      seen.add(slug)
      const entry = buckets.get(slug) ?? { ids: [] as string[], names: new Map<string, number>(), count: 0 }
      if (entry.ids.length < 40) entry.ids.push(row.id)
      entry.count++
      entry.names.set(tag, (entry.names.get(tag) ?? 0) + 1)
      buckets.set(slug, entry)
    }
  }
  const topics = new Map<string, { tag: NewsTag; ids: string[] }>()
  for (const [slug, { ids, names, count }] of buckets) {
    if (count < 4) continue
    const tag = [...names].sort((a,b) => b[1] - a[1])[0][0]
    topics.set(slug, { tag: { tag, slug, count }, ids })
  }
  return topics
}

export function articleTitle(title: string, seoTitle: string | null) {
  const text = seoTitle === title + " — автоновости" ? title : seoTitle?.trim() || title
  return text.replace(/\s+[-–—]\s+КОЛЕСА\.ру\s+[-–—]\s+автомобильный журнал$/iu, "") || title
}

export function articleSummary(text: string) {
  // Strip decorative emoji at the beginning only. Preserve numbers, units and flags in the text.
  return text.trim().replace(/^(?:\p{Extended_Pictographic}[\uFE0F\u200D\p{Emoji_Modifier}]*\s*)+/u, "") || text.trim()
}

// Before the view-counter fix, Prisma also advanced updatedAt on every view.
// Do not advertise historical counter writes as editorial changes.
export function articleRevision(article: { publishedAt: Date; updatedAt: Date }) {
  if (article.updatedAt < new Date("2026-12-17T00:00:00Z") || article.updatedAt <= article.publishedAt) return undefined
  return article.updatedAt
}
