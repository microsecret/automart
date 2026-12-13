import Link from "next/link"
import { carCities } from "@/lib/car-cities"
import { listAuctionLandings } from "@/lib/auction-landing"

export default async function MarketLinks({ imports = false }: { imports?: boolean }) {
  const [cities, lots] = await Promise.all([
    carCities().catch(() => []),
    imports ? listAuctionLandings().catch(() => []) : [],
  ])
  const sections = [
    { name: "Автомобили по городам", links: cities.slice(0, 20).map(c => ({ href: c.href, label: c.city, count: c.count })) },
    { name: "Авто из-за рубежа", links: lots.slice(0, 10).map(l => ({
      href: `/auctions/iz/${l.countrySlug}/${l.makeSlug}`, label: `${l.makeLabel} из ${l.countryGenitive}`, count: l.total,
    })) },
  ]
  return sections.map(({name, links}) => links.length ? (
    <nav key={name} aria-label={name} style={{ maxWidth: 1280, margin: "24px auto", paddingInline: 16 }}>
      <h2 style={{ fontSize: 20, marginBottom: 10 }}>{name}</h2>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px" }}>
        {links.map(link => <Link key={link.href} prefetch={false} href={link.href}>
          {link.label} <small style={{ color: "var(--mantine-color-dimmed)" }}>{link.count.toLocaleString("ru-RU")}</small>
        </Link>)}
      </div>
    </nav>
  ) : null)
}
