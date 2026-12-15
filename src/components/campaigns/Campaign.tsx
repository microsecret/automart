"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { IconArrowRight, IconPlayerPause, IconPlayerPlay, IconVolume, IconVolumeOff } from "@tabler/icons-react"
import { PUBLICATION_ACCESS_PATH, PUBLICATION_PLANS, PACKAGE_DAYS } from "@/lib/publication-plans"
import { CHAT_PROMOTION_OPTIONS } from "@/lib/promotion-tariffs"
import { campaignEvent } from "@/lib/campaign-event"
import s from "./campaign.module.css"

type Placement = "home" | "dashboard" | "services"
type Offer = "promotion" | "package"

export default function Campaign({ offer, placement }: { offer: Offer; placement: Placement }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [sound, setSound] = useState(false)
  const [failed, setFailed] = useState(false)
  const pack = offer === "package"
  const root = "/campaigns/" + offer
  const rate = CHAT_PROMOTION_OPTIONS[0]
  const title = pack ? "Пакеты публикаций" : "Продвижение объявления"
  const price = pack ? PUBLICATION_PLANS.chat1.rub : rate.amountRub
  const days = pack ? PACKAGE_DAYS : rate.durationDays
  const href = placement === "home" ? "/services/advertising?offer=" + offer :
    pack ? PUBLICATION_ACCESS_PATH : "/services/advertising?offer=promotion"

  useEffect(() => {
    const video = ref.current
    if (!video) return
    const motion = matchMedia("(prefers-reduced-motion: reduce)")
    let started = false
    let visible = false
    let counted = false
    let timer: ReturnType<typeof setTimeout>
    const sync = () => {
      clearTimeout(timer)
      if (!visible || document.hidden) {
        video.pause()
        return
      }
      if (!counted) timer = setTimeout(() => {
        counted = true
        campaignEvent(offer, placement, "view")
      }, 1000)
      if (!started && !motion.matches && !video.dataset.manual) {
        started = true
        video.play().catch(() => {})
      }
    }
    const compact = matchMedia("(max-width: 640px)")
    const resize = () => {
      const resume = !video.paused
      video.style.opacity = "0"
      video.load()
      if (resume) video.play().catch(() => {})
    }
    const quiet = (event: Event) => {
      if (event.target !== video && !video.muted) {
        video.muted = true
        setSound(false)
      }
    }
    document.addEventListener("lewheel:campaign-sound",quiet)
    compact.addEventListener("change", resize)
    const reduce = () => { if (motion.matches) video.pause() }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .5
      sync()
    }, { threshold: [.5] })
    observer.observe(video)
    motion.addEventListener("change", reduce)
    document.addEventListener("visibilitychange", sync)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener("lewheel:campaign-sound",quiet)
      compact.removeEventListener("change", resize)
      motion.removeEventListener("change", reduce)
      document.removeEventListener("visibilitychange", sync)
      video.pause()
    }
  }, [offer, placement])

  function toggle(audio: boolean) {
    const video = ref.current
    if (!video) return
    video.dataset.manual = "1"
    if (audio) {
      video.muted = !video.muted
      setSound(!video.muted)
      if (video.muted) return
      video.dispatchEvent(new Event("lewheel:campaign-sound",{ bubbles:true }))
    } else if (!video.paused) { video.pause(); return }
    video.play().catch(() => {})
  }

  return <section aria-label={title} className={s.frame} id={offer}>
    <div className={s.media}>
      <picture>
        <source media="(max-width: 640px)" srcSet={root + "-phone.webp"} />
        <img loading="lazy" src={root + ".webp"} alt="" />
      </picture>
      <video ref={ref} muted playsInline preload="none" aria-label={title + " · 16 секунд"}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { setFailed(true); if (ref.current) ref.current.style.opacity = "0" }} onLoadedData={e => { setFailed(false); e.currentTarget.style.opacity = "1" }}>
        <source media="(max-width: 640px)" src={root + "-phone.mp4"} type="video/mp4" />
        <source src={root + ".mp4"} type="video/mp4" />
      </video>
      {!failed && <div className={s.controls}>
        <button type="button" aria-label={playing ? "Пауза" : "Воспроизвести"} onClick={() => toggle(false)}>
          {playing ? <IconPlayerPause /> : <IconPlayerPlay />}
        </button>
        <button type="button" aria-label={sound ? "Выключить звук" : "Включить звук"} onClick={() => toggle(true)}>
          {sound ? <IconVolume /> : <IconVolumeOff />}
        </button>
      </div>}
    </div>
    {placement !== "services" && <div className={s.row}>
      <div><strong>{title} · от {price} ₽ за {days} дней</strong>
        <p>{pack ? "Казань и Уфа. По 1, 3 или 5 объявлений в сутки, без автопродления." :
          "Для активного объявления. Повторная публикация каждые 24, 12 или 8 часов."}</p></div>
      <Link className={s.cta} href={href} prefetch={false} onClick={() => campaignEvent(offer, placement, "click")}>
        {placement === "home" ? "Сравнить услуги" : pack ? "Выбрать пакет" : "Выбрать объявление"} <IconArrowRight size={19} />
      </Link>
    </div>}
  </section>
}

export function AdvertiserContact() {
  return <Link href="/help/support" className={s.cta} onClick={e => {
    campaignEvent("advertiser", "services", "click")
    const event = new CustomEvent("lewheel:open-support", { cancelable:true, detail:"advertising" })
    if (!window.dispatchEvent(event)) e.preventDefault()
  }}>Обсудить размещение <IconArrowRight size={19}/></Link>
}
