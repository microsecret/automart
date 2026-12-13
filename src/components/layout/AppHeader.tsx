"use client"

import { initialOf } from "@/lib/format"
import { Box, Burger, Group, Text, TextInput, ActionIcon, Indicator, Menu, Avatar, Button, Divider, Container, Loader, Popover, Stack } from "@mantine/core"
import { IconBuildingStore, IconPackage, IconSearch, IconBell, IconMessageCircle2,
  IconMessages, IconHeart, IconPlus, IconLogout, IconSettings, IconLayoutDashboard, IconCar, IconUserPlus, IconGavel, IconTools, IconShieldCheck, IconHelpCircle, IconNews, IconBrain, IconChartBar, IconCreditCard, IconFileDescription, IconFileSearch, IconGasStation, IconHeartHandshake, IconTruckDelivery, IconChevronDown } from "@tabler/icons-react"
import { useSession, signOut } from "next-auth/react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useState, useEffect } from "react"
import { useColorScheme } from "@/components/providers/AppProviders"
import { IconSun, IconMoon } from "@tabler/icons-react"
import useSWR from "swr"
import { fetchJson } from "@/lib/api-client"
import {
  isNavigationItemActive,
  DASHBOARD_NAVIGATION,
  PLATFORM_NAVIGATION,
  PRIMARY_NAVIGATION,
  SERVICE_NAVIGATION,
} from "@/lib/navigation-registry"
import LeWheelBrand from "@/components/brand/LeWheelBrand"

type SearchSuggestion = {
  id: string
  title: string
  price: number | null
  vehicle?: { id: string; make: string; model: string; vehicleType?: string | null } | null
  part?: { id: string; name: string } | null
}

type SearchSuggestionResponse = { listings?: SearchSuggestion[] }
type FavoriteCountResponse = { count?: number }

type NavigationItem = {
  href: string
  label: string
  icon: React.ReactNode
  active: boolean
}

/* Вкладки, которые прячутся первыми при нехватке места.

   Аукционы, новости и форум открывают реже, чем объявления, запчасти
   и заправки, и все они есть в меню «Сервисы» и в боковом меню. */
const SECONDARY_HEADER_TABS = new Set(["/auctions", "/news", "/forum"])

const PRIMARY_ICONS = {
  listings: <IconCar size={14} />,
  parts: <IconTools size={14} />,
  auctions: <IconGavel size={14} />,
  "fuel-map": <IconGasStation size={14} />,
  news: <IconNews size={14} />,
  forum: <IconMessages size={14} />,
} satisfies Record<(typeof PRIMARY_NAVIGATION)[number]["id"], React.ReactNode>

const PLATFORM_ICONS = {
  help: <IconHelpCircle size={14} />,
  services: <IconShieldCheck size={14} />,
} satisfies Record<(typeof PLATFORM_NAVIGATION)[number]["id"], React.ReactNode>

const SERVICE_ICONS = {
  advertising: <IconChartBar size={15} />,
  "fuel-map": <IconGasStation size={15} />,
  "history-check": <IconFileSearch size={15} />,
  valuation: <IconChartBar size={15} />,
  "smart-matching": <IconBrain size={15} />,
  "safe-deal": <IconShieldCheck size={15} />,
  "legal-documents": <IconFileDescription size={15} />,
} satisfies Record<(typeof SERVICE_NAVIGATION)[number]["id"], React.ReactNode>

const HEADER_ACCOUNT_ICONS = {
  listings: <IconLayoutDashboard size={15} />,
  favorites: <IconHeart size={15} />,
  garage: <IconCar size={15} />,
  "part-requests": <IconSearch size={15} />,
  store: <IconBuildingStore size={15} />,
  orders: <IconPackage size={15} />,
  deliveries: <IconTruckDelivery size={15} />,
  documents: <IconFileDescription size={15} />,
  messages: <IconMessageCircle2 size={15} />,
  subscriptions: <IconBell size={15} />,
  payments: <IconCreditCard size={15} />,
  profile: <IconSettings size={15} />,
} satisfies Record<(typeof DASHBOARD_NAVIGATION)[number]["id"], React.ReactNode>

