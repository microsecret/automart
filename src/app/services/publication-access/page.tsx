import { Suspense } from "react"
import { publicationAccessEnabled } from "@/lib/publication-plans"
import PublicationTariffs from "./publication-tariffs"

export const dynamic = "force-dynamic"
export const metadata = { title: "Тарифы публикаций в Казани и Уфе" }

export default function PublicationAccessPage() {
  return (
    <Suspense fallback={<p>Загрузка тарифов…</p>}>
      <PublicationTariffs cities={{ kazan: publicationAccessEnabled("kazan"), ufa: publicationAccessEnabled("ufa") }} />
    </Suspense>
  )
}
