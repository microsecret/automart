"use client"

import { useEffect, useRef, useState } from "react"
import { resolveStartRoute } from "@/lib/telegram-start-route"
import { useRouter, useSearchParams } from "next/navigation"
import { signIn } from "next-auth/react"
import Link from "next/link"
import { Box, Loader, Stack, Text } from "@mantine/core"
import { IconAlertTriangle, IconBrandTelegram, IconChevronRight } from "@tabler/icons-react"
import { tapFeedback, waitForTelegramWebApp } from "@/lib/telegram-webapp"
import TelegramShell from "./TelegramShell"
import TelegramFeed from "./TelegramFeed"
import TelegramAuctions from "./TelegramAuctions"
import TelegramNews from "./TelegramNews"
import TelegramMessages from "./TelegramMessages"
import TelegramHome from "./TelegramHome"
import TelegramOnboarding from "./TelegramOnboarding"

/**
 * Приложение LeWheel внутри Telegram.
 *
 * Раньше человек, открывший приложение, видел экран приветствия и четыре
 * группы ссылок — «Найти автомобиль», «Продать», «Мой кабинет»,
 * «Сервисы». Ни одной машины. Продавец не понимал, что здесь продают, а
 * покупатель закрывал, не пролистав.
 *
 * Теперь это лента машин с первого экрана и навигация внизу, как в
 * мобильном приложении. Вход по подписи Telegram остаётся прежним и
 * проходит незаметно: он не должен стоять между человеком и товаром.
 */

/* Состояния входа.

   «browser» — человек открыл ссылку в обычном браузере, вне Telegram.
   «signup» — он внутри Telegram, но боту незнаком: приглашение, а не
   ошибка. «error» — вход сорвался по-настоящему. Раньше два последних
   были одним, и новому человеку показывали тревожный значок с текстом
   «Регистрация не завершена» за действие, которого он не совершал. */
type Status = "loading" | "ready" | "browser" | "signup" | "error"

