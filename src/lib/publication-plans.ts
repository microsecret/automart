export const PUBLICATION_PERIOD = 30 * 24 * 60 * 60 * 1000
export const KAZAN_PUBLICATION_CHAT = "-1002134372683"
export const PUBLICATION_ACCESS_PATH = "/services/publication-access"
export const PUBLICATION_PLANS = {
  chat1: { scope: "chat", limit: 1, rub: 300, stars: 150 },
  chat3: { scope: "chat", limit: 3, rub: 690, stars: 350 },
  chat5: { scope: "chat", limit: 5, rub: 990, stars: 500 },
  site5: { scope: "site", limit: 5, rub: 300, stars: 150 },
  site15: { scope: "site", limit: 15, rub: 590, stars: 300 },
  site30: { scope: "site", limit: 30, rub: 890, stars: 450 },
} as const

export type PublicationScope = "chat" | "site"

export function publicationPlan(key: unknown) {
  if (typeof key !== "string" || !Object.hasOwn(PUBLICATION_PLANS, key)) return null
  return PUBLICATION_PLANS[key as keyof typeof PUBLICATION_PLANS]
}

export function publicationAccessEnabled() {
  return process.env.KAZAN_PUBLICATION_ACCESS_ENABLED === "true"
}

export function moscowDayStart(timestamp: number) {
  const offset = 3 * 60 * 60 * 1000
  const day = 24 * 60 * 60 * 1000
  return Math.floor((timestamp + offset) / day) * day - offset
}
