import { timingSafeEqual } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { marketGuides, modelGuide } from "@/lib/market-guides"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

// The local editor gets the same public sample as the guide. Never send raw
// sessions, queries, imported article bodies or user profiles to the model.
export async function GET(request: NextRequest) {
  const secret = process.env.NEWS_IMPORT_TOKEN
  const supplied = Buffer.from(request.headers.get("authorization") || "")
  const expected = Buffer.from("Bearer " + secret)
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new NextResponse(null, { status: 401 })
  }
  const slug = request.nextUrl.searchParams.get("slug")
  if (slug) {
    const row = await modelGuide(slug)
    if (!row) return new NextResponse(null, { status: 404 })
    const { car, origin, all, years } = row
    return NextResponse.json({ slug, car, origin, all, years }, { headers: { "Cache-Control": "no-store" } })
  }
  const since = new Date(Date.now() - 30 * 86400000)
  const [guides, traffic, headlines, organic] = await Promise.all([
    marketGuides(),
    prisma.visitEvent.groupBy({
      by: ["path"], where: { path: { startsWith: "/guides/ceny-" }, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.news.findMany({
      where: { publishedAt: { gte: since, lte: new Date() }, sourceChannel: { not: null } },
      orderBy: { publishedAt: "desc" }, take: 1000, select: { title: true, views: true },
    }),
    prisma.visitEvent.groupBy({
      by: ["path"], where: { path: { startsWith: "/guides/ceny-" }, trafficSource: "ORGANIC_SEARCH", createdAt: { gte: since } },
      _count: { _all: true },
    }),
  ])
  const search = new Map(organic.map(t => [t.path, t._count._all]))
  const views = new Map(traffic.map(t => [t.path, t._count._all]))
  return NextResponse.json(guides.map(({ slug, car, origin, count }) => ({
    slug, car, origin, count, organic: search.get("/guides/" + slug) || 0, visits: views.get("/guides/" + slug) || 0,
    newsViews: headlines.reduce((total, h) => total + (h.title.toLowerCase().includes(car.toLowerCase()) ? h.views : 0), 0),
  })), { headers: { "Cache-Control": "no-store" } })
}
