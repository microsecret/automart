import https from "node:https"
import zlib from "node:zlib"
import type { IncomingHttpHeaders } from "node:http"
import { HttpsProxyAgent } from "https-proxy-agent"
import { Socks5Agent } from "@/lib/socks5-agent"
import { randomUserAgent } from "@/lib/user-agents"

/**
 * Исходящие запросы скрейпера АЗС через пул прокси.
 *
 * Источники (ГдеБЕНЗ и другие) закрыты DDoS-Guard и следят за частотой
 * обращений с одного адреса. Запросы идут через общий пул прокси с
 * ротацией: каждый адрес перезагружается раз в две минуты, на смену IP
 * приходится обрыв в несколько секунд. Поэтому соединения не держатся
 * keep-alive, а при сбое делается пауза и повтор с другого адреса.
 *
 * Провайдер отдаёт каждый адрес двумя протоколами — HTTP CONNECT и
 * SOCKS5. Поддерживаются оба: формат записи пула `host:port:user:pass`
 * означает HTTP, `socks5:host:port:user:pass` или
 * `socks5://user:pass@host:port` — SOCKS5. Второй протокол бесполезен,
 * пока работает первый, но он же остаётся запасным ходом, если сеть
 * начнёт резать CONNECT.
 */

type ProxyProtocol = "http" | "socks5"

type ProxyEndpoint = {
  protocol: ProxyProtocol
  host: string
  port: number
  username: string
  password: string
}

export type ScraperHttpResponse = {
  status: number
  ok: boolean
  headers: IncomingHttpHeaders
  text: string
}

const DEFAULT_TIMEOUT_MS = 25_000
/* Потолок ответа — 4 МБ вместо восьми.

   Самая большая выдача источника весит 171 КБ распакованными (12-15 КБ по
   проводу со сжатием), так что запас четырёхкратный даже для всего
   региона разом. Восемь мегабайт означали бы, что источник отдал не
   справочник, а файл — картинку или архив: такой ответ надо оборвать, а
   не выкачивать через прокси с лимитом в пятьдесят соединений. */
const MAX_BYTES = 4 * 1024 * 1024
/* Провайдер ограничивает каждого клиента пятьюдесятью TCP-соединениями.
   Скрейсеру столько не нужно: два-три параллельных запроса закрывают
   любой город, а запас остаётся под смену IP при перезагрузке прокси. */
const DEFAULT_CONNECTION_CAP = 2
const HARD_CONNECTION_CAP = 8
/* После неудачного соединения адрес уходит в карантин: он, скорее всего,
   перезагружается и сменит IP, а повтор сразу же упрётся в тот же обрыв. */
const PROXY_QUARANTINE_MS = 15_000
const MAX_RETRIES_PER_REQUEST = 4

/* Пауза при исчерпании лимита соединений.

   Провайдер даёт пятьдесят TCP на клиента. Упёршись в потолок, прокси
   перестаёт работать до тех пор, пока соединения не будут сброшены, и
   короткие повторы по десять секунд только держат счётчик занятым:
   скрейпер долбится, лимит не освобождается, прогон идёт вхолостую.

   Пять минут дают провайдеру закрыть повисшие сокеты по своему таймауту.
   Это дороже по времени, чем повтор, но дешевле, чем сорванный прогон и
   адрес, ушедший в блокировку. */
const CONNECTION_LIMIT_PAUSE_MS = 5 * 60_000

/* Ошибки, означающие «соединений больше нет», а не «сеть моргнула».

   ECONNRESET и EPIPE прокси отдаёт при обрыве на смене IP — это обычная
   перезагрузка, её лечит короткая пауза. А отказ в самом установлении
   соединения и таймаут на подключении означают, что лимит выбран. */
function isConnectionLimitError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = (error as NodeJS.ErrnoException).code || ""
  if (code === "ECONNREFUSED" || code === "EMFILE" || code === "ENFILE") return true
  const message = error.message.toLowerCase()
  return message.includes("socket hang up")
    || message.includes("too many")
    || message.includes("429")
    || message.includes("proxy connection ended")
}

