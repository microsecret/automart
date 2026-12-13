"use client"
export const dynamic = "force-dynamic"
import { useEffect, useMemo, useState } from "react"
import { CREATE_VEHICLE_HREF } from "@/lib/navigation-registry"
import useSWR from "swr"
import { useSession } from "next-auth/react"
import Link from "next/link"
import NextImage from "next/image"
import { ActionIcon, Box, Text, Select, Group, Pagination, Stack, Paper, TextInput, Button, SimpleGrid, Badge, Collapse, Divider, Chip, Loader, SegmentedControl, Tooltip , ThemeIcon} from "@mantine/core"
import { IconLayoutGrid, IconList, IconSearch, IconAdjustmentsHorizontal, IconX, IconChevronDown, IconGasStation, IconManualGearbox, IconCar, IconEngine, IconPalette, IconBolt, IconTruck, IconTractor, IconSpeedboat, IconPlane, IconArrowUpRight, IconBell } from "@tabler/icons-react"
import ListingCard, { type ListingCardData } from "@/components/listings/ListingCard"
import ListingRow from "@/components/listings/ListingRow"
import { COUNTRY_FLAGS, getBrandsByCategory } from "@/lib/catalog"
import { CATALOG_FIRST_PAGE_KEY } from "@/lib/catalog-first-page"
import BrandIcon from "@/components/brands/BrandIcon"
import { BODY_TYPES, DRIVE_TYPES, CONDITIONS, SORT_OPTIONS, STEERING_WHEELS, DOCUMENT_STATUSES, DAMAGE_INFO, SELLER_TYPES, AVAILABILITY_TYPES, OWNERS_COUNT_OPTIONS, MOTORCYCLE_TYPES, TRUCK_BODY_TYPES, SPECIAL_TYPES, WATER_TYPES, AIR_TYPES, getFuelOptions, getTransmissionOptions, getUsageMeta, supportsTransmission } from "@/lib/constants"
import { fetchJson } from "@/lib/api-client"
import { CITY_COORDINATES } from "@/lib/cities"
import { SEARCH_RADII_KM } from "@/lib/geo-distance"
import { plural } from "@/lib/format"
import { countActiveCatalogFilters } from "@/lib/catalog-filter-state"
import { AsyncErrorState, EmptyState, ResultsGridSkeleton } from "@/components/ui/AsyncStates"
import CategoryShowcase from "./CategoryShowcase"
import HowItWorks from "@/components/home/HowItWorks"
import AuctionShowcase from "@/components/home/AuctionShowcase"
import PromoSlot from "@/components/home/PromoSlot"
import QuickTour from "@/components/home/QuickTour"
import SaveSearchButton from "@/components/search/SaveSearchButton"

type HomePageProps = {
  /* Первая страница витрины, отрисованная на сервере: без неё робот
     видел разметку без единой ссылки на объявление. */
  cityLinks?: React.ReactNode
  initialListings?: ListingsResponse
  initialQuery?: string
  initialMake?: string
  initialPartType?: string
  initialVehicleType?: string
  initialType?: string
  categorySlug?: string
  pageTitle?: string
  showHero?: boolean
  showHeading?: boolean
}

type Pagination = { total: number; pages: number; limit: number }
type ListingsResponse = { listings: ListingCardData[]; pagination: Pagination }

const fetcher = fetchJson
const CAR_COLORS = ["Белый","Чёрный","Серебристый","Серый","Синий","Красный","Зелёный","Коричневый","Бордовый","Золотистый","Жёлтый","Оранжевый"]
const BRAND_CATEGORY_BY_VEHICLE_TYPE: Record<string, "cars" | "moto" | "trucks" | "special" | "water" | "air"> = {
  CAR: "cars", MOTORCYCLE: "moto", TRUCK: "trucks", SPECIAL: "special", WATER: "water", AIR: "air",
}

const ALL_CITY_NAMES = Object.keys(CITY_COORDINATES).sort((a, b) => a.localeCompare(b, "ru"))

/* Пять действий в герое — по макету площадки.

   Подпись говорит о задаче человека («Купить авто»), а не о разделе
   сайта («Каталог»): на первом экране он решает, зачем пришёл, а не
   изучает устройство меню.

   Вторая строка — живой довод, а не украшение: число объявлений,
   стран на аукционах, заправок. Где числа нет, стоит короткое
   пояснение, что там произойдёт. */
const QUICK_SORT_VALUES = new Set(["newest", "price_asc", "price_desc"])
const QUICK_SORTS = [
  { value: "newest", label: "Новые" },
  { value: "price_asc", label: "Дешевле" },
  { value: "price_desc", label: "Дороже" },
]
const MORE_SORTS = SORT_OPTIONS.filter((o) => !QUICK_SORT_VALUES.has(o.value)).map((o) => ({ value: o.value, label: o.label }))

/* Shared titanium artwork; labels and destinations stay ordinary links. */
const HERO_ACTIONS = [
  { href: "#catalog", label: "Купить авто", note: "Весь каталог", scene: "buy" },
  { href: CREATE_VEHICLE_HREF, label: "Продать авто", note: "Бесплатно", scene: "sell" },
  { href: "/auctions", label: "Аукционы", note: "Азия и Европа", scene: "auctions" },
  /* VIN расшифровывается в каталогах по маркам, а не в поиске запчастей:
     ссылка ведёт туда, что обещает подпись. */
  { href: "/catalogs", label: "Запчасти", note: "По марке и VIN", scene: "parts" },
  /* «Заправки», а не «Где заправиться»: замер показал, что полная
     подпись требует 131 пиксель при ширине плитки 124 и вылезает за
     края. Уменьшать кегль дальше нельзя — четырнадцать пикселей и так
     нижняя граница читаемости.

     Короткое имя не выдумано: оно уже стоит в навигации проекта как
     shortLabel для этого же раздела. */
  { href: "/services/fuel-map", label: "Заправки", note: "Цены на карте", scene: "fuel" },
] as const

