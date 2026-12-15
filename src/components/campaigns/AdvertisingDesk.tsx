"use client"

import Link from "next/link"
import { useState } from "react"
import { useSession } from "next-auth/react"
import { useSearchParams } from "next/navigation"
import useSWR from "swr"
import { IconArrowRight } from "@tabler/icons-react"
import { CHAT_PROMOTION_OPTIONS } from "@/lib/promotion-tariffs"
import { CREATE_VEHICLE_HREF } from "@/lib/navigation-registry"
import { fetchJson } from "@/lib/api-client"
import { campaignEvent } from "@/lib/campaign-event"
import type { PublicationCity } from "@/lib/publication-plans"
import PublicationTariffs from "@/app/services/publication-access/publication-tariffs"
import Campaign from "./Campaign"
import s from "./campaign.module.css"

type Listing = {id:string; title:string; price:number}

function Promotion() {
  const {data:session,status} = useSession()
  const user = session?.user?.id
  const {data,error,mutate} = useSWR<Listing[]>(
    user ? ["/api/dashboard/stats?scope=promotion",user] : null,
    () => fetchJson<Listing[]>("/api/dashboard/stats?scope=promotion")
  )
  const params = useSearchParams()
  const [rate,setRate] = useState(() => CHAT_PROMOTION_OPTIONS.find(t=>t.id===params.get("tariff")) ?? CHAT_PROMOTION_OPTIONS[0])
  const [selected,setSelected] = useState("")
  const listing = data?.find(item=>item.id===selected) ?? (!selected && data?.length===1 ? data[0] : undefined)
  const count = rate.durationDays * rate.postsPerDay
  const back = "/services/advertising?tariff=" + rate.id + (params.get("from")==="telegram" ? "&from=telegram" : "")
  const href = status === "unauthenticated" ? "/auth/signin?callbackUrl=" + encodeURIComponent(back)
    : listing ? "/listings/" + encodeURIComponent(listing.id) + "/promote?tariff=" + rate.id : null

  return <div className={s.picker}>
    <h2>Повторные публикации на {rate.durationDays} дней</h2>
    <p>Выберите частоту публикаций для одного активного объявления.</p>
    <div className={s.rates} role="group" aria-label="Частота публикаций">
      {CHAT_PROMOTION_OPTIONS.map(item=>
        <button type="button" key={item.id} aria-pressed={item.id===rate.id} onClick={()=>{
          setRate(item)
          const url = new URL(window.location.href)
          url.searchParams.set("tariff",item.id)
          window.history.replaceState(null,"",url)
        }}>
          <span>{item.postsPerDay} в сутки</span>
          <strong>{item.amountRub} ₽</strong>
          <small>Каждые {24/item.postsPerDay} {item.postsPerDay===1 ? "часа" : "часов"}</small>
        </button>)}
    </div>
    <p aria-live="polite">За {rate.durationDays} дней — до {count} {count % 10 === 1 && count % 100 !== 11 ? "публикации" : "публикаций"} за {rate.amountRub} ₽.</p>
    <div className={s.purchase}>
      {status==="loading" || (user && !data && !error) ? <span role="status">Загружаем объявления…</span>
        : error && user ? <button className={s.cta} type="button" onClick={()=>void mutate()}>Загрузить объявления ещё раз</button>
        : !user ? <span>Войдите, чтобы выбрать своё объявление.</span>
        : !data?.length ? <><span>Для продвижения нужно активное объявление.</span>
            <Link className={s.cta} href={CREATE_VEHICLE_HREF}>Подать объявление</Link></>
        : <label>Активное объявление
          <select value={listing?.id ?? ""} onChange={e=>setSelected(e.target.value)}>
            <option disabled value="">Выберите из списка</option>
            {data.map(item=><option key={item.id} value={item.id}>{item.title} · {item.price.toLocaleString("ru-RU")} ₽ · № {item.id.slice(-6)}</option>)}
          </select>
        </label>}
      {href && !error && <Link className={s.cta} prefetch={false} href={href}
        onClick={()=>campaignEvent("promotion","services","click")}>
        {listing ? "Продолжить · " + rate.amountRub + " ₽" : "Войти и выбрать"} <IconArrowRight size={18}/>
      </Link>}
    </div>
  </div>
}

export default function AdvertisingDesk({cities}:{cities:Record<PublicationCity,boolean>}) {
  const params = useSearchParams()
  const pack = params.get("offer")==="package"
  const [busy,setBusy] = useState(false)
  function choose(next:boolean) {
    if (next===pack || busy) return
    const url = new URL(window.location.href)
    url.hash=""
    url.searchParams.set("offer",next?"package":"promotion")
    window.history.replaceState(null,"",url)
  }
  return <div className={s.desk}>
    <div className={s.switcher} role="group" aria-label="Услуга">
      <button type="button" disabled={busy} aria-pressed={!pack} onClick={()=>choose(false)}>Продвижение<span>7 дней</span></button>
      <button type="button" disabled={busy} aria-pressed={pack} onClick={()=>choose(true)}>Пакеты<span>30 дней</span></button>
    </div>
    <div className={s.panel}>
      {pack ? <PublicationTariffs embedded cities={cities} onCampaignBusy={setBusy} /> : <Promotion />}
    </div>
    <Campaign key={String(pack)} offer={pack?"package":"promotion"} placement="services"/>
  </div>
}