function parseProxyEntry(rawEntry: string, index: number): ProxyEndpoint {
  const entry = rawEntry.trim()
  if (!entry) throw new Error(`Пустая запись прокси №${index + 1}`)

  const invalid = () => new Error(
    `Прокси №${index + 1} должен иметь формат host:port:user:password, ` +
    `socks5:host:port:user:password или socks5://user:password@host:port`,
  )

  /* Форма URL — удобнее, когда пароль содержит двоеточие или собаку. */
  const urlMatch = entry.match(/^(https?|socks5h?):\/\/(.+)$/i)
  if (urlMatch) {
    const protocol: ProxyProtocol = urlMatch[1].toLowerCase().startsWith("socks") ? "socks5" : "http"
    let parsed: URL
    try {
      parsed = new URL(entry)
    } catch {
      throw invalid()
    }
    const port = Number(parsed.port)
    if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65_535 || !parsed.username || !parsed.password) {
      throw invalid()
    }
    return {
      protocol,
      host: parsed.hostname,
      port,
      username: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
    }
  }

  /* Форма «протокол:host:port:user:pass» — так удобнее держать пул одной
     строкой: у HTTP и SOCKS5 один и тот же адрес, различается префикс. */
  let protocol: ProxyProtocol = "http"
  let rest = entry
  const prefix = entry.match(/^(socks5h?|https?):(?!\/\/)(.+)$/i)
  if (prefix) {
    protocol = prefix[1].toLowerCase().startsWith("socks") ? "socks5" : "http"
    rest = prefix[2]
  }

  const [host, portText, username, ...passwordParts] = rest.split(":")
  const port = Number(portText)
  const password = passwordParts.join(":")
  if (!host || /\s/.test(host) || !Number.isInteger(port) || port < 1 || port > 65_535 || !username || !password) {
    throw invalid()
  }
  return { protocol, host, port, username, password }
}

function configuredProxyEndpoints(): ProxyEndpoint[] {
  const raw = process.env.FUEL_SCRAPER_PROXY_POOL?.trim()
  if (!raw) return []
  return raw.split(/[\n,;]+/).filter(Boolean).map(parseProxyEntry)
}

function connectionCap() {
  const parsed = Number(process.env.FUEL_SCRAPER_MAX_CONNECTIONS)
  return Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), HARD_CONNECTION_CAP) : DEFAULT_CONNECTION_CAP
}

function buildAgent(proxy: ProxyEndpoint) {
  /* Без keep-alive: прокси перезагружается каждые две минуты, и удержанный
     сокет всё равно оборвётся. Свежее соединение на каждый запрос чуть
     медленнее, но не требует пересоздания после обрыва. */
  const agentOptions = {
    keepAlive: false,
    maxSockets: connectionCap(),
    maxTotalSockets: connectionCap(),
    timeout: DEFAULT_TIMEOUT_MS,
  }

  if (proxy.protocol === "socks5") {
    return new Socks5Agent(
      { host: proxy.host, port: proxy.port, username: proxy.username, password: proxy.password },
      agentOptions,
    )
  }

  const proxyUrl = new URL("http://proxy.invalid")
  proxyUrl.hostname = proxy.host
  proxyUrl.port = String(proxy.port)
  proxyUrl.username = proxy.username
  proxyUrl.password = proxy.password
  return new HttpsProxyAgent(proxyUrl, agentOptions)
}

type AgentState = {
  agent: https.Agent
  quarantinedUntil: number
  failures: number
}

let cachedPool: { source: string; states: AgentState[] } | null = null

function agentStates(): AgentState[] {
  const source = process.env.FUEL_SCRAPER_PROXY_POOL?.trim() || ""
  if (cachedPool?.source === source) return cachedPool.states
  const states = configuredProxyEndpoints().map((proxy) => ({
    agent: buildAgent(proxy),
    quarantinedUntil: 0,
    failures: 0,
  }))
  cachedPool = { source, states }
  return states
}

