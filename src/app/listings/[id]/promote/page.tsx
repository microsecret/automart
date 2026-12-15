"use client"

import { openPaymentSupport } from "@/lib/payment-support"
export const dynamic = "force-dynamic"
import { useEffect, useRef, useState } from "react"
import { useParams } from "next/navigation"
import { Box, Stack, Text, Paper, Group, Button, SimpleGrid, ThemeIcon, Badge, Modal, Divider, Skeleton } from "@mantine/core"
import { IconBrandTelegram, IconCheck, IconCreditCard, IconShieldCheck, IconChartBar } from "@tabler/icons-react"
import useSWR from "swr"
import { notifications } from "@mantine/notifications"
import { AsyncErrorState } from "@/components/ui/AsyncStates"
import { fetchJson } from "@/lib/api-client"
import { CHAT_PROMOTION_OPTIONS, PROMOTION_PAYMENT_SUPPORT } from "@/lib/promotion-tariffs"
import { useTelegramSession } from "@/lib/use-telegram-session"
import { PUBLICATION_ACCESS_PATH } from "@/lib/publication-plans"

type ListingViewsResponse = { views: number }
type PromoteResponse = { checkoutUrl: string; orderId: string }
const supportUrl = `https://t.me/${PROMOTION_PAYMENT_SUPPORT}`