export default function AppHeader({ navigationOpened = false, onNavigationToggle }: { navigationOpened?: boolean; onNavigationToggle?: () => void }) {
  const { data: session } = useSession()
  const [favCount, setFavCount] = useState(0)
  useEffect(() => {
    if (!session) {
      setFavCount(0)
      return
    }

    let isCurrent = true
    void fetchJson<FavoriteCountResponse>("/api/favorites?countOnly=true")
      .then((payload) => { if (isCurrent) setFavCount(payload.count || 0) })
      .catch(() => { if (isCurrent) setFavCount(0) })

    return () => { isCurrent = false }
  }, [session])
  /* Непрочитанные для точек на «Сообщениях» и «Уведомлениях». Раньше
     точки горели всегда: ложный сигнал приучает не смотреть на настоящий.
     Ключ совпадает с запросом бокового меню — SWR дедуплицирует. */
  const { data: headerStats } = useSWR<{ stats?: { unreadMessages?: number; unreadNotifications?: number } }>(
    session ? "/api/dashboard/stats?scope=summary" : null,
    fetchJson,
    { revalidateOnFocus: false, dedupingInterval: 20_000 },
  )
  const unreadMessages = headerStats?.stats?.unreadMessages || 0
  const unreadNotifications = headerStats?.stats?.unreadNotifications || 0

  const { colorScheme, toggleScheme } = useColorScheme()
  const router = useRouter()
  const pathname = usePathname()
  const [query, setQuery] = useState("")
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([])
  const [isSearchFocused, setIsSearchFocused] = useState(false)
  const [isSuggestionsLoading, setIsSuggestionsLoading] = useState(false)
  const [searchError, setSearchError] = useState(false)
  const [searchRequestVersion, setSearchRequestVersion] = useState(0)

  // Порядок ряда: сначала то, ради чего приходят на площадку, затем новости.
  // «Сервисы» и «Помощь» живут отдельно, в выпадающем меню справа.
  const catalogueNavigation: NavigationItem[] = PRIMARY_NAVIGATION.map((item) => ({
    href: item.href,
    label: item.label,
    icon: PRIMARY_ICONS[item.id],
    active: isNavigationItemActive(pathname, item),
  }))
  const serviceNavigation: NavigationItem[] = PLATFORM_NAVIGATION.map((item) => ({
    href: item.href,
    label: item.label,
    icon: PLATFORM_ICONS[item.id],
    active: isNavigationItemActive(pathname, item),
  }))
  const serviceShortcuts: NavigationItem[] = SERVICE_NAVIGATION.map((item) => ({
    href: item.href,
    label: item.label,
    icon: SERVICE_ICONS[item.id],
    active: isNavigationItemActive(pathname, item),
  }))
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (query.trim()) router.push(`/search?q=${encodeURIComponent(query.trim())}`)
  }

  const searchValue = query.trim()
  const shouldShowSuggestions = isSearchFocused && searchValue.length >= 2

  useEffect(() => {
    if (searchValue.length < 2) {
      setSuggestions([])
      setIsSuggestionsLoading(false)
      setSearchError(false)
      return
    }

    const controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      setIsSuggestionsLoading(true)
      setSearchError(false)
      try {
        const data = await fetchJson<SearchSuggestionResponse>(`/api/listings?q=${encodeURIComponent(searchValue)}&limit=5`, {
          signal: controller.signal,
          cache: "no-store",
        })
        setSuggestions(Array.isArray(data.listings) ? data.listings : [])
      } catch (error) {
        const requestWasAborted = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")
        if (!requestWasAborted) {
          setSuggestions([])
          setSearchError(true)
        }
      } finally {
        if (!controller.signal.aborted) setIsSuggestionsLoading(false)
      }
    }, 220)

    return () => {
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [searchRequestVersion, searchValue])

  const suggestionHref = (suggestion: SearchSuggestion) => suggestion.vehicle
    ? `/listings/vehicle/${suggestion.vehicle.id}`
    : `/listings/part/${suggestion.part?.id || suggestion.id}`

  return (
    <Box
      className="market-app-header"
      h="100%"
      style={{
        background: "var(--mantine-color-body)",
        borderBottom: "1px solid var(--mantine-color-border)",
        boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
      }}
    >
      {/* Шапка занимает всю ширину экрана, а не фиксированные 1320 пикселей
          контейнера xl. Замер показал: при экране 1600 контейнер давал ряду
          1288 пикселей, тогда как логотипу, вкладкам, «Сервисам», кнопке
          партнёра и правым кнопкам нужен 1511 — кнопка «Войти» уходила за
          край. Содержимое ряда и так ограничено своими размерами. */}
      <Container fluid px={{ base: "sm", md: "md" }} style={{ height: "var(--app-header-height)" }}>
        {/* Зазор между группами — шесть пикселей вместо двенадцати.

            Ряд собран из логотипа, вкладок, поиска, «Сервисов», кнопки
            партнёра и правых значков: шесть промежутков по двенадцать
            съедали семьдесят два пикселя — целую вкладку. Именно их не
            хватало, чтобы подписи не начали ужиматься. Внутри групп
            зазоры остались прежними: там они отделяют элементы одного
            смысла, а между группами достаточно меньшего. */}
        <Group h="100%" gap={6} wrap="nowrap" align="center" justify="space-between">
          {/* ЛЕВО: Лого */}
          {onNavigationToggle && (
            <Burger
              hiddenFrom="md"
              opened={navigationOpened}
              onClick={onNavigationToggle}
              size="sm"
              aria-label={navigationOpened ? "Закрыть навигацию" : "Открыть навигацию"}
              aria-expanded={navigationOpened}
              aria-controls="site-section-navigation"
            />
          )}
          <Link href="/" style={{ textDecoration: "none", color: "inherit", flexShrink: 0 }}>
            <LeWheelBrand size={38} priority />
          </Link>

          {/* Разделы каталога — плоские вкладки, а не выпадающая плашка.
              Три пункта прятать под кнопку незачем: человек и так видит,
              куда идти, а лишний клик только удлинял путь. */}
          <Group gap={2} visibleFrom="md" wrap="nowrap" className="market-app-header__tabs">
            {catalogueNavigation.map((item) => (
              <Button
                key={item.href}
                component={Link}
                href={item.href}
                variant="subtle"
                color="indigo"
                size="compact-sm"
                /* Значков у пунктов меню нет — как в макете площадки.

                   Их ставили, чтобы на узком экране подпись могла
                   уступить место значку. Но правило, прятавшее подписи,
                   уже убрано (оно гасило пункты целиком), а девять
                   значков подряд в одной полосе создавали рябь: глаз
                   цеплялся за картинки вместо слов. В макете меню
                   набрано только текстом.

                   Ряд стал короче на девять значков с отступами — около
                   сотни пикселей, которых как раз не хватало. */
                title={item.label}
                aria-current={item.active ? "page" : undefined}
                /* Второстепенные вкладки прячутся, когда шапка перестаёт
                   вмещать всё.

                   Пунктов стало шесть, а рядом ещё «Сервисы», «Стать
                   партнёром», поиск и иконки кабинета: на ноутбуке ряд
                   переставал помещаться, вкладки наезжали на кнопки, а
                   колокольчик уходил за правый край.

                   Прячем те, до которых доходят реже: они остаются в
                   меню «Сервисы» и в боковой навигации, а объявления,
                   запчасти и заправки — то, ради чего сюда приходят, —
                   видны всегда. */
                leftSection={<span className="market-header-tab__icon" aria-hidden="true">{item.icon}</span>}
                className={`market-header-tab${item.active ? " market-header-tab--active" : ""}${
                  SECONDARY_HEADER_TABS.has(item.href) && !item.active ? " market-header-tab--secondary" : ""
                }`}
              >
                {item.label}
              </Button>
            ))}
            <ServiceNavigationMenu serviceNavigation={serviceNavigation} serviceShortcuts={serviceShortcuts} primaryActive={catalogueNavigation.some((item) => item.active)} />
          </Group>

          {/* Распорка: вкладки и «Сервисы» держатся левой группой рядом с
              логотипом, всё остальное — плотным блоком у правого края.
              Раньше justify="space-between" раздавал пустоту поровну между
              девятью предметами, и «Сервисы» с «Партнёрам» висели посреди
              шапки отдельными островами. */}
          <Box className="market-app-header__spacer" />

          {/* Ряд «Новости/Помощь» убран: он дублировал выпадающее меню
              сервисов и вместе с вкладками каталога вытеснял из шапки иконки
              кабинета и поиск. Пункты остались в меню и в боковой навигации. */}

          {/* Партнёрство — ключевое действие площадки. На ноутбучной ширине
              полный поисковый input уступает место иконке, поэтому CTA
              остаётся в шапке, не выталкивая подачу объявления и вход. */}
          <Button
            component={Link}
            href="/dashboard/deliveries?partner=apply"
            size="compact-sm"
            leftSection={<IconHeartHandshake size={15} stroke={1.9} />}
            className="partner-header-cta"
          >
            <span className="partner-header-cta__full">Стать партнёром</span>
            <span className="partner-header-cta__compact">Партнёрам</span>
          </Button>

          {/* ЦЕНТР: Поиск — максимальная ширина */}
          <Popover opened={shouldShowSuggestions} position="bottom-start" width="target" offset={8} shadow="lg" radius="lg" withinPortal>
            <Popover.Target>
              <Box component="form" onSubmit={handleSearch} className="market-header-search" style={{ maxWidth: 420 }}>
                <TextInput
                  /* Имя, тип и орфография.

                     Поле объявлялось скринридеру безымянным: в соседних
                     полях каталога и форума имя есть, здесь пропустили.
                     Без type="search" браузер не даёт крестик очистки, а
                     без spellCheck подчёркивает «Хендай» и «Стерлитамак»
                     как ошибки — в поле, где иначе и не пишут. */
                  aria-label="Поиск по объявлениям"
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Марка, модель или город"
                  leftSection={/* «gray.4» здесь не работало: значок — обычный
                    SVG, синтаксис ступеней Mantine он не понимает и отбрасывает
                    значение целиком, поэтому лупа наследовала цвет родителя. */
                    <IconSearch size={16} color="var(--market-label)" />}
                  rightSection={isSuggestionsLoading ? <Loader size={14} color="indigo" /> : undefined}
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => window.setTimeout(() => setIsSearchFocused(false), 120)}
                  radius="md"
                  size="sm"
                  variant="filled"
                  styles={{
                    input: {
                      background: "var(--market-surface-subtle)",
                      border: "1px solid var(--market-field-line)",
                      /* Высота задана глобально (.mantine-Input-input, 36px
                         с !important) и отсюда не менялась: строка «height: 38»
                         молча проигрывала и уводила по ложному следу. */
                      transition: "border-color 200ms ease, box-shadow 200ms ease, background 200ms ease",
                    },
                  }}
                />
              </Box>
            </Popover.Target>
            {/* Подсказки объявляются вслух: они появляются и меняются сами,
                и без aria-live человек, читающий экран, не узнаёт, что под
                полем что-то возникло. */}
            <Popover.Dropdown className="market-header-search__suggestions" p={6} aria-live="polite">
              {isSuggestionsLoading && suggestions.length === 0 ? (
                <Group gap="xs" px="sm" py={8}><Loader size="xs" color="indigo" /><Text size="xs" c="dimmed">Ищем объявления…</Text></Group>
              ) : searchError ? (
                <Stack gap={6} px="sm" py={8}>
                  <Text size="xs" c="dimmed">Не удалось обновить подсказки. Полный поиск всё ещё доступен.</Text>
                  <Button variant="subtle" color="indigo" size="compact-xs" onClick={() => setSearchRequestVersion((current) => current + 1)}>Повторить</Button>
                </Stack>
              ) : suggestions.length > 0 ? (
                <Stack gap={2}>
                  {suggestions.map((suggestion) => (
                    <Button
                      key={suggestion.id}
                      component={Link}
                      href={suggestionHref(suggestion)}
                      onClick={() => setIsSearchFocused(false)}
                      variant="subtle"
                      color="dark"
                      justify="space-between"
                      className="market-header-search__suggestion"
                      leftSection={<IconSearch size={14} stroke={1.8} />}
                      rightSection={suggestion.price !== null ? <Text size="xs" fw={700} c="indigo.7">{new Intl.NumberFormat("ru-RU").format(suggestion.price)} ₽</Text> : undefined}
                    >
                      <Text component="span" size="sm" fw={600} truncate>{suggestion.title}</Text>
                    </Button>
                  ))}
                </Stack>
              ) : (
                <Box px="sm" py={8}><Text size="xs" c="dimmed">По запросу «{searchValue}» пока ничего нет.</Text></Box>
              )}
              <Button component={Link} href={`/search?q=${encodeURIComponent(searchValue)}`} onClick={() => setIsSearchFocused(false)} variant="light" color="indigo" fullWidth size="xs" mt={6}>
                Смотреть все результаты
              </Button>
            </Popover.Dropdown>
          </Popover>

          <ActionIcon
            component={Link}
            href="/search"
            className="market-header-search-trigger"
            variant="light"
            color="indigo"
            size="md"
            aria-label="Открыть поиск"
          >
            <IconSearch size={18} stroke={1.8} />
          </ActionIcon>

          {/* ПРАВО: Кнопки — разделены визуально */}
          <Group gap={6} wrap="nowrap" align="center" className="market-app-header__utility">
            {/* Продать — яркая индиго */}
            <ActionIcon
              variant="subtle"
              color="gray"
              size="md"
              className="market-app-header__utility-action"
              onClick={toggleScheme}
              aria-label="Сменить тему"
              /* Видна и на телефоне.

                 Была под visibleFrom="sm", и другого переключателя в
                 проекте нет: ниже 576 точек тему было не сменить нигде.
                 Ночью за рулём это не мелочь — светлая карта заправок
                 бьёт по глазам, а выбор системной темы устраивает не
                 всех. Значок узкий и в ряду соседних не теснит. */
            >
              {colorScheme === "dark" ? <IconSun size={18} stroke={1.8} /> : <IconMoon size={18} stroke={1.8} />}
            </ActionIcon>

            <ActionIcon component={Link} href="/listings/create/vehicle" variant="light" color="indigo" size="md" visibleFrom="sm" hiddenFrom="md" aria-label="Разместить объявление">
              <IconPlus size={18} stroke={1.8} />
            </ActionIcon>

            <Button
              component={Link}
              href="/listings/create/vehicle"
              leftSection={<IconPlus size={15} />}
              size="sm"
              radius="md"
              color="indigo"
              variant="filled"
              visibleFrom="md"
              className="header-create-cta"
              styles={{ root: { height: 38, fontWeight: 700 } }}
            >
              <span className="header-create-cta__full">Подать объявление</span>
              <span className="header-create-cta__compact">Подать</span>
            </Button>

            {session ? (
              <>
                <Box visibleFrom="sm"><Indicator size={7} color="red" offset={4} disabled={favCount === 0}>
                  <ActionIcon component={Link} href="/favorites" variant="subtle" color="gray" size="lg" className="market-app-header__utility-action" aria-label="Избранное">
                    <IconHeart size={18} stroke={1.8} />
                  </ActionIcon>
                </Indicator></Box>
                <Box visibleFrom="sm"><Indicator size={7} color="violet" offset={4} disabled={unreadMessages === 0}>
                  <ActionIcon component={Link} href="/messages" variant="subtle" color="gray" size="lg" className="market-app-header__utility-action" aria-label="Сообщения">
                    <IconMessageCircle2 size={18} stroke={1.8} />
                  </ActionIcon>
                </Indicator></Box>
                {/* Колокольчик виден и на телефоне.

                    Избранное и сообщения человек открывает сам, когда
                    захочет, — уведомление же приходит без спроса, и
                    узнать о нём иначе неоткуда: точка над колокольчиком
                    единственный признак, что ответили по заявке или
                    одобрили объявление. Раньше на телефоне не было и
                    его: пункт в меню счётчика не показывает, а меню
                    ещё нужно открыть. */}
                <Indicator size={7} color="red" offset={4} disabled={unreadNotifications === 0}>
                  <ActionIcon component={Link} href="/notifications" variant="subtle" color="gray" size="lg" className="market-app-header__utility-action" aria-label="Уведомления">
                    <IconBell size={18} stroke={1.8} />
                  </ActionIcon>
                </Indicator>
                <Box visibleFrom="sm"><Divider orientation="vertical" mx={2} h={26} /></Box>
                <Menu shadow="md" width={220} position="bottom-end" radius="md" offset={4}>
                  <Menu.Target>
                    <ActionIcon variant="subtle" radius="xl" size={32} aria-label="Открыть меню профиля" className="market-app-header__utility-action market-app-header__utility-action--avatar">
                      <Avatar src={session.user?.image} size={28} radius="xl" color="indigo" className="lw-user-avatar">
                        {initialOf(session.user?.name)}
                      </Avatar>
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Label>Профиль</Menu.Label>
                    <Box px="sm" py={6}>
                      <Text size="sm" fw={600} c="var(--market-ink)" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {session.user?.name || session.user?.email}
                      </Text>
                    </Box>
                    <Menu.Divider />
                    <Menu.Label>Кабинет</Menu.Label>
                    {DASHBOARD_NAVIGATION.map((item) => (
                      <Menu.Item key={item.id} component={Link} href={item.href} leftSection={HEADER_ACCOUNT_ICONS[item.id]}>
                        {item.label}
                      </Menu.Item>
                    ))}
                    <Menu.Item component={Link} href="/notifications" leftSection={<IconBell size={15} />}>Уведомления</Menu.Item>
                    {session.user?.role === "ADMIN" && (
                      <>
                        <Menu.Divider />
                        <Menu.Item component={Link} href="/admin" leftSection={<IconSettings size={15} />} color="red">Админ-панель</Menu.Item>
                      </>
                    )}
                    {session.user?.role === "MODERATOR" && (
                      <>
                        <Menu.Divider />
                        <Menu.Item component={Link} href="/moderation" leftSection={<IconGavel size={15} />} color="orange">Модерация объявлений</Menu.Item>
                      </>
                    )}
                    <Menu.Divider />
                    <Menu.Item leftSection={<IconLogout size={15} />} onClick={() => signOut({ callbackUrl: "/" })} color="red">Выйти</Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              </>
            ) : (
              <>
                <Box visibleFrom="sm"><Divider orientation="vertical" mx={2} h={26} /></Box>
                <Button component={Link} href="/auth/signin" variant="default" color="gray" size="sm" styles={{ root: { height: 38, fontWeight: 700 } }}>
                  Войти
                </Button>
                {/* Отдельной «Регистрации» в шапке нет: на 1440px она вместе с
                    «Войти» вытесняла иконки кабинета за край окна. Ссылка на
                    регистрацию есть на самой странице входа, поэтому путь не
                    теряется, а место в ряду освобождается. */}
                <ActionIcon component={Link} href="/auth/signup" variant="light" color="indigo" size="md" hiddenFrom="sm" aria-label="Регистрация">
                  <IconUserPlus size={18} stroke={1.8} />
                </ActionIcon>
              </>
            )}
          </Group>
        </Group>
      </Container>
    </Box>
  )
}

