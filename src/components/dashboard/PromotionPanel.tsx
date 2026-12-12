"use client"

import Link from "next/link"
import { ActionIcon, Badge, Button, Center, Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core"
import { IconBrandTelegram, IconCreditCard, IconExternalLink, IconReceipt, IconTrendingUp } from "@tabler/icons-react"
import { CHAT_PROMOTION_OPTIONS, PROMOTION_TARIFFS } from "@/lib/promotion-tariffs"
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
  spentRub: number
  activePromotions: number
  paidCount: number
  orders: PromotionOrder[]
  onViewListings: () => void
}

const PROMOTION_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: "Ожидает оплаты", color: "yellow" },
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

export default function PromotionPanel({ spentRub, activePromotions, paidCount, orders, onViewListings }: PromotionPanelProps) {
  return (
    <Stack gap="md">
      <ScenicBanner scene="payments">
        <Stack gap="sm" maw={520}>
          <Text component="h2" fw={800} fz="h2">Продвижение объявлений</Text>
          <Text>Отдельная услуга для уже опубликованных объявлений</Text>
          <Button onClick={onViewListings} color="indigo" w="fit-content">Выбрать объявление</Button>
        </Stack>
      </ScenicBanner>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <MetricCard label="Оплачено за продвижение" value={formatRubles(spentRub)} icon={<IconCreditCard size={20} />} color="indigo" size="md" />
        <MetricCard label="Активные продвижения" value={activePromotions} icon={<IconTrendingUp size={20} />} color="teal" size="md" />
        <MetricCard label="Успешные оплаты" value={paidCount} icon={<IconReceipt size={20} />} color="violet" size="md" />
      </SimpleGrid>

      <Paper radius="md" p={{ base: "md", md: "lg" }} withBorder>
        <Group justify="space-between" align="flex-start" mb="md" gap="sm">
          <Stack gap={1}>
            <Text fw={800} fz="lg">История продвижений</Text>
            <Text size="sm" c="dimmed">Здесь отображаются только реальные заказы и подтверждённые платежи.</Text>
          </Stack>
          <Button component={Link} href="/dashboard?tab=listings" variant="light" color="indigo" size="sm" leftSection={<IconTrendingUp size={16} />}>Выбрать объявление</Button>
        </Group>

        {orders.length === 0 ? (
          /* Пустое состояние показывает тарифы, а не бухгалтерию.

             Прежний текст «после настройки платёжного провайдера» был
             языком разработчика: раздел, куда продавец заходит узнать про
             продвижение, не называл ни цен, ни выгоды — и не продавал. */
          <Stack gap="md" py="sm">
            <Stack align="center" gap={4} ta="center">
              <Text fw={700}>Продвижение в городских чатах LeWheel</Text>
              <Text size="sm" c="dimmed" maw={460}>
                Выберите своё активное объявление и частоту публикаций. Стоимость указана за 7 дней.
              </Text>
            </Stack>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              {CHAT_PROMOTION_OPTIONS.map((tariff) => (
                <Paper key={tariff.id} radius="md" p="md" withBorder>
                  <Stack gap={4}>
                    <Text fw={800} fz="sm">{tariff.title}</Text>
                    <Text fw={800} fz="lg" c="indigo" ff="var(--font-display),sans-serif">
                      {tariff.amountRub.toLocaleString("ru-RU")} ₽
                    </Text>
                    <Text size="xs" c="dimmed">{tariff.durationDays} дн. · {tariff.description}</Text>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>
            <Center>
              <Button onClick={onViewListings} color="indigo" size="sm" leftSection={<IconTrendingUp size={16} />}>
                Выбрать объявление для продвижения
              </Button>
            </Center>
          </Stack>
        ) : (
          <Stack gap="xs">
            {orders.map((order) => {
              const status = PROMOTION_STATUS_META[order.status] || { label: order.status, color: "gray" }
              const publicationCount = order.chatPublicationCount ?? order._count?.chatPosts ?? 0
              return (
                <Paper key={order.id} radius="md" p="sm" withBorder>
                  <Group justify="space-between" align="center" gap="md" wrap="wrap">
                    <Stack gap={2} style={{ flex: 1, minWidth: 220 }}>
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
                      <ActionIcon component={Link} href={`/listings/${order.listing.id}/promote`} color="indigo" variant="subtle" aria-label={`Открыть продвижение ${order.listing.title}`}><IconExternalLink size={17} /></ActionIcon>
                    </Group>
                  </Group>
                </Paper>
              )
            })}
          </Stack>
        )}
      </Paper>
    </Stack>
  )
}
