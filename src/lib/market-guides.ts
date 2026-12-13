import { unstable_cache } from "next/cache"
import { cache } from "react"
import { prisma } from "@/lib/prisma"
import { buildPublicAuctionPolicy } from "@/lib/auction-public-catalog"
import { AUCTION_LANDING_COUNTRIES } from "@/lib/auction-landing-routes"
import { auctionMakeLabel, normalizeAuctionModel } from "@/lib/auction-normalization"
import { slugify } from "@/lib/news"
import { enoughYears, sampleSummary, guideLabel } from "@/lib/market-sample"

function publicOffers() {
  return { ...buildPublicAuctionPolicy().where, finalPrice: { gt: 0 } }
}

async function discover() {
  const rows = await prisma.auctionListing.groupBy({
    by: ["country", "make", "model", "year"], where: publicOffers(), _count: { _all: true },
  })
  const groups = new Map<string, { country: string; make: string; model: string; counts: number[] }>()
  for (const { country, make, model, _count } of rows) {
    const key = JSON.stringify([country, make, model])
    const group = groups.get(key) ?? { country, make, model, counts: [] as number[] }
    group.counts.push(_count._all)
    groups.set(key, group)
  }
  const seen = new Set<string>()
  return Array.from(groups.values()).flatMap(({ country, make, model, counts }) => {
    const origin = AUCTION_LANDING_COUNTRIES[country]
    if (!origin || !enoughYears(counts)) return []
    const name = guideLabel(make, normalizeAuctionModel(model))
    if (!name) return []
    const car = auctionMakeLabel(make) + " " + name
    const slug = "ceny-" + origin.slug + "-" + slugify(car)
    return [{ slug, country, make, model, car, origin: origin.genitive, count: counts.reduce((a,b) => a+b,0) }]
  }).sort((a,b) => b.count - a.count || a.model.localeCompare(b.model)).filter(item => {
    if (seen.has(item.slug)) return false
    seen.add(item.slug)
    return true
  })
}

// Only public aggregates are cached. Validate actual offers again before showing links.
export const marketGuides = unstable_cache(discover, ["market-guides-v1"], { revalidate: 1800 })

export const modelGuide = cache(async (slug: string) => {
  const guide = (await marketGuides()).find(g => g.slug === slug)
  if (!guide) return null
  const { country, make, model } = guide
  const offers = await prisma.auctionListing.findMany({
    where: { ...publicOffers(), country, make, model },
    select: { id: true, year: true, finalPrice: true, mileage: true },
    orderBy: { id: "asc" },
  })
  const all = sampleSummary(offers)
  const years = [...new Set(offers.map(o => o.year))].sort((a,b) => b-a).map(year => ({
    year, ...sampleSummary(offers.filter(o => o.year === year))!,
  }))
  if (!all || !enoughYears(years.map(y => y.size))) return null
  return { ...guide, all, years: years.filter(y => y.size >= 5) }
})
