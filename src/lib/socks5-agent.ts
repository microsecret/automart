import net from "node:net"
import tls from "node:tls"
import https from "node:https"

/**
 * HTTPS через SOCKS5 без внешних зависимостей.
 *
 * Прокси-провайдер отдаёт один и тот же адрес двумя протоколами: HTTP
 * CONNECT и SOCKS5. HTTP-путь уже умеет `https-proxy-agent`, а для SOCKS5
 * пакета в сборке нет, и тянуть его ради одного рукопожатия незачем —
 * протокол простой и умещается в сотню строк.
 *
 * Отдельного смысла это не имеет, пока работает HTTP-порт, но если
 * провайдер закроет CONNECT или сеть начнёт резать его по подписи, второй
 * протокол на том же адресе останется запасным ходом.
 */

export type Socks5Endpoint = { host: string; port: number; username?: string; password?: string }

const SOCKS_VERSION = 0x05
const AUTH_NONE = 0x00
const AUTH_USERNAME_PASSWORD = 0x02
const COMMAND_CONNECT = 0x01
const ADDRESS_DOMAIN = 0x03

const REPLY_TEXT: Readonly<Record<number, string>> = {
  0x01: "общий сбой SOCKS-сервера",
  0x02: "соединение запрещено правилами прокси",
  0x03: "сеть недоступна через прокси",
  0x04: "хост недоступен через прокси",
  0x05: "прокси отказал в соединении",
  0x06: "истёк таймаут соединения на прокси",
  0x07: "команда не поддерживается прокси",
  0x08: "тип адреса не поддерживается прокси",
}

function replyError(code: number) {
  return new Error(`SOCKS5: ${REPLY_TEXT[code] ?? `код ответа ${code}`}`)
}

function encodeTargetAddress(host: string, port: number): Buffer {
  const address = Buffer.from(host, "utf8")
  if (address.length > 255) throw new Error("SOCKS5: слишком длинное имя хоста")
  return Buffer.concat([
    Buffer.from([SOCKS_VERSION, COMMAND_CONNECT, 0x00, ADDRESS_DOMAIN, address.length]),
    address,
    Buffer.from([(port >> 8) & 0xff, port & 0xff]),
  ])
}

/**
 * Устанавливает TCP-соединение до target через SOCKS5.
 *
 * Имя хоста уходит на прокси как домен (ATYP=0x03): резолвит его прокси.
 * Иначе запрос из страны с фильтрацией DNS не нашёл бы адрес, который
 * снаружи разрешается нормально.
 */
export function dialSocks5(endpoint: Socks5Endpoint, host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(endpoint.port, endpoint.host)
    let settled = false
    let buffer = Buffer.alloc(0)
    let stage: "greeting" | "auth" | "connect" = "greeting"

    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      socket.setTimeout(0)
      socket.removeAllListeners("data")
      socket.removeAllListeners("error")
      socket.removeAllListeners("close")
      if (error) {
        socket.destroy()
        reject(error)
        return
      }
      resolve(socket)
    }

    const onTimeout = () => finish(new Error("SOCKS5: прокси не ответил вовремя"))
    const onClose = () => finish(new Error("SOCKS5: прокси оборвал соединение"))

    socket.setTimeout(timeoutMs, onTimeout)
    socket.once("close", onClose)
    socket.once("error", (error) => finish(error instanceof Error ? error : new Error(String(error))))

    socket.once("connect", () => {
      const methods = endpoint.username ? [AUTH_NONE, AUTH_USERNAME_PASSWORD] : [AUTH_NONE]
      socket.write(Buffer.from([SOCKS_VERSION, methods.length, ...methods]))
    })

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])

      if (stage === "greeting") {
        if (buffer.length < 2) return
        const [version, method] = buffer
        buffer = buffer.subarray(2)
        if (version !== SOCKS_VERSION) {
          finish(new Error(`SOCKS5: неожиданная версия прокси ${version}`))
          return
        }
        if (method === 0x00) {
          stage = "connect"
          socket.write(encodeTargetAddress(host, port))
          return
        }
        if (method === AUTH_USERNAME_PASSWORD && endpoint.username) {
          const username = Buffer.from(endpoint.username, "utf8")
          const password = Buffer.from(endpoint.password ?? "", "utf8")
          if (username.length > 255 || password.length > 255) {
            finish(new Error("SOCKS5: слишком длинные логин или пароль"))
            return
          }
          stage = "auth"
          socket.write(Buffer.concat([
            Buffer.from([0x01, username.length]),
            username,
            Buffer.from([password.length]),
            password,
          ]))
          return
        }
        finish(new Error("SOCKS5: прокси не принял способ входа"))
        return
      }

      if (stage === "auth") {
        if (buffer.length < 2) return
        const [version, status] = buffer
        buffer = buffer.subarray(2)
        if (version !== 0x01) {
          finish(new Error("SOCKS5: прокси ответил не по протоколу входа"))
          return
        }
        if (status !== 0x00) {
          finish(new Error("SOCKS5: прокси отклонил логин или пароль"))
          return
        }
        stage = "connect"
        socket.write(encodeTargetAddress(host, port))
        return
      }

      /* Ответ на CONNECT: версия, код, резерв, тип адреса, адрес, порт. */
      if (buffer.length < 4) return
      const [version, reply, , addressType] = buffer
      if (version !== SOCKS_VERSION) {
        finish(new Error("SOCKS5: прокси ответил не по протоколу соединения"))
        return
      }
      let total = 4
      if (addressType === 0x01) total += 4
      else if (addressType === 0x04) total += 16
      else if (addressType === ADDRESS_DOMAIN) {
        if (buffer.length < 5) return
        total += 1 + buffer[4]
      } else {
        finish(new Error("SOCKS5: прокси вернул неизвестный тип адреса"))
        return
      }
      total += 2
      if (buffer.length < total) return
      if (reply !== 0x00) {
        finish(replyError(reply))
        return
      }
      finish()
    })
  })
}

/** HTTPS-агент, который ходит через SOCKS5. */
export class Socks5Agent extends https.Agent {
  private readonly endpoint: Socks5Endpoint

  constructor(endpoint: Socks5Endpoint, options: https.AgentOptions = {}) {
    super({ keepAlive: false, ...options })
    this.endpoint = endpoint
  }

  /* Сигнатура повторяет базовый Agent: вызывающий может не передать
     callback, а может ждать Duplex. Возвращаем undefined — сокет
     приходит в callback, как у https-proxy-agent. */
  createConnection(
    options: https.RequestOptions,
    callback?: (error: Error | null, stream: import("node:stream").Duplex) => void,
  ): import("node:stream").Duplex | undefined {
    const done = callback ?? (() => undefined)
    const host = options.host ?? ""
    const port = Number(options.port ?? 443)
    void dialSocks5(this.endpoint, host, port, Number(options.timeout ?? 25_000))
      .then((socket) => {
        const secure = tls.connect({
          socket,
          servername: options.servername || host,
          ALPNProtocols: ["http/1.1"],
        })
        let settled = false
        secure.once("secureConnect", () => {
          if (settled) return
          settled = true
          done(null, secure)
        })
        secure.once("error", (error) => {
          if (settled) return
          settled = true
          done(error instanceof Error ? error : new Error(String(error)), secure)
        })
      })
      .catch((error) => done(error instanceof Error ? error : new Error(String(error)), undefined as never))

    return undefined
  }
}
