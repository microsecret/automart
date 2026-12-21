import { articleRevision } from "@/lib/news-topics"
import { buyerGuides } from "@/lib/buyer-guides"
import { marketGuides } from "@/lib/market-guides"
import { MetadataRoute } from "next"
import { prisma } from "@/lib/prisma"
import { newsHref } from "@/lib/news"
import { partMarkets } from "@/lib/part-local"
import { carCities } from "@/lib/car-cities"
import { getSiteUrl } from "@/lib/site-url"
import { buildPublicAuctionPolicy } from "@/lib/auction-public-catalog"
import { publicListingWhere } from "@/lib/listing-lifecycle"
import { listAuctionLandings } from "@/lib/auction-landing"
import { listNewsTags } from "@/lib/news-tags"
import { toCitySlug } from "@/lib/fuel-city-slug"
import { partCategorySlug } from "@/lib/part-category-slug"
import { CATALOG_REGIONS, catalogBrandsByRegion, catalogHref } from "@/lib/parts-catalog"
import { PRODUCT_GROUP_BY_KEY } from "@/lib/product-groups"
import { groupHref } from "@/lib/product-group-pages"
import { PUBLIC_PART_WHERE } from "@/lib/parts-catalog-offers"
import { CITY_COORDINATES } from "@/lib/cities"