function ServiceNavigationMenu({ serviceNavigation, serviceShortcuts, primaryActive = false }: { serviceNavigation: NavigationItem[]; serviceShortcuts: NavigationItem[]; primaryActive?: boolean }) {
  // Ищем по адресу, а не по позиции: пункт «Сервисы» переставлялся в ряду,
  // и жёсткий индекс подсвечивал не тот раздел.
  /* Карта АЗС есть и среди вкладок («Где заправиться»), и в меню сервисов.
     Раньше на ней подчёркивались обе вкладки сразу, и было непонятно, где
     человек находится. Меню подсвечивается, только если ни одна основная
     вкладка не активна. */
  const serviceIsActive = !primaryActive && (serviceNavigation.some((item) => item.href === "/services" && item.active)
    || serviceShortcuts.some((item) => item.active))

  return (
    <Box visibleFrom="md" component="span" className="market-header-services-wrap">
      {/* Меню открывается наведением, а не только щелчком.
       *
       * «Сервисы» — это указатель, а не действие: человек ведёт мышь,
       * чтобы посмотреть, что внутри, и лишний щелчок здесь работает
       * барьером. Щелчок при этом продолжает открывать меню, и с
       * клавиатуры оно доступно как прежде.
       *
       * Задержка на закрытие в 140 мс держит меню открытым, пока
       * курсор идёт от кнопки к первому пункту. Без неё меню
       * захлопывалось на полпути — курсор пересекал зазор между
       * кнопкой и выпадающим списком, и наведение обрывалось.
       *
       * Открытие без задержки: ожидание перед показом воспринимается
       * как подтормаживание интерфейса. */}
      <Menu
        shadow="md"
        width={244}
        position="bottom-start"
        radius="md"
        offset={6}
        withinPortal
        trigger="click-hover"
        openDelay={0}
        closeDelay={140}
      >
        <Menu.Target>
          <Button
            variant="subtle"
            color="indigo"
            size="compact-sm"
            leftSection={<span className="market-header-tab__icon" aria-hidden="true"><IconShieldCheck size={14} /></span>}
            rightSection={<IconChevronDown size={13} stroke={2} className="market-header-tab__chevron" />}
            aria-label="Открыть сервисы площадки"
            className={`market-header-tab market-header-services${serviceIsActive ? " market-header-tab--active" : ""}`}
          >
            Сервисы
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Инструменты водителя</Menu.Label>
          {serviceShortcuts.map((item) => (
            <Menu.Item key={item.href} component={Link} href={item.href} leftSection={item.icon} color={item.active ? "indigo" : undefined}>
              {item.label}
            </Menu.Item>
          ))}
          <Menu.Divider />
          <Menu.Label>Партнёрская сеть</Menu.Label>
          <Menu.Item component={Link} href="/sell" leftSection={<IconBuildingStore size={15} />} color="indigo">
            Открыть магазин автотоваров
          </Menu.Item>
          <Menu.Item component={Link} href="/dashboard/deliveries?partner=apply" leftSection={<IconHeartHandshake size={15} />} color="orange">
            Партнёр по доставке
          </Menu.Item>
          <Menu.Divider />
          <Menu.Label>Площадка и поддержка</Menu.Label>
          {serviceNavigation.map((item) => (
            <Menu.Item key={item.href} component={Link} href={item.href} leftSection={item.icon} color={item.active ? "indigo" : undefined}>
              {item.href === "/services" ? "Все сервисы" : item.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    </Box>
  )
}
