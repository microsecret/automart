import { createHash } from "node:crypto"

export function issueDay(date = new Date()) {
  return new Date(date.getTime() + 3 * 3600000).toISOString().slice(0, 10)
}
export function validTopic(t) {
  return /^ceny-[a-z0-9-]{5,105}$/.test(t.slug) && /^[\p{L}\d .(),:+/-]{3,70}$/u.test(t.car)
    && /^[А-Яа-яЁё]+$/u.test(t.origin) && !/(?:https?|www\.|\.ru\b|[0-9]{8})/i.test(t.car)
}

export function validate(r) {
  const safe = (x, n) => Number.isSafeInteger(x) && x >= n
  const stats = (s, n) => safe(s.size,n) && safe(s.low,1) && safe(s.price,s.low) && safe(s.high,s.price)
    && safe(s.mileageCount,0) && s.mileageCount <= s.size
    && (s.mileageCount < 5 ? s.mileage === null : safe(s.mileage,1))
  if (!validTopic(r) || !stats(r.all,25) || r.years.length < 2 ||
    !r.years.every((y,i) => stats(y,5) && safe(y.year,1900) && y.year <= new Date().getUTCFullYear()
      && (!i || r.years[i-1].year > y.year)) ||
    r.years.reduce((sum,y)=>sum+y.size,0) > r.all.size) throw Error("Inconsistent market sample")
}

export function fingerprint(r) {
  const fields = ({year,size,price,low,high,mileage,mileageCount}) => [year,size,price,low,high,mileage,mileageCount]
  return createHash("sha256").update(JSON.stringify([r.slug,fields(r.all),r.years.map(fields)])).digest("hex")
}

export function rank(t, trends = [], hints = [], frequency = 0) {
  const name = t.car.toLowerCase()
  const trend = trends.some(s => s.toLowerCase().includes(name))
  const intent = hints.filter(s => typeof s === "string" && s.toLowerCase().includes(name) && /цен[аы]|купить|стоимость|сколько стоит|пробег/i.test(s)).length
  const score = 15*Number(trend) + Math.log1p(t.organic ?? 0)*2 + Math.log1p(t.visits)*2 + Math.log1p(t.newsViews)
    + Math.log1p(t.count)/2 + Math.min(4,intent)*2 + Math.log1p(frequency)
  return { score, trend, intent, frequency }
}

const fmt = n => n.toLocaleString("ru-RU")
const rub = n => fmt(n) + " ₽"
const km = y => y.mileage ? "Медиана пробега — " + fmt(y.mileage) + " км (отметок — " + y.mileageCount + ")." : "Для сравнения пробега мало отметок."
const line = y => `• ${y.year} год. Лотов — ${y.size}. Медиана цены — ${rub(y.price)}. ${km(y)}`

