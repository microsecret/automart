import { prisma } from "@/lib/prisma"
import { cityFromSlug, toCitySlug } from "@/lib/fuel-city-slug"
import { PUBLIC_PART_WHERE } from "@/lib/parts-catalog-offers"
import { partCategorySlug } from "@/lib/part-category-slug"

export const minLocalParts = 3

export async function partMarkets(partType?: string) {
  const counts = await prisma.part.groupBy({
    by: ["partType", "location"],
    where: { ...PUBLIC_PART_WHERE, ...(partType ? { partType } : {}) },
    _count: { _all: true },
  })
  return counts.flatMap(row => {
    const category = partCategorySlug(row.partType)
    const city = toCitySlug(row.location)
    if (!category || !city || cityFromSlug(city) !== row.location || row._count._all < minLocalParts) return []
    return [{ city: row.location, count: row._count._all, href: `/parts-finder/${category}/${city}` }]
  }).sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, "ru"))
}
