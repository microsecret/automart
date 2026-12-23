import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { buildSeoMetadata } from "@/lib/seo-metadata"
import { cityFromSlug, toCitySlug } from "@/lib/fuel-city-slug"
import { CITY_COORDINATES } from "@/lib/cities"
import { listNearbyFuelCities } from "@/lib/fuel-city-links"
import { absoluteUrl } from "@/lib/site-url"
import { plural } from "@/lib/plural"
import { cache } from "react"
import { summarizeFuelPrices } from "@/lib/fuel-city-summary"
import { serializeJsonLd } from "@/lib/json-ld"

/**
 * Городская страница карты АЗС.
 *
 * Карта жила по одному адресу на всю страну: заголовок обещал Россию, а
 * человек искал «цены на бензин в Уфе». Вести его было некуда — города не
 * было ни в адресе, ни в заголовке, ни в тексте страницы.
 *
 * Здесь всё это есть, и главное — цены отдаются прямо в разметке, а не
 * подгружаются скриптом. Поисковик читает страницу целиком: марки, средние
 * цены, число заправок. Карта рядом, для тех, кто пришёл искать по месту.
 *
 * Разметка нарочно без Mantine: библиотека клиентская, и страница с ней
 * рендерилась бы в браузере — то есть пришла бы поисковику пустой, ради
 * чего всё и затевалось. Обычные теги со скромными стилями отдаются
 * сервером готовыми.
 */

/* Раз в час: цены на топливо меняются не чаще, а пересчитывать среднее по
   городу на каждый заход поисковика незачем. */
export const revalidate = 3600

const MIN_STATIONS_FOR_PAGE = 15

const loadCitySummary = cache(async (city: string) => {
  const records = await prisma.fuelStationImport.findMany({
    where: { city },
    select: { brand: true, prices: { select: { fuel: true, priceRub: true, observedAt: true } } },
  })
  if (records.length < MIN_STATIONS_FOR_PAGE) return null
  return summarizeFuelPrices(records)
})

function cityCopy(city: string, prices: ReturnType<typeof summarizeFuelPrices>["prices"]) {
  if (!prices.length) return {
    title: `Карта АЗС — ${city}`,
    description: `${city} — найдите заправки на карте и проверьте отметки водителей о наличии топлива и очередях. Данных о ценах пока нет.`,
  }
  const examples = prices.slice(0, 3).map(p => `${p.label} от ${formatPrice(p.minRub)} ₽`).join(", ")
  return {
    title: `Цены на топливо и карта АЗС — ${city}`,
    description: `${city} — ${examples}. Сравните средние цены и посмотрите отметки водителей о наличии топлива и очередях на АЗС.`,
  }
}

