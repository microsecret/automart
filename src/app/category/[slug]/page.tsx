export const dynamic = "force-dynamic"

import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCatalogFirstPage } from "@/lib/catalog-first-page"
import MarketLinks from "@/components/seo/MarketLinks"
import HomePage from "@/components/catalog/HomeCatalog"
import { TRANSPORT_CATEGORIES } from "@/lib/catalog"
import { buildSeoMetadata } from "@/lib/seo-metadata"

const SLUG_TO_VEHICLE_TYPE: Record<string, string> = {
  cars: "CAR",
  moto: "MOTORCYCLE",
  trucks: "TRUCK",
  special: "SPECIAL",
  water: "WATER",
  air: "AIR",
}

type CategoryPageProps = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ make?: string | string[] }>
}

const CATEGORY_SEO: Record<string, { title: string; description: string; keywords: string[] }> = {
  cars: { title: "Купить авто с пробегом или новый автомобиль — объявления", description: "Выберите город, марку и год выпуска. Сравните цены, пробег и фотографии легковых автомобилей, откройте объявление и свяжитесь с продавцом.", keywords: ["купить автомобиль", "продать авто", "легковые автомобили", "авто с пробегом"] },
  moto: { title: "Мотоциклы и мототехника", description: "Мотоциклы и мототехника: объявления владельцев, подробные характеристики, пробег, состояние и местонахождение.", keywords: ["купить мотоцикл", "мототехника", "мотоциклы с пробегом"] },
  trucks: { title: "Купить грузовик — тягачи, самосвалы и коммерческий транспорт", description: "Сравните цены на грузовые автомобили по городу, году выпуска и пробегу. Перед покупкой уточните тип кузова, грузоподъёмность и состояние техники.", keywords: ["купить грузовик", "коммерческий транспорт", "грузовые автомобили"] },
  special: { title: "Купить спецтехнику — тракторы, погрузчики и экскаваторы", description: "Объявления о продаже строительной, сельскохозяйственной и коммунальной техники. Сравните цены и год выпуска, уточните наработку и комплектацию у продавца.", keywords: ["купить спецтехнику", "строительная техника", "сельхозтехника"] },
  water: { title: "Водный транспорт — катера, лодки и яхты", description: "Катера, моторные лодки, гидроциклы и яхты: поиск по типу, году, мощности и местонахождению.", keywords: ["купить катер", "моторная лодка", "водный транспорт"] },
  air: { title: "Воздушный транспорт и авиационная техника", description: "Объявления воздушного транспорта и авиационной техники с подробными характеристиками.", keywords: ["воздушный транспорт", "авиационная техника", "купить самолёт"] },
  parts: { title: "Автозапчасти — поиск по марке и модели", description: "Новые и подержанные автозапчасти с подбором по марке, модели, OEM-номеру и категории детали.", keywords: ["автозапчасти", "купить запчасти", "запчасти по модели", "OEM"] },
}

export async function generateMetadata({ params }: Pick<CategoryPageProps, "params">): Promise<Metadata> {
  const { slug } = await params
  const seo = CATEGORY_SEO[slug]
  if (!seo) return { title: "Категория не найдена", robots: { index: false, follow: false } }
  return buildSeoMetadata({ ...seo, canonical: `/category/${slug}` })
}

export default async function CategoryPage({ params, searchParams }: CategoryPageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const category = TRANSPORT_CATEGORIES.find((c) => c.slug === slug)
  const make = typeof query.make === "string" ? query.make : undefined

  if (!Object.hasOwn(CATEGORY_SEO, slug)) notFound()

  const initialListings = make ? undefined : await getCatalogFirstPage(SLUG_TO_VEHICLE_TYPE[slug] || "parts") ?? undefined
  if (slug === "parts") {
    return <HomePage initialListings={initialListings} key={`parts-${make || ""}`} initialMake={make} initialType="part" pageTitle="Запчасти" categorySlug="parts" />
  }

  const vehicleType = SLUG_TO_VEHICLE_TYPE[slug] || "CAR"

  return (
    <HomePage initialListings={initialListings}
      cityLinks={slug === "cars" ? <MarketLinks /> : null}
      key={`${slug}-${make || ""}`}
      initialMake={make}
      initialType="vehicle"
      initialVehicleType={vehicleType}
      pageTitle={category?.label}
      categorySlug={slug}
    />
  )
}
