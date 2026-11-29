import { buildSeoMetadata } from "@/lib/seo-metadata"
export const metadata = buildSeoMetadata({
  title: "Проверка авто по VIN и госномеру",
  description: "Расшифровка VIN и интерактивный отчёт об автомобиле со статусами источников и сохранением в PDF.",
  canonical: "/services/history-check",
  keywords: ["проверка авто", "история автомобиля", "проверка VIN"],
})
export default function Layout({ children }: { children: React.ReactNode }) { return children }
