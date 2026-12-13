// Read the publication snapshot, never the changing catalogue. Unknown formats
// stay in the ordinary article renderer so no paragraph disappears.
function number(text: string) {
  return Number(text.replace(/\s/g, ""))
}

function parseRow(line: string) {
  const match = line.match(/^• (\d{4}) год\. Лотов — (\d+)\. Медиана цены — ([\d\s]+) ₽\. (?:Медиана пробега — ([\d\s]+) км \(отметок — (\d+)\)\.|Для сравнения пробега мало отметок\.)$/)
  if (!match) return null
  const [, year, count, price, mileage, marks] = match
  if (+count < 5 || !number(price) || (marks && +marks > +count)) return null
  return { year, count: +count, price: number(price), mileage: mileage ? number(mileage) : null, marks: marks ? +marks : null }
}

export function marketLayout(content: string) {
  const blocks = content.trim().split(/\r?\n\s*\r?\n/)
  const practice = blocks[2]?.startsWith("**Шаг 1.")
  if (blocks.length !== (practice ? 12 : 13)) return null
  const [lead, terms, first, intro, range, second, list] = blocks
  const date = terms.match(/^Срез каталога LeWheel на (\d{2}\.\d{2}\.\d{4})\./)?.[1]
  const third = blocks[practice ? 8 : 10]
  if (!date || !terms.includes('Все цены в рублях') || ![first,second,third].every(h => /^\*\*[^*]+\*\*$/.test(h)) ||
      !blocks.at(-1)?.startsWith("Медиана делит")) return null
  const rows = list.split(/\r?\n/).map(parseRow).filter(r => r !== null)
  if (rows.length < 2 || rows.length !== list.split(/\r?\n/).length ||
      new Set(rows.map(r => r.year)).size !== rows.length) return null
  const heading = (s: string) => s.slice(2,-2).replace(/^Шаг \d+\. /, "")
  const common = {
    rows, date, terms: terms.slice(terms.indexOf(date) + date.length + 1).trim(), intro, note: blocks[practice ? 7 : 9], method: blocks[blocks.length-1],
    advice: blocks.slice(practice ? 9 : 11,-1), headings: [first,second,third].map(heading),
  }
  if (practice) return { ...common, practice: true as const, lead, range }
  const sample = lead.match(/(?:момент обзора — |выборке из )(\d+) (?:предложений|лотов)/)?.[1]
  const median = lead.match(/([\d\s]+) ₽/)?.[1]
  const band = range.match(/от ([\d\s]+) ₽ до ([\d\s]+) ₽\. Ширина этого диапазона — ([\d\s]+) ₽\.$/)
  if (!sample || !median || !band || +sample < rows.reduce((sum,r) => sum+r.count,0)) return null
  const [low, high, width] = band.slice(1).map(number)
  const price = number(median)
  if (low <= 0 || price < low || price > high || high-low !== width) return null
  return { ...common, practice: false as const, sample: +sample, price, low, high, width,
    coverage: blocks[7], insight: blocks[8] }
}
