"use client"

import { initialOf } from "@/lib/format"
import dynamic from "next/dynamic"

import { AppShell, Avatar, Box, Button, Group, NavLink, Paper, ScrollArea, Stack, Text } from "@mantine/core"
import { useSession } from "next-auth/react"
import useSWR from "swr"
import { IconGasStation, IconHeartHandshake, IconHome2, IconMessageCircle2, IconMessages, IconPlus } from "@tabler/icons-react"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { Suspense, useEffect } from "react"
import { useDisclosure } from "@mantine/hooks"
import AppAnalytics from "@/components/analytics/AppAnalytics"
import ReferralClaim from "@/components/referral/ReferralClaim"
import TelegramReturnBar from "@/components/telegram/TelegramReturnBar"
import { useTelegramSession } from "@/lib/use-telegram-session"
/* Чат поддержки грузится по требованию: он висит кнопкой в углу на
   каждой странице, но открывают его единицы. Прямой импорт тянул в общий
   бандл два десятка компонентов Mantine ради этой кнопки.

   ssr: false — чат целиком клиентский, на сервере отрисовывать нечего. */
const SupportChat = dynamic(() => import("@/components/support/SupportChat"), { ssr: false })
import { useSupportUnread } from "@/lib/use-support-unread"
import { supportUnreadHref } from "@/lib/support-inbox"
import { fetchJson } from "@/lib/api-client"
import {
  AUCTION_COUNTRY_NAVIGATION,
  CREATE_VEHICLE_HREF,
  getDashboardNavigationItem,
  PART_NAVIGATION,
  SERVICE_NAVIGATION,
  HELP_NAVIGATION,
  SITE_MOBILE_NAVIGATION,
  TRANSPORT_NAVIGATION,
} from "@/lib/navigation-registry"
import { navbarScrollTop } from "@/lib/navbar-scroll-sync"
import AppFooter from "./AppFooter"
import CompareDock from "@/components/listings/CompareDock"
import AppHeader from "./AppHeader"
import AppAside from "@/components/sidebar/AppAside"
import NavCount from "@/components/sidebar/NavCount"
import CountryCount from "@/components/sidebar/CountryCount"
import PartCategoryArtwork from "@/components/parts/PartCategoryArtwork"
import NavigationArtwork from "@/components/sidebar/NavigationArtwork"
import AuctionFlag from "@/components/sidebar/AuctionFlag"

const TRANSPORT_ICONS = {
  cars: <NavigationArtwork kind="cars" />,
  moto: <NavigationArtwork kind="moto" />,
  trucks: <NavigationArtwork kind="trucks" />,
  special: <NavigationArtwork kind="special" />,
  water: <NavigationArtwork kind="water" />,
  air: <NavigationArtwork kind="air" />,
} satisfies Record<(typeof TRANSPORT_NAVIGATION)[number]["id"], React.ReactNode>

const SERVICE_ICONS = {
  advertising: <NavigationArtwork kind="messages" />,
  "fuel-map": <NavigationArtwork kind="fuel" />,
  "history-check": <NavigationArtwork kind="history" />,
  valuation: <NavigationArtwork kind="valuation" />,
  "smart-matching": <NavigationArtwork kind="matching" />,
  "safe-deal": <NavigationArtwork kind="safety" />,
  "legal-documents": <NavigationArtwork kind="documents" />,
} satisfies Record<(typeof SERVICE_NAVIGATION)[number]["id"], React.ReactNode>

const SERVICE_COLORS = {
  advertising: "teal",
  "fuel-map": "orange",
  "history-check": "cyan",
  valuation: "indigo",
  "smart-matching": "violet",
  "safe-deal": "teal",
  "legal-documents": "grape",
} satisfies Record<(typeof SERVICE_NAVIGATION)[number]["id"], string>

const MOBILE_ICONS = {
  home: IconHome2,
  "fuel-map": IconGasStation,
  create: IconPlus,
  forum: IconMessages,
  messages: IconMessageCircle2,
} satisfies Record<(typeof SITE_MOBILE_NAVIGATION)[number]["id"], typeof IconHome2>

const TRANSPORT = TRANSPORT_NAVIGATION.map((item) => ({ ...item, slug: item.id, icon: TRANSPORT_ICONS[item.id] }))
const PARTS = PART_NAVIGATION
const AUCTIONS = AUCTION_COUNTRY_NAVIGATION
const SERVICES = SERVICE_NAVIGATION.map((item) => ({ ...item, icon: SERVICE_ICONS[item.id], color: SERVICE_COLORS[item.id] }))
const MOBILE_NAV = SITE_MOBILE_NAVIGATION.map((item) => ({ ...item, Icon: MOBILE_ICONS[item.id], accent: item.id === "create" }))
const ACCOUNT_NAVIGATION = {
  listings: getDashboardNavigationItem("listings"),
  favorites: getDashboardNavigationItem("favorites"),
  garage: getDashboardNavigationItem("garage"),
  deliveries: getDashboardNavigationItem("deliveries"),
  documents: getDashboardNavigationItem("documents"),
  messages: getDashboardNavigationItem("messages"),
  payments: getDashboardNavigationItem("payments"),
  profile: getDashboardNavigationItem("profile"),
}

type AccountSummary = {
  stats: {
    totalListings: number
    favoritesCount: number
    garageCount: number
    activeDeliveries: number
    unreadMessages: number
    unreadNotifications: number
  }
  workflow: {
    pendingModeration: number
    needsAttention: number
  }
  partnerAccess?: {
    allowed: boolean
    applicationStatus: "NONE" | "PENDING" | "VERIFIED" | "REJECTED" | "SUSPENDED"
  }
}

