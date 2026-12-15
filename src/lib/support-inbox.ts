export const supportUnreadUrl = "/api/admin/support?summary=1"
export const supportUnreadHref = "/admin/support?status=UNREAD"

export function hasUnreadSupport(status: string, count: number, latest: string, read: string | null) {
  return status !== "CLOSED" && count > 0 && (!read || Date.parse(latest) > Date.parse(read))
}

export function isCurrentSupportSnapshot(value: unknown, latest: Date) {
  return typeof value === "string" && value === latest.toISOString()
}
