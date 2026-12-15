export const PACKAGE_DAYS = 30
export const PUBLICATION_PERIOD = PACKAGE_DAYS * 24 * 60 * 60 * 1000
export const KAZAN_PUBLICATION_CHAT = "-1002134372683"
export const PUBLICATION_ACCESS_PATH = "/services/publication-access"
export const PUBLICATION_PLANS = {
  chat1: { scope: "chat", limit: 1, rub: 300, stars: 150 },
  chat3: { scope: "chat", limit: 3, rub: 690, stars: 350 },
  chat5: { scope: "chat", limit: 5, rub: 990, stars: 500 },
} as const

export function packageSize(plan: { scope: PublicationScope; limit: number }) {
  return plan.scope === "chat" ? plan.limit * PACKAGE_DAYS : plan.limit
}

export function packageState(startsAt: Date | null, expiresAt: Date | null, now: Date) {
  if (!startsAt || !expiresAt) return "unconfirmed"
  if (expiresAt <= now) return "expired"
  return startsAt > now ? "scheduled" : "active"
}

export function packageBalance(plan: { scope: PublicationScope; limit: number }, used: number, periodUsed: number) {
  const periodRemaining = Math.max(0, packageSize(plan) - periodUsed)
  return { periodRemaining, remaining: Math.min(periodRemaining, Math.max(0, plan.limit - used)) }
}

export type PublicationScope = "chat" | "site"

export function publicationPlan(key: unknown) {
  if (typeof key !== "string" || !Object.hasOwn(PUBLICATION_PLANS, key)) return null
  return PUBLICATION_PLANS[key as keyof typeof PUBLICATION_PLANS]
}

export const publicationCities = {
  kazan: { name: "Казань", genitive: "Казани", chatId: KAZAN_PUBLICATION_CHAT },
  ufa: { name: "Уфа", genitive: "Уфы", chatId: "-1001194725119" },
} as const
export type PublicationCity = keyof typeof publicationCities
type LedgerChannel = PublicationScope | "all"
export type LedgerScope = LedgerChannel | `ufa.${LedgerChannel}`

export function ledgerScope(city: PublicationCity, scope: LedgerChannel): LedgerScope {
  // Existing Kazan orders and album decisions keep their original keys.
  return city === "ufa" ? `ufa.${scope}` : scope
}

export function chatCity(chatId: string): PublicationCity | undefined {
  return (Object.keys(publicationCities) as PublicationCity[]).find(city => publicationCities[city].chatId === chatId)
}

export function publicationAccessEnabled(city: PublicationCity = "kazan") {
  if (city === "ufa") return process.env.UFA_PUBLICATION_ACCESS_ENABLED === "true"
  return process.env.KAZAN_PUBLICATION_ACCESS_ENABLED === "true"
}

export function moscowDayStart(timestamp: number) {
  const offset = 3 * 60 * 60 * 1000
  const day = 24 * 60 * 60 * 1000
  return Math.floor((timestamp + offset) / day) * day - offset
}
