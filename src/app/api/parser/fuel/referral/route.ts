import { NextRequest, NextResponse } from "next/server"
import { hasBearerToken } from "@/lib/bearer-token"
import { broadcastFuelReferral, previewFuelReferral, sendFuelReferralTo } from "@/lib/fuel-referral-campaign"

export const dynamic = "force-dynamic"
/* Рассылка по всей базе идёт пачками и суммарно занимает минуты. */
export const maxDuration = 900

const PARSER_TOKEN = process.env.PARSER_TOKEN
const MAX_BATCH = 1_500

/**
 * Рассылка приглашения в карту АЗС по личным чатам бота.
 *
 * Запускается скриптом с внутренним токеном: база в две с половиной
 * тысячи человек не влезает в один разумный таймаут, поэтому скрипт
 * вызывает маршрут несколько раз с растущим `skip`, а маршрут отдаёт,
 * сколько обработал и закончился ли список.
 */
export async function POST(request: NextRequest) {
  try {
    if (!PARSER_TOKEN) {
      console.error("PARSER_TOKEN is not configured")
      return NextResponse.json({ error: "Referral broadcast is not configured" }, { status: 503 })
    }
    if (!hasBearerToken(request, PARSER_TOKEN)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json().catch(() => null) as {
      limit?: unknown
      skip?: unknown
      force?: unknown
      testChatId?: unknown
    } | null

    /* Пробная отправка одному человеку: проверка кнопок и разметки перед
       волной. В журнал не идёт — это не рассылка. */
    if (typeof body?.testChatId === "string" && body.testChatId.trim()) {
      const result = await sendFuelReferralTo(body.testChatId.trim())
      return NextResponse.json({ success: true, test: result })
    }

    const limit = typeof body?.limit === "number" && Number.isFinite(body.limit)
      ? Math.min(Math.max(Math.trunc(body.limit), 1), MAX_BATCH)
      : MAX_BATCH
    const skip = typeof body?.skip === "number" && Number.isFinite(body.skip)
      ? Math.max(Math.trunc(body.skip), 0)
      : 0

    const result = await broadcastFuelReferral({ limit, skip, force: body?.force === true })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error("Fuel referral broadcast failed:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Рассылка не выполнена" },
      { status: 500 },
    )
  }
}

/** Предпросмотр: текст и кнопки без отправки. */
export async function GET(request: NextRequest) {
  if (!PARSER_TOKEN) return NextResponse.json({ error: "Not configured" }, { status: 503 })
  if (!hasBearerToken(request, PARSER_TOKEN)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return NextResponse.json({ post: previewFuelReferral() })
}
