export type NavigationItem<Id extends string = string> = Readonly<{
  id: Id
  label: string
  shortLabel?: string
  href: string
  activePrefixes?: readonly string[]
  /* Фирменный цвет направления. Есть не у всех пунктов: цветом
     различаются направления транспорта, а служебные разделы —
     положением в списке. */
  tone?: string
}>

export type NavigationSection = Readonly<{
  title: string
  items: readonly NavigationItem[]
}>

export const CREATE_VEHICLE_HREF = "/listings/create/vehicle"

export const PRIMARY_NAVIGATION = [
  { id: "listings", label: "Объявления", href: "/", activePrefixes: ["/category", "/search"] },
  { id: "parts", label: "Запчасти", href: "/parts-finder", activePrefixes: ["/listings/part"] },
  { id: "auctions", label: "Аукционы", href: "/auctions" },
  /* Карта АЗС вынесена в главное меню.

     Она лежала третьим пунктом внутри «Сервисов» — до неё доходили
     двумя нажатиями, зная, что искать. При этом в дефицит топлива это
     самый нужный инструмент на сайте, и заходят на него чаще, чем на
     аукционы.

     «Где заправиться», а не «Карта АЗС»: название говорит о задаче
     человека, а не об устройстве раздела. И не «Где бензин» — так
     называется чужой сервис, с которым нас незачем путать. */
  { id: "fuel-map", label: "Где заправиться", shortLabel: "Заправки", href: "/services/fuel-map" },
  { id: "news", label: "Новости", href: "/news" },
  { id: "forum", label: "Форум", href: "/forum" },
] as const satisfies readonly NavigationItem[]

export const PLATFORM_NAVIGATION = [
  { id: "help", label: "Помощь", href: "/help" },
  { id: "services", label: "Сервисы", href: "/services" },
] as const satisfies readonly NavigationItem[]

/* Цвет направления живёт здесь, рядом с самим направлением.
 *
 * Раньше цвета лежали только в стилях витрины направлений
 * (category-showcase.module.css), поэтому в боковом меню те же шесть
 * разделов шли одинаково серыми — узнать «Мото» можно было, только
 * прочитав подпись.
 *
 * Один хекс на направление даёт три согласованных значения: цвет
 * значка, цвет полосы у активного пункта и его подложку — через
 * прозрачность, а не через отдельную светлую ступень. Приём взят у
 * площадки RawMart: там из константы категории получают и иконку, и
 * полоску, и фон, и это избавляет от набора переменных вида
 * «цвет-50 / цвет-100 / цвет-600» на каждое направление.
 *
 * Цвета различают направления между собой — значит, соседние не должны
 * совпадать. «Легковые» берут фирменный синий как самый частый раздел,
 * «Грузовики» ушли в графит: второй синий рядом с фирменным не читался
 * бы как другое направление. */
export const TRANSPORT_NAVIGATION = [
  { id: "cars", label: "Легковые", href: "/category/cars", tone: "#1d4ed8" },
  { id: "moto", label: "Мото", href: "/category/moto", tone: "#7e22ce" },
  { id: "trucks", label: "Грузовики", href: "/category/trucks", tone: "#475569" },
  { id: "special", label: "Спецтехника", href: "/category/special", tone: "#ef7d00" },
  { id: "water", label: "Водный транспорт", href: "/category/water", tone: "#0e7490" },
  { id: "air", label: "Воздушный транспорт", href: "/category/air", tone: "#0f766e" },
] as const satisfies readonly NavigationItem[]

/* Категории ведут на свои страницы, а не на фильтр поиска.

   Адрес с query-параметром поисковик отдельной страницей не считает, и
   весь раздел запчастей был представлен одной страницей поиска. Теперь у
   категории есть свой адрес с описанием и списком того, что в ней ищут, —
   а кнопка «открыть поиск» стоит уже на самой странице. */
export const PART_NAVIGATION = [
  { id: "engine", label: "Двигатель", href: "/parts-finder/dvigatel" },
  { id: "brakes", label: "Тормоза", href: "/parts-finder/tormoza" },
  { id: "suspension", label: "Подвеска и ходовая", shortLabel: "Ходовая / Подвеска", href: "/parts-finder/podveska" },
  { id: "electrical", label: "Электрика", href: "/parts-finder/elektrika" },
  { id: "lighting", label: "Оптика", href: "/parts-finder/optika" },
] as const satisfies readonly NavigationItem[]

