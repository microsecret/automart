import { buildSeoMetadata } from "@/lib/seo-metadata"
import type { Metadata } from "next"
import { Suspense } from "react"
import Script from "next/script"
import MarketLinks from "@/components/seo/MarketLinks"
import TelegramMiniApp from "@/components/telegram/TelegramMiniApp"
import "./telegram.css"

export const revalidate = 300

export const metadata: Metadata = {
  ...buildSeoMetadata({
    title: "LeWheel — мини-приложение в Telegram",
    description: "Смотрите автомобили и аукционы, находите запчасти и размещайте объявления прямо в Telegram.",
    canonical: "/telegram",
  }),
  /* Страница приложения из поиска не открывается: вне Telegram она
     показывает только предложение перейти на сайт. Пусть поисковик ведёт
     людей на витрину, а не сюда. */
  robots: { index: false, follow: true },
}

export default function TelegramPage() {
  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      {/* Раздел приложения читается из адреса, а чтение строки запроса
          требует границы Suspense: без неё сборка страницы падает. */}
      <Suspense fallback={null}>
        <TelegramMiniApp cityLinks={<Suspense fallback={null}><MarketLinks telegram /></Suspense>} />
      </Suspense>
    </>
  )
}
