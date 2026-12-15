"use client"

import { openPaymentSupport } from "@/lib/payment-support"

import { useEffect, useRef, useState } from "react"
import { checkPromotionOrder } from "@/lib/check-promotion-order"
import Link from "next/link"
import { ActionIcon, Badge, Button, Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core"
import { IconBrandTelegram, IconCreditCard, IconExternalLink, IconReceipt, IconTrendingUp } from "@tabler/icons-react"
import { PROMOTION_TARIFFS } from "@/lib/promotion-tariffs"
import { plural } from "@/lib/plural"
import MetricCard from "@/components/ui/MetricCard"
import ScenicBanner from "@/components/ui/ScenicBanner"

export type PromotionOrder = {
  id: string
  tariffId: string
  /** Число публикаций в чатах — приходит из статистики кабинета. */
  _count?: { chatPosts: number }
  /** Unremoved publications include repeated posts to the same destination. */
  chatPublicationCount?: number
  /** Distinct destinations among those unremoved publications. */
  chatCount?: number
  amountRub: number
  durationDays: number
  status: string
  provider: string
  promoUntil: string | null
  paidAt: string | null
  createdAt: string
  listing: { id: string; title: string; status: string }
}

type PromotionPanelProps = {
  children: React.ReactNode
  spentRub: number
  activePromotions: number
  paidCount: number
  orders: PromotionOrder[]
  refresh: () => Promise<unknown>
}

const PROMOTION_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: "Ждёт подтверждения", color: "yellow" },
  PAID: { label: "Оплачено", color: "teal" },
  FAILED: { label: "Ошибка оплаты", color: "red" },
  CANCELED: { label: "Отменено", color: "gray" },
  REFUNDED: { label: "Возврат", color: "blue" },
  REVIEW_REQUIRED: { label: "Нужна проверка", color: "orange" },
}

/* Названия берутся из самих тарифов, а не дублируются списком: прежний
   список не знал о тарифе чатов, и продавец увидел бы в своих оплатах
   «chats» вместо «Показ в чатах». */
const PROMOTION_TARIFF_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(PROMOTION_TARIFFS).map((tariff) => [tariff.id, tariff.title]),
)

const formatRubles = (value: number) => new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0,
}).format(value)

const formatOrderDate = (value: string) => new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
}).format(new Date(value))

const paymentMessages = {
  activated: "Оплата подтверждена.",
  canceled: "Платёж не завершён.",
  pending: "Подтверждения пока нет. Если деньги списаны, не платите повторно. Проверьте статус позже.",
  review_required: "Платёж требует проверки. Обратитесь в поддержку.",
  unknown: "Не удалось сопоставить платёж с заказом. Обратитесь в поддержку.",
  sign_in: "Войдите снова, чтобы проверить заказ.",
  limited: "Слишком много запросов. Повторите через минуту.",
  unavailable: "Не удалось получить статус. Повторите проверку позже.",
  stale: "Не удалось обновить историю. Проверьте заказ позже.",
}

function CheckPayment({ order, refresh }: { order: PromotionOrder; refresh: () => Promise<unknown> }) {
  const request = useRef<AbortController | null>(null)
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<keyof typeof paymentMessages | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function check() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setChecking(true)
    setResult(null)
    const timer = window.setTimeout(() => controller.abort(), 20000)
    try {
      const status = await checkPromotionOrder(order.listing.id, order.id, controller.signal)
      setResult(status)
      if (status === "activated" || status === "canceled" || status === "review_required") {
        await refresh()
      }
    } catch {
      setResult("stale")
    } finally {
      window.clearTimeout(timer)
      request.current = null
      setChecking(false)
    }
  }

  return <Stack gap="xs" mt="xs" align="flex-start">
    <Button loading={checking} variant="light" color="teal" size="sm" onClick={check}>Проверить оплату</Button>
    {result && <Text role="status" size="sm">{paymentMessages[result]}</Text>}
    {result === "sign_in" && <Link href="/auth/signin?callbackUrl=%2Fdashboard%3Ftab%3Dpayments">Войти в кабинет</Link>}
    {(result && result !== "activated" && result !== "canceled" && result !== "sign_in") && <Link href="/help/support" onClick={event => openPaymentSupport(event, { kind: "promotion", orderId: order.id })}>Написать в поддержку</Link>}
  </Stack>
}

