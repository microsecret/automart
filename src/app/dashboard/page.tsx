"use client"
export const dynamic = "force-dynamic"
import { Suspense, useEffect, useState } from "react"
import useSWR from "swr"
import { notifications } from "@mantine/notifications"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Alert, Anchor, Box, Stack, Group, Text, ThemeIcon, SimpleGrid, Paper, Badge, Center, Avatar, Button, Divider, ActionIcon, TextInput, Modal } from "@mantine/core"
import { IconLayoutDashboard, IconMessageCircle2, IconTag, IconHeart, IconEye, IconStar, IconCar, IconPlus, IconSettings, IconTrendingUp, IconClock, IconExternalLink, IconTrash, IconEdit, IconAlertCircle, IconCircleCheck, IconFileDescription, IconClipboardCheck, IconArrowRight, IconTruckDelivery, IconTools, IconAt, IconPhone, IconBrandTelegram, IconShieldCheck, IconGavel, IconGasStation } from "@tabler/icons-react"
import { useSession } from "next-auth/react"
import { formatPriceShort, formatMileage, formatRelativeDate, parseImages, initialOf } from "@/lib/format"
import BrandIcon from "@/components/brands/BrandIcon"
import { fetchJson } from "@/lib/api-client"
import { AsyncErrorState, AsyncLoadingState, ResultsGridSkeleton } from "@/components/ui/AsyncStates"
import MetricCard from "@/components/ui/MetricCard"
import { LISTING_STATUS, LISTING_STATUS_META } from "@/lib/listing-lifecycle"
import VehicleFallback from "@/components/listings/VehicleFallback"
import ShareInviteCard from "@/components/dashboard/ShareInviteCard"
import GaragePanel, { type GarageResponse } from "@/components/dashboard/GaragePanel"
import ScenicBanner from "@/components/ui/ScenicBanner"
import SubscriptionsPanel from "@/components/dashboard/SubscriptionsPanel"
import PublicationTariffs from "@/app/services/publication-access/publication-tariffs"
import Campaign from "@/components/campaigns/Campaign"
import PackageHistory from "@/components/dashboard/PackageHistory"
import PromotionPanel, { type PromotionOrder } from "@/components/dashboard/PromotionPanel"
import { FORUM_SIGNATURE_MAX } from "@/lib/forum"
import AvatarUpload from "@/components/dashboard/AvatarUpload"

type DashboardVehicle = {
  id: string
  make: string
  model: string
  year: number
  price: number
  mileage: number | null
  vin: string | null
  images: string | null
  location: string
  vehicleType: string
  bodyType: string | null
}

type DashboardPart = {
  id: string
  name: string
  price: number
  images: string | null
}

type DashboardListing = {
  id: string
  title: string
  price: number
  status: string
  statusReason: string | null
  isFeatured: boolean
  views: number
  createdAt: string
  vehicle: DashboardVehicle | null
  part: DashboardPart | null
}

type DashboardFavorite = {
  id: string
  price: number
  vehicle: DashboardVehicle | null
}

type DashboardResponse = {
  publicationCities: { kazan: boolean; ufa: boolean }
  stats: {
    totalListings: number
    totalViews: number
    favoritesCount: number
    reviewsCount: number
    garageCount: number
    avgRating: number
    unreadMessages: number
    memberSince: string | null
    promotionPaidCount: number
    promotionSpentRub: number
    activePromotions: number
  }
  workflow: {
    drafts: number
    pendingModeration: number
    active: number
    needsAttention: number
  }
  listings: DashboardListing[]
  favorites: DashboardFavorite[]
  promotionOrders: PromotionOrder[]
}

type ListingDeleteResponse = { success: boolean }
type ProfileUpdateResponse = { user: { name: string } }
type AccountProfileResponse = {
  user: {
    id: string
    name: string | null
    email: string | null
    emailVerified: string | null
    image: string | null
    phone: string | null
    telegramUsername: string | null
    telegramVerifiedAt: string | null
    role: string
    createdAt: string
    registrationChannel: "TELEGRAM" | "WEB"
    forumSignature: string | null
  }
}
type RemovalConfirmation = { kind: "listing" | "garage"; id: string; title: string }

/* Имя бота для ссылки привязки. Подчищается от «собаки»: в настройках
   его пишут и так, и так, а в адресе t.me она лишняя. */
const TELEGRAM_BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || ""

const DASHBOARD_TABS = new Set(["listings", "payments", "favorites", "garage", "subscriptions", "profile"])

const formatMemberSince = (value: string | null) => value
  ? new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(new Date(value))
  : "—"

const DASHBOARD_TAB_LABELS: Record<string, string> = {
  listings: "Мои объявления",
  favorites: "Избранное",
  garage: "Личный гараж",
  payments: "Оплаты",
  subscriptions: "Подписки на поиск",
  profile: "Профиль и настройки",
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<Box p={{ base: "sm", md: "md" }}><ResultsGridSkeleton count={6} mediaHeight={44} /></Box>}>
      <DashboardContent />
    </Suspense>
  )
}