export default function HomePage(p: HomePageProps = {}) {
  const hasCategoryArtwork = ["cars", "parts", "moto", "trucks", "special", "water", "air"].includes(p.categorySlug || "")
  const [query, setQuery] = useState(p.initialQuery || "")
  const [page, setPage] = useState(1)
  const [view, setView] = useState("grid")
  const [showAdvanced, setShowAdvanced] = useState(false)
  /* Содержимое панели не рисуется, пока её не открыли.

     Collapse в Mantine держит содержимое в дереве всегда — свёрнутое, но
     полностью построенное. Расширенные фильтры это два десятка полей,
     которые браузер строит и оживляет у каждого посетителя, хотя
     открывают их единицы: замер показал 61 поле ввода в документе при
     закрытой панели.

     Признак не сбрасывается при закрытии: один раз построенную панель
     разумнее оставить — человек, открывший её, скорее вернётся к ней. */
  const [advancedEverOpened, setAdvancedEverOpened] = useState(false)

  const [make, setMake] = useState<string | null>(p.initialMake || null)
  const [model, setModel] = useState<string | null>(null)
  const [sort, setSort] = useState("newest")
  const [priceFrom, setPriceFrom] = useState("")
  const [priceTo, setPriceTo] = useState("")
  const [yearFrom, setYearFrom] = useState<string | null>(null)
  const [yearTo, setYearTo] = useState<string | null>(null)
  const [city, setCity] = useState<string | null>(null)
  const [radius, setRadius] = useState<string | null>(null)
  const [mileageTo, setMileageTo] = useState("")
  const [transmission, setTransmission] = useState<string | null>(null)
  const [fuelType, setFuelType] = useState<string[]>([])
  const [driveType, setDriveType] = useState<string | null>(null)
  const [bodyType, setBodyType] = useState<string[]>([])
  const [subtype, setSubtype] = useState<string[]>([])
  const [engineVolumeFrom, setEngineVolumeFrom] = useState("")
  const [engineVolumeTo, setEngineVolumeTo] = useState("")
  const [powerFrom, setPowerFrom] = useState("")
  const [powerTo, setPowerTo] = useState("")
  const [color, setColor] = useState<string | null>(null)
  const [condition, setCondition] = useState<string[]>([])
  const [steeringWheel, setSteeringWheel] = useState<string | null>(null)
  const [documentsStatus, setDocumentsStatus] = useState<string | null>(null)
  const [damageInfo, setDamageInfo] = useState<string | null>(null)
  const [sellerType, setSellerType] = useState<string | null>(null)
  const [availability, setAvailability] = useState<string | null>(null)
  const [customsCleared, setCustomsCleared] = useState<boolean | null>(null)
  const [ownersCountFrom, setOwnersCountFrom] = useState("")
  const [ownersCountTo, setOwnersCountTo] = useState("")
  const [mileageFrom, setMileageFrom] = useState("")
  const [keywords, setKeywords] = useState("")
  const hasInvalidPriceRange = Boolean(priceFrom && priceTo && Number(priceFrom) > Number(priceTo))
  const isPartSearch = p.initialType === "part"
  const vt = p.initialVehicleType || "CAR"
  const brandCategory = BRAND_CATEGORY_BY_VEHICLE_TYPE[vt] || "cars"
  const usageMeta = getUsageMeta(vt)
  const transmissionOptions = getTransmissionOptions(vt)
  const fuelOptions = getFuelOptions(vt)

  const brands = useMemo(() => getBrandsByCategory(brandCategory), [brandCategory])
  const brandOptions = brands.map((brand) => ({ value: brand.name, label: brand.name }))
  const brandByName = useMemo(() => new Map(brands.map((brand) => [brand.name, brand])), [brands])
  const modelRequest = make ? `/api/v1/models?brand_id=${encodeURIComponent(make)}&category=${brandCategory}` : null
  const { data: modelsData, error: modelsError, isLoading: isModelsLoading } = useSWR<{ models?: string[] }>(modelRequest, fetcher)
  const modelOptions = (modelsData?.models || []).map((value) => ({ value, label: value }))
  const { data: stats } = useSWR<{ auctions?: number; auctionByCountry?: Record<string, number> }>("/api/stats", fetcher)
  const auctionStats = stats || { auctions: 0, auctionByCountry: {} }

  const newestModelYear = new Date().getFullYear() + 1
  const yearData = Array.from({ length: 60 }, (_, index) => {
    const year = newestModelYear - index
    return { value: String(year), label: String(year) }
  })

  const buildQuery = () => {
    const q = new URLSearchParams()
    q.set("type", p.initialType || "vehicle")
    if (p.initialPartType) q.set("partType", p.initialPartType)
    if (p.initialVehicleType) q.set("vehicleType", p.initialVehicleType)
    q.set("page", String(page))
    q.set("limit", "20")
    q.set("sort", sort)
    if(query) q.set("q", query)
    if(make) q.set("make", make)
    if(model) q.set("model", model)
    if(city) q.set("city", city)
    if (city && radius) q.set("radius", radius)
    if(priceFrom) q.set("priceFrom", priceFrom)
    if(priceTo) q.set("priceTo", priceTo)
    if(yearFrom) q.set("yearFrom", yearFrom)
    if(yearTo) q.set("yearTo", yearTo)
    if(mileageTo) q.set(`${usageMeta.field}To`, mileageTo)
    if(transmission) q.set("transmission", transmission)
    if(fuelType.length) q.set("fuelType", fuelType.join(","))
    if(driveType) q.set("driveType", driveType)
    if(bodyType.length) q.set("bodyType", bodyType.join(","))
    if(subtype.length) q.set("subtype", subtype.join(","))
    if(engineVolumeFrom) q.set("engineVolumeFrom", engineVolumeFrom)
    if(engineVolumeTo) q.set("engineVolumeTo", engineVolumeTo)
    if(powerFrom) q.set("powerFrom", powerFrom)
    if(powerTo) q.set("powerTo", powerTo)
    if(color) q.set("color", color)
    if(condition.length) q.set("condition", condition.join(","))
    if(steeringWheel) q.set("steeringWheel", steeringWheel)
    if(documentsStatus) q.set("documentsStatus", documentsStatus)
    if(damageInfo) q.set("damageInfo", damageInfo)
    if(sellerType) q.set("sellerType", sellerType)
    if(availability) q.set("availability", availability)
    if(customsCleared !== null) q.set("customsCleared", String(customsCleared))
    if(ownersCountFrom) q.set("ownersCountFrom", ownersCountFrom)
    if(ownersCountTo) q.set("ownersCountTo", ownersCountTo)
    if(mileageFrom) q.set(`${usageMeta.field}From`, mileageFrom)
    if(keywords) q.set("keywords", keywords)
    return q.toString()
  }

  /* Чтение фильтров из адреса: заход по ссылке и кнопка «Назад».

     Без этого адрес писался бы, но не читался: человек открывает присланную
     ссылку с фильтром и видит весь каталог, а «Назад» меняет строку в
     адресе, не меняя выдачу. */
  const [historyTick, setHistoryTick] = useState(0)
  /* Пока адрес не прочитан, писать его нельзя: чтение и запись срабатывают
     в одном проходе и обе видят ещё пустое состояние. Запись собирала бы
     адрес из пустоты и стирала то, с чем человек пришёл по ссылке. */
  const [urlRead, setUrlRead] = useState(false)

  useEffect(() => {
    const onPopState = () => setHistoryTick((value) => value + 1)
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    // Марку из свойств компонента не перетираем: на странице категории она
    // задана самим разделом, а не выбором человека.
    if (!p.initialMake) setMake(params.get("make") || null)
    /* Поисковый запрос читается из адреса наравне с фильтрами.

       Без этого страница /search?q=Nissan показывала весь каталог после
       обновления, а «Назад» с неё возвращал пустое поле поиска: запрос
       жил только в состоянии и терялся при любой перезагрузке. */
    setQuery(params.get("q") || p.initialQuery || "")
    setModel(params.get("model") || null)
    setPriceFrom(params.get("priceFrom") || "")
    setPriceTo(params.get("priceTo") || "")
    setYearFrom(params.get("yearFrom") || null)
    setYearTo(params.get("yearTo") || null)
    setCity(params.get("city") || null)
    setRadius(params.get("radius") || null)
    setSort(params.get("sort") || "newest")
    /* Остальные фильтры панели. Раньше в адресе жили только девять из
       тридцати: человек настраивал двенадцать условий, обновлял страницу
       — и терял всё, а ссылку на выборку отправить было нельзя. */
    setMileageFrom(params.get("mileageFrom") || "")
    setMileageTo(params.get("mileageTo") || "")
    setKeywords(params.get("keywords") || "")
    setTransmission(params.get("transmission") || null)
    setFuelType(params.get("fuelType")?.split(",").filter(Boolean) || [])
    setDriveType(params.get("driveType") || null)
    setBodyType(params.get("bodyType")?.split(",").filter(Boolean) || [])
    setSubtype(params.get("subtype")?.split(",").filter(Boolean) || [])
    setEngineVolumeFrom(params.get("engineVolumeFrom") || "")
    setEngineVolumeTo(params.get("engineVolumeTo") || "")
    setPowerFrom(params.get("powerFrom") || "")
    setPowerTo(params.get("powerTo") || "")
    setColor(params.get("color") || null)
    setCondition(params.get("condition")?.split(",").filter(Boolean) || [])
    setSteeringWheel(params.get("steeringWheel") || null)
    setDocumentsStatus(params.get("documentsStatus") || null)
    setDamageInfo(params.get("damageInfo") || null)
    setSellerType(params.get("sellerType") || null)
    setAvailability(params.get("availability") || null)
    setCustomsCleared(params.get("customsCleared") === "true" ? true : params.get("customsCleared") === "false" ? false : null)
    setOwnersCountFrom(params.get("ownersCountFrom") || "")
    setOwnersCountTo(params.get("ownersCountTo") || "")
    const requestedPage = Number.parseInt(params.get("page") || "1", 10)
    setPage(Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1)
    setUrlRead(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyTick])

  /* Главные фильтры живут в адресе страницы.

     Замер показал: выбранная цена сужала выдачу с шести объявлений до трёх,
     но после обновления страницы фильтр слетал, а ссылку на такую выдачу
     отправить было нельзя — адрес оставался прежним.

     В адрес идут только те условия, по которым реально ищут и делятся:
     марка, модель, цена, год, город, сортировка и страница. Складывать туда
     все два десятка полей значило бы получить нечитаемую строку. */
  useEffect(() => {
    if (typeof window === "undefined") return
    /* Параметры, которыми владеет сама страница, а не панель фильтров:
       вид объявлений, тип транспорта, раздел запчастей. Раньше адрес
       собирался с нуля, и они стирались — /search?q=Nissan&type=part
       превращался в /search, а вместе с ними уходил и сам запрос. */
    if (!urlRead) return
    const current = new URLSearchParams(window.location.search)
    const next = new URLSearchParams()
    for (const key of ["type", "vehicleType", "partType"]) {
      const value = current.get(key)
      if (value) next.set(key, value)
    }
    if (query) next.set("q", query)
    if (make) next.set("make", make)
    if (model) next.set("model", model)
    if (priceFrom) next.set("priceFrom", priceFrom)
    if (priceTo) next.set("priceTo", priceTo)
    if (yearFrom) next.set("yearFrom", yearFrom)
    if (yearTo) next.set("yearTo", yearTo)
    if (city) next.set("city", city)
    if (city && radius) next.set("radius", radius)
    if (sort && sort !== "newest") next.set("sort", sort)
    if (mileageFrom) next.set("mileageFrom", mileageFrom)
    if (mileageTo) next.set("mileageTo", mileageTo)
    if (keywords) next.set("keywords", keywords)
    if (transmission) next.set("transmission", transmission)
    if (fuelType.length) next.set("fuelType", fuelType.join(","))
    if (driveType) next.set("driveType", driveType)
    if (bodyType.length) next.set("bodyType", bodyType.join(","))
    if (subtype.length) next.set("subtype", subtype.join(","))
    if (engineVolumeFrom) next.set("engineVolumeFrom", engineVolumeFrom)
    if (engineVolumeTo) next.set("engineVolumeTo", engineVolumeTo)
    if (powerFrom) next.set("powerFrom", powerFrom)
    if (powerTo) next.set("powerTo", powerTo)
    if (color) next.set("color", color)
    if (condition.length) next.set("condition", condition.join(","))
    if (steeringWheel) next.set("steeringWheel", steeringWheel)
    if (documentsStatus) next.set("documentsStatus", documentsStatus)
    if (damageInfo) next.set("damageInfo", damageInfo)
    if (sellerType) next.set("sellerType", sellerType)
    if (availability) next.set("availability", availability)
    if (customsCleared !== null) next.set("customsCleared", String(customsCleared))
    if (ownersCountFrom) next.set("ownersCountFrom", ownersCountFrom)
    if (ownersCountTo) next.set("ownersCountTo", ownersCountTo)
    if (page > 1) next.set("page", String(page))

    const nextQuery = next.toString()
    const currentQuery = window.location.search.replace(/^\?/, "")
    if (nextQuery === currentQuery) return

    const target = nextQuery ? `?${nextQuery}` : window.location.pathname
    // Смена страницы кладётся в историю: её листают осознанно и ждут, что
    // «Назад» вернёт к предыдущей. Правка фильтра — нет, иначе уйти со
    // страницы можно будет только десятком нажатий «Назад».
    const currentPage = Number.parseInt(new URLSearchParams(currentQuery).get("page") || "1", 10)
    if (page !== currentPage) window.history.pushState(null, "", target)
    else window.history.replaceState(null, "", target)
  }, [urlRead, query, make, model, priceFrom, priceTo, yearFrom, yearTo, city, radius, sort, page, mileageTo, transmission, fuelType, driveType, bodyType, subtype, engineVolumeFrom, engineVolumeTo, powerFrom, powerTo, color, condition, steeringWheel, documentsStatus, damageInfo, sellerType, availability, customsCleared, ownersCountFrom, ownersCountTo, mileageFrom, keywords])

  const listingsKey = hasInvalidPriceRange ? null : "/api/listings?" + buildQuery()

  /* Стартовое наполнение отдаёт сервер, но только для витрины без
     фильтров: как только посетитель что-то выбрал, ключ меняется и
     подставлять сюда прежние карточки нельзя — на миг показался бы
     список, не отвечающий фильтру. */
  const { data, error, isLoading, isValidating, mutate } = useSWR<ListingsResponse>(
    listingsKey,
    fetcher,
    (p.initialVehicleType
      ? listingsKey === CATALOG_FIRST_PAGE_KEY.replace("type=vehicle", "type=vehicle&vehicleType=" + p.initialVehicleType)
      : p.initialType === "part"
        ? listingsKey === CATALOG_FIRST_PAGE_KEY.replace("type=vehicle", "type=part")
        : listingsKey === CATALOG_FIRST_PAGE_KEY) && p.initialListings
      ? { fallbackData: p.initialListings }
      : undefined,
  )

  const resetFilters = () => {
    setMake(null); setModel(null); setPriceFrom(""); setPriceTo("")
    setYearFrom(null); setYearTo(null); setCity(null); setRadius(null); setMileageTo("")
    setTransmission(null); setFuelType([]); setDriveType(null); setBodyType([]); setSubtype([])
    setEngineVolumeFrom(""); setEngineVolumeTo(""); setPowerFrom(""); setPowerTo("")
    setColor(null); setCondition([])
    setSteeringWheel(null); setDocumentsStatus(null); setDamageInfo(null)
    setSellerType(null); setAvailability(null); setCustomsCleared(null)
    setOwnersCountFrom(""); setOwnersCountTo(""); setMileageFrom("")
    setKeywords("")
    setQuery(""); setPage(1)
  }

  const clearPriceRange = () => {
    setPriceFrom("")
    setPriceTo("")
    setPage(1)
  }

  const clearSelectedMake = () => {
    setMake(null)
    setModel(null)
  }

  const activeFilterCount = countActiveCatalogFilters([
    query, make, model, priceFrom, priceTo, yearFrom, yearTo, city, radius, mileageTo,
    transmission, fuelType, driveType, bodyType, subtype, engineVolumeFrom,
    engineVolumeTo, powerFrom, powerTo, color, condition, steeringWheel,
    documentsStatus, damageInfo, sellerType, availability, customsCleared,
    ownersCountFrom, ownersCountTo, mileageFrom, keywords,
  ])
/* Пришёл по ссылке с настроенным поиском — панель строится сразу.

     Иначе человек увидел бы выдачу, суженную условиями, которых на
     странице не видно, и не понял бы, почему машин так мало. */
  useEffect(() => {
    if (advancedEverOpened || activeFilterCount === 0) return
    setAdvancedEverOpened(true)
  }, [advancedEverOpened, activeFilterCount])

  const filterKey = useMemo(() => [
    p.initialType, p.initialPartType, p.initialVehicleType, query, make, model, sort, priceFrom, priceTo,
    yearFrom, yearTo, city, mileageTo, transmission, fuelType.join(","), driveType,
    bodyType.join(","), subtype.join(","), engineVolumeFrom, engineVolumeTo, powerFrom, powerTo, color,
    condition.join(","), steeringWheel, documentsStatus, damageInfo, sellerType,
    availability, customsCleared, ownersCountFrom, ownersCountTo, mileageFrom, keywords,
  ].join("|"), [p.initialType, p.initialPartType, p.initialVehicleType, query, make, model, sort, priceFrom, priceTo, yearFrom, yearTo, city, mileageTo, transmission, fuelType, driveType, bodyType, subtype, engineVolumeFrom, engineVolumeTo, powerFrom, powerTo, color, condition, steeringWheel, documentsStatus, damageInfo, sellerType, availability, customsCleared, ownersCountFrom, ownersCountTo, mileageFrom, keywords])

  useEffect(() => {
    setPage(1)
  }, [filterKey])

  /* Первый экран показывается всем — как в макете площадки.

     Прежде вошедшему его не показывали, и рассуждение было верным для
     тогдашнего героя: полноэкранная витрина с обещаниями «от первого
     поиска до сделки» обращена к тому, кто решает, оставаться ли на
     площадке.

     Сегодняшний герой — не реклама. В нём поиск и пять действий:
     купить, продать, аукционы, запчасти, заправки. Это рабочие
     инструменты, и вошедшему они нужны не меньше. Без них он видел
     голое поле поиска на пустом фоне — сайт выглядел незаконченным
     именно для тех, кто ходит на него постоянно. */
  const { status: sessionStatus } = useSession()

  /* Класс home-page-stack — опора для правила ширины в globals.css: на
     главной ограничитель снят с колонки контента ради героя во всю
     ширину, и ширину держат вместо него прямые дети этой стопки. */
  const daylightScene = p.categorySlug && ["cars", "trucks", "moto", "special", "water", "air"].includes(p.categorySlug)
    ? p.categorySlug : null

  return (
    <Box p={{base:"sm",md:"md"}}><Stack gap="var(--section-gap)" className={`home-page-stack${hasCategoryArtwork ? " catalog-artwork-page" : ""}`}>
      {p.showHero !== false && !p.categorySlug && (
        <Paper className="home-auctions home-auctions--market" radius="xl" p={{base:"lg",md:"xl"}}>
          <NextImage src="/images/ui/scenic-v1/buy-1600.webp" alt="" fill priority unoptimized sizes="(max-width: 768px) 100vw, 1200px" className="home-auctions__image" />
          <Box className="home-auctions__scrim" />
          <Box className="home-auctions__content">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="lg">
              <Box maw={650}>
                {/* Надпись-плашка над заголовком убрана: она повторяла то, что
                    заголовок и так говорит, и отодвигала его вниз. */}
                {/* Заголовок отвечает «что я здесь получу», а не описывает
                    жанр сайта: «Найдите свой маршрут…» не говорил ничего.
                    Цифра живая — та же статистика, что питает плашку шагов. */}
                {/* Кегль, вес, гарнитура и интерлиньяж заданы в globals.css по
                    атрибуту data-lw-hero, а не здесь.

                    Раньше тут стояли fw={800}, fz={{base:28,md:42}} и
                    ff="var(--font-display)". Встроенный стиль сильнее любого
                    правила из файла стилей, поэтому попытка сменить шрифт
                    заголовков в CSS не доходила до страницы: замер живой
                    вёрстки показывал Montserrat 800 при том, что правило
                    просило антикву. В разметке остаётся только цвет — он
                    зависит от подложки, а не от типографики. */}
                <Text component="h1" data-lw-hero c="white">
                  Машины с мировых аукционов и от владельцев
                </Text>
                <Text size="sm" c="rgba(255,255,255,0.84)" mt={12} maw={560}>
                  {auctionStats.auctions
                    ? `${auctionStats.auctions.toLocaleString("ru-RU")} живых лотов из Японии, Кореи и Китая — плюс объявления в России. `
                    : "Аукционы Японии, Кореи, Китая, США и Европы — плюс объявления в России. "}
                  Проверка истории, растаможка и доставка под контролем площадки.
                </Text>
                {/* Кнопки стояли к тексту почти вплотную и читались его
                    продолжением. Отступ над группой теперь заметно больше, чем
                    внутри неё, поэтому действие отделено от описания. */}
                {/* Поиск на первом экране, а не в панели фильтров ниже.

                    Замер на телефоне: поле поиска лежало на 732 пикселях
                    при экране 844 — почти за сгибом. Человек приходит
                    искать машину и должен видеть, куда вводить, сразу.

                    Поле общее с каталогом: набранное здесь сразу сужает
                    выдачу ниже, а кнопка ведёт к результатам.

                    Под полем показано, сколько нашлось: выдача обновляется
                    внизу страницы, вне поля зрения, и без этой строки
                    человек не знал бы, дал ли его запрос результат. */}
                <Group gap="xs" mt={24} wrap="nowrap" className="home-hero__search">
                  <TextInput
                    className="home-hero__search-input"
                    /* Короткая подсказка.

                       На телефоне полю остаётся около 210 пикселей: 46
                       съедает значок лупы, ещё четверть ширины — кнопка
                       «Найти». Прежнее «Марка, модель или ключевое слово»
                       обрывалось на «клю…» — оборванная подсказка не
                       объясняет, что искать, а выглядит поломкой.

                       Короткая форма понятна и на широком экране: слово
                       «ключевое» ничего не добавляло, искать по нему всё
                       равно можно. */
                    placeholder="Марка или модель"
                    aria-label="Поиск по объявлениям"
                    /* type="search" вместо обычного текста: на телефоне
                       клавиатура получает кнопку «Найти» вместо «Ввод», а
                       в поле появляется крестик очистки.

                       autocomplete="off": браузер иначе предлагает сюда
                       сохранённые имя и адрес — в поиск по маркам машин
                       они не годятся. Историю запросов самого поля это не
                       отключает.

                       spellCheck={false}: «Хендай» и «Тойота» подчёркивались
                       красным как ошибки. */
                    type="search"
                    autoComplete="off"
                    spellCheck={false}
                    leftSection={<IconSearch size={16} />}
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return
                      document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }}
                    size="md"
                  />
                  <Button
                    component={Link}
                    href="#catalog"
                    size="md"
                    className="home-auctions__cta"
                    aria-label="Показать объявления"
                  >
                    Найти
                  </Button>
                </Group>

                {query.trim().length > 1 && (
                  <Text size="xs" c="rgba(255,255,255,0.9)" mt={8}>
                    {isLoading
                      ? "Ищем…"
                      : (data?.pagination?.total ?? 0) > 0
                      ? `Нашлось ${data?.pagination?.total} ${plural(data?.pagination?.total ?? 0, "объявление", "объявления", "объявлений")}. Смотрите ниже`
                      : "Ничего не нашлось. Попробуйте другое название или проверьте раскладку"}
                  </Text>
                )}

                <QuickTour />
              </Box>
              {/* Правая колонка героя пуста намеренно.

                  Здесь стоял «Маршрут сделки», потом цены на топливо.
                  Владелец попросил убрать и то, и другое: на первом
                  экране должна быть машина и поиск, а не врезка сбоку.
                  Фотография занимает освободившееся место целиком. */}
            </Group>
          </Box>
        </Paper>
      )}

      {/* Пять действий — рядом виджетов под героем, а не плитками внутри него.

          Владелец: плитки на фотографии спорили с заголовком и поиском, а
          полупрозрачные прямоугольники поверх машины читались «детским
          садом». Под героем они стоят на своей подложке, как ряд
          инструментов у площадки-образца, и герой стал на треть ниже. */}
      {p.showHero !== false && !p.categorySlug && (
        <nav className="home-quick" aria-label="Быстрые действия">
          {HERO_ACTIONS.map((action) => (
            <Link key={action.href} href={action.href} data-scene={action.scene} className="home-quick__item lw-quick-widget lw-scenic-tile">
              <NextImage src={`/images/ui/scenic-v1/${action.scene}-960.webp`} alt="" aria-hidden="true" fill sizes="(max-width: 620px) 100vw, 50vw" unoptimized className="lw-scenic-tile__image" />
              <span className="home-quick__text">
                <span className="home-quick__label">{action.label}</span>
                <span className="home-quick__note">{action.note}</span>
              </span>
              <IconArrowUpRight className="home-quick__arrow" size={16} stroke={1.8} aria-hidden="true" />
            </Link>
          ))}
        </nav>
      )}

      {/* Витрина направлений — только на главной: внутри категории человек
          уже выбрал, куда идёт, и повторное меню там мешало бы. */}
      {/* Здесь стояло отдельное поле поиска для вошедших.

          Оно появилось, когда первый экран им не показывали: без него
          человек, уже вошедший на площадку, открывал главную и видел
          пустоту. Но выглядело это именно так — голое поле на пустом
          фоне, будто страница не догрузилась.

          Первый экран теперь показывается всем, и поиск стоит внутри
          него вместе с пятью действиями. Второе поле было бы дублем. */}

      {/* Витрина «Свежие объявления» убрана — она дублировала каталог.

          Я добавил её, чтобы на первом экране после героя стояли машины,
          а не пустые категории. Но не заметил, что ниже на той же
          странице уже идёт полный каталог с той же сортировкой по
          свежести: замер показал четыре карточки витрины и те же самые
          четыре среди двадцати каталожных. Человек видел одни и те же
          машины дважды, а на телефоне это добавляло к странице лишние
          полторы тысячи пикселей.

          Задача, ради которой витрина появилась, решена: пустые
          категории ушли ниже, и сразу после героя теперь каталог со
          своим заголовком и счётчиком объявлений. */}

      {/* Витрина цен на топливо убрана с главной по решению владельца.

          Она отвечала на полезный вопрос «где сегодня дешевле», но
          главная — про машины: блок стоял между объявлениями и
          аукционами и уводил внимание в сторону. Сам раздел никуда не
          делся: он в меню и в ряду действий первого экрана, а сводка
          цен каждое утро уходит в городские чаты. */}

      {/* Направления, объяснение и аукционы стоят ниже каталога.

          Замер главной на телефоне: герой, потом направления, потом
          «Что здесь можно сделать», потом аукционы — и только на 2173
          пикселе первая машина. Почти три экрана прокрутки мимо
          объяснений для того, кто пришёл смотреть объявления.

          Теперь сразу после героя идёт каталог, а эти три блока — под
          ним: они отвечают на вопрос «что тут ещё есть», который
          возникает уже после просмотра товара. */}

      {p.cityLinks}
      <Group id="catalog" justify="space-between" align="center" className={`catalog-heading${hasCategoryArtwork ? " catalog-heading--illustrated" : ""}${daylightScene ? " catalog-heading--daylight" : ""}`}>
        <Group gap="md" wrap="nowrap" className="catalog-heading__identity">
          {daylightScene ? <picture className="catalog-heading__picture">
            <source media="(max-width: 46em)" srcSet={`/images/ui/transport-panorama-v1/${daylightScene}-840.webp`} />
            <source sizes="(min-width: 90em) calc(100vw - 36rem), (min-width: 62em) calc(100vw - 18rem), 100vw"
              srcSet={`/images/ui/transport-panorama-v1/${daylightScene}-1320.webp 1320w, /images/ui/transport-panorama-v1/${daylightScene}-2080.webp 2080w`} />
            <NextImage src={`/images/ui/transport-panorama-v1/${daylightScene}-2080.webp`}
              width={2080} height={693} alt="" aria-hidden="true" unoptimized loading="eager" fetchPriority="high" />
          </picture> : hasCategoryArtwork && <NextImage
            src={`/images/ui/category-v1/${p.categorySlug}-320.webp`}
            width={144} height={96} alt="" aria-hidden="true" unoptimized
            className="catalog-heading__artwork" draggable={false}
          />}
          <Stack gap={2} className="catalog-heading__copy">
          {p.showHeading !== false && <Text component={p.categorySlug ? "h1" : "h2"} fw={800} fz="var(--text-2xl)" c="var(--market-ink)">{p.pageTitle || "Все объявления"}</Text>}
          {/* Цвет переменной, а не ступенью палитры: `gray.5` — это
              жёсткий #5b6b84, он не меняется с темой, и в ночной подпись
              давала контраст 3.55 при норме 4.5. */}
          {data && <Text size="xs" c="var(--market-muted)" aria-live="polite">{data.pagination?.total || 0} {plural(data.pagination?.total || 0, "объявление", "объявления", "объявлений")}</Text>}
          </Stack>
        </Group>
        {/* Сортировка прячется, когда сортировать нечего.

            Замер поиска по бессмыслице: ноль объявлений, а рядом стоят
            «Дешевле», «Дороже» и подсвеченная синим «Новые» — будто
            список отсортирован. Человек видит работающие кнопки над
            пустотой и не понимает, сломался ли поиск.

            Условие на data: пока данные не пришли, строка остаётся —
            иначе она мигала бы при каждой загрузке. */}
        <Group gap="xs" wrap="wrap" className="catalog-heading__controls" display={data && (data.pagination?.total ?? 0) === 0 ? "none" : undefined}>
          {/* Частые сортировки — кнопками, а не пунктами списка.

              «Дешевле» и «Дороже» — то, чем пользуются чаще всего на любой
              доске объявлений, и раньше до них было два действия: раскрыть
              список, найти строку. Кнопка рядом делает это одним нажатием,
              а заодно показывает, что список вообще можно сортировать —
              свёрнутый список об этом молчит.

              Остальные четыре варианта остаются в списке справа: выносить
              все шесть значило бы забить строку кнопками и потерять
              разницу между частым и редким. */}
          {/* Три частые сортировки — одним сегментированным переключателем,
              редкие — в соседнем списке «Ещё».

              Раньше рядом стояли три кнопки-пилюли и список со всеми шестью
              вариантами: «Новые» и «Сначала новые» показывали одно и то же
              дважды, а крупные пилюли владелец назвал детским садом.
              Переключатель — один предмет с подвижной подложкой: видно и что
              выбрано, и из чего. */}
          <SegmentedControl
            className="catalog-sort-quick"
            aria-label="Сортировка объявлений"
            size="xs"
            radius="md"
            value={QUICK_SORTS.some((o) => o.value === sort) ? sort : ""}
            onChange={(v) => v && setSort(v)}
            data={QUICK_SORTS}
          />
          <Select
            className="catalog-sort-control"
            aria-label="Другие варианты сортировки"
            placeholder="Ещё"
            data={MORE_SORTS}
            value={MORE_SORTS.some((o) => o.value === sort) ? sort : null}
            onChange={(v) => setSort(v || "newest")}
            size="xs"
            radius="md"
            w={150}
            comboboxProps={{ width: 180, position: "bottom-end" }}
          />
          <Group className="catalog-view-switch" gap={2} role="group" aria-label="Вид объявлений">
            <Tooltip label="Плитка" withArrow>
              <ActionIcon variant={view === "grid" ? "light" : "subtle"} color="indigo" size="md" radius="xl" onClick={() => setView("grid")} aria-label="Показать объявления плиткой" aria-pressed={view === "grid"}>
                <IconLayoutGrid size={17} stroke={1.8} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Список" withArrow>
              <ActionIcon variant={view === "list" ? "light" : "subtle"} color="indigo" size="md" radius="xl" onClick={() => setView("list")} aria-label="Показать объявления списком" aria-pressed={view === "list"}>
                <IconList size={17} stroke={1.8} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      </Group>

      {/* Фильтры полосой над выдачей.

          Двухколоночная раскладка убрана: карточки в двух колонках
          выходили слишком крупными, машин на экране помещалось вдвое
          меньше, и страница тянулась вниз. */}
      {/* Готовые подборки — частые запросы одним нажатием.

          Человек, который пришёл «посмотреть что-нибудь до миллиона на
          автомате», раньше открывал панель фильтров и заполнял три поля.
          Подборка ставит те же значения в те же поля: видно, что выбрано,
          и снять можно и здесь, и в самом фильтре. Только для транспорта —
          у запчастей другие поля. */}
      {!isPartSearch && (
        <div className="catalog-presets" role="group" aria-label="Быстрые подборки">
          <span className="catalog-presets__label">Подборки</span>
          {[
            { key: "p300", label: "До 300 тыс. ₽", on: priceTo === "300000", toggle: () => setPriceTo(priceTo === "300000" ? "" : "300000") },
            { key: "p1m", label: "До 1 млн ₽", on: priceTo === "1000000", toggle: () => setPriceTo(priceTo === "1000000" ? "" : "1000000") },
            { key: "auto", label: "Автомат", on: transmission === "AUTOMATIC", toggle: () => setTransmission(transmission === "AUTOMATIC" ? null : "AUTOMATIC") },
            { key: "km", label: "Пробег до 100 тыс. км", on: mileageTo === "100000", toggle: () => setMileageTo(mileageTo === "100000" ? "" : "100000") },
            { key: "y2015", label: "Не старше 2015", on: yearFrom === "2015", toggle: () => setYearFrom(yearFrom === "2015" ? null : "2015") },
          ].map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="catalog-presets__item"
              aria-pressed={preset.on}
              onClick={() => { preset.toggle(); setPage(1) }}
            >
              {preset.on && <IconX size={12} stroke={2.4} aria-hidden="true" />}
              {preset.label}
            </button>
          ))}
        </div>
      )}

      <Paper className="catalog-filter-panel" data-expanded={showAdvanced || undefined} radius="md" p="md" withBorder>
        <Stack gap="sm">
          {activeFilterCount > 0 && (
            <Group className="catalog-filter-panel__intro" justify="flex-end" gap="sm">
              <Badge color="indigo" variant="light" radius="xl">Выбрано условий: {activeFilterCount}</Badge>
            </Group>
          )}
          <Box className="catalog-filter-grid" id="catalog-basic-filters">
            {/* type="search", autoComplete="off" и spellCheck={false} — по
                тем же причинам, что у поля в герое: клавиатура телефона
                получает кнопку «Найти», браузер не лезет с сохранённым
                адресом, а названия марок не подчёркиваются как ошибки. */}
            <TextInput className="catalog-filter-field catalog-filter-field--search" label="Что ищете" placeholder={isPartSearch ? "Название, OEM или ключевое слово" : "Марка, модель, ключевое слово"} leftSection={<IconSearch size={14}/>} value={query} onChange={(e) => setQuery(e.target.value)} size="sm" type="search" autoComplete="off" spellCheck={false} />
            <Select
              className="catalog-filter-field catalog-filter-field--make"
              label={isPartSearch ? "Марка автомобиля" : "Марка"}
              placeholder="Любая"
              data={brandOptions}
              searchable
              clearable
              value={make}
              onChange={(value) => { setMake(value); setModel(null) }}
              leftSection={make ? <BrandIcon brand={make} size={20} variant="rounded" /> : <IconCar size={15} />}
              rightSection={make ? (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  radius="xl"
                  aria-label="Очистить выбранную марку"
                  onMouseDown={(event) => { event.preventDefault(); event.stopPropagation() }}
                  onClick={(event) => { event.preventDefault(); event.stopPropagation(); clearSelectedMake() }}
                >
                  <IconX size={14} stroke={2.2} />
                </ActionIcon>
              ) : undefined}
              rightSectionWidth={make ? 38 : undefined}
              renderOption={({ option }) => {
                const brand = brandByName.get(option.value)
                return (
                  <Group gap="xs" wrap="nowrap">
                    <BrandIcon brand={option.value} size={24} variant="rounded" />
                    <Text size="sm" fw={600}>{option.label}</Text>
                    {brand && <Text size="xs" c="dimmed" ml="auto" aria-label={`Страна марки: ${brand.country}`}>{COUNTRY_FLAGS[brand.country]}</Text>}
                  </Group>
                )
              }}
              styles={{
                input: { paddingLeft: 34, paddingRight: make ? 38 : undefined },
                section: { pointerEvents: make ? "auto" : undefined },
              }}
              size="sm"
            />
            <Select
              className="catalog-filter-field catalog-filter-field--model"
              label="Модель"
              placeholder={make ? (isModelsLoading ? "Загружаем модели" : "Любая") : "Сначала марка"}
              data={modelOptions}
              searchable
              clearable
              disabled={!make || isModelsLoading}
              rightSection={isModelsLoading ? <Loader size={14} aria-label="Загрузка моделей" /> : undefined}
              error={modelsError ? "Не удалось загрузить модели" : undefined}
              value={model}
              onChange={setModel}
              size="sm"
            />
            <Box className="catalog-filter-field catalog-filter-field--price catalog-price-range">
              <Text size="var(--text-caps)" c="dimmed" fw={800} tt="uppercase">Цена, ₽</Text>
              <Group gap={4} wrap="nowrap">
                <TextInput aria-label="Цена от" placeholder="От" value={priceFrom} onChange={(e) => setPriceFrom(e.target.value)} size="sm" type="number" error={hasInvalidPriceRange} />
                <Text className="catalog-price-range__dash" aria-hidden="true">—</Text>
                <TextInput aria-label="Цена до" placeholder="До" value={priceTo} onChange={(e) => setPriceTo(e.target.value)} size="sm" type="number" error={hasInvalidPriceRange} />
              </Group>
            </Box>
            {/* Города берутся из полного справочника: в коротком списке
                популярных не было малых городов, и житель такого города не
                мог отфильтровать выдачу по своему месту вовсе. */}
            <Select className="catalog-filter-field catalog-filter-field--city" label="Город" placeholder="Все города" data={ALL_CITY_NAMES} searchable clearable value={city} onChange={(value) => { setCity(value); if (!value) setRadius(null) }} size="sm" />
            {/* Радиус показывается только при выбранном городе: без точки
                отсчёта он ничего не значит. За хорошей машиной люди ездят в
                соседний город, и на крупных площадках это привычный фильтр. */}
            {city && (
              <Select
                className="catalog-filter-field catalog-filter-field--radius"
                label="Искать вокруг"
                placeholder="Только в городе"
                data={SEARCH_RADII_KM.map((value) => ({ value: String(value), label: `+${value} км` }))}
                clearable
                value={radius}
                onChange={setRadius}
                size="sm"
              />
            )}
          </Box>

          {hasInvalidPriceRange && <Text size="xs" c="var(--market-danger-text)">Цена «от» не может быть выше цены «до».</Text>}

          <Group justify="space-between" align="center" className={isPartSearch ? "catalog-filter-actions--parts" : undefined}>
            <Button
              variant={showAdvanced ? "filled" : "default"}
              color="indigo"
              size="sm"
              radius="md"
              className="catalog-filter-toggle"
              onClick={() => { setShowAdvanced((value) => !value); setAdvancedEverOpened(true) }}
              aria-expanded={showAdvanced}
              aria-controls={isPartSearch ? "catalog-basic-filters" : "catalog-advanced-filters"}
              leftSection={<IconAdjustmentsHorizontal size={16} />}
              rightSection={
                <Group gap={6}>
                  {activeFilterCount > 0 && <Badge size="xs" circle color={showAdvanced ? "dark" : "indigo"} variant="filled" style={{ minWidth: 20, height: 20 }}>{activeFilterCount}</Badge>}
                  <IconChevronDown className="catalog-filter-chevron" data-open={showAdvanced || undefined} size={14} />
                </Group>
              }
              styles={{ root: { fontWeight: 600 } }}
            >
              {/* На телефоне за кнопкой прячутся и обычные поля тоже, поэтому
                  «расширенные» вводило бы в заблуждение. */}
              Фильтры
            </Button>
            {activeFilterCount > 0 && <Button variant="subtle" size="xs" color="gray" leftSection={<IconX size={14}/>} onClick={resetFilters}>Сбросить фильтры</Button>}
          </Group>

          {!isPartSearch && advancedEverOpened && <Collapse in={showAdvanced} id="catalog-advanced-filters">
            <Divider my="xs"/>
            <Stack gap="md" className="catalog-filter-advanced">
              <Box className="catalog-advanced-usage">
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Год и {usageMeta.label.toLowerCase()}</Text>
                <Group gap="xs" align="flex-end" wrap="wrap">
                  <Select aria-label="Год от" placeholder="Год от" data={yearData} searchable clearable value={yearFrom} onChange={setYearFrom} size="sm" w={118} />
                  <Select aria-label="Год до" placeholder="Год до" data={yearData} searchable clearable value={yearTo} onChange={setYearTo} size="sm" w={118} />
                  <TextInput aria-label={`${usageMeta.label}, от ${usageMeta.unit}`} placeholder={`${usageMeta.label}, от`} value={mileageFrom} onChange={(e) => setMileageFrom(e.target.value)} size="sm" w={130} type="number" />
                  <TextInput aria-label={`${usageMeta.label}, до ${usageMeta.unit}`} placeholder={`${usageMeta.label}, до`} value={mileageTo} onChange={(e) => setMileageTo(e.target.value)} size="sm" w={130} type="number" />
                </Group>
              </Box>
              {supportsTransmission(vt) && (
              <Group gap="lg" wrap="wrap" align="flex-start">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconManualGearbox size={14}/> Коробка передач</Text>
                  <Group gap={6}>{transmissionOptions.map((t) => (
                    <Chip key={t.value} checked={transmission === t.value} onChange={() => setTransmission(transmission === t.value ? null : t.value)} variant={transmission === t.value ? "filled" : "outline"} color="indigo">{t.label}</Chip>
                  ))}</Group>
                </Box>
                {vt === "CAR" && (
                  <Box>
                    <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Привод</Text>
                    <Group gap={6}>{DRIVE_TYPES.map((d) => (
                      <Chip key={d.value} checked={driveType === d.value} onChange={() => setDriveType(driveType === d.value ? null : d.value)} variant={driveType === d.value ? "filled" : "outline"} color="indigo" size="md" radius="xl">{d.label}</Chip>
                    ))}</Group>
                  </Box>
                )}
              </Group>
              )}

              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconGasStation size={14}/> Тип топлива</Text>
                <Group gap={6}>{fuelOptions.map((f) => (
                  <Chip key={f.value} checked={fuelType.includes(f.value)} onChange={(c) => { setFuelType(c ? [...fuelType, f.value] : fuelType.filter((v) => v !== f.value)); setPage(1) }} variant={fuelType.includes(f.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{f.label}</Chip>
                ))}</Group>
              </Box>

              {/* Подтип по категории */}
              {vt === "CAR" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconCar size={14}/> Тип кузова</Text>
                <Group gap={6}>{BODY_TYPES.map((b) => (
                  <Chip key={b.value} checked={bodyType.includes(b.value)} onChange={(c) => { setBodyType(c ? [...bodyType, b.value] : bodyType.filter((v) => v !== b.value)); setPage(1) }} variant={bodyType.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}
              {vt === "MOTORCYCLE" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconCar size={14}/> Тип мотоцикла</Text>
                <Group gap={6}>{MOTORCYCLE_TYPES.map((b) => (
                  <Chip key={b.value} checked={subtype.includes(b.value)} onChange={(c) => { setSubtype(c ? [...subtype, b.value] : subtype.filter((v) => v !== b.value)); setPage(1) }} variant={subtype.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}
              {vt === "TRUCK" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconTruck size={14}/> Тип кузова / надстройки</Text>
                <Group gap={6}>{TRUCK_BODY_TYPES.map((b) => (
                  <Chip key={b.value} checked={subtype.includes(b.value)} onChange={(c) => { setSubtype(c ? [...subtype, b.value] : subtype.filter((v) => v !== b.value)); setPage(1) }} variant={subtype.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}
              {vt === "SPECIAL" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconTractor size={14}/> Тип спецтехники</Text>
                <Group gap={6}>{SPECIAL_TYPES.map((b) => (
                  <Chip key={b.value} checked={subtype.includes(b.value)} onChange={(c) => { setSubtype(c ? [...subtype, b.value] : subtype.filter((v) => v !== b.value)); setPage(1) }} variant={subtype.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}
              {vt === "WATER" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconSpeedboat size={14}/> Тип судна</Text>
                <Group gap={6}>{WATER_TYPES.map((b) => (
                  <Chip key={b.value} checked={subtype.includes(b.value)} onChange={(c) => { setSubtype(c ? [...subtype, b.value] : subtype.filter((v) => v !== b.value)); setPage(1) }} variant={subtype.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}
              {vt === "AIR" && (
              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconPlane size={14}/> Тип воздушного судна</Text>
                <Group gap={6}>{AIR_TYPES.map((b) => (
                  <Chip key={b.value} checked={subtype.includes(b.value)} onChange={(c) => { setSubtype(c ? [...subtype, b.value] : subtype.filter((v) => v !== b.value)); setPage(1) }} variant={subtype.includes(b.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{b.label}</Chip>
                ))}</Group>
              </Box>
              )}

              <Group gap="lg" wrap="wrap" align="flex-start">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconEngine size={14}/> Объём двигателя, л</Text>
                  <Group gap="xs" align="flex-end">
                    <TextInput aria-label="Объём двигателя от, литров" placeholder="от" value={engineVolumeFrom} onChange={(e) => setEngineVolumeFrom(e.target.value)} size="sm" w={80} type="number" step="0.1"/>
                    <TextInput aria-label="Объём двигателя до, литров" placeholder="до" value={engineVolumeTo} onChange={(e) => setEngineVolumeTo(e.target.value)} size="sm" w={80} type="number" step="0.1"/>
                  </Group>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconBolt size={14}/> Мощность, л.с.</Text>
                  <Group gap="xs" align="flex-end">
                    <TextInput aria-label="Мощность от, лошадиных сил" placeholder="от" value={powerFrom} onChange={(e) => setPowerFrom(e.target.value)} size="sm" w={80} type="number"/>
                    <TextInput aria-label="Мощность до, лошадиных сил" placeholder="до" value={powerTo} onChange={(e) => setPowerTo(e.target.value)} size="sm" w={80} type="number"/>
                  </Group>
                </Box>
              </Group>

              <Group gap="lg" wrap="wrap" align="flex-start">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6} style={{display:"flex",alignItems:"center",gap:6}}><IconPalette size={14}/> Цвет</Text>
                  <Select aria-label="Цвет кузова" placeholder="Любой" data={CAR_COLORS.map((c) => ({value:c,label:c}))} clearable searchable value={color} onChange={setColor} size="sm" w={160}/>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Состояние</Text>
                  <Group gap={6}>{CONDITIONS.map((c) => (
                    <Chip key={c.value} checked={condition.includes(c.value)} onChange={(ch) => { setCondition(ch ? [...condition, c.value] : condition.filter((v) => v !== c.value)); setPage(1) }} variant={condition.includes(c.value) ? "filled" : "outline"} color="indigo" size="md" radius="xl">{c.label}</Chip>
                  ))}</Group>
                </Box>
              </Group>

              {(vt === "CAR" || vt === "TRUCK") && (
              <Group gap="lg" wrap="wrap" align="flex-start">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Руль</Text>
                  <Group gap={6}>{STEERING_WHEELS.map((sw) => (
                    <Chip key={sw.value} checked={steeringWheel === sw.value} onChange={() => setSteeringWheel(steeringWheel === sw.value ? null : sw.value)} variant={steeringWheel === sw.value ? "filled" : "outline"} color="indigo" size="md" radius="xl">{sw.label}</Chip>
                  ))}</Group>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Продавец</Text>
                  <Group gap={6}>{SELLER_TYPES.map((st) => (
                    <Chip key={st.value} checked={sellerType === st.value} onChange={() => setSellerType(sellerType === st.value ? null : st.value)} variant={sellerType === st.value ? "filled" : "outline"} color="indigo" size="md" radius="xl">{st.label}</Chip>
                  ))}</Group>
                </Box>
              </Group>
              )}

              <Group gap="lg" wrap="wrap" align="flex-start">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Документы</Text>
                  <Select placeholder="Неважно" data={DOCUMENT_STATUSES.map((d) => ({value:d.value,label:d.label}))} clearable value={documentsStatus} onChange={setDocumentsStatus} size="sm" w={170}/>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Повреждения</Text>
                  <Select placeholder="Неважно" data={DAMAGE_INFO.map((d) => ({value:d.value,label:d.label}))} clearable value={damageInfo} onChange={setDamageInfo} size="sm" w={170}/>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Наличие</Text>
                  <Select placeholder="Неважно" data={AVAILABILITY_TYPES.map((a) => ({value:a.value,label:a.label}))} clearable value={availability} onChange={setAvailability} size="sm" w={150}/>
                </Box>
              </Group>

              <Group gap="lg" wrap="wrap" align="flex-end">
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Владельцев, до</Text>
                  <Select placeholder="Неважно" data={OWNERS_COUNT_OPTIONS.map((o) => ({value:o.value,label:o.label}))} clearable value={ownersCountTo || null} onChange={(value) => setOwnersCountTo(value || "")} size="sm" w={150}/>
                </Box>
                <Box>
                  <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Растаможен</Text>
                  <SegmentedControl size="sm" value={customsCleared === null ? "any" : customsCleared ? "yes" : "no"} onChange={(v) => setCustomsCleared(v === "any" ? null : v === "yes")} data={[{label:"Неважно",value:"any"},{label:"Да",value:"yes"},{label:"Нет",value:"no"}]}/>
                </Box>
              </Group>

              <Box>
                <Text size="xs" fw={600} c="var(--market-ink-soft)" mb={6}>Ключевые слова</Text>
                <TextInput placeholder='Например: "один хозяин", RAID, ксенон…' value={keywords} onChange={(e) => setKeywords(e.target.value)} size="sm" w="100%" maw={400} leftSection={<IconSearch size={14}/>}/>
                <Text size="var(--text-caps)" c="var(--market-muted)" mt={4}>Для точного совпадения используйте кавычки</Text>
              </Box>

              <Group className="catalog-filter-advanced__actions" justify="space-between" gap="sm">
                <Text size="xs" c="dimmed">Фильтры применяются сразу. Выдача ниже уже обновлена.</Text>
                <Group gap="xs">
                  {activeFilterCount > 0 && <Button variant="subtle" size="sm" color="gray" leftSection={<IconX size={14}/>} onClick={resetFilters}>Сбросить фильтры</Button>}
                  <Button color="indigo" size="sm" leftSection={<IconSearch size={15}/>} onClick={() => setShowAdvanced(false)}>
                    К результатам · {data?.pagination?.total ?? 0}
                  </Button>
                </Group>
              </Group>
            </Stack>
          </Collapse>}
        </Stack>
      </Paper>

      {/* Подписка на поиск — после того, как фильтры настроены.

          Механизм уведомлений был написан, но кнопка стояла в ряду с
          сортировкой и терялась: человек не знал, что можно не возвращаться
          в каталог вручную. Здесь она попадается на глаза ровно в тот
          момент, когда человек уже выбрал, что ищет, и смотрит результаты.

          Полоса не показывается без фильтров и без результатов: подписка на
          «все объявления» или на пустую выдачу ничего не даёт. */}
      {activeFilterCount > 0 && (data?.listings?.length ?? 0) > 0 && (
        <Paper className="catalog-subscribe" radius="md" p="sm" withBorder>
          <Group justify="space-between" wrap="wrap" gap="sm">
            <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
              <ThemeIcon variant="light" color="indigo" size={36} radius="md">
                <IconBell size={18} stroke={1.8} />
              </ThemeIcon>
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={600} c="var(--market-ink)">
                  Следить за этим поиском
                </Text>
                <Text size="xs" c="dimmed">
                  Сообщим в Telegram, когда появятся подходящие объявления. Возвращаться и проверять не придётся.
                </Text>
              </Box>
            </Group>
            <SaveSearchButton scope="LISTINGS" suggestedTitle={p.pageTitle} />
          </Group>
        </Paper>
      )}

      {/* Обновляющаяся выдача приглушается, а не исчезает.

          При смене фильтра результат оставался прежним, пока не придёт
          новый: человек менял условие и видел те же машины, не понимая,
          применилось ли. Скелет здесь не годится — он стирает то, к чему
          человек приглядывался.

          Приглушение говорит «идёт работа», сохраняя контекст. */}
      <Box className="catalog-results" data-updating={!isLoading && isValidating ? "true" : undefined}>
      {hasInvalidPriceRange ? (
        <EmptyState
          title="Исправьте диапазон цены"
          description="Цена «от» должна быть меньше или равна цене «до». Очистите диапазон или укажите корректные значения."
          actionLabel="Очистить цены"
          onAction={clearPriceRange}
        />
      ) : isLoading && !data ? (
        /* Условие «и нет данных», а не просто isLoading.

           SWR держит isLoading истинным на первом проходе даже когда
           fallbackData уже заполнил data: замер на продакшене показал
           ключ и стартовые данные на месте, а в разметке всё равно
           заглушку. Поисковый робот получал «Загружаем объявления»
           вместо семи карточек. */
        <ResultsGridSkeleton count={8} />
      ) : error && !data ? (
        <AsyncErrorState
          title="Не удалось загрузить объявления"
          description="Каталог временно не отвечает. Повторите запрос через несколько секунд."
          onRetry={() => mutate()}
        />
      ) : !data?.listings?.length ? (
        <EmptyState
          title={activeFilterCount > 0 ? "Ничего не найдено" : "В этом разделе пока нет объявлений"}
          description={activeFilterCount > 0
            ? "Попробуйте изменить условия поиска или сбросить часть фильтров."
            : "Раздел наполняется продавцами. Разместите объявление, и оно появится в каталоге после проверки модератором."}
          /* Пустой раздел зовёт разместить объявление — и даёт кнопку.
             Текст говорил «Разместите объявление», а действия рядом не было:
             человек читал призыв и оставался на пустой странице. При
             включённых фильтрах смысл другой — там нужен сброс. */
          actionLabel={activeFilterCount > 0 ? "Сбросить фильтры" : "Разместить объявление"}
          onAction={activeFilterCount > 0 ? resetFilters : undefined}
          actionHref={activeFilterCount > 0 ? undefined : CREATE_VEHICLE_HREF}
        />
      ) : view === "grid" ? (
        /* Пять карточек в ряд на широком экране.

           Было четыре. Колонки фильтров рядом нет, ширина контейнера
           1320 пикселей: при четырёх колонках карточка выходила 310
           пикселей — крупнее, чем нужно, чтобы понять «что за машина и
           почём», и ряд занимал лишнюю высоту. При пяти карточка около
           246 пикселей, снимок в пропорции 16:10 — 154 пикселя высотой:
           машина на нём по-прежнему узнаётся, а в первый экран попадает
           на четверть больше объявлений.

           Ниже xl сетка не уплотняется: на 1200 пять колонок дали бы по
           220 пикселей, и в карточку перестало бы помещаться название
           модели в одну строку. */
        <SimpleGrid cols={{base:1,sm:2,lg:3,xl:4}} spacing="sm" className="catalog-appear catalog-appear--wide">{data.listings.map((listing) => <ListingCard key={listing.id} listing={listing}/>)}</SimpleGrid>
      ) : (
        <Stack gap="xs" className="catalog-appear">{data.listings.map((listing) => <ListingRow key={listing.id} listing={listing}/>)}</Stack>
      )}
      </Box>

      {data && data.pagination?.pages > 1 && (
        <Stack align="center" gap={6}>
          {/* Смена страницы возвращает к началу списка.

              Пагинация стоит под лентой из двадцати карточек. Дочитав до
              низа и нажав «2», человек оставался на той же высоте — то есть
              в конце новой страницы: ему показывали её последние карточки,
              а первых он не видел. Сетка выглядит одинаково, поэтому со
              стороны казалось, что нажатие просто не сработало.

              На телефоне это особенно грубо: вернуться наверх — пять-шесть
              махов пальцем. */}
          <Pagination
            value={page}
            onChange={(next) => {
              setPage(next)
              document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" })
            }}
            total={data.pagination.pages}
            boundaries={1}
            siblings={1}
            size="sm"
            color="indigo"
          />
          <Text size="xs" c="dimmed">Страница {page} из {data.pagination.pages} · по {data.pagination.limit} объявлений</Text>
        </Stack>
      )}
      {p.showHero !== false && !p.categorySlug && <CategoryShowcase />}

      {/* Объяснение сервиса — только гостю.

          Главная показывала объявления и направления, но не говорила, чем
          площадка отличается от соседних: про карту АЗС, уведомления и
          проверку истории человек узнавал случайно, если вообще узнавал.
          Вошедшему блок не нужен — он занимал бы экран рассказом о том,
          чем человек уже пользуется. */}
      {p.showHero !== false && !p.categorySlug && sessionStatus === "unauthenticated" && <HowItWorks />}

      {/* Витрина аукционных лотов.

          Замер: девять тысяч лотов против двадцати объявлений в
          каталоге. Самое богатое, что есть у площадки, пряталось за
          одной ссылкой в герое — человек читал «машины с мировых
          аукционов» и видел ниже два десятка объявлений. */}
      {p.showHero !== false && !p.categorySlug && <AuctionShowcase />}

      {/* Рекламные места — после аукционов, отдельным рядом билбордов.

          Раньше единственная синяя плита стояла между каталогом и
          направлениями и по цвету сливалась с героем: владелец принял её
          за часть витрины. Теперь это подписанные «Реклама» места с рамкой,
          и они замыкают витрину, а не разрывают её. */}
      {p.showHero !== false && !p.categorySlug && <PromoSlot />}

    </Stack></Box>
  )
}