export default function PromotionPanel({ children, spentRub, activePromotions, paidCount, orders, refresh }: PromotionPanelProps) {
  return (
    <Stack gap="md">
      <ScenicBanner scene="payments">
        <Stack gap="sm" maw={520}>
          <Text component="h2" fw={800} fz="h2">Продвижение объявлений</Text>
          <Button component={Link} href="/services/advertising?offer=promotion" color="indigo" w="fit-content">Продвинуть объявление</Button>
        </Stack>
      </ScenicBanner>
      {children}
      {orders.length > 0 && <>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <MetricCard label="Оплачено за продвижение" value={formatRubles(spentRub)} icon={<IconCreditCard size={20} />} color="indigo" size="md" />
        <MetricCard label="Активные продвижения" value={activePromotions} icon={<IconTrendingUp size={20} />} color="teal" size="md" />
        <MetricCard label="Оплаты продвижений" value={paidCount} icon={<IconReceipt size={20} />} color="violet" size="md" />
      </SimpleGrid>

      <Paper radius="md" p={{ base: "md", md: "lg" }} withBorder>
        <Stack gap="xs">
          <Text fw={800} fz="lg">История продвижений</Text>
            {orders.map((order) => {
              const status = PROMOTION_STATUS_META[order.status] || { label: order.status, color: "gray" }
              const publicationCount = order.chatPublicationCount ?? order._count?.chatPosts ?? 0
              return (
                <Paper key={order.id} radius="md" p="sm" withBorder>
                  <Group justify="space-between" align="center" gap="md" wrap="wrap">
                    <Stack gap={2} style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
                      <Group gap="xs">
                        <Text fw={700} size="sm">{order.listing.title}</Text>
                        <Badge size="xs" color={status.color} variant="light">{status.label}</Badge>
                      </Group>
                      <Text size="xs" c="dimmed">
                        Тариф «{PROMOTION_TARIFF_LABELS[order.tariffId] || order.tariffId}» · {order.durationDays} дн. · заказ от {formatOrderDate(order.createdAt)}
                      </Text>
                      {order.promoUntil && <Text size="xs" c="teal.7">Продвижение до {formatOrderDate(order.promoUntil)}</Text>}
                      {/* Reposts and destination chats are separate counts;
                          neither is an audience or impression measurement. */}
                      {publicationCount > 0 && (
                        <Group gap={4}>
                          <IconBrandTelegram size={12} color="var(--mantine-color-blue-6)" />
                          <Text size="xs" c="indigo.7">
                            {publicationCount} {plural(publicationCount, "публикация", "публикации", "публикаций")}
                            {order.chatCount !== undefined && ` в ${order.chatCount} ${plural(order.chatCount, "чате", "чатах", "чатах")}`}
                          </Text>
                        </Group>
                      )}
                    </Stack>
                    <Group gap="xs">
                      <Text fw={800}>{formatRubles(order.amountRub)}</Text>
                      {!["PENDING", "REVIEW_REQUIRED"].includes(order.status) && <ActionIcon component={Link} href={`/listings/${order.listing.id}/promote`} color="indigo" variant="subtle" aria-label={`Открыть продвижение ${order.listing.title}`}><IconExternalLink size={17} /></ActionIcon>}
                    </Group>
                  </Group>
                  {order.status === "PENDING" && <CheckPayment order={order} refresh={refresh} />}
                  {order.status === "REVIEW_REQUIRED" && (
                    <Button component={Link} href="/help/support" onClick={event => openPaymentSupport(event, { kind: "promotion", orderId: order.id })} mt="xs" variant="light" color="teal" size="sm">Написать в поддержку</Button>
                  )}
                </Paper>
              )
            })}
        </Stack>
      </Paper>
      </>}
    </Stack>
  )
}
