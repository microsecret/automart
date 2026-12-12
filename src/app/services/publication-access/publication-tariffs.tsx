"use client"

import Link from "next/link"
import Script from "next/script"
import { signIn, useSession } from "next-auth/react"
import { useSearchParams } from "next/navigation"
import { useRef, useState } from "react"
import useSWR from "swr"
import { Alert, Box, Button, Container, Group, Paper, SegmentedControl, SimpleGrid, Stack, Text, Title } from "@mantine/core"
import { packageSize, PUBLICATION_ACCESS_PATH, PUBLICATION_PLANS, publicationCities, type PublicationCity, type PublicationScope } from "@/lib/publication-plans"
import { useTelegramSession } from "@/lib/use-telegram-session"

type Allowance = { periodRemaining?: number; remaining: number; retryAt: string | null; expiresAt: string | null }
type Access = { chat: Allowance | null; site: Allowance; order: { startsAt: string | null; expiresAt: string | null } | null }
type PlanId = keyof typeof PUBLICATION_PLANS
const displayDate = (value: string) => new Date(value).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short",
}) + " МСК"

export default function PublicationTariffs({ cities, embedded = false }: { embedded?: boolean; cities: Record<PublicationCity, boolean> }) {
  const search = useSearchParams()
  const city = search.get("city") === "ufa" ? "ufa" : "kazan"
  const [scope, setScope] = useState<PublicationScope>("chat")
  return <CityTariffs key={city} city={city} enabled={cities?.[city] ?? false}
    embedded={embedded} selected={scope} onSelect={setScope} />
}