export const AUCTION_COUNTRY_NAVIGATION = [
  { id: "JP", label: "Япония", href: "/auctions?country=JP" },
  { id: "KR", label: "Корея", href: "/auctions?country=KR" },
  { id: "CN", label: "Китай", href: "/auctions?country=CN" },
  { id: "US", label: "США", href: "/auctions?country=US" },
  { id: "DE", label: "Европа", href: "/auctions?country=DE" },
] as const satisfies readonly NavigationItem[]

export const SERVICE_NAVIGATION = [
  { id: "advertising", label: "Реклама на сайте", href: "/services/advertising" },
  { id: "fuel-map", label: "Карта АЗС", href: "/services/fuel-map" },
  { id: "history-check", label: "Проверка авто", href: "/services/history-check" },
  { id: "valuation", label: "Оценка стоимости", href: "/services/valuation" },
  { id: "smart-matching", label: "Умный подбор", href: "/services/smart-matching" },
  { id: "safe-deal", label: "Безопасная сделка", href: "/services/safe-deal" },
  { id: "legal-documents", label: "Документы сделки", href: "/services/legal-documents" },
] as const satisfies readonly NavigationItem[]

export const HELP_NAVIGATION = [
  { id: "sell", label: "Как продать авто", href: "/help/sell" },
  { id: "safety", label: "Безопасность", href: "/help/safety" },
  { id: "rules", label: "Правила", href: "/help/rules" },
  { id: "support", label: "Поддержка", href: "/help/support" },
] as const satisfies readonly NavigationItem[]

export const DASHBOARD_NAVIGATION = [
  { id: "listings", label: "Мои объявления", shortLabel: "Объявления", href: "/dashboard" },
  { id: "favorites", label: "Избранное", href: "/favorites" },
  { id: "garage", label: "Личный гараж", shortLabel: "Гараж", href: "/dashboard?tab=garage" },
  { id: "part-requests", label: "Заявки на запчасти", shortLabel: "Запчасти", href: "/dashboard/part-requests" },
  /* Магазин запчастей и заказы — в полосе разделов кабинета.

     Их там не было: попасть в собственный магазин можно было только через
     боковое меню, а оно на телефоне свёрнуто в бургер. Продавец запчастей,
     работающий с телефона, до своей витрины практически не добирался — и
     это, по замечанию владельца, главная беда кабинета предпринимателя.

     Полоса разделов видна на всех страницах кабинета и прокручивается
     вбок, так что двум новым пунктам есть место. */
  { id: "store", label: "Магазин запчастей", shortLabel: "Магазин", href: "/dashboard/store" },
  { id: "orders", label: "Мои заказы", shortLabel: "Заказы", href: "/dashboard/orders" },
  { id: "deliveries", label: "Мои доставки", shortLabel: "Доставки", href: "/dashboard/deliveries" },
  { id: "documents", label: "Мои документы", shortLabel: "Документы", href: "/dashboard/documents" },
  { id: "messages", label: "Сообщения", href: "/messages" },
  { id: "subscriptions", label: "Подписки", href: "/dashboard?tab=subscriptions" },
  { id: "payments", label: "Оплаты и тарифы", href: "/dashboard?tab=payments" },
  { id: "profile", label: "Профиль и настройки", shortLabel: "Профиль", href: "/dashboard?tab=profile" },
] as const satisfies readonly NavigationItem[]

export type DashboardNavigationId = (typeof DASHBOARD_NAVIGATION)[number]["id"]

export function getDashboardNavigationItem(id: DashboardNavigationId): (typeof DASHBOARD_NAVIGATION)[number] {
  const item = DASHBOARD_NAVIGATION.find((candidate) => candidate.id === id)
  if (!item) throw new Error(`Неизвестный раздел личного кабинета: ${id}`)
  return item
}

export const SITE_MOBILE_NAVIGATION = [
  { id: "home", label: "Главная", href: "/" },
  /* Заправки вместо аукционов.

     На телефоне помещается пять пунктов, и место в них дороже всего.
     Аукционы смотрят вдумчиво, за столом, выбирая машину неделями; на
     заправку человек ищет ответ за рулём и прямо сейчас — и открывает
     карту по нескольку раз за поездку.

     Аукционы остались в шапке и в боковом меню, а карта до этого была
     на телефоне доступна только через боковое меню. */
  { id: "fuel-map", label: "Заправки", href: "/services/fuel-map" },
  { id: "create", label: "Подать", href: CREATE_VEHICLE_HREF },
  /* Форум вместо новостей: новости живут в шапке и читаются разом, а форум
     без входа с телефона не заживёт — именно туда возвращаются за ответом
     на свой вопрос, и именно он приводит людей из поиска. */
  { id: "forum", label: "Форум", href: "/forum" },
  { id: "messages", label: "Чаты", href: "/messages" },
] as const satisfies readonly NavigationItem[]

