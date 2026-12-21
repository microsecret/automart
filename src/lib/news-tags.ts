import { headlineModels } from "./news-models"
import { cache } from "react"
import { prisma } from "@/lib/prisma"
import { slugify } from "./news"
import { parseNewsTags, buildTopicIndex } from "./news-topics"
export { parseNewsTags, type NewsTag } from "./news-topics"

function topicTags(row: { title: string; tags: string | null }) {
  return [...parseNewsTags(row.tags), ...headlineModels(row.title).map(m => m.label)]
}

async function loadTopics() {
  const rows = await prisma.news.findMany({
    where: { publishedAt: { lte: new Date() } },
    select: { id: true, tags: true, title: true },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
  })
  return buildTopicIndex(rows.map(row => ({ id: row.id, tags: JSON.stringify(topicTags(row)) })))
}

let pending: ReturnType<typeof loadTopics> | undefined
let expires = 0

export function invalidateNewsTopics() {
  pending = undefined
  expires = 0
}

// Share one in-flight read across requests and one snapshot across metadata and body.
const topicIndex = cache(async () => {
  if (pending && Date.now() < expires) return pending
  const request = loadTopics()
  pending = request
  expires = Date.now() + 5 * 60_000
  try {
    return await request
  } catch (error) {
    if (pending === request) invalidateNewsTopics()
    throw error
  }
})

export async function articleTopics(tags: string[]) {
  if (!tags.length) return []
  const topics = await topicIndex()
  return [...new Set(tags.map(slugify))].filter(slug => topics.has(slug))
}

export async function listNewsTags() {
  return [...(await topicIndex()).values()].map(item => item.tag).sort((a,b) => b.count - a.count)
}

export async function findNewsTag(slug: string) {
  return (await topicIndex()).get(slug)?.tag ?? null
}

export async function listNewsByTag(slug: string) {
  const entry = (await topicIndex()).get(slug)
  if (!entry) return { tag: null, articles: [] }
  const articles = await prisma.news.findMany({
    where: { id: { in: entry.ids }, publishedAt: { lte: new Date() } },
    select: { id: true, slug: true, title: true, excerpt: true, imageUrl: true, publishedAt: true, tags: true },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
  })
  return {
    tag: entry.tag,
    articles: articles.filter(row => topicTags(row).some(t => slugify(t) === slug)),
  }
}

/** Человекочитаемая подпись: «автоизКитая» → «Авто из Китая». */
export function formatTagLabel(tag: string) {
  const spaced = tag
    .replace(/([а-яё])([А-ЯЁ])/g, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
  return spaced.charAt(0).toLocaleUpperCase("ru-RU") + spaced.slice(1)
}
