import { askingPrices } from "@/lib/asking-prices"
import { cache } from "react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { cityMinimum, publicCars } from "@/lib/car-cities"
import { cityFromSlug, toCitySlug } from "@/lib/fuel-city-slug"
import { cityInPrepositional } from "@/lib/city-declension"
import { buildSeoMetadata } from "@/lib/seo-metadata"
import { absoluteUrl } from "@/lib/site-url"
import { parseMarketplaceImages } from "@/lib/media-url"
import styles from "@/components/seo/market.module.css"
import StructuredData from "@/components/seo/StructuredData"

export const dynamic = "force-dynamic"
type Props = { params: Promise<{ city: string }> }
const rub = (n: number) => n.toLocaleString("ru-RU") + " ₽"

const loadCity = cache(async (slug: string) => {
  const city = cityFromSlug(slug)
  if (!city || toCitySlug(city) !== slug) notFound()
  const cars = await prisma.vehicle.findMany({
    where: { ...publicCars, location: city },
    select: { id: true, make: true, model: true, year: true, mileage: true, price: true, images: true },
    orderBy: [{ price: "asc" }, { id: "asc" }], take: 60,
  })
  if (!cars.length) notFound()
  const used = cars.some(car => (car.mileage ?? 0) > 0)
  const title = `Купить авто в ${cityInPrepositional(city)} — ${used ? "машины с пробегом и цены" : "цены и объявления"}`
  const canonical = `/category/cars/${slug}`
  const prices = askingPrices(cars.length < 60 ? cars : await prisma.vehicle.findMany({
    where: { ...publicCars, location: city }, select: { price: true },
  }))
  return { city, cars, title, canonical, prices, used }
})

export async function generateMetadata({ params }: Props) {
  const { title, city, canonical, cars, prices } = await loadCity((await params).city)
  const meta = buildSeoMetadata({
    title, canonical,
    description: `Купить машину в ${cityInPrepositional(city)}${prices ? " от " + rub(prices.min) : ""}. Сравните цены, год выпуска и пробег. Перед покупкой б/у авто сверьте VIN с документами и проверьте историю машины.`,
  })
  if (cars.length < cityMinimum) meta.robots = { index: false, follow: true }
  return meta
}

export default async function CityCars({ params }: Props) {
  const { title, city, canonical, cars, prices, used } = await loadCity((await params).city)
  const items = cars.map(car => ({
    ...car, href: `/listings/vehicle/${car.id}`, label: `${car.make} ${car.model}, ${car.year}`,
    image: parseMarketplaceImages(car.images)?.[0],
  }))
  const crumbs = [["Главная", "/"], ["Легковые автомобили", "/category/cars"], [city, canonical]]
  return (
    <section className={styles.city} style={{ maxWidth: 1180, margin: "24px auto", paddingInline: 16 }}>
      <StructuredData data={{ "@context": "https://schema.org", "@graph": [
        { "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, path], i) => ({
          "@type": "ListItem", position: i + 1, name, item: absoluteUrl(path),
        })) },
        { "@type": "CollectionPage", name: title, url: absoluteUrl(canonical), inLanguage: "ru-RU",
          mainEntity: { "@type": "ItemList", numberOfItems: items.length, itemListElement: items.map((item, i) => ({
            "@type": "ListItem", position: i + 1, name: item.label, url: absoluteUrl(item.href),
          })) } },
      ] }} />
      <nav aria-label="Навигация">{crumbs.slice(0,2).map(([name,path]) => <span key={path}><Link href={path}>{name}</Link> / </span>)}{city}</nav>
      <h1 style={{ lineHeight: 1.2, marginBlock: 18 }}>{title}</h1>
      {/* Городская страница — это доска объявлений и авторынок города.
          Заголовки разделов называют её своими словами: так человек,
          пришедший из поиска по «купить авто с пробегом <город>»,
          «доска объявлений авто <город>» или «авторынок <город>», видит
          на странице именно то, что искал. Данные — те же объявления. */}
      {used && (
        <section style={{ marginTop: 12 }}>
          <h2 style={{ fontSize: 20 }}>Купить авто с пробегом — {city}</h2>
          <p>
            Частные объявления и предложения продавцов: пробег, год выпуска, цена. Перед покупкой сверьте VIN с документами и проверьте историю машины.
          </p>
        </section>
      )}
      <section style={{ marginTop: 12 }}>
        <h2 style={{ fontSize: 20 }}>Доска объявлений авто — {city}</h2>
        <p>Актуальные предложения легковых автомобилей: сравните цену, пробег и комплектацию.</p>
      </section>
      <section style={{ marginTop: 12 }}>
        <h2 style={{ fontSize: 20 }}>Авторынок — {city}</h2>
        <p>LeWheel собирает объявления о продаже автомобилей в одном месте: выберите модель и свяжитесь с продавцом напрямую.</p>
      </section>
      {prices && <aside style={{ padding: 18, background: "var(--mantine-color-teal-light)", borderRadius: 14 }}>
        <h2 style={{ fontSize: 20 }}>Сколько стоит автомобиль в {cityInPrepositional(city)}?</h2>
        <p>По активным объявлениям LeWheel цены продавцов составляют от {rub(prices.min)} до {rub(prices.max)}. Медиана — <strong>{rub(prices.median)}</strong>.</p>
        <small>Объявлений с ценой — {prices.count}. В расчёт входят все марки и годы выпуска. Итоговая сумма сделки может отличаться.</small>
      </aside>}
      <p style={{ marginTop: 16 }}>Показано {items.length} авто. Для сравнения выберите одну модель и близкие годы выпуска, затем сопоставьте пробег и комплектацию.</p>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 265px), 1fr))", marginBlock: 20 }}>
        {items.map((item, index) => (
          <Link key={item.id} href={item.href} prefetch={false} style={{ color: "inherit", overflow: "hidden", border: "1px solid var(--mantine-color-default-border)", borderRadius: 14, background: "var(--mantine-color-body)" }}>
            {item.image && <img src={item.image} alt={item.label} loading={index < 3 ? "eager" : "lazy"} style={{ width: "100%", aspectRatio: "16/10", objectFit: "cover" }} />}
            <div style={{ padding: 16 }}>
              <h2 style={{ fontSize: 18 }}>{item.label}</h2>
              <strong>{item.price > 0 ? rub(item.price) : "Цена по запросу"}</strong>
              {item.mileage != null && <> · {item.mileage.toLocaleString("ru-RU")} км</>}
            </div>
          </Link>
        ))}
      </div>
      <nav className={styles.actions} aria-label="Действия с автомобилями"><Link href={`/category/cars?city=${encodeURIComponent(city)}`}>Все авто и фильтры</Link><Link href={"/parts-finder?city=" + encodeURIComponent(city)}>Запчасти в {cityInPrepositional(city)}</Link><Link href="/auctions">Сравнить с авто под заказ</Link><Link href="/services/history-check">Проверить авто по VIN или госномеру</Link></nav>
    </section>
  )
}
