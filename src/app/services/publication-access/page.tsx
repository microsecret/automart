import { Suspense } from "react"
import { publicationAccessEnabled } from "@/lib/publication-plans"
import PublicationTariffs from "./publication-tariffs"

export const dynamic = "force-dynamic"
export const metadata = { title: "Тарифы публикаций в Казани" }

export default function PublicationAccessPage() {
  return (
    <Suspense fallback={<p>Загрузка тарифов…</p>}>
      <PublicationTariffs enabled={publicationAccessEnabled()} />
    </Suspense>
  )
}