export default function TelegramMiniApp({ cityLinks }: { cityLinks?: React.ReactNode }) {
  /* Раздел читается из адреса, а не хранится в состоянии.

     Тогда кнопка «назад» в Telegram возвращает к предыдущей вкладке, а
     не закрывает приложение — как в любом мобильном приложении. */
  const rawTab = useSearchParams().get("tab")
  const router = useRouter()
  const tab = rawTab === "auctions" || rawTab === "news" || rawTab === "chats" ? rawTab : "vehicles"
  /* Смена вкладки начинается сверху.

     Вкладки переключаются сменой параметра в адресе, а не переходом на
     другую страницу: React не размонтирует оболочку, и позиция
     прокрутки сохраняется. Человек долистывал ленту до двадцатой
     машины, нажимал «Новости» — и оказывался в середине списка
     новостей, не понимая, куда попал.

     Первая отрисовка пропускается: на ней прокрутка и так наверху, а
     лишний вызов сбил бы возврат по кнопке «назад», когда браузер
     восстанавливает прежнее положение. */
  const previousTabRef = useRef(tab)
  useEffect(() => {
    if (previousTabRef.current === tab) return
    previousTabRef.current = tab
    window.scrollTo({ top: 0, behavior: "auto" })
  }, [tab])

  const [status, setStatus] = useState<Status>("loading")
  const [message, setMessage] = useState("")
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME

  useEffect(() => {
    let disposed = false

    async function authorize() {
      const webApp = await waitForTelegramWebApp()
      if (disposed) return

      if (!webApp) {
        setStatus("browser")
        setMessage("Это приложение открывается кнопкой внутри Telegram.")
        return
      }

      if (!webApp.initData) {
        /* Платформа есть, а данных нет: человек внутри Telegram, но
           открыл приложение по прямой ссылке или в старом клиенте.
           Раньше ему советовали «откройте внутри Telegram» — там, где
           он уже находится, — и предлагали уйти на сайт. */
        setStatus("signup")
        setMessage("Откройте приложение кнопкой в боте — так Telegram передаст ваш профиль.")
        return
      }

      try {
        const result = await signIn("telegram", { initData: webApp.initData, redirect: false })
        if (disposed) return

        /* Пришёл по кнопке с целью — ведём сразу, не задерживая на ленте.

           Для публичных разделов вход не ждём вовсе. Карта заправок и
           проверка истории открываются без профиля, но редирект стоял
           после `signIn`, и если вход не удался (новый человек, сбой
           проверки подписи), он оставался на заглушке вместо карты.
           Отсюда и статистика: за два дня тысяча заходов в приложение и
           ни одного открытия карты. */
        // Explicit Home/Back navigation wins over a start_param retained by
        // Telegram in initData for the lifetime of this WebView.
        const returningHome = new URLSearchParams(window.location.search).get("tgHome") === "1"
        const startRoute = returningHome ? null : resolveStartRoute(webApp.initData, window.location.search)
        const publicRoute = startRoute !== null && (
          startRoute.startsWith("/services/fuel-map") || startRoute.startsWith("/services/history-check")
        )
        if (startRoute && (result?.ok || publicRoute || !result)) {
          // Consume the entry instead of keeping a redirecting landing in
          // history. The return bar must not step into an external predecessor.
          const destination = new URL(startRoute, window.location.origin)
          destination.searchParams.set("tgEntry", "1")
          router.replace(`${destination.pathname}${destination.search}`)
          return
        }

        if (!result?.ok) {
          /* Вход не прошёл по двум разным причинам, и человеку они
             видятся по-разному: одному сервис незнаком вовсе, другой
             начал регистрацию и бросил. Обоим показывали одинаковый
             текст «Регистрация не завершена» с тревожным значком —
             первый читал это как обвинение в том, чего не делал.

             Различить их здесь нельзя: сервер отвечает одинаково. Но
             приглашение подходит обоим — тот, кто начал, поймёт, куда
             вернуться, а новый не испугается. */
          setStatus("signup")
          setMessage("Чтобы отмечать и писать продавцам, нужен профиль — бот заведёт его за три шага.")
          return
        }

        /* Пришёл по кнопке с целью — ведём сразу, не задерживая на ленте. */
        setStatus("ready")
      } catch {
        if (disposed) return
        setStatus("error")
        setMessage("Сервис входа временно недоступен. Откройте приложение ещё раз.")
      }
    }

    void authorize()
    return () => {
      disposed = true
    }
  }, [router])

  /* Лента показывается, не дожидаясь входа.

     Вход нужен, чтобы сохранять избранное и подавать объявления, но
     смотреть машины можно и без него. Экран ожидания перед лентой — то
     самое, от чего мы уходим: человек пришёл за товаром, а видит
     служебное сообщение. */
  const HEADINGS = {
    vehicles: { title: "Свежие объявления", subtitle: "С проверкой и доставкой", href: "/telegram" },
    auctions: { title: "Мировые аукционы", subtitle: "Корея, Япония и Китай с расчётом под ключ", href: "/telegram?tab=auctions" },
    news: { title: "Новости авторынка", subtitle: "Что происходит с ценами и рынком", href: "/telegram?tab=news" },
    chats: { title: "Сообщения", subtitle: "Переписка с продавцами", href: "/telegram?tab=chats" },
  } as const
  const heading = HEADINGS[tab]

  if (status === "browser" || status === "signup" || status === "error") {
    return (
      <TelegramShell title={heading.title} subtitle={heading.subtitle} activeTab={heading.href} signedIn={false}>
        <TelegramOnboarding />
        {tab === "vehicles" && <TelegramHome signedIn={false} botUsername={botUsername} />}
        {tab === "vehicles" && cityLinks}
        {/* Плашка входа — одна строка с переходом, а не абзац и кнопка во
            всю ширину: прежние два блока занимали полэкрана, и машины
            начинались ниже середины. Тревожный вид — только настоящей
            ошибке. */}
        <Link
          href={status !== "browser" && botUsername ? `https://t.me/${botUsername}` : "/"}
          onClick={() => tapFeedback()}
          className="tg-signin"
          data-tone={status === "error" ? "error" : undefined}
        >
          <span className="tg-signin__icon">{status === "error" ? <IconAlertTriangle size={18} /> : <IconBrandTelegram size={18} />}</span>
          <span className="tg-signin__text">
            <strong>{status === "browser" ? "Перейти на сайт" : status === "signup" ? "Войти через бота" : "Открыть бот"}</strong>
            <span>{message}</span>
          </span>
          <IconChevronRight size={18} className="tg-signin__chevron" />
        </Link>
        {tab === "auctions" ? <TelegramAuctions />
          : tab === "news" ? <TelegramNews />
          : tab === "chats" ? <TelegramMessages />
          : <TelegramFeed />}
      </TelegramShell>
    )
  }

  return (
    <TelegramShell
      title={heading.title}
      subtitle={heading.subtitle}
      activeTab={heading.href}
      /* Кнопка «Разместить объявление» появляется только после входа:
         иначе она вела в форму пароля, которой у пришедшего из бота
         нет. */
      signedIn={status === "ready"}
    >
      <TelegramOnboarding />
      {tab === "vehicles" && <TelegramHome signedIn={status === "ready"} botUsername={botUsername} />}
      {tab === "vehicles" && cityLinks}
      {/* Лента показывается сразу, вход подтягивается сбоку.

          Здесь стоял экран ожидания со спиннером: человек открывал
          мини-приложение и вместо машин видел «Открываем ваш аккаунт…»
          до тех пор, пока не отработает вход. Это ровно то, от чего
          сказано уходить в комментарии выше, — а код делал наоборот.

          Вход нужен, чтобы сохранять избранное и писать продавцам;
          смотреть машины можно и без него. Поэтому лента рисуется
          сразу, а состояние входа занимает одну тонкую строку и
          исчезает, как только вход прошёл.

          Переписка — исключение: без входа показывать нечего, и там
          ожидание честнее пустого экрана. */}
      {status === "loading" && (
        <Box className="tg-notice" data-tone="muted">
          <Loader size="xs" color="var(--tg-accent)" />
          <Text size="xs">Открываем ваш аккаунт…</Text>
        </Box>
      )}

      {tab === "auctions" ? (
        <TelegramAuctions />
      ) : tab === "news" ? (
        <TelegramNews />
      ) : tab === "chats" ? (
        status === "loading" ? (
          <Stack align="center" py={40} gap="xs">
            <Loader size="sm" color="var(--tg-accent)" />
            <Text size="xs" c="var(--tg-hint)">Открываем переписку…</Text>
          </Stack>
        ) : (
          <TelegramMessages />
        )
      ) : (
        <TelegramFeed />
      )}
    </TelegramShell>
  )
}