/**
 * Полное пересоздание пула прокси.
 *
 * Провайдер сбрасывает TCP только вместе с подключением: удержанные
 * агентом сокеты он считает занятыми, пока они не отвалятся по таймауту.
 * Пересоздание рвёт их со своей стороны и возвращает лимит.
 */
export function resetProxyPool() {
  if (!cachedPool) return
  for (const state of cachedPool.states) {
    try {
      state.agent.destroy()
    } catch {
      /* Агент мог уже быть разрушен обрывом — это не мешает пересозданию. */
    }
  }
  cachedPool = null
}

function directAgent(): https.Agent {
  return new https.Agent({ keepAlive: false })
}

function markFailure(state: AgentState) {
  state.failures += 1
  /* Экспоненциальная пауза: одна неудача — пятнадцать секунд, три —
     минута. Скрейсер переключается на другой адрес и возвращается к
     этому только после смены IP. */
  state.quarantinedUntil = Date.now() + PROXY_QUARANTINE_MS * 2 ** Math.min(state.failures - 1, 3)
}

function markSuccess(state: AgentState) {
  state.failures = 0
  state.quarantinedUntil = 0
}

function candidateAgents() {
  const states = agentStates()
  const now = Date.now()
  const available = states.filter((state) => state.quarantinedUntil <= now)
  const ordered = [...available].sort((left, right) => left.failures - right.failures)
  /* Прокси — основной маршрут, но без прямого запасного хода одна
     неудачная перезагрузка пула оставила бы сборщик без данных на
     минуту. Прямое соединение идёт последним. */
  return [...ordered.map((state) => state.agent), directAgent()]
}