export const FOOTER_NAVIGATION: readonly NavigationSection[] = [
  {
    title: "Каталог",
    items: [
      { id: "all", label: "Все объявления", href: "/" },
      { id: "brands", label: "Все марки", href: "/brands" },
      { id: "map", label: "Карта объявлений", href: "/map" },
      { id: "compare", label: "Сравнение", href: "/compare" },
      { id: "auctions", label: "Мировые аукционы", href: "/auctions" },
    ],
  },
  {
    title: "Запчасти",
    items: [
      { id: "all-parts", label: "Все запчасти", href: "/parts-finder" },
      { id: "catalogs", label: "Каталоги по маркам", href: "/catalogs" },
      { id: "avtotovary", label: "Автотовары", href: "/avtotovary" },
      ...PART_NAVIGATION.filter((item) => item.id !== "lighting").map((item) => ({
        ...item,
        label: "shortLabel" in item ? item.shortLabel : item.label,
      })),
      /* Вход для продавцов — там, где его ищут: рядом с каталогом,
         который они будут наполнять. */
      { id: "sell", label: "Открыть магазин", href: "/sell" },
    ],
  },
  { title: "Сервисы", items: SERVICE_NAVIGATION },
  {
    /* Отзывы стояли в карте сайта, но ни в одном меню: страница была
       написана, наполнялась отзывами и оставалась недостижимой для людей.
       Ради доверия к площадке её и делали — а увидеть не мог никто. */
    title: "Помощь",
    items: [
      ...HELP_NAVIGATION,
      { id: "reviews", label: "Отзывы о площадке", href: "/reviews" },
    ],
  },
]

export const TELEGRAM_MENU_NAVIGATION = [
  {
    title: "Каталог",
    items: [
      { id: "vehicles", label: "Свежие объявления", href: "/telegram" },
      { id: "auctions", label: "Мировые аукционы", href: "/telegram?tab=auctions" },
      { id: "news", label: "Новости авторынка", href: "/telegram?tab=news" },
      /* Форум есть и в нижней панели, и здесь. Панель прячется при
         прокрутке, а меню открывают осознанно: без этой строки человек,
         закрывший панель, форум в приложении не находил вовсе. */
      { id: "forum", label: "Форум автолюбителей", href: "/forum?from=telegram" },
      { id: "parts", label: "Запчасти", href: "/parts-finder?from=telegram" },
    ],
  },
  {
    title: "Личный кабинет",
    items: [
      { id: "favorites", label: "Избранное", href: "/favorites?from=telegram" },
      /* Уведомления: в приложении их не было, хотя счётчик непрочитанных
         там уже считается. Человек не узнавал, что объявление прошло
         проверку или что ответили по заявке. */
      { id: "notifications", label: "Уведомления", href: "/notifications?from=telegram" },
      { id: "messages", label: "Сообщения", href: "/telegram?tab=chats" },
      { id: "listings", label: "Мои объявления", href: "/dashboard?from=telegram" },
      { id: "garage", label: "Личный гараж", href: "/dashboard?tab=garage&from=telegram" },
      { id: "part-requests", label: "Заявки на запчасти", href: "/dashboard/part-requests?from=telegram" },
      { id: "deliveries", label: "Мои доставки", href: "/dashboard/deliveries?from=telegram" },
      { id: "documents", label: "Мои документы", href: "/dashboard/documents?from=telegram" },
      /* Круглая кнопка поддержки в приложении скрыта — она закрывала
         фотографии машин. Поддержка живёт здесь. */
      { id: "support", label: "Поддержка", href: "/help/support?from=telegram" },
    ],
  },
  {
    /* Услуги были только на сайте: человек, зашедший через приложение,
       не знал ни про карту АЗС, ни про проверку истории — а это ровно то,
       за чем он пришёл бы второй раз.

       Список берётся из общего SERVICE_NAVIGATION, а не переписывается:
       иначе новая услуга появилась бы на сайте и не появилась здесь. */
    title: "Сервисы",
    items: SERVICE_NAVIGATION.map((item) => ({ ...item, href: `${item.href}?from=telegram` })),
  },
  {
    title: "Аукционы по странам",
    items: AUCTION_COUNTRY_NAVIGATION
      .filter((item) => item.id !== "US")
      .map((item) => ({ ...item, href: `${item.href}&from=telegram` })),
  },
  {
    /* Помощь и правила — в приложении их не было вовсе.

       Ни поддержки, ни правил площадки, ни условий с политикой: подвал в
       приложении не рисуется, а других путей к этим страницам нет. Человек
       упирался в тупик при первой же трудности — и это как раз новичок из
       мессенджера, которому объяснения нужнее всего.

       Условия и политика — ещё и требование закона о персональных данных:
       они должны быть достижимы отовсюду, где собираются сведения о людях. */
    title: "Помощь и правила",
    items: [
      ...HELP_NAVIGATION.map((item) => ({ ...item, href: `${item.href}?from=telegram` })),
      { id: "terms", label: "Условия использования", href: "/legal/terms?from=telegram" },
      { id: "privacy", label: "Политика конфиденциальности", href: "/legal/privacy?from=telegram" },
    ],
  },
] as const satisfies readonly NavigationSection[]

