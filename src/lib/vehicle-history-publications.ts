import { buildPublicAuctionPolicy } from "@/lib/auction-public-catalog"
import { formatDate, formatMileage, formatPrice } from "@/lib/format"
import { publicListingWhere } from "@/lib/listing-lifecycle"
import { parseMarketplaceImages } from "@/lib/media-url"
import { prisma } from "@/lib/prisma"
import type { HistoryCheck, HistoryIdentifier } from "@/lib/vehicle-history"
import { findArchivedPublications } from "@/lib/vehicle-history-archive"
import { searchMetsAuctions } from "@/lib/vehicle-history-auction-search"
import { findTorgiPublications } from "@/lib/vehicle-history-torgi"

const marketplace = "Объявления LeWheel"
const auctions = "Аукционный каталог LeWheel"

export async function findExternalPublications(query: HistoryIdentifier): Promise<HistoryCheck[]> {
  const [torgi, mets, archive] = await Promise.all([
    findTorgiPublications(query), searchMetsAuctions(query), findArchivedPublications(query),
  ])
  return [...torgi, mets, ...archive]
}

export async function findVehiclePublications(vin: string): Promise<HistoryCheck[]> {
  const variants = [vin, vin.toLowerCase()]
  const [listingResult, auctionResult, externalResult] = await Promise.allSettled([
    prisma.listing.findFirst({
      where: { ...publicListingWhere, archivedAt: null, vehicle: { is: { vin: { in: variants } } } },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      select: {
        price: true, publishedAt: true,
        vehicle: { select: { id: true, make: true, model: true, year: true, mileage: true, images: true } },
      },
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
  const vehicle = listingResult.status === "fulfilled" ? listingResult.value?.vehicle : null
  if (listingResult.status === "fulfilled" && listingResult.value && vehicle) {
    const listing = listingResult.value
    const src = parseMarketplaceImages(vehicle.images)?.find((url) => /^\/uploads\/(?:[\w-]+\/)*[\w.-]+\.(?:avif|jpe?g|png|webp)$/i.test(url))
    results.push({
      title: `${vehicle.make} ${vehicle.model} · ${vehicle.year}`,
      source: marketplace,
      status: "found",
      summary: "В опубликованной карточке продавец указал этот VIN. Цена, пробег и фото взяты из объявления.",
      fields: [
        { label: "Цена в объявлении", value: formatPrice(listing.price) },
        ...(vehicle.mileage == null ? [] : [{ label: "Пробег со слов продавца", value: formatMileage(vehicle.mileage) }]),
        ...(listing.publishedAt ? [{ label: "Дата публикации", value: formatDate(listing.publishedAt) }] : []),
      ],
      evidence: {
        href: `/listings/vehicle/${encodeURIComponent(vehicle.id)}`,
        label: "Открыть объявление",
        ...(src ? { photo: { src, caption: "Фото из объявления продавца" } } : {}),
      },
    })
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
