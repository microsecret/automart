import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"
import Link from "next/link"
import NewsListClient from "./NewsListClient"
import { getNewsPage } from "@/lib/news-feed"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "Автомобильные новости России и мира",
    description: "Свежие автомобильные новости: модели, технологии, рынок, цены и транспорт. Отобранные редакцией публикации в удобном формате.",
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
