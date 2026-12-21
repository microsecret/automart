import "./parts-page.css"
import { buildSeoMetadata } from "@/lib/seo-metadata"

export const metadata = buildSeoMetadata({
  title: "Подбор запчастей по городу, марке авто и артикулу",
  description: "Ищете автозапчасти рядом? Выберите город, марку и модель, введите название или OEM-номер детали. Сохраните поиск, чтобы узнать о новых предложениях.",
  canonical: "/parts-finder",
  keywords: ["поиск автозапчастей", "запчасти по VIN", "OEM номер", "запчасти по марке"],
})

export default function PartsFinderLayout({ children }: { children: React.ReactNode }) { return children }