// Text is generated under a finite Russian grammar. Re-check every line even
// when the inference engine claims to have enforced that grammar.
export function plan(r, kind) {
  validate(r)
  const a = r.all
  const name = r.car + " из " + r.origin
  const [first, second] = [...r.years].sort((x,y)=>y.size-x.size).slice(0,2).sort((x,y)=>y.year-x.year)
  const diff = Math.abs(first.price - second.price)
  const lower = first.price < second.price ? first : second
  const delta = diff ? `У машин ${lower.year} года медиана ниже на ${rub(diff)}.` : "Медианы цен совпали."
  const overlap = Math.min(first.high,second.high) >= Math.max(first.low,second.low)
  const band = y => `${y.year} год — от ${rub(y.low)} до ${rub(y.high)}`
  const bothKm = first.mileage && second.mileage
  const spread = a.high - a.low
  const skipped = a.size - r.years.reduce((sum, y) => sum + y.size, 0)
  const coverage = skipped
    ? `В общую медиану вошли также лоты из малых групп (менее пяти машин одного года). Их количество — ${skipped}. Отдельно эти группы не показываем.`
    : "В разбивке представлены все годы выпуска из выборки."
  const intersection = [Math.max(first.low,second.low), Math.min(first.high,second.high)]
  const insight = overlap
    ? `Если сравнивать середины ценовых рядов за каждый год, у машин ${first.year} и ${second.year} годов есть общая ценовая зона — от ${rub(intersection[0])} до ${rub(intersection[1])}. В этих пределах стоит посмотреть оба года и сравнить состояние машин.`
    : `Для машин ${first.year} и ${second.year} годов центральные диапазоны цен не пересекаются. Между ближайшими границами — ${rub(intersection[0] - intersection[1])}. Отдельные лоты могут выходить за эти пределы.`
  const advice = [
    "Проверьте комплектацию по списку опций. Два автомобиля одного года могут отличаться приводом, двигателем и оснащением. Уточните эти три пункта до сравнения цен.",
    "Сверьте пробег в карточке с последней отметкой об обслуживании. Если даты и километраж расходятся, запросите подтверждающие документы у продавца.",
    "Попросите две сметы до одного города на одну дату. Отметьте, где комиссия уже входит в сумму, и отдельно выпишите платежи, которые пока только оценивают.",
  ]
  const titles = [
    `Сколько стоит ${name} с пробегом`,
    `${name} — цены по годам выпуска`,
  ]
  const leads = [
    `Медианная цена ${name} — ${rub(a.price)}. В каталоге LeWheel на момент обзора — ${a.size} предложений с ценой.`,
    `В выборке из ${a.size} лотов медиана цены на ${name} составляет ${rub(a.price)}. В сумму уже входит комиссия.`,
  ]
  const comparison = [
    `Больше всего лотов в выборке у машин ${second.year} и ${first.year} годов выпуска. ${delta}`,
    `Для сравнения возьмём машины ${first.year} и ${second.year} годов выпуска. ${delta}`,
  ]
  const explain = [
    "Год выпуска сам по себе не объясняет разницу. Автомобили могут отличаться комплектацией, состоянием и пробегом.",
    "Для осмотра выберите два лота с близким пробегом и одинаковым двигателем. Так легче заметить, за какие опции продавец просит доплату.",
  ]
  if (bothKm) explain.push(`Медианы пробега различаются на ${fmt(Math.abs(first.mileage-second.mileage))} км. Цена и пробег рассчитаны отдельно, поэтому обе медианы могут относиться к разным машинам.`)
  const practice = kind === "practice"
  const choices = [
    practice ? [`Как сравнить ${r.car} разных лет выпуска перед заказом`, `Как выбрать ${r.car} в пределах бюджета по ценам лотов`] : titles,
    practice ? [
      `Рассмотрим ${name} ${second.year} и ${first.year} годов выпуска. Сначала сравним цены, затем пробег и расходы на доставку.`,
      `Разберём выбор ${r.car} на примере двух годов выпуска. Задача — понять, в каких пределах искать похожие машины и что уточнить перед заказом.`,
    ] : leads,
    practice ? [delta + " Сначала сравните этот разрыв с разбросом цен внутри каждого года.",
      "Начните с разницы медиан. " + delta] : comparison, explain, advice,
  ]
  const grammar = "root ::= " + choices.map(row => "(" + row.map(s=>JSON.stringify(s)).join(" | ") + ")").join(' "\\n" ')
  const prompt = [
    "<|im_start|>system", "Ты редактор российского авторынка LeWheel. Пиши по-русски. Пользуйся только предложенными вариантами. Выбери по одной строке из каждой группы. Выводи только выбранный текст, пять строк. Не добавляй новые данные, оценки надёжности, гарантии или рекламу. /no_think<|im_end|>",
    "<|im_start|>user", practice ? "Читатель хочет выбрать машину под бюджет. Объясни порядок сравнения." : "Покупатель спрашивает о цене машины и пробеге. Дай ответ сразу.",
    "Учитывай разницу в цене и пробеге. Избегай повторов. Приведи конкретный полезный совет.",
    ...choices.map((row,i) => (i+1) + ". " + row.join(" ИЛИ ")), "<|im_end|>", "<|im_start|>assistant", "<think>", "", "</think>", "", "",
  ].join("\n")
  function render(text, day) {
    const lines = text.trim().split(/\r?\n/)
    if (lines.length !== choices.length || !lines.every((l,i)=>choices[i].includes(l))) throw Error("Rejected unsupported model text")
    const [title, lead, intro, note, tip] = lines
    const date = day.split("-").reverse().join(".")
    const paragraphs = [
      lead,
      `Срез каталога LeWheel на ${date}. Все цены в рублях с комиссией, без доставки, пошлины и утильсбора. Это предложения, фактическая сумма сделки может отличаться.`,
      practice ? "**Шаг 1. Задайте границы поиска**" : "**Сколько просят за машины разных лет**",
      intro,
      practice ? `Центральные 50% цен в каждой группе. ${band(first)}. ${band(second)}. ${overlap ? "Диапазоны пересекаются. Для первого сравнения выберите лоты из общей части." : "Диапазоны не пересекаются. Проверьте, укладывается ли в бюджет более дорогая группа после доставки."}`
        : `Для всей выборки границы центральных 50% цен — от ${rub(a.low)} до ${rub(a.high)}. Ширина этого диапазона — ${rub(spread)}.`,
      practice ? "**Шаг 2. Проверьте пробег и параметры**" : "**Сравнение по годам выпуска**",
      (practice ? [first,second] : r.years).map(line).join("\n"),
      ...(!practice ? [coverage, insight] : []),
      note,
      practice ? "**Шаг 3. Сопоставьте итоговые расходы**" : "**Что уточнить у продавца**",
      practice ? `Для первого расчёта возьмите ${rub(first.price)} за машину ${first.year} года и ${rub(second.price)} за машину ${second.year} года. В карточке каждого варианта укажите один город назначения. Сравните итоговые суммы и уточните сроки доставки отдельно.` : tip,
      ...(practice ? [tip] : []),
      "Медиана делит упорядоченный ряд пополам. Пробег учитываем, только если он больше нуля и в группе есть хотя бы пять таких отметок. Данные обновляются в каталоге, а здесь сохранён срез на дату публикации.",
    ]
    return { title, content: paragraphs.join("\n\n"), excerpt: lead }
  }
  return { choices, prompt, grammar, render }
}

// Shorten only the search seed, never the vehicle identity in an article.
export function modelQuery(car) {
  const clean = car.trim().replace(/\s+/g, " ")
  const short = clean.split(/\s+(?:gasoline|diesel|hybrid|electric|бензин|дизель|awd|fwd|rwd|\d[.,]\d+(?:t|l)?)(?=\s|$)/i)[0]
  return short.includes(" ") ? short : clean
}
