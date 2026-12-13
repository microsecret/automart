import { prisma } from "@/lib/prisma"
import { publicListingWhere } from "@/lib/listing-lifecycle"
import { cityFromSlug, toCitySlug } from "@/lib/fuel-city-slug"

export const cityMinimum = 3
export const publicCars = { vehicleType: "CAR", listings: { some: publicListingWhere } }

export async function carCities() {
  const groups = await prisma.vehicle.groupBy({
    by: ["location"], where: publicCars, _count: { _all: true }, _min: { price: true },
  })
  return groups.flatMap(({ location, _count, _min }) => {
    if (!location || _count._all < cityMinimum) return []
    const slug = toCitySlug(location)
    if (!slug || cityFromSlug(slug) !== location) return []
    return [{ city: location, minimum: _min.price, count: _count._all, href: `/category/cars/${slug}` }]
  }).sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, "ru"))
}
