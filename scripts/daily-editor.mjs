#!/usr/bin/env node
import { PrismaClient } from "@prisma/client"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { setTimeout as delay } from "node:timers/promises"
import { issueDay, validTopic, fingerprint, rank, plan } from "./editorial-core.mjs"

import { desk, candidates, chief, scoreTip } from "./driver-desk.mjs"

const prisma = new PrismaClient()
const publish = process.argv.includes("--publish")
const day = issueDay()
const weekly = [2,5].includes(new Date(day).getUTCDay())
const modelDir = "/opt/lewheel-editor"

async function editorial(slug) {
  if (!process.env.NEWS_IMPORT_TOKEN) throw Error("Missing local editorial token")
  const url = new URL("http://127.0.0.1:4001/api/news/editorial")
  if (slug) url.searchParams.set("slug", slug)
  const result = await fetch(url, {
    signal: AbortSignal.timeout(20000), redirect: "error",
    headers: { Authorization: "Bearer " + process.env.NEWS_IMPORT_TOKEN },
  })
  if (result.status === 404 && slug) return null
  if (!result.ok) throw Error("Editorial API status " + result.status)
  return result.json()
}

async function external(url, options = {}) {
  const result = await fetch(url, { ...options, signal: AbortSignal.timeout(6000), redirect: "error" })
  if (!result.ok) throw Error("Source status " + result.status)
  const text = await result.text()
  if (text.length > 500000) throw Error("Unexpected response")
  return text
}

async function signals(query, phrase) {
  let hints = [], frequency = null
  try {
    const data = JSON.parse(await external("https://suggestqueries.google.com/complete/search?client=firefox&hl=ru&gl=ru&q=" + encodeURIComponent(query)))
    if (Array.isArray(data[1])) hints = data[1].filter(s=>typeof s==="string").slice(0,10)
  } catch { console.warn("Autocomplete unavailable") }
  if (process.env.YANDEX_WORDSTAT_TOKEN) {
    try {
      const data = JSON.parse(await external("https://api.wordstat.yandex.net/v1/topRequests", {
        method: "POST", body: JSON.stringify({ phrase, regions: [225] }),
        headers: { Authorization: "Bearer " + process.env.YANDEX_WORDSTAT_TOKEN, "Content-Type": "application/json;charset=utf-8" },
      }))
      const count = data.topRequests.find(q => q.phrase.toLowerCase() === phrase.toLowerCase())?.count
      if (Number.isSafeInteger(count) && count >= 0) frequency = count
    } catch { console.warn("Wordstat unavailable") }
  }
  return { hints, frequency }
}

async function signalFor(t, trends) {
  const { hints, frequency } = await signals(t.car,t.car+" цена")
  return { ...t, demand: rank(t, trends, hints, frequency ?? 0) }
}

async function generate(p) {
  const { stdout } = await promisify(execFile)(modelDir + "/llama-completion", [
    "-m", modelDir + "/qwen.gguf", "-c", "2048", "-t", "2", "-tb", "2", "-n", "600",
    "--no-conversation", "--no-display-prompt", "--temp", "0.45", "--grammar", p.grammar, "-p", p.prompt,
  ], {
    cwd: modelDir, timeout: 180000, killSignal: "SIGKILL", maxBuffer: 512000,
    env: { LD_LIBRARY_PATH: modelDir, LANG: "C.UTF-8", OMP_NUM_THREADS: "2" },
    ...(process.getuid() === 0 ? { uid: 65534, gid: 65534 } : {}),
  }).catch(e => { throw Error("Local inference failed: " + (e.code ?? e.signal ?? "unknown")) })
  return p.render(stdout.replace(/\s*\[end of text\]\s*$/, ""), day)
}

