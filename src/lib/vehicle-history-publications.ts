import type { Prisma } from "@prisma/client"
import { formatDate, formatMileage, formatPrice } from "@/lib/format"
import { publicListingWhere } from "@/lib/listing-lifecycle"
import { parseMarketplaceImages } from "@/lib/media-url"
import { prisma } from "@/lib/prisma"
import type { HistoryCheck, HistoryIdentifier } from "@/lib/vehicle-history"
import { findArchivedPublications } from "@/lib/vehicle-history-archive"
import { searchAtcAuctions } from "@/lib/vehicle-history-atc"
import { searchMetsAuctions } from "@/lib/vehicle-history-auction-search"
import { searchFabrikantAuctions, searchRtsAuctions } from "@/lib/vehicle-history-auction-catalogs"
import { matchPublicVehicle, plateSearchKeys } from "@/lib/vehicle-history-public-identifiers"
import { searchRadAuctions } from "@/lib/vehicle-history-rad"
import { searchRuTrade } from "@/lib/vehicle-history-ru-trade"
import { findTorgiPublications } from "@/lib/vehicle-history-torgi"

const marketplace = "Объявления LeWheel"
const publicListingSelect = {
  price: true, publishedAt: true,
  vehicle: { select: { id: true, make: true, model: true, year: true, mileage: true, images: true, vin: true } },
} as const satisfies Prisma.ListingSelect

function listingCheck(listing: Prisma.ListingGetPayload<{ select: typeof publicListingSelect }>, query: HistoryIdentifier, summary: string, archivedVin?: string): HistoryCheck | null {
  const { vehicle } = listing
  if (!vehicle) return null
  const photos = [...new Set(parseMarketplaceImages(vehicle.images)?.filter((url) =>
    /^\/uploads\/(?:[\w-]+\/)*[\w.-]+\.(?:avif|jpe?g|png|webp)$/i.test(url)) ?? [])].slice(0, 3)
  const mileage = vehicle.mileage != null && Number.isSafeInteger(vehicle.mileage) && vehicle.mileage >= 0 && vehicle.mileage <= 9_999_999
    ? vehicle.mileage : undefined
  const vehicleName = `${vehicle.make} ${vehicle.model} · ${vehicle.year}`
  return {
    title: vehicleName,
    vehicleName,
    source: marketplace, status: "found", summary, archivedVin, searchedBy: query.type,
    mileage: mileage === undefined ? undefined : { km: mileage, kind: "listing" },
    observedOn: listing.publishedAt?.toISOString().slice(0, 10),
    fields: [
      { label: "Цена в объявлении", value: formatPrice(listing.price) },
      ...(mileage == null ? [] : [{ label: "Пробег со слов продавца", value: formatMileage(mileage) }]),
      ...(listing.publishedAt ? [{ label: "Дата публикации", value: formatDate(listing.publishedAt) }] : []),
      ...(archivedVin ? [{ label: "VIN из объявления", value: archivedVin }] : []),
    ],
    evidence: {
      href: `/listings/vehicle/${encodeURIComponent(vehicle.id)}`, label: "Карточка объявления",
      ...(photos.length ? { photos: photos.map((src, index) => ({ src, caption: `Фото ${index + 1} из объявления продавца` })) } : {}),
    },
  }
}

export async function findExternalPublications(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const [torgi, mets, atc, rad, fabrikant, rts, ruTrade, archive] = await Promise.all([
    findTorgiPublications(query), searchMetsAuctions(query), searchAtcAuctions(query),
    searchRadAuctions(query), searchFabrikantAuctions(query), searchRtsAuctions(query), searchRuTrade(query), findArchivedPublications(query),
  ])
  return [...torgi, ...mets, ...atc, ...rad, ...fabrikant, ...rts, ...ruTrade, ...archive]
}

async function findListingsByPlate(plate: HistoryIdentifier): Promise<HistoryCheck[]> {
  const title = "Публичные объявления"
  const limit = 8
  try {
    const keys = plateSearchKeys(plate.value)
    const candidates = await prisma.listing.findMany({
      where: {
        ...publicListingWhere, archivedAt: null, vehicle: { is: { vehicleType: "CAR" } },
        OR: keys.flatMap((key) => [
          { description: { contains: key } },
          { vehicle: { is: { description: { contains: key } } } },
        ]),
      },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      take: limit + 1,
      select: {
        ...publicListingSelect, description: true,
        vehicle: { select: { ...publicListingSelect.vehicle.select, description: true } },
      },
    })
    const moreMatches = candidates.length > limit ? true : undefined
    const checks = candidates.slice(0, limit).flatMap((listing): HistoryCheck[] => {
      const text = [listing.description, listing.vehicle?.description].filter(Boolean).join("\n")
      const match = matchPublicVehicle(text, plate, listing.vehicle?.vin)
      if (!match) return []
      const check = listingCheck(listing, plate, "Продавец указал этот госномер в открытом объявлении.", match.archivedVin)
      return check ? [{ ...check, moreMatches }] : []
    })
    if (checks.length) return checks
    return [{
      title, source: marketplace, status: moreMatches ? "not_checked" : "empty", moreMatches,
      summary: moreMatches ? "Найдены текстовые совпадения. В просмотренных объявлениях госномер не подтверждён."
        : "В текущих объявлениях LeWheel не найден этот явно указанный госномер.",
    }]
  } catch {
    return [{ title, source: marketplace, status: "unavailable", summary: "Каталог объявлений не ответил." }]
  }
}

export async function findPlatePublications(plate: HistoryIdentifier): Promise<HistoryCheck[]> {
  const [external, listings] = await Promise.all([findExternalPublications(plate), findListingsByPlate(plate)])
  return [...listings, ...external]
}

export async function findVehiclePublications(vin: string): Promise<HistoryCheck[]> {
  const query = { type: "vin", value: vin } as const
  const variants = [vin, vin.toLowerCase()]
  const [listingResult, externalResult] = await Promise.allSettled([
    prisma.listing.findFirst({
      where: { ...publicListingWhere, archivedAt: null, vehicle: { is: { vin: { in: variants } } } },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      select: {
        ...publicListingSelect, description: true,
        vehicle: { select: { ...publicListingSelect.vehicle.select, description: true } },
      },
    }),
    findExternalPublications(query),
  ])
  const results: HistoryCheck[] = []
  const listing = listingResult.status === "fulfilled" ? listingResult.value : null
  const publicListing = listing ? listingCheck(listing, query, "В карточке автомобиля указан этот VIN.") : null
  if (publicListing) {
    const text = [listing?.description, listing?.vehicle?.description].filter(Boolean).join("\n")
    const plate = matchPublicVehicle(text, { type: "vin", value: vin }, listing?.vehicle?.vin)?.archivedPlate
    if (plate) {
      publicListing.archivedPlate = plate
      publicListing.fields?.push({ label: "Госномер из объявления", value: plate })
    }
    results.push(publicListing)
  } else {
    results.push({
      title: "Публичные объявления", source: marketplace,
      status: listingResult.status === "fulfilled" ? "empty" : "unavailable",
      summary: listingResult.status === "fulfilled" ? "Среди текущих объявлений LeWheel совпадений по VIN нет." : "Каталог объявлений не ответил.",
    })
  }

  if (externalResult.status === "fulfilled") results.push(...externalResult.value)
  return results
}
