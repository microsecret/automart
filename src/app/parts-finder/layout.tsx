import "./parts-page.css"
import { buildSeoMetadata } from "@/lib/seo-metadata"

export const metadata = buildSeoMetadata({
  title: "Подбор запчастей по марке авто, артикулу и OEM-номеру",
  description: "Найдите автозапчасти по названию или номеру детали. Сравните аналоги, выберите марку и модель или перейдите к подбору по VIN.",
  canonical: "/parts-finder",
  keywords: ["поиск автозапчастей", "запчасти по VIN", "OEM номер", "запчасти по марке"],
})

export default function PartsFinderLayout({ children }: { children: React.ReactNode }) { return children }
