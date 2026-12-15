type CheckResult = "activated" | "canceled" | "pending" | "review_required" | "unknown" | "sign_in" | "limited" | "unavailable"

export async function checkPromotionOrder(listingId: string, orderId: string, signal: AbortSignal): Promise<CheckResult> {
  if (!listingId || !orderId) return "unknown"
  try {
    const response = await fetch("/api/payment/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingId, orderId }),
      signal,
    })
    if (response.status === 401) return "sign_in"
    if (response.status === 429) return "limited"
    if (!response.ok) return "unavailable"
    const result = await response.json()
    switch (result?.status) {
      case "activated":
      case "canceled":
      case "pending":
      case "review_required":
        return result.status
      default:
        return "unknown"
    }
  } catch {
    return "unavailable"
  }
}
