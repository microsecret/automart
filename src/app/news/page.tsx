import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"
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
  const initialPage = await getNewsPage({ page: 1, limit: 20 })

  return (
    <>
      <div style={{ maxWidth: 1280, margin: "12px auto", paddingInline: 16 }}>
        <Link href="/guides">Гиды LeWheel · сравнить цены по моделям и годам выпуска →</Link>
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