function performRequestOnce(
  url: URL,
  agent: https.Agent,
  method: "GET",
  headers: Record<string, string>,
  timeoutMs: number,
  ca?: string[],
): Promise<ScraperHttpResponse> {
  return new Promise((resolve, reject) => {
    /* Единая точка завершения — как в authorized-source-http: обрыв посреди
       тела Node сообщает объекту ответа, и без этих слушателей промис
       не завершался никогда, а сборщик держал замок. */
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      if (!request.destroyed) request.destroy(error)
      reject(error)
    }
    const request = https.request(url, {
      method,
      agent,
      headers,
      family: 4,
      ...(ca && ca.length ? { ca } : {}),
    }, (response) => {
      // on, а не once: после обрыва событие error может прийти не один раз.
      response.on("error", fail)
      response.once("aborted", () => fail(new Error("Источник оборвал ответ")))
      response.once("close", () => {
        if (!response.complete) fail(new Error("Источник оборвал ответ"))
      })
      /* Медиа обрывается на первом же байте.

         Скрейпер ходит только за JSON и HTML, но источник вправе ответить
         чем угодно — редиректом на картинку, страницей-заглушкой с
         тяжёлым содержимым. Выкачивать это через прокси с лимитом
         соединений незачем: соединение занято, польза нулевая. */
      const contentType = String(response.headers["content-type"] || "").toLowerCase()
      if (contentType && /^(image|video|audio|font)\//.test(contentType)) {
        fail(new Error(`Источник ответил медиафайлом (${contentType})`))
        return
      }

      const chunks: Buffer[] = []
      let size = 0
      response.on("data", (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BYTES) {
          fail(new Error("Ответ источника превышает допустимый размер"))
          return
        }
        chunks.push(chunk)
      })
      response.once("end", () => {
        if (settled) return
        settled = true
        clearTimeout(deadline)
        const status = response.statusCode || 0
        const raw = Buffer.concat(chunks)
        /* Ответ распаковывается здесь, а не в вызывающем коде: сжатие
           запрашивается ради скорости освобождения сокета, и знать про
           него должен только транспорт. Битую упаковку не прячем —
           сломанный ответ честнее молча отданного мусора. */
        let text: string
        try {
          const encoding = String(response.headers["content-encoding"] || "").toLowerCase()
          const decoded = encoding === "gzip"
            ? zlib.gunzipSync(raw)
            : encoding === "deflate"
              ? zlib.inflateSync(raw)
              : raw
          text = decoded.toString("utf8")
        } catch (error) {
          reject(error instanceof Error ? error : new Error("Не удалось распаковать ответ источника"))
          return
        }
        resolve({
          status,
          /* Успех — это 2xx: без этого поля вызывающий не отличал бы
             отданную страницу от ответа «доступ запрещён». */
          ok: status >= 200 && status < 300,
          headers: response.headers,
          text,
        })
      })
    })
    const deadline = setTimeout(() => fail(new Error("Источник не ответил вовремя")), timeoutMs)
    request.setTimeout(timeoutMs, () => fail(new Error("Источник не ответил вовремя")))
    request.on("error", fail)
    request.end()
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/* Статусы, которые имеет смысл повторить с другого адреса.

   502 приходит не от источника, а от прокси: он не смог достучаться до
   цели, и следующий адрес обычно отвечает нормально. То же с 503/504 и
   с 429: источник просит сбавить частоту, а не запрещает навсегда.
   403 — блокировка по адресу: другой адрес из пула ещё не заблокирован.

   400 и 404 сюда не входят: неверный прямоугольник или несуществующий
   путь не исправятся повтором, а каждый лишний запрос только тратит
   соединения провайдера. */
function isRetryableStatus(status: number): boolean {
  return status === 403 || status === 408 || status === 429
    || status === 500 || status === 502 || status === 503 || status === 504
    || (status >= 520 && status <= 524)
}

/**
 * GET-запрос текста через прокси-пул с повторами.
 *
 * Каждый повтор идёт через другой адрес, а перед повтором выдерживается
 * короткая пауза — провайдер просит десять-пятнадцать секунд, чтобы
 * сбросить счётчик соединений после обрыва.
 */
export async function scraperGetText(
  url: string,
  options: {
    headers?: Record<string, string>
    timeoutMs?: number
    pauseMs?: number
    attempts?: number
    direct?: boolean
    /** Дополнительные корневые сертификаты PEM (см. Т-Банк). */
    ca?: string[]
  } = {},
): Promise<ScraperHttpResponse> {
  const target = new URL(url)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  /* Число попыток.

     По умолчанию — как раньше, четыре повтора: источник может моргнуть
     на смене IP прокси, и терять из-за этого город незачем. Но бывают
     запросы, где повторы вредны: проверка «источник жив» должна упасть
     за секунды, а не ждать минуту, и один лишний город после отказа
     источника только приближает блокировку. Для них передаётся
     attempts: 1. */
  const attempts = Math.max(1, Math.min(options.attempts ?? MAX_RETRIES_PER_REQUEST + 1, MAX_RETRIES_PER_REQUEST + 1))
  /* Провайдер просит сбрасывать TCP полным пересозданием подключения с
     паузой 10-15 секунд. Меньше не ставим, даже если вызывающий передал
     короче: иначе счётчик соединений не успеет обнулиться. */
  const pauseMs = Math.max(10_000, options.pauseMs ?? 12_000)
  const baseHeaders = {
    /* Только текст: звёздочка в конце прежнего Accept разрешала источнику отдать что угодно,
       вплоть до картинки. Скрейперу нужны JSON и HTML, а каждая лишняя
       мегабайтная выдача — это занятое TCP-соединение из пятидесяти,
       отпущенных провайдером на всего клиента. */
    Accept: "application/json,text/plain,text/html;q=0.9",
    "Accept-Language": "ru-RU,ru;q=0.9",
    /* Сжатие уменьшает время удержания сокета: ответ в 7 МБ едет
       считанные секунды вместо десятков, и соединение освобождается
       раньше. */
    "Accept-Encoding": "gzip, deflate",
    /* Соединение закрывается сразу после ответа.

       Прокси перезагружается каждые две минуты, и удержанный сокет всё
       равно оборвётся — но до обрыва он числится занятым у провайдера и
       съедает лимит. Явное закрытие возвращает соединение в пул сразу. */
    Connection: "close",
    Referer: "https://gdebenz.ru/",
    ...options.headers,
  }

  /* Прокси — не универсальный маршрут.

     ГдеБЕНЗ и ГдеЗаправка закрыты защитой, которая смотрит на частоту с
     адреса, и им прокси нужны. А Т-Банк на запрос через провайдера не
     отвечает вовсе — проверено на всех четырёх адресах: соединение
     устанавливается, ответа нет, curl отваливается по таймауту, а с
     сервера напрямую тот же запрос приходит за секунду. Источник, которому
     прокси мешает, должен уметь попросить прямое соединение. */
  const agents = options.direct ? [directAgent()] : candidateAgents()
  let lastError: unknown

  /* Редиректы.

     ГдеБЕНЗ приводит координаты прямоугольника к двум знакам после
     запятой и отвечает 301 на канонический адрес: нарезка даёт границу
     71.66667, а источник переписывает запрос в 71.70. Без перехода
     ответом приходила пустая страница с кодом 301 — регион «не отвечал»,
     хотя источник был жив. Три перехода хватает: цепочки длиннее —
     признак защиты, а не адреса. */
  let currentUrl = target
  for (let hop = 0; hop <= 3; hop += 1) {
    const result = await fetchWithRetries(currentUrl, agents, baseHeaders, timeoutMs, pauseMs, attempts, options.ca)
    const location = result.headers.location
    const isRedirect = [301, 302, 303, 307, 308].includes(result.status) && typeof location === "string" && location
    if (!isRedirect) return result
    try {
      currentUrl = new URL(location, currentUrl)
    } catch {
      return result
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Не удалось получить ответ источника")

  /**
   * Запрос с повторами по пулу.
   *
   * Вынесен из цикла редиректов, чтобы номер попытки не путался с
   * номером перехода: три перехода и пять попыток — это не пятнадцать
   * обращений к источнику, а максимум три и пять.
   */
  async function fetchWithRetries(
    target: URL,
    agents: https.Agent[],
    baseHeaders: Record<string, string>,
    timeoutMs: number,
    pauseMs: number,
    attempts: number,
    ca?: string[],
  ): Promise<ScraperHttpResponse> {
    lastError = undefined
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const agent = agents[Math.min(attempt, agents.length - 1)]
      const state = agentStates().find((entry) => entry.agent === agent)
      /* Каждый повтор — новый User-Agent: один и тот же адрес с разными
         агентами выглядит как разные устройства, а не как робот с одной
         подписью. */
      const headers = { ...baseHeaders, "User-Agent": randomUserAgent() }
      try {
        const result = await performRequestOnce(target, agent, "GET", headers, timeoutMs, ca)
        if (isRetryableStatus(result.status) && attempt < attempts - 1) {
          /* Ответ 502/503 означает, что запрос не дошёл до источника:
             адрес прокси сломан, а не данные. Меняем адрес и повторяем
             сразу — десять секунд ожидания здесь нужны провайдеру только
             при обрыве TCP, а не при отказе шлюза. */
          if (state) markFailure(state)
          lastError = new Error(`Источник ответил HTTP ${result.status}`)
          await sleep(Math.min(pauseMs, 3_000))
          continue
        }
        if (state) markSuccess(state)
        return result
      } catch (error) {
        lastError = error
        if (state) markFailure(state)
        if (attempt < attempts - 1) {
          /* Исчерпанный лимит лечится не повтором, а ожиданием: короткие
             попытки держат счётчик соединений занятым, и прокси не оживает.
             Обычный обрыв на смене IP — наоборот, проходит за секунды. */
          const limitReached = isConnectionLimitError(error)
          if (limitReached) {
            console.warn("Fuel scraper: лимит соединений прокси исчерпан, пауза 5 минут")
            /* Пул пересоздаётся: агенты держат сокеты, которые провайдер
               уже считает мёртвыми, и повтор на том же агенте упрётся в них
               снова. Полное пересоздание — то, что провайдер и просит. */
            resetProxyPool()
          }
          await sleep(limitReached ? CONNECTION_LIMIT_PAUSE_MS : pauseMs)
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error("Не удалось получить ответ источника")
  }
}
