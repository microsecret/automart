export function campaignEvent(offer: "promotion" | "package" | "advertiser", placement: "home" | "dashboard" | "services", action: "view" | "click" | "message") {
  void fetch("/api/analytics/campaign", {
    method: "POST", keepalive: true, credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({offer, placement, action}),
  }).catch(() => {})
}
