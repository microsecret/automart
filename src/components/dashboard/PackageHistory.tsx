"use client"

import { useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { useSession } from "next-auth/react"
import { Badge, Button, Group, Paper, Stack, Text } from "@mantine/core"
import { fetchJson } from "@/lib/api-client"
import { packageSize, publicationCities, publicationPlan, PUBLICATION_ACCESS_PATH, type PublicationCity } from "@/lib/publication-plans"

type Order = {
  id: string
  city: PublicationCity
  amount: number
  currency: string
  plan: string
  state: "active" | "scheduled" | "expired" | "unconfirmed"
  createdAt: string
  startsAt: string | null
  expiresAt: string | null
}

const labels = {
  active: ["Действует", "teal"],
  scheduled: ["Оплачен заранее", "blue"],
  expired: ["Завершён", "gray"],
  unconfirmed: ["Без подтверждения", "yellow"],
} as const
const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow" })
const formatDate = (iso: string) => date.format(new Date(iso))
const url = "/api/dashboard/stats?scope=packages"

export default function PackageHistory() {
  const { data: session } = useSession()
  const [expanded, setExpanded] = useState(false)
  const user = session?.user?.id
  const { data, error, mutate, isValidating } = useSWR<Order[]>(
    user ? [url, user] : null, () => fetchJson<Order[]>(url),
    { refreshInterval: rows => rows?.some(row => row.state !== "expired") ? 60000 : 0 },
  )
  if (!user || (!error && !data?.length)) return null

  return <Paper withBorder radius="md" p="md" component="section" aria-label="Мои пакеты">
    <Stack gap="sm">
      <Group justify="space-between">
        <Text component="h2" fw={800} fz="lg">Мои пакеты</Text>
        <Button variant="subtle" size="xs" loading={isValidating} onClick={() => void mutate().catch(() => undefined)}>Обновить</Button>
      </Group>
      {error && <Text role="alert" size="sm">Не удалось обновить историю пакетов. Попробуйте ещё раз.</Text>}
      {data?.slice(0, expanded ? undefined : 2).map(row => {
        const plan = publicationPlan(row.plan)
        const [label, color] = labels[row.state]
        const query = new URLSearchParams({ city: row.city, order: row.id })
        return <Group key={row.id} justify="space-between" gap="xs" pt="sm" style={{ borderTop: "1px solid var(--market-line)" }}>
          <Stack gap={4}>
            <Group gap="xs">
              <Text fw={700}>{publicationCities[row.city].name}{plan && ` · до ${packageSize(plan)} объявлений`}</Text>
              <Badge color={color} variant="light">{label}</Badge>
            </Group>
            <Text size="sm" c="dimmed">{row.startsAt && row.expiresAt
              ? `${formatDate(row.startsAt)} — ${formatDate(row.expiresAt)} МСК`
              : `Заказ от ${formatDate(row.createdAt)} МСК`}</Text>
          </Stack>
          <Group gap="xs">
            <Text fw={700}>{row.amount} {row.currency === "XTR" ? "⭐" : "₽"}</Text>
            <Button component={Link} prefetch={false} href={PUBLICATION_ACCESS_PATH + "?" + query} size="sm" variant="light" color="teal">
              {row.state === "unconfirmed" ? "Проверить оплату" : "Подробнее"}
            </Button>
          </Group>
        </Group>
      })}
      {data && data.length > 2 && <Button variant="subtle" color="teal" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        {expanded ? "Свернуть историю" : `Показать ещё · ${data.length - 2}`}
      </Button>}
      {expanded && <Text size="xs" c="dimmed">В истории видны до 10 завершённых пакетов и до 5 неподтверждённых заказов за 72 часа.</Text>}
    </Stack>
  </Paper>
}
