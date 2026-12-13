import { buildSeoMetadata } from "@/lib/seo-metadata"
import { Suspense } from "react"
import { publicationAccessEnabled } from "@/lib/publication-plans"
import PublicationTariffs from "./publication-tariffs"

export const dynamic = "force-dynamic"
export const metadata = buildSeoMetadata({
  title: "Тарифы публикаций в Казани и Уфе",
  description: "Сравните пакеты на 30 дней и выберите лимит объявлений для своего города.",
  canonical: "/services/publication-access",
})

export default function PublicationAccessPage() {
  return (
    <Suspense fallback={<p>Загрузка тарифов…</p>}>
      <PublicationTariffs cities={{ kazan: publicationAccessEnabled("kazan"), ufa: publicationAccessEnabled("ufa") }} />
    </Suspense>
  )
}
