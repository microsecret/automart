/**
 * Обход региона клетками для источников АЗС.
 *
 * Источники отдают данные по прямоугольнику, но у каждого свой потолок:
 * ГдеБЕНЗ не принимает прямоугольник длиннее тринадцати градусов и
 * обрезает ответ на шести тысячах станций, Т-Банк отдаёт не больше трёхсот
 * точек за запрос. Пока регион обходился одним запросом, всё, что не
 * влезло, просто терялось: «Частично» у ГдеБЕНЗ означало не сбой сети, а
 * регион, который источник отказался принимать целиком.
 *
 * Модуль режет прямоугольник на клетки и дробит клетку дальше, если ответ
 * упёрся в потолок выдачи. Он не знает ни про HTTP, ни про базу: правило
 * проверяется тестом, а источники передают свой потолок и свой разбор.
 */

export type RegionBox = { lat1: number; lon1: number; lat2: number; lon2: number }

/* Самая мелкая клетка, до которой имеет смысл дробить.
 *
 * Потолок выдачи упирается не всегда: точку на трассе источник может
 * отдавать и на клетке в ноль целых одну десятую градуса. Предел нужен,
 * чтобы источник, у которого «пусто» на любую клетку, не превратился в
 * лавину запросов. */
const MIN_CELL_DEGREES = 0.02

/** Начальная сетка: ни одна сторона не длиннее maxSpanDegrees. */
export function splitIntoGrid(box: RegionBox, maxSpanDegrees: number): RegionBox[] {
  const span = Math.max(0.0001, maxSpanDegrees)
  const latSpan = Math.max(0, box.lat2 - box.lat1)
  const lonSpan = Math.max(0, box.lon2 - box.lon1)
  const latSteps = Math.max(1, Math.ceil(latSpan / span))
  const lonSteps = Math.max(1, Math.ceil(lonSpan / span))
  const latSize = latSpan / latSteps
  const lonSize = lonSpan / lonSteps

  const cells: RegionBox[] = []
  for (let row = 0; row < latSteps; row += 1) {
    for (let column = 0; column < lonSteps; column += 1) {
      cells.push({
        lat1: box.lat1 + row * latSize,
        lat2: box.lat1 + (row + 1) * latSize,
        lon1: box.lon1 + column * lonSize,
        lon2: box.lon1 + (column + 1) * lonSize,
      })
    }
  }
  return cells
}

/** Делит клетку на четыре части — так ответ укладывается в потолок выдачи. */
export function splitIntoQuarters(box: RegionBox): RegionBox[] {
  const midLat = (box.lat1 + box.lat2) / 2
  const midLon = (box.lon1 + box.lon2) / 2
  return [
    { lat1: box.lat1, lon1: box.lon1, lat2: midLat, lon2: midLon },
    { lat1: box.lat1, lon1: midLon, lat2: midLat, lon2: box.lon2 },
    { lat1: midLat, lon1: box.lon1, lat2: box.lat2, lon2: midLon },
    { lat1: midLat, lon1: midLon, lat2: box.lat2, lon2: box.lon2 },
  ]
}

function isSplittable(box: RegionBox) {
  return box.lat2 - box.lat1 > MIN_CELL_DEGREES && box.lon2 - box.lon1 > MIN_CELL_DEGREES
}

export type CellAnswer<T> = {
  /** Точки, которые источник отдал по клетке. */
  items: T[]
  /** Ответ упёрся в потолок выдачи: в клетке может быть больше точек. */
  saturated: boolean
}

export type CollectRegionCellsOptions<T> = {
  box: RegionBox
  /** Наибольшая сторона стартовой клетки в градусах. */
  maxSpanDegrees: number
  /** Потолок выдачи источника на один запрос. */
  maxItems: number
  /** Сколько раз можно разделить клетку. */
  maxDepth?: number
  /** Пауза между запросами к источнику. */
  delayMs?: number
  fetchCell: (cell: RegionBox, meta: { depth: number; index: number }) => Promise<CellAnswer<T>>
  keyOf: (item: T) => string
  /** Лента прогона: что уже собрано, чтобы админ видел прогресс. */
  onCell?: (info: { cell: RegionBox; depth: number; index: number; items: number; total: number }) => void | Promise<void>
}

export type CollectRegionCellsResult<T> = {
  items: T[]
  /** Все клетки ответили, и ни одна не обрезана потолком. */
  complete: boolean
  cells: number
  failedCells: number
  saturatedCells: number
  errors: string[]
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Обходит регион клетками и собирает уникальные точки.
 *
 * Сбой одной клетки не отменяет регион: остальные клетки обычно
 * отвечают, и потерять четверть города хуже, чем недосчитаться одного
 * квадрата. Но тогда регион помечается неполным — по неполному ответу
 * нельзя ни чистить пропавшие точки, ни утверждать, что данные полные.
 */
export async function collectRegionCells<T>(options: CollectRegionCellsOptions<T>): Promise<CollectRegionCellsResult<T>> {
  const maxDepth = options.maxDepth ?? 6
  const delayMs = options.delayMs ?? 0
  const seen = new Map<string, T>()
  const errors: string[] = []
  let cells = 0
  let failedCells = 0
  let saturatedCells = 0
  let lastRequestAt = 0

  const pause = async () => {
    if (delayMs <= 0) return
    const wait = lastRequestAt + delayMs - Date.now()
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
  }

  const walk = async (cell: RegionBox, depth: number): Promise<void> => {
    await pause()
    cells += 1
    const index = cells
    let answer: CellAnswer<T>
    try {
      answer = await options.fetchCell(cell, { depth, index })
    } catch (caught) {
      failedCells += 1
      errors.push(caught instanceof Error ? caught.message : "Источник не ответил")
      return
    }

    for (const item of answer.items) {
      const key = options.keyOf(item)
      if (key) seen.set(key, item)
    }

    await options.onCell?.({ cell, depth, index, items: answer.items.length, total: seen.size })

    if (!answer.saturated) return

    /* Ответ упёрся в потолок: в клетке наверняка есть точки, которых в
       ответе нет. Дробим и запрашиваем части отдельно. */
    if (depth >= maxDepth || !isSplittable(cell)) {
      saturatedCells += 1
      return
    }
    for (const quarter of splitIntoQuarters(cell)) {
      await walk(quarter, depth + 1)
    }
  }

  for (const cell of splitIntoGrid(options.box, options.maxSpanDegrees)) {
    await walk(cell, 0)
  }

  return {
    items: [...seen.values()],
    complete: failedCells === 0 && saturatedCells === 0,
    cells,
    failedCells,
    saturatedCells,
    errors: [...new Set(errors)].slice(0, 5),
  }
}