export default function AppShellLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const [mobileOpened, { close: closeMobile, toggle: toggleMobile }] = useDisclosure(false)
  useFooterRailSync(pathname)
  const isAuthRoute = pathname?.startsWith("/auth/")
  /* Главная — единственная страница, где колонка контента не ограничена
     по ширине: её первый экран занимает фотография во всю ширину окна.
     Точное сравнение, а не startsWith: иначе под условие попал бы весь
     сайт, ведь любой путь начинается с косой черты. */
  const isHome = pathname === "/"
  const isCabinetRoute = Boolean(pathname && (/^\/(dashboard|favorites|messages|notifications)(\/|$)/.test(pathname)))
  // Telegram Web Apps should open as a focused, full-screen experience. Rendering
  // the desktop shell around it wastes the mobile viewport and duplicates navigation.
  /* Страница, открытая из мини-приложения, тоже идёт без обвязки сайта.

     Ссылки из мини-приложения помечены `from=telegram` и ведут на
     обычные страницы: форум, запчасти, избранное, карточку машины.
     Раньше признак читали три компонента, и только чтобы дописать его к
     ссылке входа, — а сама страница приезжала с десктопной шапкой,
     подвалом и боковым каталогом во вьюпорте телефона. Вернуться в
     ленту было нечем: панели вкладок там нет.

     Признак запоминается на время сеанса: переходя дальше по сайту,
     человек теряет параметр из адреса, но остаётся внутри Telegram, и
     обвязка не должна возвращаться посреди пути. */
  const fromTelegram = useTelegramSession()
  const isStandaloneRoute = isAuthRoute || pathname?.startsWith("/telegram") || fromTelegram
  /* Страницы во всю ширину: карточки товара и витрины.
     Каталог разделов слева занимал 236px там, где человек уже выбрал машину:
     предложение уйти в «Мото» или «Запчасти» здесь работает против сделки, а
     фотографии и характеристикам ширины не хватало. Шапка и подвал остаются —
     уходит только боковое меню, как на auto.ru и Carvana. */
  /* Во всю ширину — только страницы одного товара.
   *
   * Раньше сюда входили главная, каталог, поиск и аукционы: меню
   * занимало 236 пикселей там, где человек смотрит товар, и казалось,
   * что оно только отодвигает карточки. Теперь у витрин три колонки —
   * меню слева, сводка справа, товар в центре, — и ширина уходит не в
   * поля по краям, а в данные.
   *
   * На карточке машины и странице лота колонки убраны намеренно: там
   * нужны фотографии и характеристики, а предложение уйти в «Мото»
   * работает против сделки.
   *
   * Запчасти отсюда тоже убраны, но по другой причине: это витрина, а
   * не карточка товара. Раньше страница шла без обеих колонок — левое
   * меню снималось здесь, правой не было вовсе, и треть экрана
   * пустовала. */
  const isFullWidthRoute = Boolean(
    pathname?.startsWith("/listings/vehicle/") ||
    pathname?.startsWith("/listings/part/") ||
    pathname?.startsWith("/auctions/"),
  )
  /* Правая колонка со сводкой площадки — третья в каркасе.
   *
   * Вместе с боковым меню слева она даёт три колонки: навигация, товар,
   * сводка. Ширина уходит в данные, а не в поля по краям экрана — этим
   * сайт и отличается от Дрома с Авто.ру, где главная идёт одной
   * колонкой, а обе стороны пустуют.
   *
   * Где её нет и почему:
   *   — карточка машины и запчасти: там нужна вся ширина под фотографии
   *     и характеристики, а увести человека в сторону от сделки — прямой
   *     убыток;
   *   — кабинет и админка: это рабочие столы, сводка площадки на них
   *     лишняя;
   *   — карта АЗС: она сама занимает экран целиком.
   */
  const showAside = Boolean(
    pathname === "/" ||
    pathname === "/search" ||
    pathname?.startsWith("/category/") ||
    pathname === "/auctions" ||
    pathname === "/news" ||
    pathname === "/forum" ||
    /* Запчасти — витрина, как каталог машин, и колонка ей полагается.
       Замер базы на 19 сентября 2026: запчастей ноль, объявлений о них
       тоже. Пока раздел пуст, колонка со свежими лотами и новостями
       рядом с пустой страницей выглядела бы насмешкой — но и убирать её
       навсегда незачем: появятся запчасти, появится и сводка.

       Оставляем: виджеты сами прячутся при нехватке данных, а лоты и
       курсы в колонке не зависят от запчастей и наполнят её честно. */
    pathname === "/parts-finder",
  )

  const activeCategory = pathname?.startsWith("/category/") ? pathname.split("/")[2] : null
  const isMobileNavActive = (href: string) => href === "/" ? pathname === "/" : pathname?.startsWith(href)

  useEffect(() => {
    closeMobile()
  }, [pathname, closeMobile])

  /* Шапка сама сообщает свою высоту.
   *
   * Число 68 было записано дважды: в разметке AppShell и в переменной
   * --app-header-height, которую читают одиннадцать правил — липкое
   * боковое меню, отступ основной колонки, высота выпадающих панелей.
   * Стоило шапке измениться — например, появись в ней вторая строка на
   * узком экране, — и меню начало бы липнуть не к её нижнему краю, а к
   * воображаемой линии на 68 пикселях.
   *
   * ResizeObserver пишет в переменную настоящую высоту при каждом её
   * изменении: при повороте экрана, при переносе пунктов на две
   * строки, при появлении полосы уведомлений. Константа в CSS остаётся
   * значением по умолчанию — она работает до гидрации и на первом
   * кадре, поэтому страница не дёргается при загрузке.
   */
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".mantine-AppShell-header")
    if (!header || typeof ResizeObserver === "undefined") return

    const apply = () => {
      /* Округление вверх: дробная высота даёт полупиксельный зазор
         между шапкой и прилипшим меню, и в нём просвечивает страница. */
      const height = Math.ceil(header.getBoundingClientRect().height)
      if (height > 0) {
        document.documentElement.style.setProperty("--app-header-height", `${height}px`)
      }
    }

    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(header)
    return () => observer.disconnect()
  }, [])

  /* Escape закрывает меню.

     Меню открывается поверх страницы и занимает её целиком, но закрыть
     его можно было только повторным нажатием на бургер — то есть надо
     было найти мышью маленькую кнопку в углу. Escape закрывает любое
     перекрытие в любой программе, и человек пробует его первым.

     Слушатель вешается только пока меню открыто: постоянный обработчик
     на весь документ перехватывал бы Escape у форм и модальных окон. */
  useEffect(() => {
    if (!mobileOpened) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMobile()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [mobileOpened, closeMobile])

  /**
   * Меню укорачивается, когда в кадр входит подвал.
   *
   * Меню закреплено на всю высоту экрана, а подвал занимает всю ширину окна и
   * проходит поверх него. Из-за этого нижние пункты списка оказывались под
   * подвалом: прокручивать было нечего — список помещался целиком, — но
   * увидеть его конец было нельзя.
   *
   * Здесь мы измеряем, сколько экрана отъел подвал, и на столько же
   * подрезаем меню снизу. Как только внутри становится тесно, ScrollArea
   * получает настоящую прокрутку, и до последнего пункта можно долистать.
   */
  useEffect(() => {
    if (typeof window === "undefined") return

    const updateInset = () => {
      /* Подрезка меню под подвал больше не нужна.

         Подвал перестал растягиваться под меню — он начинается там, где
         меню кончается, и наезжать ему не на что. А замер сюда стоил
         чтения раскладки на каждом кадре прокрутки: на слабых телефонах
         это и подтормаживало каталог.

         Сама функция осталась: ниже она доматывает внутреннюю прокрутку
         меню вместе со страницей, и это по-прежнему нужно. */

      // Меню закреплено (fixed) и потому само по себе не двигается: человек
      // прокручивал страницу вниз, а список стоял, будто завис. Здесь мы
      // доматываем его внутреннюю прокрутку вместе со страницей — ровно до
      // конца списка, дальше он просто остаётся на месте.
      const viewport = document.querySelector<HTMLElement>(
        ".market-app-navbar .mantine-ScrollArea-viewport",
      )
      if (!viewport) return
      const next = navbarScrollTop({
        contentHeight: viewport.scrollHeight,
        viewportHeight: viewport.clientHeight,
        pageHeight: document.documentElement.scrollHeight,
        windowHeight: window.innerHeight,
        scrollY: window.scrollY,
      })
      if (next !== null) viewport.scrollTop = next
    }

    /* Пересчёт идёт раз на кадр, а не на каждое событие.

       Браузер шлёт до сотни событий прокрутки в секунду, и на каждом
       здесь читались getBoundingClientRect, scrollHeight и clientHeight
       — то есть браузер был вынужден пересчитывать раскладку страницы
       заново. Хуже: следом шла запись scrollTop, и пересчёт случался
       второй раз. На длинных страницах каталога это и было заметным
       подтормаживанием прокрутки на слабых телефонах.

       Кадр отменяется при следующем событии: считаем последнее
       положение, а не очередь устаревших. */
    let frame: number | null = null
    const scheduleUpdate = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        updateInset()
      })
    }

    updateInset()
    window.addEventListener("scroll", scheduleUpdate, { passive: true })
    window.addEventListener("resize", scheduleUpdate)
    // Высота подвала меняется при подгрузке контента, а не только при скролле.
    const observer = new ResizeObserver(scheduleUpdate)
    observer.observe(document.body)

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      window.removeEventListener("scroll", scheduleUpdate)
      window.removeEventListener("resize", scheduleUpdate)
      observer.disconnect()
    }
  }, [])

  if (isStandaloneRoute) {
    return (
      <Box component="main" style={{ minHeight: "100vh", background: "var(--market-background)" }}>
        {/* Счётчик читает строку запроса, а useSearchParams требует границы
            Suspense: без неё страница целиком ушла бы в клиентский рендер. */}
        <Suspense fallback={null}><AppAnalytics /><ReferralClaim /></Suspense>
        {/* Полоса возврата — только на страницах сайта: внутри самого
            приложения внизу есть панель вкладок. */}
        {fromTelegram && !pathname?.startsWith("/telegram") && <TelegramReturnBar />}
        {children}
        {/* Чат поддержки есть и здесь.

            Раньше он показывался только на страницах входа: человек в
            приложении Telegram или в мини-аппе не мог написать в
            поддержку вовсе — а именно оттуда чаще всего и пишут, потому
            что там непривычная оболочка и больше поводов растеряться. */}
        <SupportChat />
      </Box>
    )
  }

  return (
    <AppShell
      // Значение совпадает с --app-header-height: боковое меню и подвал
      // считают от него свои отступы.
      header={{ height: 68 }}
      /* 260 пикселей вместо 236: в узкой колонке подписи «Воздушный
         транспорт» и «Мировые аукционы» переносились на вторую строку, и
         строка меню вырастала вдвое. Ширина взята у площадки-образца,
         там она тоже 260–280. */
      navbar={{ width: 260, breakpoint: "md", collapsed: { mobile: !mobileOpened, desktop: isFullWidthRoute } }}
      /* Правая колонка — 300 пикселей, как у RawMart: на такой ширине
         строка «Газпромнефть 71,68 ₽» помещается без переноса, а более
         узкая колонка начала бы резать названия сетей.

         Порог lg (1200): ниже него колонка прячется первой, раньше
         левого меню. Слева навигация, без которой по сайту не пройти,
         справа сводка — полезная, но не обязательная. */
      aside={{
        width: 300,
        breakpoint: "lg",
        collapsed: { mobile: true, desktop: !showAside },
      }}
      padding={0}
      style={{ minHeight: "100vh", background: "var(--market-background)" }}
    >
      <Suspense fallback={null}>
        {/* Счётчик посещений читает строку запроса: смена фильтров каталога —
            такой же переход, как открытие нового раздела. */}
        <AppAnalytics />
        {/* Приглашение закрепляется за человеком, пришедшим по
            партнёрской ссылке. Читает адресную строку, поэтому живёт
            под той же границей Suspense, что и счётчик посещений. */}
        <ReferralClaim />
        <NavigationQuerySync onRouteChange={closeMobile} />
      </Suspense>
      {/* Ссылка «к содержимому» — первая цель табуляции.

          Замер показал: с клавиатуры до основного контента 36 нажатий Tab —
          человек каждый раз проходит всю шапку и каталог разделов в боковом
          меню. Ссылка не видна мышью и появляется только при фокусе. */}
      <a href="#main-content" className="skip-to-content">
        Перейти к содержимому
      </a>

      <AppShell.Header>
        <AppHeader navigationOpened={mobileOpened} onNavigationToggle={toggleMobile} />
      </AppShell.Header>

      <AppShell.Navbar id="site-section-navigation" aria-label="Разделы площадки" className="market-app-navbar" p={0} style={{ background: "var(--market-surface-subtle)", borderRight: "1px solid var(--market-line)" }}>
        <AppShell.Section grow component={ScrollArea} type="hover" scrollbarSize={5}>
          {/* Зазор между блоками колонки — четыре пикселя вместо шести.

              Замер живого меню: на строку уходило 36 пикселей при тексте
              в 13, и колонка из двадцати шести пунктов читалась разреженным
              перечнем. Шесть пикселей между панелями складывались с их
              собственными полями и с высотой пункта. */}
          <Stack gap={4} p="xs">
              {/* Главное действие площадки — первым блоком меню.
               *
               * В шапке кнопка «Подать» есть, но она там одна из семи
               * вещей в ряду и читается наравне с «Войти». В боковом
               * меню она стоит над всей навигацией и первой попадает в
               * поле зрения — так устроено у площадки RawMart, откуда
               * взят каркас.
               *
               * Видна только на широких экранах: на телефоне боковое
               * меню открывается поверх страницы, и там та же кнопка
               * уже стоит в нижней панели. */}
              <Button
                component={Link}
                href={CREATE_VEHICLE_HREF}
                prefetch={false}
                visibleFrom="md"
                size="sm"
                leftSection={<IconPlus size={16} stroke={2.2} />}
                className="sidebar-create-cta header-create-cta"
              >
                Подать за 2 клика
              </Button>

              {/* Для гостя вход уже доступен в хедере: не дублируем две одинаковые пары кнопок. */}
              {session?.user && (
                <Suspense fallback={<AccountPanel pathname={pathname || ""} dashboardTab="listings" session={session} />}>
                  <AccountPanelWithSearch pathname={pathname || ""} session={session} />
                </Suspense>
              )}

              <Button
                component={Link}
                href="/dashboard/deliveries?partner=apply"
                prefetch={false}
                hiddenFrom="md"
                variant="light"
                color="orange"
                size="md"
                leftSection={<IconHeartHandshake size={18} stroke={1.8} />}
                className="market-mobile-partner-cta"
              >
                Стать партнёром
              </Button>

              <SidebarPanel title="Транспорт" icon={<NavigationArtwork kind="cars" />}>
                {TRANSPORT.map((item) => (
                  <NavLink
                    key={item.slug}
                    component={Link}
                    href={item.href}
                    label={item.label}
                    leftSection={item.icon}
                    active={activeCategory === item.slug}
                    color="indigo"
                    /* Число объявлений в разделе — справа от подписи.
                       Показывается только там, где есть что считать:
                       компонент сам решает и молчит при нуле. */
                    rightSection={<NavCount category={item.slug} />}
                    className="market-side-nav market-side-nav--toned"
                    /* Цвет направления передаётся переменной, а не набором
                       классов: из одного значения стили берут и цвет
                       значка, и полосу активного пункта, и его подложку
                       через прозрачность. Иначе на каждое из шести
                       направлений понадобилось бы по три правила. */
                    style={{ "--nav-tone": item.tone } as React.CSSProperties}
                  />
                ))}
              </SidebarPanel>

              <SidebarPanel title="Запчасти" href="/parts-finder" icon={<NavigationArtwork kind="parts" />} footer="Все запчасти →" footerHref="/parts-finder">
                <Suspense fallback={PARTS.map((item) => <NavLink key={item.href} component={Link} href={item.href} prefetch={false} label={item.label} leftSection={<PartCategoryArtwork kind={item.id} compact />} color="indigo" className="market-side-nav market-side-nav--part" />)}>
                  <PartCategoryLinks pathname={pathname || ""} />
                </Suspense>
              </SidebarPanel>

              <SidebarPanel title="Мировые аукционы" href="/auctions" icon={<NavigationArtwork kind="auctions" />} footer="Все лоты →" footerHref="/auctions">
                <Suspense fallback={AUCTIONS.map((item) => <NavLink key={item.href} component={Link} href={item.href} prefetch={false} label={item.label} leftSection={<AuctionFlag country={item.id} />} color="orange" className="market-side-nav" />)}>
                  <AuctionCountryLinks pathname={pathname || ""} />
                </Suspense>
              </SidebarPanel>

              <SidebarPanel title="Сервисы" href="/services" icon={<NavigationArtwork kind="safety" />} footer="Все сервисы →" footerHref="/services">
                {SERVICES.map((item) => (
                  <NavLink
                    key={item.href}
                    component={Link}
                    href={item.href}
                    label={item.label}
                    leftSection={item.icon}
                    active={pathname === item.href}
                    color={item.color}
                    /* Метка живого раздела у карты АЗС: цены собираются
                       каждые пятнадцать минут, и человек должен видеть,
                       что это не справочник. Остальные сервисы работают
                       по запросу, там метка была бы неправдой. */
                    rightSection={item.id === "fuel-map" ? <span className="nav-live">ОНЛАЙН</span> : undefined}
                    className="market-side-nav market-side-nav--service"
                  />
                ))}
              </SidebarPanel>

              {/* Новости и помощь — на телефоне только здесь.

                  Прежний комментарий обещал, что они «есть в шапке», и на
                  этом основании их отсюда убрали. Но в шапке и вкладки
                  каталога, и меню «Сервисы» стоят под visibleFrom="md" —
                  ниже 768 точек их нет. Получилось, что на телефоне правила
                  площадки, безопасность сделки и поддержку было не открыть
                  нигде, кроме подвала; а именно там их и ищут, когда что-то
                  пошло не так.

                  Отступ снизу оставлен: без него последний пункт липнет к
                  краю прокручиваемой области. */}
              <SidebarPanel title="Помощь" href="/help" icon={<NavigationArtwork kind="support" />}>
                {HELP_NAVIGATION.map((item) => (
                  <NavLink
                    key={item.href}
                    component={Link}
                    href={item.href}
                    label={item.label}
                    leftSection={<NavigationArtwork kind={{ sell: "publish", safety: "safety", rules: "documents", support: "support" }[item.id]} />}
                    active={pathname === item.href}
                    className="market-side-nav market-side-nav--service"
                  />
                ))}
              </SidebarPanel>

              <Box h={8} />
          </Stack>
        </AppShell.Section>
      </AppShell.Navbar>

      {/* Правая колонка рисуется только там, где нужна: иначе Mantine
          держал бы в разметке пустой контейнер на 300 пикселей, а
          виджеты запрашивали бы данные на страницах, где их никто не
          увидит — пять лишних запросов на каждой карточке машины. */}
      {showAside && (
        <AppShell.Aside className="market-app-aside" p={0} withBorder={false}>
          <AppShell.Section grow component={ScrollArea} type="hover" scrollbarSize={5}>
            <AppAside />
          </AppShell.Section>
        </AppShell.Aside>
      )}

      {/* Подвал вынесен из потока Main и растянут на всю ширину окна: Mantine
          сдвигает Main вправо на ширину сайдбара, и подвал обрывался, не
          доходя до левого края экрана. */}
      {/* Высота — полный экран, а не экран без шапки: Main сам отступает
          сверху на высоту шапки внутри своей высоты, и вычитание делалось
          дважды. На коротких страницах под подвалом оставалась полоса фона
          ровно в 68 пикселей. */}
      <AppShell.Main style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
        {/* Ограничитель ширины снимается на главной.

            Колонка контента держится в 1280 пикселях, и это правильно для
            страниц с текстом: строка шире примерно девяноста знаков
            читается тяжело, глаз теряет начало следующей.

            Но на главной первый экран — фотография во всю ширину окна.
            Замер при экране 1440 показывал герой ровно 1280: он упирался
            в этот maw, и по краям оставалось по 80 пикселей белого поля.
            Изнутри героя это не обойти — отрицательные поля вычитают
            отступы, но ограничитель ширины родителя им не преодолеть.

            Ширину содержимого внутри держит сама главная: каталог,
            разделы и аукционы лежат в своих сетках, а не растягиваются
            по экрану вслед за колонкой. */}
        <Box
          id="main-content"
          tabIndex={-1}
          maw={isHome ? undefined : 1280}
          mx="auto"
          w="100%"
          className="app-main-content"
          data-lw-home={isHome ? "true" : undefined}
          /* Разделы кабинета — одна колонка одной ширины и с одним левым
             краем. Каждая страница была завёрнута в свой Container (md, lg
             или без него), и при переходе между пунктами меню контент
             прыгал: левый край стоял то на 191, то на 235, то на 291
             пикселе. */
          data-lw-cabinet={isCabinetRoute ? "true" : undefined}
          style={{ flex: 1 }}
        >{children}</Box>
        <div className="app-footer-bleed">
          <AppFooter />
        </div>
      </AppShell.Main>
      <SupportChat />
      <CompareDock />

      <nav className="mobile-bottom-nav" aria-label="Основная навигация">
        {MOBILE_NAV.map(({ href, label, Icon, accent }) => {
          const active = isMobileNavActive(href)
          return (
            <Link
              key={href}
              href={href}
              aria-label={label === "Подать" ? "Подать объявление" : label}
              aria-current={active ? "page" : undefined}
              className={`${accent ? "mobile-bottom-nav__accent" : ""}${active ? " mobile-bottom-nav__item--active" : ""}`}
            >
              <Icon size={accent ? 20 : 18} />
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
    </AppShell>
  )
}

/**
 * Боковые колонки обрываются над подвалом, а не уходят под него.

 * Меню и сводка закреплены на экране (fixed), а подвал — тёмная плита на
 * всю ширину окна. Пока подвала не видно, колонки занимают весь экран под
 * шапкой; когда он въезжает снизу, их высота уменьшается ровно на ту часть,
 * которую он занял, — и нижние пункты меню остаются достижимыми.

 * Слушатель прокрутки включается только пока подвал в кадре: на остальной
 * странице он не стоит ничего. Значение пишется в одну CSS-переменную на
 * корне, стили берут его из calc().
 */
function useFooterRailSync(pathname: string | null) {
  useEffect(() => {
    /* Меряем саму плиту подвала, а не обёртку: у плиты есть верхнее
       поле, и по обёртке колонки обрывались на сорок пикселей раньше —
       между ними и подвалом оставалась полоса фона. */
    const footer = document.querySelector<HTMLElement>(".app-footer-bleed .market-app-footer")
    if (!footer || typeof IntersectionObserver === "undefined") return
    const root = document.documentElement
    let frame = 0
    let listening = false

    const update = () => {
      frame = 0
      const overlap = Math.max(0, Math.round(window.innerHeight - footer.getBoundingClientRect().top))
      root.style.setProperty("--lw-footer-overlap", `${overlap}px`)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const listen = (on: boolean) => {
      if (on === listening) return
      listening = on
      const method = on ? "addEventListener" : "removeEventListener"
      window[method]("scroll", schedule, { passive: true } as AddEventListenerOptions)
      window[method]("resize", schedule)
    }

    const observer = new IntersectionObserver(([entry]) => {
      listen(entry.isIntersecting)
      update()
    })
    observer.observe(footer)
    /* Содержимое догружается без прокрутки — выдача, кабинет, запчасти, —
       и подвал съезжает, не вызывая ни scroll, ни resize окна. Без этого
       колонки оставались укороченными по старому положению подвала. */
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
    resizeObserver?.observe(document.body)

    return () => {
      observer.disconnect()
      resizeObserver?.disconnect()
      listen(false)
      if (frame) cancelAnimationFrame(frame)
      root.style.removeProperty("--lw-footer-overlap")
    }
    /* Путь в зависимостях: мини-апп рисует страницу без подвала, и при
       переходе из него на сайт подвал появляется позже первого запуска. */
  }, [pathname])
}

function AuctionCountryLinks({ pathname }: { pathname: string }) {
  const searchParams = useSearchParams()
  const selectedCountry = pathname === "/auctions" ? searchParams.get("country") : null

  return AUCTIONS.map((item) => {
    const country = item.href.split("country=")[1]
    /* Число лотов страны — справа от названия. Пять стран шли без единой
       цифры: узнать, что в Корее пять тысяч машин, а в США ни одной,
       можно было только зайдя в каждую. */
    return <NavLink key={item.href} component={Link} href={item.href} prefetch={false} label={item.label} leftSection={<AuctionFlag country={country} />} active={selectedCountry === country} color="orange" rightSection={<CountryCount code={country} />} className="market-side-nav" />
  })
}

/**
 * Подсвечивает выбранную группу запчастей так же, как страну у аукционов:
 * без этого пользователь, перешедший из меню, не видит, где находится.
 */
function PartCategoryLinks({ pathname }: { pathname: string }) {
  const searchParams = useSearchParams()
  const selectedPartType = pathname === "/parts-finder" ? searchParams.get("partType") : null

  return PARTS.map((item) => {
    const partType = { engine: "ENGINE", brakes: "BRAKES", suspension: "SUSPENSION", electrical: "ELECTRICAL", lighting: "LIGHTING" }[item.id]
    return <NavLink key={item.href} component={Link} href={item.href} prefetch={false} label={item.label} leftSection={<PartCategoryArtwork kind={item.id} compact />} active={pathname === item.href || selectedPartType === partType} color="indigo" className="market-side-nav market-side-nav--part" />
  })
}

function NavigationQuerySync({ onRouteChange }: { onRouteChange: () => void }) {
  const searchParams = useSearchParams()

  useEffect(() => {
    onRouteChange()
  }, [searchParams, onRouteChange])

  return null
}

function AccountPanelWithSearch({ pathname, session }: { pathname: string; session: ReturnType<typeof useSession>["data"] }) {
  const searchParams = useSearchParams()
  const dashboardTab = pathname === "/dashboard" ? searchParams.get("tab") || "listings" : null

  return <AccountPanel pathname={pathname} dashboardTab={dashboardTab} session={session} />
}

function AccountPanel({ pathname, dashboardTab, session }: { pathname: string; dashboardTab: string | null; session: ReturnType<typeof useSession>["data"] }) {
  if (session?.user) {
    const isAdmin = session.user.role === "ADMIN"
    const isModerator = session.user.role === "MODERATOR"
    const roleLabel = isAdmin ? "Администратор" : isModerator ? "Модератор" : "Личный кабинет"
    const roleColor = isAdmin ? "grape" : isModerator ? "orange" : "indigo"
    return <AuthenticatedAccountPanel pathname={pathname} dashboardTab={dashboardTab} session={session} roleLabel={roleLabel} roleColor={roleColor} isAdmin={isAdmin} isModerator={isModerator} />
  }

  return <GuestAccountPanel />
}

/**
 * Меню для того, кто ещё не вошёл.
 *
 * Раньше здесь было пусто: гость не видел ни кнопки подачи объявления,
 * ни приглашения войти. Продавец, открывший меню с телефона, не находил,
 * где разместить машину.
 *
 * Про бесплатность сказано сразу: на весь сайт это упоминалось лишь на
 * одной странице в подвале, до которой шесть экранов прокрутки.
 */
function GuestAccountPanel() {
  return (
    <Paper className="market-side-account" radius="md" p={10} withBorder>
      <Text size="xs" c="dimmed" fw={700} tt="uppercase">Продаёте машину?</Text>
      <Text size="xs" c="dimmed" mt={4} lh={1.45}>
        Размещение бесплатное. Аккаунт нужен, чтобы объявление было привязано к вам.
      </Text>
      <Button
        component={Link}
        href="/listings/create/vehicle"
        size="sm"
        fullWidth
        mt="sm"
        className="market-side-account__cta"
        leftSection={<IconPlus size={15} />}
      >
        Подать объявление
      </Button>
      <Button
        component={Link}
        href="/auth/signin"
        size="sm"
        fullWidth
        mt={6}
        variant="light"
        color="indigo"
      >
        Войти
      </Button>
    </Paper>
  )
}

/**
 * Счётчик рядом с пунктом кабинета.
 *
 * Два разных смысла — два вида. Красный кружок значит «требует
 * внимания»: непрочитанные сообщения и уведомления, то, ради чего
 * человек сюда зайдёт. Приглушённое число значит просто «столько
 * есть»: сколько объявлений, сколько в избранном.
 *
 * Раньше все счётчики были цветными кружками — розовым у избранного,
 * бирюзовым у гаража, оранжевым у доставок. Шесть ярких пятен в
 * колонке спорили друг с другом, и настоящее «прочти меня» у
 * сообщений терялось среди них.
 *
 * Так же устроено у площадки-образца: там красный кружок есть только
 * у сообщений и уведомлений, у остальных пунктов чисел нет вовсе.
 */
function AccountCounter({ value, urgent = false }: { value: number; urgent?: boolean }) {
  if (value <= 0) return null
  const text = value > 99 ? "99+" : String(value)
  if (urgent) {
    return <span className="account-counter account-counter--urgent">{text}</span>
  }
  return <span className="account-counter">{text}</span>
}

function AuthenticatedAccountPanel({ pathname, dashboardTab, session, roleLabel, roleColor, isAdmin, isModerator }: {
  pathname: string
  dashboardTab: string | null
  session: NonNullable<ReturnType<typeof useSession>["data"]>
  roleLabel: string
  roleColor: "grape" | "orange" | "indigo"
  isAdmin: boolean
  isModerator: boolean
}) {
  const { data } = useSWR<AccountSummary>("/api/dashboard/stats?scope=summary", fetchJson, { revalidateOnFocus: false, dedupingInterval: 20_000 })
  const supportCount = useSupportUnread(isAdmin)
  const summary = data?.stats
  const workflow = data?.workflow
  const hasAttention = Boolean((workflow?.needsAttention || 0) + (workflow?.pendingModeration || 0) + (summary?.activeDeliveries || 0))
  // Партнёрские разделы показываются только тем, кто прошёл проверку
  // компании. Раньше они висели в меню у всех, и обычный продавец открывал
  // магазин лишь затем, чтобы получить отказ доступа.
  const isPartner = Boolean(data?.partnerAccess?.allowed)

  return (
    <Paper className="market-side-account market-side-account--user" radius="md" p={0} withBorder shadow="xs" aria-label="Личный кабинет">
      {/* Шапка кабинета — тёмная полоса с градиентом.
       *
       * Приём площадки-образца: блок профиля отделён от остального меню
       * не рамкой, а тоном. Белая карточка среди белых панелей терялась,
       * и «кто я» приходилось искать глазами; тёмная полоса отвечает на
       * это мгновенно, а аватар на ней читается как в приложении.
       *
       * Имя и роль вынесены на градиент, всё остальное — сводка, пункты
       * кабинета — остаётся на светлом: читать их придётся подолгу. */}
      <Box className="market-side-account__head">
        <Group wrap="nowrap" gap={10} align="center">
          <Avatar src={session.user.image} radius="xl" size={32} className="market-side-account__avatar lw-user-avatar">
            {initialOf(session.user.name)}
          </Avatar>
          <Box style={{ minWidth: 0, flex: 1 }}>
            <Text className="market-side-account__name" lineClamp={1}>
              {session.user.name || session.user.email}
            </Text>
            <Group gap={6} wrap="nowrap" mt={2}>
              <span className="market-side-account__role">{roleLabel}</span>
              {hasAttention && <span className="market-side-account__alert">Есть действия</span>}
            </Group>
          </Box>
        </Group>
      </Box>

      {/* Карточка-сводка «Ваш кабинет · Всё под контролем» убрана.

          Она занимала 56 пикселей ради одной фразы, которая почти всегда
          говорила «ничего не случилось», — а когда случалось, то же самое
          уже показывала метка «Есть действия» в шапке кабинета рядом. */}

      {/* Пункты кабинета разбиты на три группы с подписями.

          Замер живого меню у вошедшего пользователя: двенадцать пунктов
          шли сплошным списком без единой границы — личные разделы,
          партнёрские и системные вперемешку. Глазу не за что зацепиться,
          и «Уведомления» приходилось искать перебором сверху вниз.

          Подписи те же, что у секций ниже по колонке («Транспорт»,
          «Запчасти»): один приём на всю колонку вместо двух разных. */}
      <Stack gap={0} className="market-side-account__body">
        <Text className="market-side-account__group" component="p">Мой кабинет</Text>
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.listings.href} label={ACCOUNT_NAVIGATION.listings.label} leftSection={<NavigationArtwork kind="dashboard" />} rightSection={<AccountCounter value={summary?.totalListings || 0} />} active={pathname === "/dashboard" && dashboardTab === "listings"} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.favorites.href} label={ACCOUNT_NAVIGATION.favorites.label} leftSection={<NavigationArtwork kind="favorites" />} rightSection={<AccountCounter value={summary?.favoritesCount || 0} />} active={pathname.startsWith("/favorites")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.garage.href} label={ACCOUNT_NAVIGATION.garage.label} leftSection={<NavigationArtwork kind="garage" />} rightSection={<AccountCounter value={summary?.garageCount || 0} />} active={pathname === "/dashboard" && dashboardTab === "garage"} color="indigo" variant="subtle" className="market-side-account__link" />
        {/* Заявки на запчасти и подписки были только в горизонтальном меню
            страницы кабинета. На десктопе это меню теперь скрыто — боковое
            его полностью повторяет, — поэтому оба пункта перенесены сюда. */}
        <NavLink component={Link} href="/dashboard/part-requests" prefetch={false} label="Заявки на запчасти" leftSection={<NavigationArtwork kind="matching" />} active={pathname.startsWith("/dashboard/part-requests")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href="/dashboard/orders" prefetch={false} label="Мои заказы" leftSection={<NavigationArtwork kind="orders" />} active={pathname.startsWith("/dashboard/orders")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.deliveries.href} prefetch={false} label={ACCOUNT_NAVIGATION.deliveries.label} leftSection={<NavigationArtwork kind="deliveries" />} rightSection={<AccountCounter value={summary?.activeDeliveries || 0} urgent />} active={pathname.startsWith("/dashboard/deliveries")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.documents.href} prefetch={false} label={ACCOUNT_NAVIGATION.documents.label} leftSection={<NavigationArtwork kind="documents" />} active={pathname.startsWith("/dashboard/documents")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href="/dashboard?tab=subscriptions" label="Подписки на поиск" leftSection={<NavigationArtwork kind="bell" />} active={pathname === "/dashboard" && dashboardTab === "subscriptions"} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.payments.href} label={ACCOUNT_NAVIGATION.payments.label} leftSection={<NavigationArtwork kind="wallet" />} active={pathname === "/dashboard" && dashboardTab === "payments"} color="indigo" variant="subtle" className="market-side-account__link" />


        {/* Приглашать друзей может любой пользователь — это не партнёрский
            раздел для проверенных компаний, поэтому и название другое. */}
        <NavLink component={Link} href="/dashboard/referral" prefetch={false} label="Пригласить друзей" leftSection={<NavigationArtwork kind="partner" />} active={pathname.startsWith("/dashboard/referral")} color="indigo" variant="subtle" className="market-side-account__link" />
        {/* Связь и настройки — своя группа: сообщения и уведомления
            смотрят по нескольку раз в день, а профиль и админка — раз в
            месяц. Голая линия между ними ничего не называла. */}
        <Text className="market-side-account__group" component="p">Связь и настройки</Text>
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.messages.href} label={ACCOUNT_NAVIGATION.messages.label} leftSection={<NavigationArtwork kind="messages" />} rightSection={<AccountCounter value={summary?.unreadMessages || 0} urgent />} active={pathname.startsWith("/messages")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href="/notifications" prefetch={false} label="Уведомления" leftSection={<NavigationArtwork kind="bell" />} rightSection={<AccountCounter value={summary?.unreadNotifications || 0} urgent />} active={pathname.startsWith("/notifications")} color="indigo" variant="subtle" className="market-side-account__link" />
        <NavLink component={Link} href={ACCOUNT_NAVIGATION.profile.href} label={ACCOUNT_NAVIGATION.profile.label} leftSection={<NavigationArtwork kind="settings" />} active={pathname === "/dashboard" && dashboardTab === "profile"} color="indigo" variant="subtle" className="market-side-account__link market-side-account__link--profile" />
        {supportCount > 0 && <NavLink component={Link} href={supportUnreadHref} prefetch={false} label="Новые обращения" leftSection={<NavigationArtwork kind="support" />} rightSection={<AccountCounter value={supportCount} urgent />} color="orange" variant="subtle" className="market-side-account__link" />}
        {isAdmin && <NavLink component={Link} href="/admin" prefetch={false} label="Админ-панель" leftSection={<NavigationArtwork kind="settings" />} active={pathname.startsWith("/admin")} color="indigo" variant="subtle" className="market-side-account__link" />}
        {isModerator && <NavLink component={Link} href="/moderation" prefetch={false} label="Модерация" leftSection={<NavigationArtwork kind="auctions" />} active={pathname.startsWith("/moderation")} color="indigo" variant="subtle" className="market-side-account__link" />}
        {/* Партнёрский блок — последним в кабинете.

            Он появляется, только когда сервер подтвердит проверку компании,
            то есть через долю секунды после загрузки. Стоя в середине
            списка, он при появлении сталкивал вниз «Сообщения», «Профиль» и
            всё под ними — владелец поймал этот скачок при обновлении
            страницы. В конце кабинета он ничего внутри кабинета не двигает. */}
        {isPartner && (
          <>
            <Text className="market-side-account__group" component="p">Партнёрские разделы</Text>
            <NavLink component={Link} href="/dashboard/store" prefetch={false} label="Магазин запчастей" leftSection={<NavigationArtwork kind="store" />} active={pathname.startsWith("/dashboard/store")} color="indigo" variant="subtle" className="market-side-account__link" />
          </>
        )}
      </Stack>
      {/* Кнопки «Подать объявление» здесь больше нет.

          Замер колонки у вошедшего: две кнопки одного действия в одном
          столбце — «Подать за 2 клика» вверху и «Подать объявление»
          внизу кабинета, обе на /listings/create/vehicle. Верхняя видна
          сразу, нижняя — после двенадцати пунктов меню, и человек
          дважды встречает одно и то же предложение. */}
    </Paper>
  )
}

/**
 * Секция бокового меню.
 *
 * Заголовок лежит на подложке с линией снизу — приём площадки RawMart,
 * взятой за образец. Раньше он висел строкой в воздухе, и пять секций
 * подряд читались одним сплошным списком: глазу не за что зацепиться,
 * граница между «Транспортом» и «Запчастями» была видна только по
 * пустому месту.
 *
 * Подложка отделяет шапку от пунктов без лишней линии, а внутренние
 * поля панели убраны: список идёт до краёв, как в таблице, и заголовок
 * с подложкой становится его естественной границей.
 *
 * Значок уменьшен с 22 до 18 пикселей и лишился собственной заливки:
 * цветной кружок рядом с подписью в десять пикселей перетягивал
 * внимание на себя, хотя называет раздел именно подпись.
 */
function SidebarPanel({ title, href, icon, children, footer, footerHref }: { title: string; href?: string; icon: React.ReactNode; children: React.ReactNode; footer?: string; footerHref?: string }) {
  const head = (
    <Group gap={8} className="market-side-panel__head">
      <span className="market-side-panel__icon">{icon}</span>
      <Text className="market-side-panel__title">{title}</Text>
    </Group>
  )
  return (
    <Paper className="market-side-panel" radius="md" p={0} withBorder>
      {href ? (
        <Link href={href} className="market-side-panel__title-link">{head}</Link>
      ) : head}
      <Stack gap={0} className="market-side-panel__body">{children}</Stack>
      {/* Подвал секции — ссылка «показать всё» на подложке.
       *
       * Приём площадки-образца: секция закрыта с двух сторон подложкой,
       * заголовок сверху и выход снизу. Без него список обрывался на
       * последнем пункте, и человек не понимал, все ли разделы видит:
       * в «Запчастях» показано пять категорий из пятнадцати. */}
      {footer && footerHref && (
        <Link href={footerHref} prefetch={false} className="market-side-panel__footer">
          {footer}
        </Link>
      )}
    </Paper>
  )
}