/**
 * Нижние вкладки приложения — пять, больше не помещается на телефоне.
 *
 * Отбор идёт по частоте возвращения, а не по важности раздела:
 *
 * • «Бензин» вместо «Профиля». В дефицит топлива человек открывает карту
 *   АЗС по нескольку раз в день, тогда как в кабинет заходит раз в
 *   неделю — и попадает туда из выезжающего меню, где ему и место.
 *
 * • «Новости» вместо «Аукционов». Аукционы — большой раздел для тех, кто
 *   уже решил везти машину из-за границы: таких единицы, и они доходят
 *   до него из меню. Новости открывают между делом, как ленту.
 *
 * • Форум остался: место, куда человек приходит за ответом на свой
 *   вопрос и возвращается за ним.
 */
/* Нижняя панель мини-приложения ведёт только внутрь него самого.

   Прежний состав уводил человека наружу и оставлял там: «Бензин» и
   «Форум» открывали обычный сайт с десктопной шапкой, подвалом и
   боковым каталогом во вьюпорте телефона, а вернуться в ленту было
   нечем — панели там уже нет.

   «Продать» дублировала главную кнопку Telegram, которая стоит ровно в
   том же нижнем краю экрана: две одинаковые цели друг на друге.
   Подача осталась за главной кнопкой — она заметнее и всегда под рукой.

   Вместо них — «Аукционы» и «Сообщения». Обе вкладки давно написаны и
   работают, но попасть в них можно было только через выезжающее меню:
   человек не знал, что они есть. */
/* Порядок и подписи те же, что на телефоне.

   Наборы разошлись: на сайте заправки стояли вторыми и назывались
   «Заправки», в мини-приложении — последними и «Бензин». Человек
   открывает то одно, то другое в течение дня и каждый раз ищет кнопку
   заново; одно и то же место называлось по-разному, и это читается как
   два разных сервиса.

   Совпадает и место, и слово. Заправки вторые по той же причине, что и
   на сайте: карту открывают по нескольку раз за поездку, а аукционы
   смотрят вдумчиво и за столом — они остались в меню.

   Расхождения два, и оба вынужденные. Третье место: на сайте «Подать», а
   здесь подача переехала на главную кнопку Telegram — дублировать её
   вкладкой незачем, и место отдано аукционам, которых иначе в панели нет
   вовсе. Четвёртое: на сайте «Форум», а здесь новости — форум внутри
   приложения не написан, и вкладка увела бы на обычный сайт с десктопной
   шапкой во весь экран телефона, откуда в ленту не вернуться. Так уже
   было с «Продать» и «Форумом», и это чинили. */
export const TELEGRAM_TAB_NAVIGATION = [
  { id: "vehicles", label: "Свежее", href: "/telegram" },
  { id: "fuel", label: "Заправки", href: "/services/fuel-map?from=telegram" },
  { id: "auctions", label: "Аукционы", href: "/telegram?tab=auctions" },
  { id: "news", label: "Новости", href: "/telegram?tab=news" },
  { id: "chats", label: "Чаты", href: "/telegram?tab=chats" },
] as const satisfies readonly NavigationItem[]

function navigationPath(href: string): string {
  return href.split(/[?#]/, 1)[0] || "/"
}

export function isNavigationItemActive(pathname: string, item: NavigationItem): boolean {
  const itemPath = navigationPath(item.href)
  if (itemPath === "/") return pathname === "/" || Boolean(item.activePrefixes?.some((prefix) => pathname.startsWith(prefix)))
  return pathname === itemPath
    || pathname.startsWith(`${itemPath}/`)
    || Boolean(item.activePrefixes?.some((prefix) => pathname.startsWith(prefix)))
}