function DashboardContent() {
  const { data: session, update: updateSession } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const createdListingId = searchParams.get("created")?.trim() || ""
  const [tab, setTab] = useState("listings")
  /* Плитки статусов ведут в отфильтрованный список.

     Раньше все четыре открывали один и тот же перечень целиком: нажав
     «На проверке», человек получал вперемешку черновики, активные и
     отклонённые — и сам искал среди них те, ради которых нажимал. */
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [isProfileEditorOpen, setIsProfileEditorOpen] = useState(false)
  const [profileName, setProfileName] = useState("")
  const [profileSignature, setProfileSignature] = useState("")
  const [profileImage, setProfileImage] = useState<string | null>(null)
  const [isProfileSaving, setIsProfileSaving] = useState(false)
  const [garageDeletingId, setGarageDeletingId] = useState<string | null>(null)
  const [removalConfirmation, setRemovalConfirmation] = useState<RemovalConfirmation | null>(null)
  const [isRemovalSaving, setIsRemovalSaving] = useState(false)
  /* Те же условия, что у шапки и бокового меню.

     Здесь запрос шёл с настройками по умолчанию: обновлялся при каждом
     возврате на вкладку и дедуплицировался всего две секунды. Шапка и
     меню просят тот же адрес с паузой в двадцать секунд и без
     обновления по фокусу — из-за расхождения кабинет сбрасывал общий
     кэш и передёргивал самый дорогой запрос сайта (объявления,
     избранное, гараж, заказы продвижения) на каждое переключение
     вкладки браузера. */
  const { data, error, isLoading, mutate } = useSWR<DashboardResponse>(
    "/api/dashboard/stats",
    fetchJson,
    { revalidateOnFocus: false, dedupingInterval: 20_000 },
  )
  const { data: garageData, error: garageError, isLoading: isGarageLoading, mutate: mutateGarage } = useSWR<GarageResponse>(
    tab === "garage" ? "/api/garage" : null,
    fetchJson,
    { revalidateOnFocus: false },
  )
  const { data: accountData, error: accountError, isLoading: isAccountLoading, mutate: mutateAccount } = useSWR<AccountProfileResponse>(
    tab === "profile" && session?.user?.id ? `/api/users/${encodeURIComponent(session.user.id)}` : null,
    fetchJson,
    { revalidateOnFocus: false },
  )

  const selectTab = (nextTab: string) => {
    setTab(nextTab)
    const nextParams = new URLSearchParams(searchParams.toString())
    if (nextTab === "listings") nextParams.delete("tab")
    else nextParams.set("tab", nextTab)
    router.replace(nextParams.size ? `/dashboard?${nextParams.toString()}` : "/dashboard", { scroll: false })
  }

  const archiveListing = async (id: string) => {
    try {
      await fetchJson<ListingDeleteResponse>(`/api/listings/${id}`, { method: "DELETE" })
      notifications.show({ title: "Снято с публикации", message: "Объявление перенесено в архив", color: "green" })
      await mutate()
      return true
    } catch (error) {
      notifications.show({ title: "Ошибка", message: error instanceof Error ? error.message : "Не удалось удалить", color: "red" })
      return false
    }
  }

  useEffect(() => {
    setProfileName(session?.user?.name || "")
  }, [session?.user?.name])

  /* Подпись приходит из учётной записи, а не из сессии: в сессии её нет,
     и без этого поле открывалось бы пустым поверх сохранённого текста. */
  useEffect(() => {
    setProfileSignature(accountData?.user?.forumSignature || "")
    setProfileImage(accountData?.user?.image ?? null)
  }, [accountData?.user?.forumSignature, accountData?.user?.image])

  useEffect(() => {
    const requestedTab = searchParams.get("tab")
    setTab(requestedTab && DASHBOARD_TABS.has(requestedTab) ? requestedTab : "listings")
  }, [searchParams])

  const handleProfileSave = async () => {
    setIsProfileSaving(true)
    try {
      const payload = await fetchJson<ProfileUpdateResponse>("/api/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: profileName, forumSignature: profileSignature, image: profileImage ?? "" }),
      })

      /* Картинка идёт в сессию вместе с именем: иначе аватар в шапке
         останется прежним до перезахода. */
      await updateSession({ name: payload.user.name, image: profileImage })
      await mutateAccount()
      setIsProfileEditorOpen(false)
      notifications.show({ title: "Профиль обновлён", message: "Изменения сохранены.", color: "teal" })
    } catch (error) {
      notifications.show({ title: "Не удалось сохранить", message: error instanceof Error ? error.message : "Повторите попытку", color: "red" })
    } finally {
      setIsProfileSaving(false)
    }
  }

  const deleteGarageVehicle = async (id: string) => {
    setGarageDeletingId(id)
    try {
      await fetchJson(`/api/garage?id=${encodeURIComponent(id)}`, { method: "DELETE" })

      await Promise.all([mutateGarage(), mutate()])
      notifications.show({ title: "Удалено из гаража", message: "Автомобиль больше не отображается в личном кабинете.", color: "gray" })
      return true
    } catch (error) {
      notifications.show({ title: "Не удалось удалить автомобиль", message: error instanceof Error ? error.message : "Повторите попытку", color: "red" })
      return false
    } finally {
      setGarageDeletingId(null)
    }
  }

  const confirmRemoval = async () => {
    if (!removalConfirmation) return
    const target = removalConfirmation
    setIsRemovalSaving(true)
    try {
      const succeeded = target.kind === "listing" ? await archiveListing(target.id) : await deleteGarageVehicle(target.id)
      if (succeeded) setRemovalConfirmation(null)
    } finally {
      setIsRemovalSaving(false)
    }
  }

  if (isLoading) return <Box p={{ base: "sm", md: "md" }}><ResultsGridSkeleton count={6} mediaHeight={44} /></Box>
  if (error || !data) return <Box p={{ base: "sm", md: "md" }}><AsyncErrorState title="Не удалось загрузить личный кабинет" description="Статистика и объявления временно недоступны. Повторите запрос." onRetry={() => mutate()} /></Box>

  const stats = data.stats
  const workflow = data.workflow
  const greetingName = session?.user?.name?.trim().split(" ")[0]
  const accountProfile = accountData?.user
  const accountCompletion = accountProfile ? Math.round([
    Boolean(accountProfile.name?.trim()),
    Boolean(accountProfile.email && accountProfile.emailVerified),
    Boolean(accountProfile.phone),
    Boolean(accountProfile.telegramVerifiedAt),
  ].filter(Boolean).length / 4 * 100) : 0
  const hasAttentionItems = workflow.needsAttention > 0
  /* Есть ли у человека объявления вообще.
     Замер базы: 358 зарегистрированных, объявления есть у 44. Для
     остальных кабинет показывал десять нулей на первом экране. */
  const hasAnyListings = workflow.drafts + workflow.pendingModeration + workflow.active + workflow.needsAttention > 0

  return (
    <Box p={{ base: "sm", md: "md" }}>
      <Stack gap="md">
        {/* Шапка кабинета — одна строка: приветствие и раздел слева, два
            действия справа.

            Раньше здесь шли подряд заголовок «Личный кабинет» с кнопкой
            «Разместить», карточка «Расскажите о нас» и карточка «Рабочее
            пространство» с «Новым объявлением» — на одном экране шесть
            кнопок подачи вместе с меню и шапкой сайта. Владелец назвал это
            разнобоем: одно действие — одна кнопка. */}
        {!["garage", "subscriptions", "payments"].includes(tab) && (
        <ScenicBanner scene={tab === "profile" ? "profile" : "buy"} className="lw-dashboard-welcome">
        <Group gap="md" align="center" justify="space-between" wrap="wrap" className="dashboard-head">
          <Group gap="sm" align="center" wrap="nowrap" miw={0}>
            <ThemeIcon variant="light" color="indigo" size={44} radius="md">{tab === "profile" ? <IconSettings size={22} /> : <IconLayoutDashboard size={22} />}</ThemeIcon>
            <Stack gap={0} miw={0}>
              <Text component="h1" c="var(--market-ink)" ff="var(--font-display),sans-serif" className="dashboard-head__title">
                {tab === "profile" ? "Профиль и настройки" : `Здравствуйте${greetingName ? `, ${greetingName}` : ""}`}
              </Text>
              <Text size="xs" c="var(--market-muted)">Личный кабинет · {DASHBOARD_TAB_LABELS[tab] || "Мои объявления"}</Text>
            </Stack>
          </Group>
          {tab !== "profile" && <Group gap="xs" wrap="nowrap" className="dashboard-head__actions">
            <Button component={Link} href="/dashboard/deliveries" variant="default" size="sm" leftSection={<IconTruckDelivery size={16} />}>Мои доставки</Button>
            <Button component={Link} href="/listings/create/vehicle" color="indigo" size="sm" leftSection={<IconPlus size={16} />}><span className="lw-label-full">Разместить объявление</span><span className="lw-label-short">Разместить</span></Button>
          </Group>}
        </Group>

        </ScenicBanner>
        )}
        {hasAttentionItems && (
          <Alert color="orange" variant="light" icon={<IconAlertCircle size={18} />} className="dashboard-attention">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Text size="sm">Есть объявления, которым нужно ваше действие: в карточке указаны причина и следующий шаг.</Text>
              <Button size="compact-sm" variant="white" color="orange" onClick={() => { setStatusFilter(LISTING_STATUS.REJECTED); selectTab("listings") }}>Открыть</Button>
            </Group>
          </Alert>
        )}

        {/* Статусы объявлений — отдельной полосой и только у тех, у кого
            объявления есть. */}
          {hasAnyListings && tab === "listings" && (
          <SimpleGrid className="dashboard-workspace__status-grid" cols={{ base: 2, sm: 4 }} spacing="xs" >
            {[
              { label: "Черновики", value: workflow.drafts, icon: <IconFileDescription size={17} />, color: "gray", status: LISTING_STATUS.DRAFT },
              { label: "На проверке", value: workflow.pendingModeration, icon: <IconClipboardCheck size={17} />, color: "yellow", status: LISTING_STATUS.PENDING_MODERATION },
              { label: "Активные", value: workflow.active, icon: <IconCircleCheck size={17} />, color: "teal", status: LISTING_STATUS.ACTIVE },
              { label: "Нужно открыть", value: workflow.needsAttention, icon: <IconAlertCircle size={17} />, color: hasAttentionItems ? "orange" : "gray", status: LISTING_STATUS.REJECTED },
            ].map((item) => (
              <Button key={item.label} variant="subtle" color={item.color} className="dashboard-workspace__status" data-active={statusFilter === item.status ? "true" : undefined} onClick={() => { setStatusFilter((current) => (current === item.status ? null : item.status)); selectTab("listings") }} rightSection={<IconArrowRight size={14} />}>
                <ThemeIcon size={30} radius="md" variant="light" color={item.color}>{item.icon}</ThemeIcon>
                <Stack gap={0} align="flex-start" style={{ flex: 1 }}>
                  <Text size="xs" c="dimmed" fw={600}>{item.label}</Text>
                  <Text size="lg" c="var(--market-ink)" fw={800} lh={1}>{item.value}</Text>
                </Stack>
              </Button>
            ))}
          </SimpleGrid>
          )}

        {/* Показатели кабинета.

            Шесть карточек с голыми числами: у нового человека это шесть
            нулей подряд на первом экране — сообщение «здесь ничего нет»
            вместо «вот с чего начать». Теперь у нуля стоит подсказка, что
            он значит и что сделать, а карточка ведёт в свой раздел.

            Цвета берутся из палитры, а не из жёстких значений: прежние
            #1c4291 и #eef2fb остались от старой темы и не менялись вместе
            с ней, а в тёмной теме светлая подложка становилась пятном. */}
        {/* Шесть показателей — тоже только при наличии объявлений.

            Подсказки у нулей («Разместите первое», «Появятся после
            публикации») написаны верно, но шесть подсказок подряд — это
            уже не помощь, а перечень того, чего у человека нет. Вместо
            них ниже стоит один блок с первым шагом. */}
        {tab === "listings" && (hasAnyListings ? (
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
          {[
            { label: "Объявления", value: stats.totalListings, icon: <IconTag size={18} />, tone: "indigo", href: "/dashboard?tab=listings", hint: "Разместите первое" },
            { label: "Просмотры", value: stats.totalViews, icon: <IconEye size={18} />, tone: "cyan", href: "/dashboard?tab=listings", hint: "Появятся после публикации" },
            { label: "Избранное", value: stats.favoritesCount, icon: <IconHeart size={18} />, tone: "pink", href: "/favorites", hint: "Сохраняйте, что понравилось" },
            { label: "Отзывы", value: stats.reviewsCount, icon: <IconStar size={18} />, tone: "orange", href: "/dashboard?tab=profile", hint: "Появятся после сделок" },
            { label: "Сообщения", value: stats.unreadMessages > 0 ? `+${stats.unreadMessages}` : 0, icon: <IconMessageCircle2 size={18} />, tone: "teal", href: "/messages", hint: "Пока тихо" },
            { label: "Рейтинг", value: stats.avgRating || "—", icon: <IconTrendingUp size={18} />, tone: "violet", href: "/dashboard?tab=profile", hint: "После первого отзыва" },
          ].map((card) => {
            const isEmpty = !card.value || card.value === 0 || card.value === "—"
            return (
              <MetricCard
                key={card.label}
                label={card.label}
                value={card.value}
                href={card.href}
                icon={card.icon}
                color={card.tone}
                description={isEmpty ? card.hint : card.label}
                className="dashboard-stat"
              />
            )
          })}
        </SimpleGrid>
        ) : (
          /* Первый шаг вместо пустой статистики.
           *
           * Человек зарегистрировался и попал в кабинет, где показывать
           * нечего. Вместо шести нулей — три действия, с которых площадка
           * начинается: продать своё, посмотреть чужое, найти запчасть.
           * Каждое ведёт в рабочий раздел, а не в обучение. */
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" className="dashboard-first-steps">
            {[
              /* Все три ведут туда, где уже есть что смотреть.
                 «Доставка из-за рубежа» повторяла кнопку «Мои доставки» в
                 шапке кабинета, а «Найти запчасть» вела в пустой каталог:
                 на 28.09.2026 в нём ноль деталей. */
              { title: "Лоты аукционов", note: "Корея, Япония и Китай: цена лота в рублях и расчёт под ключ", href: "/auctions", icon: <IconGavel size={18} />, tone: "indigo" },
              { title: "Объявления", note: "Машины от владельцев по России", href: "/", icon: <IconTag size={18} />, tone: "indigo" },
              { title: "Цены на заправках", note: "Карта АЗС, цены обновляются каждые 15 минут", href: "/services/fuel-map", icon: <IconGasStation size={18} />, tone: "indigo" },
            ].map((step) => (
              <Paper key={step.title} component={Link} href={step.href} radius="md" p="md" withBorder className="dashboard-stat">
                <Group gap="sm" align="flex-start" wrap="nowrap">
                  <ThemeIcon variant="light" color={step.tone} size={36} radius="md">{step.icon}</ThemeIcon>
                  <Stack gap={2} miw={0}>
                    <Text size="sm" fw={700} c="var(--market-ink)" lh={1.2}>{step.title}</Text>
                    <Text size="xs" c="dimmed" lh={1.35} className="dashboard-first-steps__note">{step.note}</Text>
                  </Stack>
                </Group>
              </Paper>
            ))}
          </SimpleGrid>
        ))}
        {/* Контент табов */}
        {tab === "listings" && (
          <Stack gap="xs" id="dashboard-listings">
            {createdListingId && (
              <Alert color="teal" variant="light" title="Объявление отправлено на модерацию" icon={<IconCircleCheck size={18} />}>
                Карточка сохранена в «Моих объявлениях». Здесь будет виден результат проверки и причина, если понадобятся исправления.
              </Alert>
            )}
            {data.listings.length === 0 ? (
              <Paper radius="md" p="md" withBorder>
                <Center>
                  {/* Пустой экран — это точка, где продавец решает, продолжать
                      ли. Машина в гараже уже содержит характеристики, поэтому
                      подача из неё короче, чем заполнение формы с нуля. */}
                  <Stack align="center" gap="sm" maw={420} ta="center">
                    <ThemeIcon variant="light" color="indigo" size={36} radius="md"><IconTag size={20} /></ThemeIcon>
                    <Text fw={700}>У вас пока нет объявлений</Text>
                    <Text size="sm" c="dimmed">
                      {stats.garageCount > 0
                        ? "В гараже уже есть автомобиль — характеристики подставятся автоматически, останется добавить цену и фотографии."
                        : "Объявление проходит проверку модератором, после чего появляется в каталоге. Обычно это занимает несколько часов."}
                    </Text>
                    <Group gap="xs" justify="center">
                      <Button component={Link} href="/listings/create/vehicle" size="sm" color="indigo" leftSection={<IconPlus size={16} />}>
                        {stats.garageCount > 0 ? "Разместить объявление" : "Создать первое"}
                      </Button>
                      {stats.garageCount > 0 && (
                        <Button component={Link} href="/dashboard?tab=garage" size="sm" variant="light" color="teal" leftSection={<IconCar size={16} />}>
                          Мой гараж
                        </Button>
                      )}
                    </Group>
                  </Stack>
                </Center>
              </Paper>
            ) : (
              /* «Нужно открыть» — это и отклонённые, и приостановленные:
                 так их считает плитка. Фильтр брал только отклонённые, и
                 на плитке стояло «2», а в списке было одно (аудит кабинета
                 28.10.2026). */
              data.listings.filter((l) => !statusFilter || l.status === statusFilter || (statusFilter === LISTING_STATUS.REJECTED && l.status === LISTING_STATUS.PAUSED)).map((l) => {
                const isVehicle = !!l.vehicle
                const images = parseImages(isVehicle ? l.vehicle?.images : l.part?.images)
                const image = images[0]
                const listingTarget = l.vehicle || l.part
                if (!listingTarget) return null
                const href = isVehicle ? `/listings/vehicle/${listingTarget.id}` : `/listings/part/${listingTarget.id}`
                const statusMeta = LISTING_STATUS_META[l.status as keyof typeof LISTING_STATUS_META] || LISTING_STATUS_META[LISTING_STATUS.DRAFT]
                return (
                  <Paper key={l.id} className="dashboard-listing-card" radius="md" p="sm" withBorder>
                    <Group gap="md" align="center" wrap="nowrap">
                      <Link href={href} style={{ flexShrink: 0 }}>
                        <Box className="dashboard-listing-card__media">
                          {image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={image} alt={l.title} loading="lazy" />
                          ) : isVehicle ? (
                            <VehicleFallback type={l.vehicle?.vehicleType || "CAR"} bodyType={l.vehicle?.bodyType} compact />
                          ) : (
                            <ThemeIcon variant="light" color="indigo" size={34} radius="xl" aria-label="Фото запчасти не добавлено"><IconTools size={18} /></ThemeIcon>
                          )}
                        </Box>
                      </Link>
                      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                        <Group gap="sm" align="center">
                          {isVehicle && l.vehicle && <BrandIcon brand={l.vehicle.make} size={28} />}
                          <Link href={href} style={{ textDecoration: "none" }}>
                            <Text fw={600} fz="sm" c="var(--market-ink)" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.title}</Text>
                          </Link>
                          <Badge size="xs" color={statusMeta.color} variant="light">{statusMeta.label}</Badge>
                          {l.isFeatured && <Badge size="xs" color="violet" variant="light">Премиум</Badge>}
                        </Group>
                        <Text fz="xs" c="var(--market-muted)">{isVehicle && l.vehicle ? `${formatMileage(l.vehicle.mileage)} · ${l.vehicle.location || "—"}` : l.part?.name}</Text>
                        {l.statusReason && l.status === LISTING_STATUS.REJECTED && (
                          <Alert
                            color="red"
                            variant="light"
                            radius="sm"
                            p="xs"
                            mt={4}
                            icon={<IconAlertCircle size={14} />}
                            title="Не прошло проверку"
                          >
                            <Text fz="xs" lh={1.45}>{l.statusReason}</Text>
                            <Anchor component={Link} href={`/listings/${l.id}/edit`} fz="xs" fw={600} mt={4} display="inline-block">
                              Исправить и отправить снова
                            </Anchor>
                          </Alert>
                        )}
                        {l.statusReason && l.status !== LISTING_STATUS.ACTIVE && l.status !== LISTING_STATUS.REJECTED && <Text fz="xs" c="red.6" lineClamp={2}>{l.statusReason}</Text>}
                        <Group gap="md">
                          <Text fw={800} fz="md" c="var(--market-ink)" ff="var(--font-display),sans-serif">{formatPriceShort(l.price)}</Text>
                          <Group gap={4}>
                            <IconEye size={13} style={{ color: "var(--market-muted)" }} />
                            <Text fz="xs" c="var(--market-muted)">{l.views} просмотров</Text>
                          </Group>
                          <Group gap={4}>
                            <IconClock size={13} style={{ color: "var(--market-muted)" }} />
                            <Text fz="xs" c="var(--market-muted)">{formatRelativeDate(l.createdAt)}</Text>
                          </Group>
                        </Group>
                      </Stack>
                      <Group gap={6} wrap="wrap">
                        {/* Продвижение — заметной кнопкой со словом, а не
                            безымянной иконкой: платная услуга была
                            практически невидима. Показывается только у
                            активного объявления — для черновика сервер
                            отвечает отказом, и продавец добирался до
                            выбора тарифа лишь затем, чтобы увидеть ошибку. */}
                        {l.status === LISTING_STATUS.ACTIVE && (
                          <Button
                            component={Link}
                            href={`/listings/${l.id}/promote`}
                            size="compact-sm"
                            variant="light"
                            color="violet"
                            leftSection={<IconTrendingUp size={14} />}
                          >
                            Продвинуть
                          </Button>
                        )}
                        <ActionIcon component={Link} href={href} variant="subtle" color="gray" size="md" aria-label={`Открыть ${l.title}`}><IconExternalLink size={16} /></ActionIcon>
                        <ActionIcon component={Link} href={`/listings/${l.id}/edit`} variant="subtle" color="indigo" size="md" aria-label={`Редактировать ${l.title}`}><IconEdit size={16} /></ActionIcon>
                        <ActionIcon variant="subtle" color="red" size="md" aria-label={`Архивировать ${l.title}`} onClick={() => setRemovalConfirmation({ kind: "listing", id: l.id, title: l.title })}><IconTrash size={16} /></ActionIcon>
                      </Group>
                    </Group>
                  </Paper>
                )
              })
            )}
          </Stack>
        )}

        {tab === "payments" && (
          <Stack>
            <PromotionPanel
              spentRub={stats.promotionSpentRub}
              activePromotions={stats.activePromotions}
              paidCount={stats.promotionPaidCount}
              orders={data.promotionOrders}
              refresh={() => mutate()}
            >
              {!searchParams.get("publicationOrder") && <PackageHistory key={session?.user?.id} />}
              <PublicationTariffs embedded cities={data.publicationCities} />
            </PromotionPanel>
          </Stack>
        )}

        {tab === "favorites" && (
          <Stack gap="xs">
            {data.favorites.length === 0 ? (
              <Paper radius="md" p="xl" withBorder>
                <Center>
                  <Stack align="center" gap="sm">
                    <ThemeIcon variant="light" color="red" size={48} radius="md"><IconHeart size={24} /></ThemeIcon>
                    {/* Одна серая строка не объясняла, зачем избранное нужно: человек
                        видел пустоту и уходил, так и не поняв, что здесь удобно
                        следить за ценой и сравнивать варианты между собой. */}
                    <Text fw={700} c="var(--market-ink)">В избранном пока пусто</Text>
                    <Text size="sm" c="dimmed" ta="center" maw={340}>
                      Сохраняйте объявления сердечком — так удобно сравнивать варианты
                      между собой и следить, не изменилась ли цена.
                    </Text>
                    <Button component={Link} href="/" size="sm" variant="light" color="indigo">Найти авто</Button>
                  </Stack>
                </Center>
              </Paper>
            ) : (
              <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
                {data.favorites.map((fav) => {
                  const v = fav.vehicle
                  if (!v) return null
                  const images = parseImages(v.images)
                  const image = images[0]
                  return (
                    <Paper key={fav.id} className="dashboard-favorite-card" radius="md" p={0} withBorder>
                      <Link href={`/listings/vehicle/${v.id}`}>
                        <Box className="dashboard-favorite-card__media">
                          {image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={image} alt={`${v.make} ${v.model}`} loading="lazy" />
                          ) : <VehicleFallback type={v.vehicleType || "CAR"} bodyType={v.bodyType} />}
                          <Box pos="absolute" top={8} right={8}><BrandIcon brand={v.make} size={28} /></Box>
                        </Box>
                      </Link>
                      <Box p="sm">
                        <Text fw={800} fz="md" c="var(--market-ink)">{formatPriceShort(fav.price)}</Text>
                        <Text fz="xs" c="var(--market-ink-soft)">{v.make} {v.model}, {v.year}</Text>
                        <Text fz="xs" c="var(--market-muted)">{formatMileage(v.mileage)}</Text>
                      </Box>
                    </Paper>
                  )
                })}
              </SimpleGrid>
            )}
          </Stack>
        )}

        {tab === "garage" && (
          <GaragePanel
            data={garageData}
            error={garageError}
            isLoading={isGarageLoading}
            deletingId={garageDeletingId}
            onRetry={() => { void mutateGarage() }}
            onRequestDelete={(vehicle) => setRemovalConfirmation({ kind: "garage", id: vehicle.id, title: `${vehicle.make} ${vehicle.model}` })}
          />
        )}

        {/* Подписки: раздела не было, хотя подписаться можно было в
            двух местах. Замер на боевом сервере — двести двенадцать
            пользователей и три подписки: люди не видели, на что подписаны,
            и не рисковали подписываться дальше. */}
        {tab === "subscriptions" && <SubscriptionsPanel />}

        {/* Приглашение друзей — внизу и только на вкладке объявлений.
            Первым блоком кабинета оно стояло над всем остальным на каждой
            вкладке, включая профиль и оплаты, и отодвигало рабочие разделы. */}
        {tab === "listings" && hasAnyListings && <Campaign offer="package" placement="dashboard" />}
        {tab === "listings" && <ShareInviteCard />}

        {tab === "profile" && (
          <Paper radius="md" p="lg" withBorder>
            <Stack gap="md">
              {accountError && (
                <Alert color="red" variant="light" icon={<IconAlertCircle size={18} />}>
                  Не удалось загрузить данные аккаунта. Проверьте соединение и повторите попытку.
                  <Button variant="subtle" color="red" size="compact-sm" ml="xs" onClick={() => mutateAccount()}>Повторить</Button>
                </Alert>
              )}
              <Group gap="md" align="center">
                <Avatar src={accountProfile?.image || session?.user?.image} size={64} radius="xl" color="indigo" className="lw-user-avatar">{initialOf(accountProfile?.name || session?.user?.name)}</Avatar>
                <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
                  <Group gap="xs" wrap="wrap">
                    <Text fw={700} fz="lg" c="var(--market-ink)">{accountProfile?.name || session?.user?.name || "Без имени"}</Text>
                    {accountCompletion === 100
                      ? <Badge color="teal" variant="light" leftSection={<IconShieldCheck size={12} />}>Аккаунт подтверждён</Badge>
                      : <Badge color="yellow" variant="light">Профиль заполнен на {accountCompletion}%</Badge>}
                  </Group>
                  <Text size="sm" c="var(--market-muted)" truncate>{accountProfile?.email || session?.user?.email || "Почта не указана"}</Text>
                  {stats.avgRating > 0 && (
                    <Group gap={4}>
                      <IconStar size={14} color="#f59e0b" fill="#f59e0b" />
                      <Text size="xs" c="var(--market-muted)">{stats.avgRating} рейтинг</Text>
                    </Group>
                  )}
                </Stack>
              </Group>
              {isAccountLoading && !accountProfile ? (
                <AsyncLoadingState label="Загружаем подтверждённые данные аккаунта…" compact />
              ) : accountProfile && (
                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                  <Paper radius="md" p="sm" bg="var(--market-surface-subtle)">
                    <Group gap="xs" wrap="nowrap" align="flex-start">
                      <ThemeIcon variant="light" color="indigo" radius="md" size={34}><IconAt size={17} /></ThemeIcon>
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" c="dimmed">Почта для входа</Text>
                        <Text size="sm" fw={600} truncate>{accountProfile.email || "Не указана"}</Text>
                        <Text size="xs" c={accountProfile.emailVerified ? "teal.7" : "yellow.8"}>{accountProfile.emailVerified ? "Подтверждена" : "Требует подтверждения"}</Text>
                      </Box>
                    </Group>
                  </Paper>
                  <Paper radius="md" p="sm" bg="var(--market-surface-subtle)">
                    <Group gap="xs" wrap="nowrap" align="flex-start">
                      <ThemeIcon variant="light" color="teal" radius="md" size={34}><IconPhone size={17} /></ThemeIcon>
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" c="dimmed">Телефон</Text>
                        <Text size="sm" fw={600} truncate>{accountProfile.phone || "Не указан"}</Text>
                        <Text size="xs" c={accountProfile.telegramVerifiedAt ? "teal.7" : "yellow.8"}>{accountProfile.telegramVerifiedAt ? "Подтверждён через Telegram" : "Не подтверждён"}</Text>
                      </Box>
                    </Group>
                  </Paper>
                  <Paper radius="md" p="sm" bg="var(--market-surface-subtle)">
                    <Group gap="xs" wrap="nowrap" align="flex-start">
                      <ThemeIcon variant="light" color="blue" radius="md" size={34}><IconBrandTelegram size={17} /></ThemeIcon>
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" c="dimmed">Telegram</Text>
                        <Text size="sm" fw={600} truncate>{accountProfile.telegramUsername ? `@${accountProfile.telegramUsername}` : "Профиль без username"}</Text>
                        {/* «Не привязан» без кнопки сообщал проблему и не
                            давал решения — тупик в самом видном месте
                            профиля. Привязка даёт уведомления о топливе и
                            вход без пароля, и до неё теперь одно нажатие. */}
                        {accountProfile.telegramVerifiedAt ? (
                          <Text size="xs" c="teal.7">Личность подтверждена</Text>
                        ) : TELEGRAM_BOT_USERNAME ? (
                          <Anchor
                            href={`https://t.me/${TELEGRAM_BOT_USERNAME}?start=link`}
                            target="_blank"
                            rel="noopener noreferrer"
                            size="xs"
                            fw={600}
                          >
                            Привязать — придут уведомления о топливе
                          </Anchor>
                        ) : (
                          <Text size="xs" c="yellow.8">Не привязан</Text>
                        )}
                      </Box>
                    </Group>
                  </Paper>
                </SimpleGrid>
              )}
              <Divider />
              <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
                <Box><Text size="xs" c="var(--market-muted)">На сайте с</Text><Text size="sm" fw={600} c="var(--market-ink)">{formatMemberSince(accountProfile?.createdAt || stats.memberSince)}</Text></Box>
                <Box><Text size="xs" c="var(--market-muted)">Всего объявлений</Text><Text size="sm" fw={600} c="var(--market-ink)">{stats.totalListings}</Text></Box>
                <Box><Text size="xs" c="var(--market-muted)">Просмотров всего</Text><Text size="sm" fw={600} c="var(--market-ink)">{stats.totalViews}</Text></Box>
                <Box><Text size="xs" c="var(--market-muted)">Отзывов</Text><Text size="sm" fw={600} c="var(--market-ink)">{stats.reviewsCount}</Text></Box>
              </SimpleGrid>
              {!isProfileEditorOpen ? (
                <Button variant="light" color="indigo" size="sm" leftSection={<IconSettings size={16} />} radius="md" onClick={() => setIsProfileEditorOpen(true)}>Редактировать профиль</Button>
              ) : (
                <Stack gap="xs">
                  {/* Фото профиля первым: человек узнаёт себя по картинке
                      раньше, чем по имени. */}
                  <AvatarUpload
                    currentImage={profileImage}
                    name={profileName}
                    onChange={setProfileImage}
                    disabled={isProfileSaving}
                  />
                  <TextInput label="Отображаемое имя" value={profileName} onChange={(event) => setProfileName(event.currentTarget.value)} maxLength={60} />
                  {/* Подпись видна под каждым сообщением на форуме:
                      ответ «у меня так же было» значит разное от
                      владельца той же машины и от постороннего. */}
                  <TextInput
                    label="Подпись на форуме"
                    placeholder="Например: Haval Jolion 2023, Москва"
                    description="Видна под вашими сообщениями. Без ссылок."
                    value={profileSignature}
                    onChange={(event) => setProfileSignature(event.currentTarget.value)}
                    maxLength={FORUM_SIGNATURE_MAX}
                  />
                  <Group gap="xs">
                    <Button size="sm" color="indigo" loading={isProfileSaving} onClick={handleProfileSave}>Сохранить</Button>
                    <Button size="sm" variant="subtle" color="gray" disabled={isProfileSaving} onClick={() => { setProfileName(session?.user?.name || ""); setIsProfileEditorOpen(false) }}>Отмена</Button>
                  </Group>
                </Stack>
              )}
            </Stack>
          </Paper>
        )}
      </Stack>

      <Modal opened={Boolean(removalConfirmation)} onClose={() => !isRemovalSaving && !garageDeletingId && setRemovalConfirmation(null)} title={removalConfirmation?.kind === "listing" ? "Снять объявление с публикации" : "Удалить автомобиль из гаража"} centered radius="lg">
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {removalConfirmation?.kind === "listing"
              ? `Объявление «${removalConfirmation?.title}» исчезнет из каталога и из списка ваших объявлений.`
              : `Автомобиль «${removalConfirmation?.title}» будет удалён из личного гаража. Эта запись не является объявлением и не влияет на каталог.`}
          </Text>
          <Alert color={removalConfirmation?.kind === "listing" ? "orange" : "red"} variant="light">
            {/* Архива на деле нет: снятие ставит отметку удаления, и
                открыть такое объявление потом нельзя. Обещание архива
                убрано — честнее предупредить (аудит кабинета 28.10.2026). */}
            {removalConfirmation?.kind === "listing" ? "Вернуть его потом не получится — машину придётся разместить заново." : "Удаление записи из гаража нельзя отменить."}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" disabled={isRemovalSaving || Boolean(garageDeletingId)} onClick={() => setRemovalConfirmation(null)}>Отмена</Button>
            <Button color="red" loading={isRemovalSaving || Boolean(garageDeletingId)} onClick={() => void confirmRemoval()}>
              {removalConfirmation?.kind === "listing" ? "Снять с публикации" : "Удалить из гаража"}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Box>
  )
}
