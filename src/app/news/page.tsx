import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"
import { listNewsTags, formatTagLabel } from "@/lib/news-tags"
import Link from "next/link"
import NewsListClient from "./NewsListClient"
import { getNewsPage } from "@/lib/news-feed"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "Автоновости России и мира — обзоры машин и цены на авто",
    description: "Какие автомобили выходят на рынок и сколько стоят машины разных годов выпуска? Читайте новости автопрома, обзоры моделей и разборы цен по объявлениям LeWheel.",
    canonical: "/news",
  }),
}

export default async function NewsPage() {
  // Одиннадцать, а не двенадцать: главная новость занимает две колонки из
  // трёх, поэтому двенадцать карточек дают тринадцать ячеек и последний ряд
  // остаётся с дырой. Клиент запрашивает столько же — иначе до подгрузки
  // SWR показывались серверные двенадцать и ряд рвался.
  const [initialPage, topics] = await Promise.all([
    getNewsPage({ page: 1, limit: 20 }),
    listNewsTags().catch(() => []),
  ])

  return (
    <>
      <div style={{ maxWidth: 1280, margin: "12px auto", paddingInline: 16 }}>
        <Link href="/guides">Гиды LeWheel · сравнить цены по моделям и годам выпуска →</Link>
        {topics.length > 0 && (
          <nav aria-label="Темы новостей" style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", marginTop: 10 }}>
            {topics.filter(t => t.slug !== "lewheel").slice(0, 8).map(t => (
              <Link key={t.slug} href={`/news/tema/${t.slug}`} prefetch={false}>{formatTagLabel(t.tag)}</Link>
            ))}
          </nav>
        )}
      </div>
      <NewsListClient
        initialData={{
          ...initialPage,
          news: initialPage.news.map((article) => ({
            ...article,
            publishedAt: article.publishedAt.toISOString(),
          })),
        }}
      />
    </>
  )
}
