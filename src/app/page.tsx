import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"
import { Suspense } from "react"
import Link from "next/link"
import MarketLinks from "@/components/seo/MarketLinks"
import HomeCatalog from "@/components/catalog/HomeCatalog"
import Campaign from "@/components/campaigns/Campaign"
import campaignStyles from "@/components/campaigns/campaign.module.css"
import ForumHighlights from "@/components/forum/ForumHighlights"
import HomeMarketBlock from "@/components/home/HomeMarketBlock"
import { getCatalogFirstPage } from "@/lib/catalog-first-page"

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "Доска объявлений LeWheel — купить и продать авто в России",
    description: "Сравните цены на авто с пробегом в своём городе и машины под заказ из-за рубежа. Найдите запчасти по артикулу или разместите своё объявление.",
    canonical: "/",
  }),
  title: { absolute: "Доска объявлений LeWheel — купить и продать авто в России" },
}

/* Главная обновляется раз в минуту.

   Частота не была задана вовсе, и Next считал страницу полностью
   статической: боевой сайт отдавал `Cache-Control: s-maxage=31536000`
   и `x-nextjs-cache: HIT` — то есть копию, сохранённую на год.

   Из-за этого правки доходили до сервера, но люди продолжали видеть
   прежнюю страницу: владелец присылал снимки со старой вёрсткой уже
   после нескольких деплоев, и выглядело это так, будто правки не
   применяются.

   Шестьдесят секунд — как у ленты форума рядом: объявления добавляются
   не чаще, а робот и посетитель получают свежую разметку. Полностью
   динамической её делать не стоит: первая страница витрины ходит в
   базу, и на каждый заход это лишний запрос. */
export const revalidate = 60

/* Витрина рисуется на сервере, а не только в браузере.

   Раньше главная отдавала 208 КБ разметки, в которой не встречалось ни
   одного href="/listings/...": карточки дорисовывал SWR после загрузки, и
   поисковый робот видел пустую страницу. Первая страница объявлений
   теперь приходит готовой, а дальше витриной по-прежнему управляет
   клиент. */
export default async function RootPage() {
  const initialListings = await getCatalogFirstPage()

  return (
    <>
      <HomeCatalog cityLinks={<Suspense fallback={null}><MarketLinks /></Suspense>} initialListings={initialListings ?? undefined} />
      {/* Запчасти и автотовары — вход в новые разделы с главной: раньше
          каталоги по маркам и магазины были видны только из меню. */}
      <div className={campaignStyles.slot}><Campaign offer="promotion" placement="home" /></div>
      <Suspense fallback={null}><MarketLinks imports /></Suspense>
      <Suspense fallback={null}>
        <HomeMarketBlock />
      </Suspense>
      {/* Блок форума идёт после каталога: человек пришёл за машинами, и
          обсуждения — это то, что удерживает его, когда подходящего лота
          не нашлось. Suspense не даёт запросу к форуму задержать первый
          экран.

          Створ тот же, что у остальной главной, — 1280.

          Раньше здесь стоял `<Container size="xl">` на 1320 пикселей, а все
          секции каталога выше живут в колонке 1280. Замер показал разницу
          прямо: секции главной начинались на 276, форум — на 261, и его
          поле на телефоне было 16 против 10 у соседей. На экране это
          читалось как сбитая вниз страницы вертикаль — та самая неровная
          линия, которую видно, даже когда не понимаешь, что именно не так.

          Класс, а не Container: ограничение задаёт то же правило
          `[data-lw-home]`, что и для прочих секций, и створ останется
          общим, если однажды поменяется. */}
      <section style={{ maxWidth: 1280, margin: "24px auto", paddingInline: 16 }}>
        <h2 style={{ fontSize: 21 }}>Как выбрать автомобиль на LeWheel</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 20, marginTop: 12 }}>
          <p><strong>Покупка в России</strong><br />В <Link href="/category/cars">объявлениях</Link> выберите город, модель и год. Сравните цены машин с похожим пробегом.</p>
          <p><strong>Заказ из-за рубежа</strong><br />Откройте <Link href="/auctions">карточку лота</Link> и сопоставьте расчёт с доставкой и таможенными платежами с ценой в своём городе.</p>
          <p><strong>Перед осмотром</strong><br /><Link href="/services/history-check">Проверьте историю по VIN или госномеру</Link>. Сверьте VIN с документами и уточните у продавца сведения, которых нет в отчёте.</p>
        </div>
        <p>Для обслуживания автомобиля найдите <Link href="/parts-finder">запчасти по артикулу</Link> или откройте <Link href="/catalogs">каталог запчастей по VIN</Link>.</p>
        <p><Link href="/guides">Гиды покупателя и продавца · цены и пробеги по моделям →</Link></p>
      </section>
      <div className="home-forum-slot">
        <Suspense fallback={null}>
          <ForumHighlights />
        </Suspense>
      </div>
    </>
  )
}
