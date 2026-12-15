"use client"

import useSWR from "swr"
import { fetchJson } from "@/lib/api-client"
import { supportUnreadUrl } from "@/lib/support-inbox"

export function useSupportUnread(enabled: boolean) {
  const { data, error } = useSWR<{ unread: number }>(enabled ? supportUnreadUrl : null, fetchJson, {
    refreshInterval: 15000,
    dedupingInterval: 5000,
    revalidateOnFocus: true,
  })
  return enabled && !error ? data?.unread ?? 0 : 0
}
