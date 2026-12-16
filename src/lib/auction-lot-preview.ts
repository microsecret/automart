type Lot = {
  year: number
  mileage: number | null
  priceRub: number
  finalPrice: number
  conditionInfo: string | null
}

export function rentalTransfer(raw: string | null): boolean {
  if (!raw) return false
  try {
    const items: unknown = JSON.parse(raw)?.verifiedItems
    return Array.isArray(items) && items.some(item =>
      item?.label === "Тип предложения" && typeof item.status === "string" && /аренд/i.test(item.status)
    )
  } catch {
    return false
  }
}

export function lotPricing(lot: Pick<Lot, "conditionInfo" | "priceRub" | "finalPrice">) {
  const rental = rentalTransfer(lot.conditionInfo)
  const amount = rental ? lot.priceRub : lot.finalPrice
  const price = Number.isSafeInteger(amount) && amount > 0 ? amount : null
  return { rental, price, salePrice: rental ? null : price }
}

export function lotPreview(lot: Lot, model: string, source: string, market: string) {
  const { rental, price, salePrice } = lotPricing(lot)
  const name = model.split(/\s+/).includes(String(lot.year)) ? model : `${model} ${lot.year}`
  const km = lot.mileage !== null && Number.isSafeInteger(lot.mileage) && lot.mileage >= 0
    ? `${lot.mileage.toLocaleString("ru-RU")} км` : null
  const rub = price ? `${price.toLocaleString("ru-RU")} ₽` : null
  const heading = [name, km].filter(Boolean).join(", ")
  const title = `${heading} — ${rental ? "переоформление аренды" : rub ? "лот за " + rub : market || source}`
  const location = [source, market].filter(Boolean).join(", ")
  const terms = rental
    ? `Переоформление аренды. ${rub ? "Расчётный остаток платежей — " + rub + "." : "Остаток платежей уточняется."} Выкуп и экспорт требуют подтверждения.`
    : `${rub ? "Лот с комиссией — " + rub + "." : "Цена уточняется."} Доставка и пошлина рассчитываются отдельно.`
  const description = `${name} · ${location}. ${km ? "Пробег " + km + "." : "Пробег не указан."} ${terms}`
  return { title, description, name, rental, price, salePrice, km }
}