async function issue(kind) {
  const sourceKey = "lewheel-editor:" + day + ":" + kind
  if (await prisma.news.findUnique({ where: { sourceKey }, select: { id: true } })) {
    console.log("Already published", sourceKey)
    return
  }
  const previous = await prisma.news.findMany({
    where: { sourceKey: { startsWith: "lewheel-editor:" } },
    select: { sourceKey:true, sourceUrl: true, tags: true, publishedAt: true }, orderBy: {publishedAt:"desc"}, take: 500,
  })
  const covered = new Set(previous.map(row => row.sourceUrl))
  const cooling = new Set(previous.filter(row => {
    const days = row.sourceKey.endsWith(":"+kind) ? 35 : 14
    return row.publishedAt.getTime() > Date.now()-days*86400000
  }).map(row => row.sourceUrl))
  const source = slug => "https://lewheel.ru/guides/" + slug
  let trends = []
  try {
    const rss = await external("https://trends.google.com/trending/rss?geo=RU")
    trends = [...rss.matchAll(/<item>\s*<title>([^<]+)<\/title>/g)].map(m => m[1])
  } catch { console.warn("Trends unavailable") }
  const priority = (a,b) => Number(covered.has(source(a.slug))) - Number(covered.has(source(b.slug)))
  const topics = (await editorial()).filter(t => validTopic(t) && !cooling.has(source(t.slug)))
    .sort((a,b)=>priority(a,b) || rank(b,trends).score - rank(a,trends).score)
  const shortlist = []
  for (const t of topics.slice(0,6)) {
    shortlist.push(await signalFor(t,trends))
    await delay(process.env.YANDEX_WORDSTAT_TOKEN ? 1100 : 300)
  }
  console.log("Demand", { trends:trends.length, suggestions:shortlist.filter(t=>t.demand.intent).length, wordstat:!!process.env.YANDEX_WORDSTAT_TOKEN })
  const ranked = shortlist.sort((a,b)=>priority(a,b) || b.demand.score-a.demand.score)
  const reserve = topics.slice(6).map(t => ({ ...t, demand: rank(t,trends) }))
  for (const topic of [...ranked, ...reserve]) {
    const r = await editorial(topic.slug)
    if (!r || r.car !== topic.car || r.slug !== topic.slug || r.origin !== topic.origin) continue
    const hash = fingerprint(r)
    if (previous.some(row => row.tags?.includes(hash))) continue
    const draft = await generate(plan(r,kind))
    const current = await editorial(topic.slug)
    if (!current || fingerprint(current) !== hash || current.car !== r.car || issueDay() !== day) throw Error("Sample changed during generation")
    const slug = (kind === "practice" ? "praktika-" : "obzor-") + r.slug.slice(5) + "-" + day
    const data = {
      ...draft, sourceKey, slug, publishedAt: new Date(), sourceUrl: source(r.slug),
      seoTitle: draft.title + " · " + day.split("-").reverse().join("."),
      seoDescription: draft.excerpt, imageUrl: kind === "practice" ? "/share/valuation.jpg" : "/share/auctions.jpg",
      tags: JSON.stringify({tags:["LeWheel", kind === "practice" ? "советы" : "обзор", r.car.split(" ")[0], "автоаукционы"],
        telegramActions:[], editorial:{ hash, model:"Qwen3-0.6B-Q8_0", kind, sample:r.all.size, demand:topic.demand }}),
    }
    if (!publish) { console.log(slug, topic.demand, draft.title, draft.content); return }
    try {
      await prisma.news.create({data})
    } catch(e) {
      if (e.code === "P2002" && await prisma.news.findUnique({where:{sourceKey}})) return
      throw e
    }
    console.log("Published", "https://lewheel.ru/news/" + slug, topic.demand)
    return
  }
  throw Error("No eligible fresh sample. Nothing published.")
}

async function driver() {
  // The evening slot is shared with practical market comparisons.
  const sourceKey = "lewheel-editor:" + day + ":practice"
  if (await prisma.news.findUnique({where:{sourceKey}, select:{id:true}})) return
  const history = await prisma.news.findMany({
    where:{slug:{in:desk.map(t => "sovet-" + t.id)}}, select:{slug:true,publishedAt:true},
  })
  const remaining = candidates(new Set(history.map(r=>r.slug)), day)
  const recent = history.some(r=> r.publishedAt.getTime() > Date.now()-36*3600000)
  if (!remaining.length || (weekly && recent)) return issue("practice")

  const since = new Date(Date.now()-30*86400000)
  const traffic = history.length ? await prisma.visitEvent.groupBy({
    by:["path"], where:{trafficSource:"ORGANIC_SEARCH", createdAt:{gte:since},
      path:{in:history.map(r=>"/news/"+r.slug)}}, _count:{_all:true},
  }) : []
  const shortlist = []
  for (const t of remaining.slice(0,12)) {
    const related = desk.filter(other=>other.tag===t.tag).map(other=>"/news/sovet-"+other.id)
    const visits = traffic.reduce((n,row)=>n+(related.includes(row.path)?row._count._all:0),0)
    const {hints,frequency} = await signals(t.query,t.query)
    shortlist.push({...t,demand:scoreTip(t,hints,frequency,visits)})
    await delay(process.env.YANDEX_WORDSTAT_TOKEN ? 1100 : 300)
  }
  shortlist.sort((a,b)=>b.demand.score-a.demand.score)
  console.log("Driver demand",shortlist.map(t=>[t.id,t.demand.intent,t.demand.frequency,t.demand.visits]))
  const {topic, ...draft} = await generate(chief(shortlist))
  const slug = "sovet-"+topic.id
  if (!publish) return console.log(slug,draft.title,draft.content)
  if (issueDay() !== day) throw Error("Day changed during selection")
  const data = {
    ...draft, slug, sourceKey, sourceUrl:topic.url, publishedAt:new Date(),
    seoTitle:draft.title, seoDescription:draft.excerpt, imageUrl:"/share/garage.jpg",
    tags:JSON.stringify({tags:["LeWheel","советы",topic.tag],telegramActions:[],
      editorial:{kind:"driver", query:topic.query, demand:topic.demand, model:"Qwen3-0.6B-Q8_0"}}),
  }
  try { await prisma.news.create({data}) }
  catch(e) {
    if (e.code === "P2002" && await prisma.news.findUnique({where:{sourceKey}})) return
    throw e
  }
  console.log("Published https://lewheel.ru/news/"+slug)
}

try {
  if (process.argv.includes("--driver")) await driver()
  else if (!publish && process.argv.includes("--practice")) await issue("practice")
  else await issue("review")
} catch(e) {
  console.error("Editorial job stopped", e.code || e.message.slice(0,140))
  process.exitCode=1
} finally { await prisma.$disconnect() }
