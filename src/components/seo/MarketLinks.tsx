import Link from "next/link"
import { carCities } from "@/lib/car-cities"
import { listAuctionLandings } from "@/lib/auction-landing"
import styles from "./market.module.css"

export default async function MarketLinks({ imports = false, telegram = false }: { imports?: boolean; telegram?: boolean }) {
  const links = imports
    ? (await listAuctionLandings().catch(() => [])).slice(0, 10).map(l => ({
        href: `/auctions/iz/${l.countrySlug}/${l.makeSlug}`, label: `${l.makeLabel} из ${l.countryGenitive}`, count: l.total, minimum: null,
      }))
    : (await carCities().catch(() => [])).slice(0, 20).map(c => ({
        href: c.href + (telegram ? "?from=telegram" : ""), label: c.city, count: c.count, minimum: c.minimum,
      }))
  if (!links.length) return null
  const name = imports ? "Авто из-за рубежа" : "Цены на авто по городам"
  return (
    <nav aria-label={name} className={styles.markets} data-telegram={telegram}>
      <h2>{name}</h2>
      <div className={styles.links}>
        {links.map(link => <Link key={link.href} prefetch={false} href={link.href}>
          <span>{link.label} <small>{link.count.toLocaleString("ru-RU")} {imports ? "" : "авто"}</small></span>
          {link.minimum != null && link.minimum > 0 && <strong>от {link.minimum.toLocaleString("ru-RU")} ₽</strong>}
        </Link>)}
      </div>
    </nav>
  )
}
