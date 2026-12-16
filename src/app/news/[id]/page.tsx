import { articleTitle, articleSummary, articleRevision } from "@/lib/news-topics"
import { articleTopics } from "@/lib/news-tags"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { marketGuides } from "@/lib/market-guides"
import { prisma } from "@/lib/prisma"
import { makeSeoDescription, newsHref } from "@/lib/news"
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
  const initialArticle: NewsArticle = {
    advice,
    topicSlugs: await articleTopics(newsKeywords).catch(() => []),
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
    </>
  )
}
