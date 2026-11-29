import type { Prisma } from "@prisma/client"
import { buildPublicAuctionPolicy } from "@/lib/auction-public-catalog"
import { formatDate, formatMileage, formatPrice } from "@/lib/format"
import { publicListingWhere } from "@/lib/listing-lifecycle"
import { parseMarketplaceImages } from "@/lib/media-url"
import { prisma } from "@/lib/prisma"
import type { HistoryCheck, HistoryIdentifier } from "@/lib/vehicle-history"
import { findArchivedPublications } from "@/lib/vehicle-history-archive"
import { searchMetsAuctions } from "@/lib/vehicle-history-auction-search"
import { matchPublicVehicle, plateSearchKeys } from "@/lib/vehicle-history-public-identifiers"
import { findTorgiPublications } from "@/lib/vehicle-history-torgi"

const marketplace = "Объявления LeWheel"
const auctions = "Аукционный каталог LeWheel"
const publicListingSelect = {
  price: true, publishedAt: true,
  vehicle: { select: { id: true, make: true, model: true, year: true, mileage: true, images: true } },
} as const satisfies Prisma.ListingSelect

function listingCheck(listing: Prisma.ListingGetPayload<{ select: typeof publicListingSelect }>, summary: string, archivedVin?: string): HistoryCheck | null {
  const { vehicle } = listing
  if (!vehicle) return null
  const src = parseMarketplaceImages(vehicle.images)?.find((url) => /^\/uploads\/(?:[\w-]+\/)*[\w.-]+\.(?:avif|jpe?g|png|webp)$/i.test(url))
  const vehicleName = `${vehicle.make} ${vehicle.model} · ${vehicle.year}`
  return {
    title: vehicleName,
    vehicleName,
    source: marketplace, status: "found", summary, archivedVin,
    fields: [
      { label: "Цена в объявлении", value: formatPrice(listing.price) },
      ...(vehicle.mileage == null ? [] : [{ label: "Пробег со слов продавца", value: formatMileage(vehicle.mileage) }]),
      ...(listing.publishedAt ? [{ label: "Дата публикации", value: formatDate(listing.publishedAt) }] : []),
      ...(archivedVin ? [{ label: "VIN из объявления", value: archivedVin }] : []),
    ],
    evidence: {
      href: `/listings/vehicle/${encodeURIComponent(vehicle.id)}`, label: "Карточка объявления",
      ...(src ? { photo: { src, caption: "Фото из объявления продавца" } } : {}),
    },
  }
}

export async function findExternalPublications(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const [torgi, mets, archive] = await Promise.all([
    findTorgiPublications(query), searchMetsAuctions(query), findArchivedPublications(query),
  ])
  return [...torgi, ...mets, ...archive]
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
      const match = matchPublicVehicle(text, plate)
      if (!match) return []
      const check = listingCheck(listing, "Продавец указал этот госномер в открытом объявлении.", match.archivedVin)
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
  const variants = [vin, vin.toLowerCase()]
  const [listingResult, auctionResult, externalResult] = await Promise.allSettled([
    prisma.listing.findFirst({
      where: { ...publicListingWhere, archivedAt: null, vehicle: { is: { vin: { in: variants } } } },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      select: publicListingSelect,
    }),
    prisma.auctionListing.findMany({
      where: { AND: [buildPublicAuctionPolicy().where, { vin: { in: variants } }] },
      orderBy: [{ sourceLastSeenAt: "desc" }, { id: "asc" }],
      take: 3,
      select: { id: true, make: true, model: true, year: true, country: true, sourceLastSeenAt: true, mileage: true, lotNumber: true },
    }),
    findExternalPublications({ type: "vin", value: vin }),
  ])
  const results: HistoryCheck[] = []
  const publicListing = listingResult.status === "fulfilled" && listingResult.value
    ? listingCheck(listingResult.value, "Продавец указал этот VIN в открытом объявлении.") : null
  if (publicListing) {
    results.push(publicListing)
  } else {
    results.push({
      title: "Публичные объявления", source: marketplace,
      status: listingResult.status === "fulfilled" ? "empty" : "unavailable",
      summary: listingResult.status === "fulfilled" ? "Среди текущих объявлений LeWheel совпадений по VIN нет." : "Каталог объявлений не ответил.",
    })
  }

  if (auctionResult.status === "fulfilled" && auctionResult.value.length) {
    results.push(...auctionResult.value.map((lot, index): HistoryCheck => ({
      title: `${lot.make} ${lot.model} · ${lot.year} · лот ${index + 1}`,
      source: auctions,
      status: "found",
      summary: "В публичной карточке аукциона указан этот VIN. Наличие лота не подтверждает заключение сделки.",
      fields: [
        { label: "Рынок", value: lot.country },
        ...(lot.lotNumber ? [{ label: "Номер лота", value: lot.lotNumber }] : []),
        ...(lot.mileage == null ? [] : [{ label: "Пробег из карточки", value: formatMileage(lot.mileage) }]),
        ...(lot.sourceLastSeenAt ? [{ label: "Карточка подтверждена", value: formatDate(lot.sourceLastSeenAt) }] : []),
      ],
      evidence: { href: `/auctions/${encodeURIComponent(lot.id)}`, label: "Открыть лот и фотографии" },
    })))
  } else {
    results.push({
      title: "Публичные аукционные лоты", source: auctions,
      status: auctionResult.status === "fulfilled" ? "empty" : "unavailable",
      summary: auctionResult.status === "fulfilled" ? "В текущем аукционном каталоге совпадений по VIN нет." : "Аукционный каталог не ответил.",
    })
  }
  if (externalResult.status === "fulfilled") results.push(...externalResult.value)
  return results
}
