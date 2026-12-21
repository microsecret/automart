import Link from "next/link"
import { cache } from "react"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { buildSeoMetadata } from "@/lib/seo-metadata"
import { cityFromSlug, cityInPrepositional, toCitySlug } from "@/lib/fuel-city-slug"
import { partCategoryLabel, partCategorySlug, partTypeFromSlug } from "@/lib/part-category-slug"
import { minLocalParts } from "@/lib/part-local"
import { PUBLIC_PART_WHERE } from "@/lib/parts-catalog-offers"

export const dynamic = "force-dynamic"
type Props = { params: Promise<{ category: string; city: string }> }

const load = cache(async (category: string, slug: string) => {
  const city = cityFromSlug(slug)
  const partType = partTypeFromSlug(category)
  if (!city || toCitySlug(city) !== slug || !partType || partCategorySlug(partType) !== category) notFound()
  const label = partCategoryLabel(partType)
  if (!label) notFound()
  const offers = await prisma.part.findMany({
    where: { ...PUBLIC_PART_WHERE, location: city, partType },
    select: { id: true, name: true, price: true, make: true, model: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 40,
  })
  if (offers.length < minLocalParts) notFound()
  return { label, title: `${label} — автозапчасти в ${cityInPrepositional(city)}`, offers,
    results: "/parts-finder?" + new URLSearchParams({ partType, city }) }
})

export async function generateMetadata({ params }: Props) {
  const { category, city } = await params
  const { title, offers } = await load(category, city)
  const examples = [...new Set(offers.map(o => o.name))].slice(0, 3).join(", ").slice(0, 90)
  return buildSeoMetadata({ title, canonical: `/parts-finder/${category}/${city}`,
    description: `${title}. В объявлениях — ${examples}. Сравните цены и уточните совместимость по артикулу.` })
}

export default async function LocalParts({ params }: Props) {
  const { category, city } = await params
  const { title, offers, results, label } = await load(category, city)
  return (
    <section style={{ maxWidth: 900, margin: "28px auto", paddingInline: 16 }}>
      <nav><Link href="/parts-finder">Запчасти</Link> / <Link href={`/parts-finder/${category}`}>{label}</Link></nav>
      <h1>{title}</h1>
      <Link href={results}>Все предложения и фильтры по автомобилю →</Link>
      <h2>Последние предложения</h2>
      {offers.map(o => (
        <Link key={o.id} href={`/listings/part/${o.id}`} prefetch={false}
          style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, paddingBlock: 14, borderBottom: "1px solid var(--mantine-color-default-border)" }}>
          <span>{o.name} {[o.make, o.model].filter(Boolean).join(" ")}</span>
          <strong>{o.price > 0 ? o.price.toLocaleString("ru-RU") + " ₽" : "Уточнить цену"}</strong>
        </Link>
      ))}
    </section>
  )
}
