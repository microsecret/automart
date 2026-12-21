import Link from "next/link"
import { headlineModels } from "@/lib/news-models"
import { catalogHref } from "@/lib/parts-catalog"
import { articleTitle, articleSummary, articleRevision } from "@/lib/news-topics"
import { articleTopics } from "@/lib/news-tags"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { marketGuides } from "@/lib/market-guides"
import { prisma } from "@/lib/prisma"
import { makeSeoDescription, newsHref, slugify } from "@/lib/news"
import { absoluteUrl } from "@/lib/site-url"
import { readNewsContentMetadata } from "@/lib/news-content"
import NewsDetailClient, { type NewsArticle } from "./NewsDetailClient"
import { serializeJsonLd } from "@/lib/json-ld"

type PageProps = { params: Promise<{ id: string }> }

async function getNewsMetadata(id: string) {
  return prisma.news.findFirst({
    where: { OR: [{ id }, { slug: id }] },
    select: {
      id: true,
      slug: true,
      title: true,
      excerpt: true,
      imageUrl: true,
      sourceUrl: true,
      telegramUrl: true,
      author: true,
      seoTitle: true,
      seoDescription: true,
      publishedAt: true,
      updatedAt: true,
      tags: true,
    },
  })
}

async function getNewsArticle(id: string) {
  return prisma.news.findFirst({
    where: { OR: [{ id }, { slug: id }] },
    select: {
      id: true,
      slug: true,
      title: true,
      content: true,
      sourceKey: true,
      excerpt: true,
      imageUrl: true,
      sourceChannel: true,
      sourceUrl: true,
      telegramUrl: true,
      tags: true,
      author: true,
      seoTitle: true,
      seoDescription: true,
      publishedAt: true,
      updatedAt: true,
      views: true,
      comments: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          content: true,
          createdAt: true,
          user: { select: { id: true, name: true, image: true } },
        },
      },
    },
  })
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  const news = await getNewsMetadata(id)
  if (!news) return { title: "Новость не найдена", robots: { index: false, follow: false } }

  const title = articleTitle(news.title, news.seoTitle)
  const description = articleSummary(news.seoDescription || makeSeoDescription(news.excerpt || news.title))
  const canonical = newsHref(news)
  const keywords = readNewsContentMetadata(news.tags).tags

  return {
    title,
    description,
    keywords,
    alternates: { canonical },
    openGraph: {
      type: "article",
      siteName: "LeWheel",
      locale: "ru_RU",
      title,
      description,
      url: absoluteUrl(canonical),
      publishedTime: news.publishedAt.toISOString(),
      modifiedTime: articleRevision(news)?.toISOString(),
      authors: news.author ? [news.author] : undefined,
      images: [{ url: news.imageUrl || "/share/home.jpg", alt: news.title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [news.imageUrl || "/share/home.jpg"] },
  }
}

export default async function NewsDetailPage({ params }: PageProps) {
  const { id } = await params
  const news = await getNewsArticle(id)
  if (!news) notFound()

  const canonical = absoluteUrl(newsHref(news))
  const newsKeywords = readNewsContentMetadata(news.tags).tags
  const guideSlug = !news.sourceChannel && news.sourceUrl?.match(/^https:\/\/lewheel\.ru\/guides\/(ceny-[a-z0-9-]+)$/)?.[1]
  const advice = !news.sourceChannel && news.slug?.startsWith("sovet-") &&
    news.sourceKey?.startsWith("lewheel-editor:") && news.sourceUrl &&
    /^https:\/\/www\.(?:theaa\.com|nhtsa\.gov)\//.test(news.sourceUrl) ? news.sourceUrl : undefined
  const models = headlineModels(news.title)
  const topicSlugs: string[] = await articleTopics([...newsKeywords, ...models.map(m => m.label)]).catch(() => [])
  const initialArticle: NewsArticle = {
    advice,
    topicSlugs,
    guideAvailable: !!guideSlug && (await marketGuides().catch(() => [])).some(g => g.slug === guideSlug),
    id: news.id,
    title: news.title,
    content: news.content,
    imageUrl: news.imageUrl,
    sourceChannel: news.sourceChannel,
    sourceUrl: news.sourceUrl,
    telegramUrl: news.telegramUrl,
    tags: news.tags,
    publishedAt: news.publishedAt.toISOString(),
    views: news.views,
    comments: news.comments.map((comment) => ({
      ...comment,
      createdAt: comment.createdAt.toISOString(),
    })),
  }
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": advice || guideSlug ? "Article" : "NewsArticle",
    "@id": canonical + "#article",
    url: canonical,
    inLanguage: "ru-RU",
    headline: news.title,
    description: articleSummary(news.seoDescription || makeSeoDescription(news.excerpt || news.title)),
    datePublished: news.publishedAt.toISOString(),
    dateModified: articleRevision(news)?.toISOString(),
    mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
    image: news.imageUrl ? [news.imageUrl.startsWith("/") ? absoluteUrl(news.imageUrl) : news.imageUrl] : undefined,
    author: news.author ? { "@type": "Person", name: news.author } : { "@type": "Organization", name: "LeWheel" },
    publisher: { "@type": "Organization", name: "LeWheel", url: absoluteUrl() },
    isBasedOn: news.sourceUrl || news.telegramUrl || undefined,
    keywords: newsKeywords.length ? newsKeywords.join(", ") : undefined,
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Главная", item: absoluteUrl("/") },
          { "@type": "ListItem", position: 2, name: "Новости", item: absoluteUrl("/news") },
          { "@type": "ListItem", position: 3, name: news.title, item: canonical },
        ],
      }) }} />
      <NewsDetailClient id={id} initialArticle={initialArticle} />
      {models.length > 0 && (
        <nav aria-label="По модели автомобиля" style={{ maxWidth: 720, margin: "16px auto", paddingInline: 16 }}>
          {models.map(({ label, brand, model }) => (
            <p key={label}>
              {topicSlugs.includes(slugify(label)) && <><Link href={`/news/tema/${slugify(label)}`}>Все новости о {label}</Link> · </>}
              <Link href={catalogHref(brand, model)}>Запчасти для {label}</Link>
            </p>
          ))}
        </nav>
      )}
      <ArticleRoutes headline={news.title} />
    </>
  )
}

const relatedRoutes = [
  [/из кореи|из китая|из японии|растамож|утильсбор|авто под заказ|аукцион/i, "/auctions", "Сравнить цены на авто под заказ"],
  [/топлив|бензин|заправк|азс/i, "/services/fuel-map", "Посмотреть цены на топливо и очереди на АЗС"],
  [/запчаст|аккумулятор|тормозн|амортизатор|фильтр|моторное масло/i, "/parts-finder", "Подобрать запчасти по артикулу или модели"],
  [/вин-код|\bvin\b|истори[яию] авто|проверить машину/i, "/services/history-check", "Проверить автомобиль по VIN или госномеру"],
  [/с пробегом|подержанн|вторичном рынке/i, "/category/cars", "Сравнить объявления о продаже автомобилей"],
] as const

function ArticleRoutes({ headline }: { headline: string }) {
  const links = relatedRoutes.filter(([pattern]) => pattern.test(headline)).slice(0, 2)
  if (!links.length) return null
  return (
    <nav aria-label="По теме статьи" style={{ maxWidth: 720, margin: "0 auto 32px", paddingInline: 16 }}>
      {links.map(([, href, label]) => <p key={href}><Link href={href}>{label} →</Link></p>)}
    </nav>
  )
}
