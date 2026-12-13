import Link from "next/link"
import { IconArrowUpRight, IconBulb, IconInfoCircle } from "@tabler/icons-react"
import type { marketLayout } from "@/lib/news-market-layout"
import s from "./market-story.module.css"

type Story = NonNullable<ReturnType<typeof marketLayout>>
const fmt = (value: number) => value.toLocaleString("ru-RU").replace(/\s/g, "\u202f")
const rub = (value: number) => fmt(value) + " ₽"

export default function MarketStory({ story, guide }: { story: Story; guide: string }) {
  const missing = story.rows.some(row => row.mileage === null)
  return (
    <article className={s.story}>
      <header className={s.summary} data-practice={story.practice}>
        {story.practice ? <>
          <span>Практика · {story.date}</span>
          <p>{story.lead}</p>
        </> : <>
          <span>Медианная цена · {story.date}</span>
          <strong>{rub(story.price)}</strong>
          <div>Предложений в выборке — {fmt(story.sample)}</div>
          <div className={s.scale}>
            <span>Центральные 50% цен</span>
            <div className={s.track} aria-hidden>
              <i style={{ left: (story.width ? (story.price-story.low)/story.width*100 : 50) + "%" }} />
            </div>
            <div className={s.ends}><b>{rub(story.low)}</b><b>{rub(story.high)}</b></div>
          </div>
        </>}
      </header>
      <div className={s.terms}>
        <IconInfoCircle size={18} aria-hidden />
        <span>{story.terms}</span>
      </div>
      {story.practice && <section>
        <h2><small>01</small>{story.headings[0]}</h2>
        <p>{story.intro}</p><p>{story.range}</p>
      </section>}
      <section>
        <h2>{story.practice && <small>02</small>}{story.headings[1]}</h2>
        <div className={s.tableWrap}>
          <table>
            <caption>Медианы цен и пробегов по годам выпуска</caption>
            <thead><tr><th scope="col">Год</th><th scope="col">Лоты</th><th scope="col">Цена</th><th scope="col">Пробег</th></tr></thead>
            <tbody>{story.rows.map(r => <tr key={r.year}>
              <th scope="row">{r.year}</th>
              <td>{fmt(r.count)}</td>
              <td className={s.price}>{rub(r.price)}</td>
              <td>{r.mileage ? fmt(r.mileage) + " км" : "—"}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {!story.practice && <p className={s.caption}>{story.coverage}</p>}
        {missing && <p className={s.caption}>Прочерк означает, что для расчёта пробега недостаточно данных.</p>}
        <Link href={guide} className={s.link}>Посмотреть актуальные лоты <IconArrowUpRight size={17} aria-hidden /></Link>
      </section>
      {!story.practice && <section>
        <h2>Что показывает сравнение</h2>
        <p>{story.intro}</p>
        <p>{story.insight}</p>
      </section>}
      <p>{story.note}</p>
      <section className={s.tip}>
        <h2>{story.practice ? <small>03</small> : <IconBulb size={23} aria-hidden />}{story.headings[2]}</h2>
        {story.advice.map(text => <p key={text}>{text}</p>)}
      </section>
      <details className={s.method}>
        <summary>Источники и методика расчёта</summary>
        <p>Источник — открытые лоты LeWheel на {story.date}. Модель помогла составить текст по данным каталога.</p>
        <p>{story.method}</p>
        {!story.practice && <p>Разница между границами центральных 50% цен — {rub(story.width)}.</p>}
        <p>Число отметок пробега по годам<br />{story.rows.map(row => row.year + " — " + (row.marks ?? "мало данных")).join(" · ")}</p>
      </details>
      <div className={s.actions}>
        <Link href="/guides/stoimost-privoza">Как рассчитать привоз</Link>
        <Link href="/auth/signup">Зарегистрироваться</Link>
      </div>
    </article>
  )
}
