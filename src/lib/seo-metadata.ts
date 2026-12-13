import type { Metadata } from "next"

type SeoMetadataInput = {
  title: string
  description: string
  canonical: string
  keywords?: string[]
  image?: string
}

export const DEFAULT_SOCIAL_IMAGE = "/share/home.jpg"

const covers: Record<string, string> = {
  "services/history-check": "garage", "services/valuation": "valuation",
  "services/smart-matching": "buy", "services/fuel-map": "fuel",
  "services/legal-documents": "legal-documents", "services/safe-deal": "payments",
  "services/publication-access": "sell", services: "garage", telegram: "telegram",
  category: "buy", "category/parts": "parts", search: "buy", brands: "buy",
  auctions: "auctions", catalogs: "parts", artikul: "parts", avtotovary: "parts",
  "parts-finder": "parts", sell: "store", store: "store", legal: "legal-documents",
  help: "help", forum: "forum",
}

function socialImage(canonical: string) {
  const [section, page] = canonical.split(/[?#]/)[0].split("/").filter(Boolean)
  const key = [section + "/" + page, section].find(k => Object.hasOwn(covers, k))
  return key ? "/share/" + covers[key] + ".jpg" : DEFAULT_SOCIAL_IMAGE
}

export function buildSeoMetadata({ title, description, canonical, keywords, image = socialImage(canonical) }: SeoMetadataInput): Metadata {
  return {
    title,
    description,
    keywords,
    alternates: { canonical },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      locale: "ru_RU",
      siteName: "LeWheel",
      title,
      description,
      url: canonical,
      images: [{
        url: image, alt: title,
        ...(image.startsWith("/share/") ? { width: 1200, height: 630, type: "image/jpeg" } : {}),
      }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  }
}
