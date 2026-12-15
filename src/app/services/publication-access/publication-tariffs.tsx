"use client"

import { openPaymentSupport } from "@/lib/payment-support"

import { campaignEvent } from "@/lib/campaign-event"
import Script from "next/script"
import { signIn, useSession } from "next-auth/react"
import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import useSWR from "swr"
import { Alert, Button, Container, Group, Paper, SegmentedControl, SimpleGrid, Stack, Text, Title } from "@mantine/core"
import { packageSize, publicationPlan, PUBLICATION_ACCESS_PATH, PUBLICATION_PLANS, publicationCities, type PublicationCity } from "@/lib/publication-plans"
import { useTelegramSession } from "@/lib/use-telegram-session"

type Allowance = { periodRemaining?: number; remaining: number; retryAt: string | null; expiresAt: string | null }
type Access = { linked: boolean; chat: Pick<Allowance, "remaining" | "retryAt"> | null; site: Allowance; canceled: boolean; order: { plan: string; amount: number; currency: string; startsAt: string | null; expiresAt: string | null } | null }
type PlanId = keyof typeof PUBLICATION_PLANS
const displayDate = (value: string) => new Date(value).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short",
}) + " МСК"

export default function PublicationTariffs({ cities, embedded = false, onCampaignBusy }: { onCampaignBusy?: (value: boolean) => void; embedded?: boolean; cities: Record<PublicationCity, boolean> }) {
  const search = useSearchParams()
  const city = search.get("city") === "ufa" ? "ufa" : "kazan"
  return <CityTariffs key={city} city={city} enabled={cities?.[city] ?? false} embedded={embedded} onCampaignBusy={onCampaignBusy} />
}