type Props = { params: Promise<{ city: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { city: slug } = await params
  const city = cityFromSlug(slug)
  if (!city || !CITY_COORDINATES[city]) notFound()
  const summary = await loadCitySummary(city)
  if (!summary) notFound()
  return buildSeoMetadata({
    ...cityCopy(city, summary.prices),
    canonical: `/services/fuel-map/${toCitySlug(city)}`,
  })
}

function formatPrice(value: number) {
  return value.toFixed(2).replace(".", ",")
}

export default async function FuelCityPage({ params }: { params: Promise<{ city: string }> }) {
  const { city: slug } = await params
  const city = cityFromSlug(slug)
  if (!city || !CITY_COORDINATES[city]) notFound()

  const summary = await loadCitySummary(city)
  if (!summary) notFound()

  const nearby = await listNearbyFuelCities(city)

  const copy = cityCopy(city, summary.prices)
  const canonical = absoluteUrl(`/services/fuel-map/${toCitySlug(city)}`)
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: copy.title,
    url: canonical,
    description: `Средние цены, минимум и максимум по данным открытых источников. Город — ${city}. Виды топлива — ${summary.prices.map(p => p.label).join(", ")}.`,
    creator: { "@type": "Organization", name: "LeWheel" },
  }

  /* Хлебные крошки в разметке: поисковик рисует по ним путь под ссылкой
     вместо голого адреса, и по такому ответу переходят заметно чаще. */
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Главная", item: absoluteUrl("/") },
      { "@type": "ListItem", position: 2, name: "Карта АЗС", item: absoluteUrl("/services/fuel-map") },
      { "@type": "ListItem", position: 3, name: city, item: canonical },
    ],
  }

  const faq = summary.count ? {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Как рассчитывается средняя цена?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Для каждой марки топлива берём цены из открытых источников. Убираем значения, которые отличаются от медианы более чем на 35%, и считаем среднее по оставшимся ценам.",
        },
      },
      {
        "@type": "Question",
        name: "Почему число цен отличается от числа АЗС?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Несколько источников могут сообщить цену одной заправки. Для некоторых АЗС цена неизвестна. Такие записи в расчёт не входят.",
        },
      },
    ],
  } : null

  return (
    <div className="fuel-city">
      {summary.count > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbs) }} />
      {faq && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faq) }} />}

      <h1 className="fuel-city__title">{copy.title}</h1>
      <p className="fuel-city__lead">
        {summary.count ? `Цены из открытых источников · ${summary.count.toLocaleString("ru-RU")} ${plural(summary.count, "значение", "значения", "значений")} в расчёте.` : "Цен пока нет. Наличие топлива и очереди можно проверить на карте."}
        {summary.observedAt && <> Последняя отметка цены — <time dateTime={summary.observedAt.toISOString()}>{summary.observedAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}</time>.</>}
      </p>
      <p className="fuel-city__cta">
        <Link href={`/services/fuel-map?city=${encodeURIComponent(city)}`}>Открыть карту АЗС и проверить очереди →</Link>
      </p>

      {/* Заголовок раздела отвечает на самый частый запрос о городе:
          «цены на бензин <город>». Раньше страница говорила только о
          «топливе» и «карте АЗС», и запрос про бензин её не находил.
          Ниже — те же данные, что и в таблице, без новых обещаний. */}
      <section>
        <h2 className="fuel-city__subtitle">Цены на бензин — {city}</h2>
        <p>
          {summary.prices.length
            ? `Средние цены на бензин и дизель по данным открытых источников: ${summary.prices.map((row) => row.label).join(", ")}. Цены обновляются по мере поступления отметок, дата последней — выше.`
            : "Цен пока нет — наличие топлива и очереди можно проверить на карте."}
        </p>
      </section>

      {summary.prices.length > 0 && (
        <section>
          <h2 className="fuel-city__subtitle">Средние цены на топливо</h2>
          <div className="fuel-city__table-wrap">
            <table className="fuel-city__table">
              <thead>
                <tr>
                  <th>Топливо</th>
                  <th>Средняя</th>
                  <th>Минимум</th>
                  <th>Максимум</th>
                  <th>Число цен</th>
                </tr>
              </thead>
              <tbody>
                {summary.prices.map((row) => (
                  <tr key={row.fuel}>
                    <td><strong>{row.label}</strong></td>
                    <td>{formatPrice(row.averageRub)} ₽</td>
                    <td>{formatPrice(row.minRub)} ₽</td>
                    <td>{formatPrice(row.maxRub)} ₽</td>
                    <td>{row.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {summary.brands.length > 0 && (
        <section>
          <h2 className="fuel-city__subtitle">Сети АЗС в выборке</h2>
          <ul className="fuel-city__brands">
            {summary.brands.map((brand) => (
              <li key={brand}>{brand}</li>
            ))}
          </ul>
        </section>
      )}

      {nearby.length > 0 && (
        /* Ссылки на соседние города.

           Страницы городов существовали, но на них не вело ни одной
           ссылки с сайта — поисковик находил их только через карту сайта,
           без внутреннего веса, и такая страница-сирота ранжируется в
           разы хуже связанной.

           Соседи полезны и человеку: тот, кто смотрит цены в
           Первоуральске, поедет скорее через Екатеринбург, чем через
           Казань. */
        <section className="fuel-city__section">
          <h2 className="fuel-city__subtitle">Цены на топливо рядом</h2>
          <ul className="fuel-city__cities">
            {nearby.map((item) => (
              <li key={item.slug}>
                <Link href={`/services/fuel-map/${item.slug}`}>
                  {item.city}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {faq && <section>
        <h2 className="fuel-city__subtitle">О данных</h2>
        {faq.mainEntity.map(question => (
          <details key={question.name}>
            <summary>{question.name}</summary>
            <p>{question.acceptedAnswer.text}</p>
          </details>
        ))}
      </section>}

      <p className="fuel-city__note">
        Цены носят справочный характер и могут отличаться от табло на заправке.
        Точнее всего их знают водители: отметьте цену на карте, если заметили расхождение.
      </p>
    </div>
  )
}