export default function PromotePage() {
  const { id } = useParams<{ id: string }>()
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null)
  const [orderId, setOrderId] = useState<string | null>(null)
  const insideMiniApp = useTelegramSession()
  /* Что показывать после возвращения из кассы: ждём подтверждения или
     продвижение уже включилось. */
  const [checkState, setCheckState] = useState<"idle" | "checking" | "activated" | "pending" | "review_required" | "unknown" | "sign_in">("idle")
  const [selected, setSelected] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [miniAppCheckout, setMiniAppCheckout] = useState<(PromoteResponse & { tariffId: string }) | null>(null)
  const [checkAttempt, setCheckAttempt] = useState(0)
  const submitting = useRef(false)
  const { data: listing, error: listingError, isLoading: isListingLoading, mutate: reloadViews } = useSWR<ListingViewsResponse>(
    id ? `/api/listings/${id}/views` : null,
    fetchJson,
  )

  const selectedOption = CHAT_PROMOTION_OPTIONS.find((o) => o.id === selected)
  const readyCheckout = miniAppCheckout?.tariffId === selected ? miniAppCheckout : null
  const paymentConfirmed = checkState === "activated" || checkState === "review_required"

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    setPaymentStatus(query.get("payment"))
    setOrderId(query.get("order"))
    const option = CHAT_PROMOTION_OPTIONS.find((plan) => plan.id === query.get("tariff"))
    if (option) {
      setSelected(option.id)
      setModalOpen(true)
    }
  }, [])

  /* Проверяем оплату сразу, как человек вернулся.

     Уведомление ЮKassa приходит за секунды, но не всегда: адрес в
     кабинете кассы может быть не указан. Сверка по расписанию догонит
     за пять минут — а человек стоит здесь прямо сейчас и смотрит,
     включилось ли то, за что он заплатил. Пять минут перед
     неизменившимся экраном — это человек, который ушёл и написал в
     поддержку.

     Три попытки с нарастающим ожиданием: касса иногда отвечает
     «в обработке» несколько секунд после списания. */
  useEffect(() => {
    if (paymentStatus !== "success" || !id) return

    let cancelled = false
    let retryTimer: number | undefined
    const attempt = async (index: number) => {
      if (cancelled) return
      setCheckState("checking")
      try {
        const response = await fetch("/api/payment/check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ listingId: id, orderId }),
        })
        const payload = await response.json().catch(() => null)
        if (cancelled) return

        if (response.status === 401) {
          setCheckState("sign_in")
          return
        }
        if (payload?.status === "activated") {
          setCheckState("activated")
          setMiniAppCheckout((checkout) => checkout?.orderId === orderId ? null : checkout)
          void reloadViews()
          return
        }
        /* Отменённую оплату показываем отменённой, а не «принятой». */
        if (payload?.status === "canceled") {
          setPaymentStatus("canceled")
          setMiniAppCheckout((checkout) => checkout?.orderId === orderId ? null : checkout)
          return
        }
        /* Касса не ответила или заказа нет: успехом это не называем. */
        if (payload?.status === "unknown" || payload?.status === "review_required") {
          setCheckState(payload.status)
          return
        }
      } catch {
        // A connection failure can recover within the same verification window.
      }
      if (cancelled) return
      setCheckState("pending")
      if (index < 2) retryTimer = window.setTimeout(() => void attempt(index + 1), (index + 1) * 4000)
    }

    void attempt(0)
    return () => {
      cancelled = true
      window.clearTimeout(retryTimer)
    }
  }, [paymentStatus, id, orderId, reloadViews, checkAttempt])

  const handleSelect = (id: string) => {
    setSelected(id)
    setModalOpen(true)
  }

  const handlePay = async () => {
    if (!selectedOption || submitting.current) return
    const useMiniAppCheckout = insideMiniApp || Boolean(window.Telegram?.WebApp?.initData)
    submitting.current = true
    setPending(true)
    try {
      const result = await fetchJson<PromoteResponse>(`/api/listings/${id}/promote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tariff: selectedOption.id }),
      })
      if (useMiniAppCheckout) {
        setMiniAppCheckout({ ...result, tariffId: selectedOption.id })
      } else {
        window.location.assign(result.checkoutUrl)
        return
      }
    } catch (e) {
      notifications.show({
        title: "Оплата недоступна", color: "red",
        message: <>{e instanceof Error ? e.message : "Не удалось открыть оплату"}<br /><a href={supportUrl} target="_blank" rel="noreferrer">Написать администратору</a></>,
      })
    }
    submitting.current = false
    setPending(false)
  }

  if (listingError) {
    return (
      <Box p={{ base: "sm", md: "md" }} style={{ maxWidth: 800, margin: "0 auto" }}>
        <AsyncErrorState
          title="Не удалось открыть продвижение"
          description={listingError instanceof Error ? listingError.message : "Проверьте состояние объявления и попробуйте ещё раз."}
          onRetry={() => void reloadViews()}
          backHref="/dashboard"
          backLabel="В кабинет"
        />
      </Box>
    )
  }

  return (
    <Box p={{ base: "sm", md: "md" }} style={{ maxWidth: 800, margin: "0 auto" }}>
      <Stack gap="md">
        <Group gap="sm" align="center">
          <ThemeIcon variant="light" color="violet" size={44} radius="md"><IconChartBar size={22} /></ThemeIcon>
          <Stack gap={0}>
            <Text component="h1" c="var(--market-ink)" ff="var(--font-display),sans-serif">Продвижение объявления</Text>
            <Text component="a" href={PUBLICATION_ACCESS_PATH + (insideMiniApp ? "?from=telegram" : "")} size="sm" c="teal.8">
              Тарифы самостоятельной публикаций в Казани и Уфе
            </Text>
            <Text size="xs" c="var(--market-muted)">Выберите частоту публикаций в Telegram</Text>
          </Stack>
        </Group>

        {paymentStatus === "success" && (
          <Paper radius="md" p="md" withBorder style={paymentConfirmed ? {
            background: "var(--market-success-surface)", borderColor: "var(--market-success-line)",
          } : undefined}>
            <Group gap="sm">
              {paymentConfirmed ? <IconCheck size={20} color="#059669" /> : <IconCreditCard size={20} />}
              <Text size="sm" c={paymentConfirmed ? "var(--market-success-text)" : undefined}>
                {checkState === "activated"
                  ? "Оплата прошла, продвижение включено."
                  : checkState === "review_required"
                    ? "Оплата получена. Администратор проверит заказ и поможет с активацией или возвратом."
                  : checkState === "unknown"
                    ? "Не видим подтверждения оплаты. Если деньги списаны — напишите в поддержку, проверим вручную."
                  : checkState === "sign_in"
                    ? "Войдите в аккаунт, с которого оформили продвижение, чтобы увидеть результат оплаты."
                  : checkState === "checking"
                    ? "Проверяем подтверждение кассы…"
                    : "Ждём подтверждение кассы. Статус можно проверить в разделе «Оплаты»."}
              </Text>
            </Group>
            {orderId && ["pending", "unknown", "review_required"].includes(checkState) && (
              <Button component="a" href="/help/support" variant="light" color="teal" mt="xs"
                onClick={event => openPaymentSupport(event, { kind: "promotion", orderId })}>
                Написать в поддержку
              </Button>
            )}
            {checkState === "sign_in" && (
              <Button component="a" href={`/auth/signin?callbackUrl=${encodeURIComponent(`/listings/${id}/promote?${new URLSearchParams({ payment: "success", ...(orderId ? { order: orderId } : {}) })}`)}`} mt="xs" size="compact-sm" variant="light" color="teal">
                Войти и проверить оплату
              </Button>
            )}
          </Paper>
        )}
        {paymentStatus === "canceled" && (
          <Paper radius="md" p="md" withBorder style={{ background: "var(--market-warning-surface)", borderColor: "var(--market-warning-line)" }}>
            <Text size="sm" c="var(--market-warning-text)">Оплата отменена. Объявление не продвигалось, средства не списаны.</Text>
          </Paper>
        )}

        {isListingLoading && (
          <Paper radius="md" p="sm" withBorder>
            <Stack align="center" gap={6}><Skeleton height={28} width={52} /><Skeleton height={12} width={116} /></Stack>
          </Paper>
        )}
        {listing?.views !== undefined && (
          <Paper radius="md" p="sm" withBorder style={{ background: "var(--mantine-color-gray-0)" }}>
            <Group gap="md" justify="center">
              <Stack gap={0} align="center"><Text fw={700} fz="xl" c="var(--market-ink)">{listing.views || 0}</Text><Text size="xs" c="var(--market-muted)">просмотров сейчас</Text></Stack>
            </Group>
          </Paper>
        )}

        <Paper radius="md" p="md" withBorder>
          <Stack gap={4}>
            <Text fw={700}>Ваше объявление увидят в городских чатах LeWheel</Text>
            <Text size="sm" c="dimmed">Семь дней показов во всех подключённых чатах. В публикации — до девяти фото, ссылка на объявление и кнопка связи с продавцом.</Text>
          </Stack>
        </Paper>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
          {CHAT_PROMOTION_OPTIONS.map((option, index) => (
            <Paper key={option.id} radius="md" p="md" withBorder>
              <Stack gap="sm">
                <Group justify="space-between">
                  <ThemeIcon color="teal" variant="light" size={40} radius="md"><IconBrandTelegram size={22} /></ThemeIcon>
                  <Badge color="gray" variant="light">{option.durationDays} дней</Badge>
                </Group>
                <Text fw={700}>{option.title}</Text>
                <Text size="sm" c="dimmed">{option.description}</Text>
                <Text fw={800} fz="xl">{option.amountRub} ₽</Text>
                <Button color="teal" variant={index === 0 ? "filled" : "light"} onClick={() => handleSelect(option.id)}>
                  Выбрать
                </Button>
              </Stack>
            </Paper>
          ))}
        </SimpleGrid>

        <Paper radius="md" p="md" withBorder style={{ background: "var(--market-success-surface)", borderColor: "var(--market-success-line)" }}>
          <Group gap="sm" align="center">
            <IconShieldCheck size={20} color="#059669" />
            <Text size="xs" c="var(--market-success-text)">Продвижение включается только после подтверждения оплаты платёжной системой.</Text>
          </Group>
          <Button component="a" href={supportUrl} target="_blank" rel="noreferrer" size="compact-sm" variant="subtle" color="teal" mt="xs">
            Вопросы по оплате · @{PROMOTION_PAYMENT_SUPPORT}
          </Button>
        </Paper>
      </Stack>

      {/* Модалка оплаты */}
      <Modal opened={modalOpen} onClose={() => { if (!submitting.current) setModalOpen(false) }} title="Оплата продвижения" centered size="sm" zIndex={600}>
          <Stack gap="md">
            {selectedOption && (
              <>
                <Group justify="space-between" align="center">
                  <Stack gap={2}><Text size="xs" c="var(--market-muted)">Тариф</Text><Text fw={600} c="var(--market-ink)">{selectedOption.title}</Text></Stack>
                  <Badge size="lg" color="teal" variant="light">{selectedOption.durationDays} дней</Badge>
                </Group>
                <Divider />
                <Group justify="space-between"><Text size="sm" c="var(--market-muted)">Стоимость</Text><Text fw={800} fz="xl" c="var(--market-ink)">{selectedOption.amountRub} ₽</Text></Group>
                {readyCheckout ? (
                  <>
                    <Button
                      component="a"
                      href={readyCheckout.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      fullWidth
                      size="md"
                      color="teal"
                      leftSection={<IconCreditCard size={18} />}
                      onClick={(event) => {
                        const app = window.Telegram?.WebApp
                        if (app?.openLink) {
                          event.preventDefault()
                          app.openLink(readyCheckout.checkoutUrl)
                        }
                      }}
                    >
                      Открыть страницу оплаты
                    </Button>
                    <Button variant="subtle" color="teal" onClick={() => {
                      setOrderId(readyCheckout.orderId)
                      setPaymentStatus("success")
                      setCheckAttempt((attempt) => attempt + 1)
                      setModalOpen(false)
                    }}>Проверить оплату</Button>
                  </>
                ) : (
                  <Button fullWidth size="md" color="teal" leftSection={<IconCreditCard size={18} />} loading={pending} onClick={handlePay}>
                    {insideMiniApp ? "Подготовить оплату" : "Оплатить"} {selectedOption.amountRub} ₽
                  </Button>
                )}
                <Text size="xs" c="var(--market-muted)" ta="center">Тариф активируется после подтверждения оплаты платёжной системой.</Text>
              </>
            )}
          </Stack>
      </Modal>
    </Box>
  )
}