export const revalidate = 1800

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteUrl()
  const now = new Date()

  // Статические страницы
  const staticPages = [
    /* Сравнение убрано: страница персональная — её содержимое зависит от
       того, что человек добавил, и в выдаче бесполезно. Она же закрыта в
       robots, и держать её здесь значило бы просить обойти то, что
       запрещено обходить.

       Отзывы добавлены: их ищут по названию сети и по имени продавца, а
       поисковик о странице не знал вовсе. */
    "", "/guides", ...buyerGuides.map(g => "/guides/" + g.slug),
    ...(await marketGuides().catch(() => [])).map(g => "/guides/" + g.slug),
    "/brands", "/news", "/about", "/help", "/reviews",
    "/category/cars", "/category/moto", "/category/trucks", "/category/special",
    "/category/water", "/category/air",
    "/services", "/services/advertising", "/services/valuation", "/services/history-check", "/services/smart-matching", "/services/safe-deal", "/services/legal-documents", "/services/fuel-map",
    "/sell", "/help/sell", "/help/safety", "/help/rules", "/help/support", "/legal/privacy", "/legal/terms",
    "/parts-finder", "/catalogs", "/avtotovary", "/auctions", "/forum",
    /* Участники форума: страница отвечает на запрос «кто отвечает на
       форуме» и ведёт вглубь, к профилям и темам. Поиск по форуму и
       список отслеживаемых сюда не идут — они закрыты от индексации:
       первый плодит адреса с одинаковым содержимым, второй личный. */
    "/forum/users",
  ]

  const pages: MetadataRoute.Sitemap = [
    ...(await carCities().catch(() => [])).map(({ href }) => ({ url: baseUrl + href })),
    ...staticPages.map((path) => ({
      url: `${baseUrl}${path}`,
      changeFrequency: path === "" ? ("always" as const) : ("daily" as const),
      priority: path === "" ? 1 : path.startsWith("/category") ? 0.9 : 0.7,
    })),
  ]

  /* Страницы товарных групп — только с товарами: пустые закрыты от
     индексации, и в карте сайта им не место. */
  const groupCounts = await prisma.part.groupBy({
    by: ["productGroup"],
    where: { AND: [PUBLIC_PART_WHERE, { productGroup: { not: null } }] },
    _count: { _all: true },
  }).catch(() => [])
  for (const row of groupCounts) {
    const group = row.productGroup ? PRODUCT_GROUP_BY_KEY.get(row.productGroup) : null
    if (group && row._count._all > 0) pages.push({ url: `${baseUrl}${groupHref(group)}`, changeFrequency: "daily", priority: 0.7 })
  }

  /* Каталоги запчастей по маркам: страница марки отвечает на запрос
     «запчасти Toyota» даже без предложений — там модели и узлы. Страницы
     моделей сюда не идут: их тысячи, а пустые поисковик сочтёт дублями. */
  for (const region of CATALOG_REGIONS) {
    for (const brand of catalogBrandsByRegion(region)) {
      pages.push({ url: `${baseUrl}${catalogHref(brand.name)}`, changeFrequency: "weekly", priority: 0.6 })
    }
  }

  /* Категории запчастей.

     Категории жили только в query-параметрах, и запрос «купить двигатель
     бу» вести было некуда. Страницы есть всегда — по ним ходят люди и
     внутренние ссылки, — но в карту сайта попадают лишь те, где есть хоть
     что-то в продаже.

     Причина та же, что у порога в пятнадцать заправок на городских
     страницах: четырнадцать пустых страниц, поданных поисковику как
     содержимое, он справедливо сочтёт мусорными и понизит весь сайт. Когда
     раздел наполнится, они появятся в карте сами. */
  try {
    for (const market of await partMarkets()) {
      pages.push({ url: baseUrl + market.href, changeFrequency: "daily", priority: 0.7 })
    }
    const partCounts = await prisma.part.groupBy({
      by: ["partType"],
      _count: { _all: true },
      where: PUBLIC_PART_WHERE,
    })
    for (const row of partCounts) {
      if (!row.partType || row._count._all < 1) continue
      const slug = partCategorySlug(row.partType)
      if (!slug) continue
      pages.push({
        url: `${baseUrl}/parts-finder/${slug}`,
        changeFrequency: "daily" as const,
        priority: 0.8,
      })
    }
  } catch (error) {
    console.error("Sitemap: категории запчастей", error instanceof Error ? error.message : error)
  }

  /* Городские страницы карты АЗС.

     Карта жила по одному адресу на всю страну, и запрос «цены на бензин в
     Уфе» вести было некуда. Города с достаточным покрытием получают свою
     страницу — с ценами прямо в разметке, а не за скриптом.

     Порог тот же, что на самой странице: там, где заправок меньше
     пятнадцати, средняя цена по городу ничего не значит, а пустая страница
     справедливо считается мусорной. */
  try {
    const fuelCities = await prisma.fuelStationImport.groupBy({
      by: ["city"],
      _count: { _all: true },
      having: { city: { _count: { gte: 15 } } },
    })
    for (const row of fuelCities) {
      if (!row.city) continue
      const slug = toCitySlug(row.city)
      if (!slug || !CITY_COORDINATES[row.city]) continue
      pages.push({
        url: `${baseUrl}/services/fuel-map/${slug}`,
          /* Цены меняются каждый день, и поисковику стоит заходить так же
           часто: устаревшая цена в выдаче хуже её отсутствия. */
        changeFrequency: "daily" as const,
        priority: 0.8,
      })
    }
  } catch (error) {
    console.error("Sitemap: города карты АЗС", error instanceof Error ? error.message : error)
  }

  try {
    const auctionPolicy = buildPublicAuctionPolicy(now)
    const [news, vehicleListings, partListings, auctions, forumSections, forumTopics] = await Promise.all([
      prisma.news.findMany({
        where: { publishedAt: { lte: now } },
        select: { id: true, slug: true, publishedAt: true, updatedAt: true },
        orderBy: { publishedAt: "desc" },
        take: 10_000,
      }),
      prisma.listing.findMany({
        where: { ...publicListingWhere, vehicleId: { not: null } },
        select: { vehicleId: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        distinct: ["vehicleId"],
        take: 10_000,
      }),
      prisma.listing.findMany({
        where: { ...publicListingWhere, partId: { not: null } },
        select: { partId: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        distinct: ["partId"],
        take: 10_000,
      }),
      prisma.auctionListing.findMany({
        where: auctionPolicy.where,
        select: { id: true, updatedAt: true },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: 50_000,
      }),
      prisma.forumSection.findMany({
        select: { slug: true, lastPostAt: true },
        orderBy: { position: "asc" },
      }),
      /* Темы форума — главный источник поискового трафика: человек ищет
         «стоит ли брать Haval Jolion» и попадает на площадку. */
      prisma.forumTopic.findMany({
        where: { deletedAt: null },
        select: { slug: true, section: { select: { slug: true } }, lastPostAt: true },
        orderBy: { lastPostAt: "desc" },
        take: 10_000,
      }),
    ])

    // Направления «марка + страна» и темы новостей строятся из тех же
    // данных, что и сами страницы, поэтому sitemap не может разойтись с тем,
    // что реально открывается.
    const [landings, newsTags, stores] = await Promise.all([
      listAuctionLandings().catch(() => []),
      listNewsTags().catch(() => []),
      // Витрина попадает в индекс только после проверки: черновик магазина
      // не должен появляться в поиске.
      prisma.partStore.findMany({
        where: { status: "ACTIVE" },
        select: { slug: true, updatedAt: true },
        take: 5_000,
      }).catch(() => []),
    ])

    const primary: MetadataRoute.Sitemap = [
      ...pages,
      ...news.map((article) => ({
        url: `${baseUrl}${newsHref(article)}`,
        lastModified: articleRevision(article) ?? article.publishedAt,
        changeFrequency: "weekly" as const,
        priority: 0.8,
      })),
      ...vehicleListings.flatMap((listing) => listing.vehicleId ? [{
        url: `${baseUrl}/listings/vehicle/${listing.vehicleId}`,
        lastModified: listing.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.8,
      }] : []),
      ...partListings.flatMap((listing) => listing.partId ? [{
        url: `${baseUrl}/listings/part/${listing.partId}`,
        lastModified: listing.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.75,
      }] : []),
      // Приоритет выше карточки лота: лот исчезает вместе с продажей, а
      // направление остаётся и накапливает позиции в выдаче.
      ...landings.map((landing) => ({
        url: `${baseUrl}/auctions/iz/${landing.countrySlug}/${landing.makeSlug}`,
        changeFrequency: "daily" as const,
        priority: 0.9,
      })),
      ...newsTags.map((tag) => ({
        url: `${baseUrl}/news/tema/${tag.slug}`,
        changeFrequency: "daily" as const,
        priority: 0.7,
      })),
      ...stores.map((store) => ({
        url: `${baseUrl}/store/${store.slug}`,
        lastModified: store.updatedAt,
        changeFrequency: "daily" as const,
        priority: 0.8,
      })),
      ...forumSections.map((section) => ({
        url: `${baseUrl}/forum/${section.slug}`,
        lastModified: section.lastPostAt ?? undefined,
        changeFrequency: "daily" as const,
        priority: 0.8,
      })),
      ...forumTopics.map((topic) => ({
        url: `${baseUrl}/forum/${topic.section.slug}/${topic.slug}`,
        lastModified: topic.lastPostAt,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
    ]
    const unique = Array.from(new Map(primary.map(entry => [entry.url, entry])).values())
    return [
      ...unique.slice(0, 50_000),
      ...auctions.slice(0, Math.max(0, 50_000 - unique.length)).map((auction) => ({
        url: `${baseUrl}/auctions/${auction.id}`,
        lastModified: auction.updatedAt,
        changeFrequency: "daily" as const,
        priority: 0.85,
      })),
    ]
  } catch (error) {
    console.error("Sitemap news query failed:", error)
    return pages
  }
}
