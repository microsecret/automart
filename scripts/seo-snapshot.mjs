import { PrismaClient } from "@prisma/client"
import { rename, writeFile } from "node:fs/promises"
import { articleDemand } from "./seo-demand.mjs"
import { validTopic } from "./editorial-core.mjs"

const prisma = new PrismaClient()
const dir = "/var/lib/lewheel-seo"
try {
  if (!process.env.NEWS_IMPORT_TOKEN) throw Error("Editorial access unavailable")
  const response = await fetch("http://127.0.0.1:4001/api/news/editorial", {
    headers: { Authorization: "Bearer " + process.env.NEWS_IMPORT_TOKEN },
    redirect: "error", signal: AbortSignal.timeout(45000),
  })
  if (!response.ok) throw Error("Editorial response " + response.status)
  const guides = (await response.json()).filter(validTopic)
  const now = new Date()
  const since = new Date(+now - 30 * 86400000)
  const headlines = await prisma.news.findMany({
    where: { publishedAt: { lte: now } },
    select: { id: true, slug: true, title: true },
    orderBy: { publishedAt: "desc" },
  })
  const traffic = await prisma.visitEvent.groupBy({
    by: ["path"], where: { path: { startsWith: "/news/" }, trafficSource: "ORGANIC_SEARCH",
      createdAt: { gte: since, lte: now } },
    _count: { _all: true },
  })
  const report = articleDemand(headlines, new Map(traffic.map(t => [t.path, t._count._all])), guides)
  if (!report.models.length || !report.entries.length) throw Error("Empty source, keeping previous snapshot")
  await writeFile(dir + "/news.tmp", JSON.stringify(report), { mode: 0o600 })
  await rename(dir + "/news.tmp", dir + "/news.json")
  console.log({ articles: headlines.length, models: report.models.length,
    withTraffic: report.models.filter(m => m.organicEvents).length })
} finally {
  await prisma.$disconnect()
}