function CityTariffs({ city, enabled, embedded, selected, onSelect }: {
  city: PublicationCity; enabled: boolean; embedded: boolean
  selected: PublicationScope; onSelect: (scope: PublicationScope) => void
}) {
  const { status } = useSession()
  const search = useSearchParams()
  const api = `/api/publication-access?city=${city}`
  const [order, setOrder] = useState(search.get("order"))
  const [busy, setBusy] = useState<PlanId | null>(null)
  const [feedback, setFeedback] = useState("")
  const [failedPlan, setFailedPlan] = useState<PlanId | null>(null)
  const telegramSession = useTelegramSession()
  const withinTelegram = telegramSession || search.get("from") === "telegram"
  const checkoutAttempt = useRef<{ plan: PlanId; id: string } | null>(null)
  const { data, mutate, error } = useSWR<Access>(
    enabled && status === "authenticated" ? `${api}${order ? `&order=${encodeURIComponent(order)}` : ""}` : null,
    async url => {
      const response = await fetch(url)
      if (!response.ok) throw new Error("Лимиты временно недоступны")
      return response.json()
    },
    { refreshInterval: current => order && current?.order && !current.order.startsAt ? 8_000 : 0 },
  )

  async function buy(plan: PlanId) {
    if (busy) return
    setFailedPlan(plan)
    if (status !== "authenticated") {
      void signIn(undefined, { callbackUrl: PUBLICATION_ACCESS_PATH + `?city=${city}` + (withinTelegram ? "&from=telegram" : "") })
      return
    }
    const telegram = window.Telegram?.WebApp
    if (withinTelegram && (!telegram?.initData || !telegram.openInvoice)) {
      setFeedback("Откройте тарифы из меню @lewheelbot в актуальной версии Telegram.")
      return
    }
    const id = checkoutAttempt.current?.plan === plan ? checkoutAttempt.current.id : crypto.randomUUID()
    checkoutAttempt.current = { plan, id }
    setFeedback("")
    setBusy(plan)
    try {
      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, plan, initData: withinTelegram ? telegram?.initData : undefined }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (response.status < 500) checkoutAttempt.current = null
        throw new Error(result.error || "Оплата временно недоступна")
      }
      checkoutAttempt.current = null
      if (withinTelegram && telegram?.openInvoice) {
        telegram.openInvoice(result.url, state => {
          if (state === "paid" || state === "pending") {
            setOrder(result.order)
            void mutate()
          }
          if (state === "failed") setFeedback("Telegram не подтвердил оплату. Можно повторить попытку.")
          setBusy(null)
        })
        return
      }
      window.location.assign(result.url)
    } catch (e) {
      setBusy(null)
      setFeedback(e instanceof Error ? e.message : "Оплата временно недоступна")
    }
  }

  const createPath = `/listings/create/vehicle?city=${city}` + (withinTelegram ? "&source=telegram" : "")
  return (
    <Container size="lg" fluid={embedded} px={embedded ? 0 : undefined} py={embedded ? 0 : "xl"} w="100%">
      {withinTelegram && <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />}
      <Stack gap="md">
        {embedded ? (
          <Stack gap="sm">
            <Group justify="space-between">
              <Title order={1} fz="h2">Купить пакет на 30 дней</Title>
              <Group gap="xs">
                {(["kazan", "ufa"] as const).map(key => (
                  <Button key={key} component={Link} disabled={Boolean(busy)}
                    onClick={event => { if (busy) event.preventDefault() }}
                    href={`/dashboard?tab=payments&city=${key}${withinTelegram ? "&from=telegram" : ""}`}
                    color="#0b5059" variant={city === key ? "filled" : "light"}
                    aria-current={city === key ? "page" : undefined}>{publicationCities[key].name}</Button>
                ))}
              </Group>
            </Group>
            <SegmentedControl fullWidth color="#0b5059" disabled={Boolean(busy)}
              value={selected} onChange={value => { setFeedback(""); onSelect(value === "site" ? "site" : "chat") }}
              data={[{ label: "Чат Telegram", value: "chat" }, { label: "Сайт и мини‑апп", value: "site" }]} />
          </Stack>
        ) : <Paper radius="lg" p={{ base: "lg", sm: "xl" }} c="white" bg="#0b5059">
          <Stack gap="sm">
            <Text fw={700} c="#f4c5a4">Авторынок {publicationCities[city].genitive}</Text>
            <Title order={1}>Тарифы публикаций</Title>
            <Group gap="xs">
              {(["kazan", "ufa"] as const).map(key => (
                <Button key={key} component={Link} disabled={Boolean(busy)}
                  href={`${PUBLICATION_ACCESS_PATH}?city=${key}${withinTelegram ? "&from=telegram" : ""}`}
                  variant={key === city ? "white" : "outline"} color={key === city ? "dark" : "white"}
                  aria-current={key === city ? "page" : undefined}>{publicationCities[key].name}</Button>
              ))}
            </Group>
            <Text maw={680}>Раз в 30 дней можно бесплатно разместить одно объявление в чате {publicationCities[city].genitive} и одно на сайте LeWheel. Мини‑апп использует тот же лимит, что и сайт. Если нужно разместить больше, выберите тариф ниже.</Text>
            <Group gap="sm" mt="xs">
              <Button component={Link} href={createPath} color="gray" variant="white">Подать объявление</Button>
              <Button component="a" href="https://t.me/lewheelbot" variant="white" color="dark">Открыть бота</Button>
            </Group>
          </Stack>
        </Paper>}
        <Box>
          <Text fw={700}>{withinTelegram ? "Оплата в Telegram Stars" : "Оплата через ЮKassa"}</Text>
          <Text size="sm">Один платёж за весь пакет на 30 дней. Без автопродления. Для чата и сайта действуют отдельные пакеты.</Text>
        </Box>

        {error && <Alert color="yellow">{error.message}</Alert>}
        {order && data?.order && (
          <Alert color={data.order.startsAt ? "teal" : "blue"}>
            {data.order.startsAt
              ? `Оплата подтверждена. Доступ ${displayDate(data.order.startsAt)} — ${displayDate(data.order.expiresAt!)}.`
              : "Проверяем оплату. Доступ появится после подтверждения."}
          </Alert>
        )}
        {order && data && !data.order && <Alert color="gray">Активной оплаты по этому заказу нет.</Alert>}
        {!enabled && <Alert color="blue">Тарифы готовятся к запуску.</Alert>}
        {(embedded ? [selected] : ["chat", "site"] as PublicationScope[]).map(scope => {
          const allowance = data?.[scope]
          return (
            <Box component="section" key={scope}>
              <Title order={2} mb="xs">{scope === "chat" ? `Чат ${publicationCities[city].genitive}` : `Сайт и мини‑апп · ${publicationCities[city].name}`}</Title>
              <Text c="dimmed">
                {scope === "chat"
                  ? "Фото с подписью или альбом — одно объявление. Лимит обновляется в 00:00 МСК. Неиспользованные публикации за день не переносятся."
                  : "Пакет расходуется при отправке нового объявления на модерацию. Сайт и мини‑апп используют один счётчик."}
              </Text>
              {allowance && (
                <Text my="sm" fw={600}>
                  Доступно сейчас — {allowance.remaining}.
                  {allowance.periodRemaining != null && ` Остаток пакета — ${allowance.periodRemaining}.`}
                  {allowance.expiresAt && ` Тариф до ${displayDate(allowance.expiresAt)}.`}
                  {!allowance.remaining && allowance.retryAt && ` Текущий лимит до ${displayDate(allowance.retryAt)}.`}
                </Text>
              )}
              {scope === "chat" && data && !data.chat && <Alert color="blue" my="sm">
                Для оплаты чата привяжите Telegram к аккаунту.
                <Button component="a" href="https://t.me/lewheelbot?start=link" target="_blank" rel="noopener noreferrer"
                  display="block" w="fit-content" mt="xs" color="#0b5059">Привязать Telegram</Button>
              </Alert>}
              <SimpleGrid cols={{ base: 1, sm: 3 }} mt="md">
                {(Object.entries(PUBLICATION_PLANS) as [PlanId, typeof PUBLICATION_PLANS[PlanId]][])
                  .filter(([, plan]) => plan.scope === scope)
                  .map(([id, plan]) => (
                    <Paper withBorder radius="lg" key={id} style={{ overflow: "hidden" }}>
                      <Box bg="#0b5059" c="white" p="md">
                        <Text size="sm" c="#f4c5a4" fw={700}>{scope === "chat" ? "ЧАТ" : "САЙТ И МИНИ‑АПП"} · 30 ДНЕЙ</Text>
                        <Title order={3} mt={4} c="white">{scope === "chat" ? "До " : ""}{packageSize(plan)} объявлений</Title>
                      </Box>
                      <Stack gap="sm" p="md">
                        <Text fw={600}>{scope === "chat" ? `${plan.limit} ${plan.limit === 1 ? "объявление" : plan.limit === 3 ? "объявления" : "объявлений"} в сутки` : "Без суточного лимита"}</Text>
                        <Group gap="xs" align="baseline">
                          <Text fz={26} fw={800}>{withinTelegram ? `${plan.stars} ⭐` : `${plan.rub} ₽`}</Text>
                          <Text size="sm" c="dimmed">за 30 дней</Text>
                        </Group>
                        {failedPlan === id && feedback && <Alert color="red" role="alert">{feedback}</Alert>}
                        <Button color="#0b5059" fullWidth size="md" disabled={!enabled || status === "loading" || (busy !== null && busy !== id)}
                          loading={busy === id} onClick={() => void buy(id)}>
                          {status === "unauthenticated" ? "Войти и оплатить" : withinTelegram ? `Оплатить ${plan.stars} ⭐` : `Оплатить ${plan.rub} ₽`}
                        </Button>
                      </Stack>
                    </Paper>
                  ))}
              </SimpleGrid>
            </Box>
          )
        })}
        {embedded && <Text size="sm">Бесплатно раз в 30 дней — одно объявление в чате и одно на сайте или в мини‑аппе.</Text>}
        <Text size="sm" c="dimmed">Если продлить заранее, новый период начнётся после текущего. Продвижение отдельных объявлений оплачивается отдельно.</Text>
      </Stack>
    </Container>
  )
}