function CityTariffs({ city, enabled, embedded, onCampaignBusy }: {
  onCampaignBusy?: (value: boolean) => void
  city: PublicationCity; enabled: boolean; embedded: boolean
}) {
  function selectCity(value: string) {
    if (locked.current || busy || value === city) return
    const url = new URL(window.location.href)
    url.searchParams.set("city", value)
    url.searchParams.delete(orderKey)
    url.searchParams.delete("plan")
    window.history.replaceState(null, "", url)
  }

  const { status, data: session } = useSession()
  const search = useSearchParams()
  const api = `/api/publication-access?city=${city}`
  const orderKey = embedded && !onCampaignBusy ? "publicationOrder" : "order"
  const order = search.get(orderKey)
  const reviewing = Boolean(enabled && order)
  const [attempts, setAttempts] = useState(0)
  function showOrder(id: string | null) {
    const url = new URL(window.location.href)
    if (id) {
      url.searchParams.set(orderKey, id)
      url.searchParams.set("city", city)
    } else url.searchParams.delete(orderKey)
    url.searchParams.delete("plan")
    window.history.replaceState(null, "", url)
  }
  const [busy, setBusy] = useState<PlanId | null>(null)
  const locked = useRef(false)
  function markBusy(plan: PlanId | null) {
    locked.current = Boolean(plan)
    setBusy(plan)
    onCampaignBusy?.(Boolean(plan))
  }
  const [feedback, setFeedback] = useState("")
  const [failedPlan, setFailedPlan] = useState<PlanId | null>(null)
  const telegramSession = useTelegramSession()
  const withinTelegram = telegramSession || search.get("from") === "telegram"
  const checkoutAttempt = useRef<{ plan: PlanId; id: string } | null>(null)
  const { data, mutate, error, isValidating } = useSWR<Access>(
    enabled && status === "authenticated" ? [api, order, session?.user?.id] : null,
    async () => {
      const response = await fetch(api + (order ? `&order=${encodeURIComponent(order)}` : ""), { cache: "no-store" })
      if (!response.ok) throw new Error("Лимиты временно недоступны")
      return response.json()
    },
    { shouldRetryOnError: !order, refreshInterval: current => !order && current?.site?.expiresAt ? 60000 : 0 },
  )
  const receipt = data?.order
  const plan = publicationPlan(receipt?.plan)
  const waiting = Boolean(reviewing && receipt && !receipt.startsAt && !data?.canceled)
  useEffect(() => { setAttempts(0) }, [order, session?.user?.id])
  useEffect(() => {
    if (!waiting || isValidating || attempts >= 5) return
    const timer = window.setTimeout(() => {
      setAttempts(value => value + 1)
      void mutate().catch(() => undefined)
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [waiting, isValidating, attempts, mutate, order])

  async function buy(plan: PlanId) {
    if (reviewing || busy || locked.current) return
    if (onCampaignBusy) campaignEvent("package","services","click")
    setFailedPlan(plan)
    if (status !== "authenticated") {
      void signIn(undefined, { callbackUrl: (onCampaignBusy ? "/services/advertising?offer=package&" : PUBLICATION_ACCESS_PATH + "?") + `city=${city}&plan=${plan}` + (withinTelegram ? "&from=telegram" : "") })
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
    markBusy(plan)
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
            showOrder(result.order)
          }
          if (state === "failed") setFeedback("Telegram не подтвердил оплату. Можно повторить попытку.")
          markBusy(null)
        })
        return
      }
      window.location.assign(result.url)
    } catch (e) {
      markBusy(null)
      setFeedback(e instanceof Error ? e.message : "Оплата временно недоступна")
    }
  }

  return (
    <Container size="lg" fluid={embedded} px={embedded ? 0 : undefined} py={embedded ? 0 : "xl"} w="100%">
      {withinTelegram && <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />}
      <Stack gap="sm">
        <Group justify="space-between" gap="xs">
          <Title order={embedded ? 2 : 1} fz="h2">{reviewing ? "Заказ пакета" : "Пакеты на 30 дней"} · {publicationCities[city].name}</Title>
          {!reviewing && <SegmentedControl color="#0b5059" size="md" value={city} onChange={selectCity}
            disabled={Boolean(busy)} data={Object.entries(publicationCities).map(([value, item]) => ({ value, label: item.name }))} />}
        </Group>
        {!reviewing && <Text>{onCampaignBusy ? "Один платёж за весь пакет." : "Общий лимит для чата Telegram, сайта и мини‑аппа."} Без автопродления.</Text>}
        {data?.site?.expiresAt && <Alert color="teal">
          Сегодня доступно {data.site.remaining} · Осталось в пакете {data.site.periodRemaining} · До {displayDate(data.site.expiresAt)}
        </Alert>}
        {!reviewing && !onCampaignBusy && data && !data.linked && <Text size="sm">
          Для публикации в чате <a href="https://t.me/lewheelbot?start=link" target="_blank" rel="noopener noreferrer">привяжите Telegram</a>.
        </Text>}
        {reviewing && <Alert role="status" aria-live="polite"
          color={receipt?.startsAt ? "teal" : error || data?.canceled ? "yellow" : "blue"}
          title={receipt?.startsAt ? "Оплата подтверждена" : data?.canceled ? "Платёж отменён" : "Проверка оплаты"}>
          <Stack gap="xs">
            {receipt && <Text fw={600}>{receipt.amount} {receipt.currency === "XTR" ? "⭐" : "₽"}
              {plan && ` · до ${packageSize(plan)} объявлений за 30 дней`}</Text>}
            {status === "unauthenticated"
              ? <Button onClick={() => void signIn(undefined, { callbackUrl: PUBLICATION_ACCESS_PATH + "?" +
                  new URLSearchParams({ city, order: order!, ...(withinTelegram ? { from: "telegram" } : {}) }) })}>
                  Войти и проверить оплату
                </Button>
              : receipt?.startsAt && receipt.expiresAt
                ? <Text>Срок действия с {displayDate(receipt.startsAt)} по {displayDate(receipt.expiresAt)}.</Text>
                : error ? <Text>Не удалось проверить заказ. Если вы уже оплатили пакет, не платите повторно.</Text>
                : !data ? <Text>Запрашиваем статус заказа…</Text>
                : data.canceled ? <Text>Пакет по этому заказу не активирован.</Text>
                : !receipt ? <Text>Заказ не найден в этом аккаунте для выбранного города. Проверьте аккаунт и город.</Text>
                : <Text>Подтверждение ещё не получено. Если деньги списаны, не платите повторно.
                    {attempts < 5 ? " Статус обновится автоматически." : " Проверьте статус позже или обратитесь в поддержку."}</Text>}
            <Group gap="xs">
              {status === "authenticated" && !receipt?.startsAt && !data?.canceled &&
                <Button loading={isValidating} onClick={() => void mutate().catch(() => undefined)}>Проверить статус</Button>}
              <Button variant="default" onClick={() => showOrder(null)}>К тарифам</Button>
              {order && status === "authenticated" && !receipt?.startsAt && !data?.canceled && (error || attempts >= 5 || (data && !receipt)) && <Button component="a" href="/help/support" onClick={event => openPaymentSupport(event, { kind: "package", orderId: order })} variant="subtle">Поддержка</Button>}
            </Group>
          </Stack>
        </Alert>}
        {!reviewing && error && <Alert color="yellow">{error.message}</Alert>}
        {!enabled && <Alert color="blue">Тарифы готовятся к запуску.</Alert>}
        {!reviewing && <>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {(Object.keys(PUBLICATION_PLANS) as PlanId[]).map(id => {
            const plan = PUBLICATION_PLANS[id]
            return (
              <Paper withBorder radius="md" key={id} p="md">
                <Stack gap="xs">
                  {search.get("plan") === id && <Text fw={700} c="teal">Ваш выбор</Text>}
                  <Group justify="space-between" gap={4} align="baseline">
                    <Title order={3} fz="lg">До {packageSize(plan)} объявлений</Title>
                    <Text size="sm" c="dimmed">{plan.limit} в сутки</Text>
                  </Group>
                  {failedPlan === id && feedback && <Alert color="red" role="alert">{feedback}</Alert>}
                  <Button color="#0b5059" fullWidth size="md" disabled={!enabled || status === "loading" || Boolean(busy)}
                    loading={busy === id} onClick={() => void buy(id)}>
                    {status === "unauthenticated" ? "Войти и оплатить" : "Оплатить"} {withinTelegram ? `${plan.stars} ⭐` : `${plan.rub} ₽`}
                  </Button>
                </Stack>
              </Paper>
            )
          })}
        </SimpleGrid>
        <Text size="sm" c="dimmed">
          {withinTelegram ? "Telegram Stars" : "ЮKassa"} · Цена за 30 дней · Лимит обновляется в 00:00 МСК
        </Text>
        {data?.site?.expiresAt
          ? <Text size="sm">Новый пакет начнётся после текущего.</Text>
          : onCampaignBusy ? <Text size="sm">Неиспользованные публикации на следующий день не переносятся.</Text>
          : <Text size="sm">Бесплатно раз в 30 дней — одно объявление в чате и одно на сайте или в мини‑аппе.
            {data?.chat && !data.chat.remaining && data.chat.retryAt && ` Чат — с ${displayDate(data.chat.retryAt)}.`}
            {data?.site && !data.site.remaining && data.site.retryAt && ` Сайт — с ${displayDate(data.site.retryAt)}.`}
          </Text>}
        </>}
      </Stack>
    </Container>
  )
}
