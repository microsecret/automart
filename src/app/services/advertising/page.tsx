import AdvertisingDesk from "@/components/campaigns/AdvertisingDesk"
import { publicationAccessEnabled } from "@/lib/publication-plans"
import { AdvertiserContact } from "@/components/campaigns/Campaign"
import s from "@/components/campaigns/campaign.module.css"
import { buildSeoMetadata } from "@/lib/seo-metadata"

export const dynamic = "force-dynamic"

export const metadata = buildSeoMetadata({
  title:"Реклама на сайте LeWheel — продвижение и пакеты публикаций",
  description:"Выберите продвижение активного объявления на неделю или пакет на 30 дней. Условия размещения рекламы для бизнеса.",
  canonical:"/services/advertising",
})

export default function AdvertisingPage() {
  return <div className={s.page}>
    <header>
      <h1>Реклама на сайте</h1>
      <p>Продвигайте одну машину или публикуйте объявления каждый день.</p>
    </header>
    <AdvertisingDesk cities={{ kazan: publicationAccessEnabled("kazan"), ufa: publicationAccessEnabled("ufa") }} />
    <section className={s.contact}>
      <div>
        <h2>Реклама для бизнеса</h2>
        <p>Хотите показать свой бренд на LeWheel? Напишите, что рекламируете, в каких городах и на какой срок. Обсудим формат и стоимость размещения.</p>
      </div>
      <AdvertiserContact />
    </section>
  </div>
}
