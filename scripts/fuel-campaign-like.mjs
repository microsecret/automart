import { createHmac } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

export const likeAction = "fuel_ny26_like"

export async function handleFuelLike(query, stateDir, token, api) {
  if (query?.data !== likeAction) return false
  const chat = query.message?.chat
  let text = "Откройте памятку в личном диалоге с ботом."
  if (chat?.type === "private" && chat.id > 0 && chat.id === query.from?.id) {
    try {
      const dir = path.join(stateDir, likeAction)
      const key = createHmac("sha256", token).update(likeAction + ":" + chat.id).digest("hex")
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(path.join(dir, key), "", { flag: "wx", mode: 0o600 })
      text = "Спасибо за отметку! 👍"
    } catch (error) {
      text = error.code === "EEXIST" && error.syscall === "open"
        ? "Ваш голос уже учтён 👍"
        : "Не удалось сохранить отметку. Попробуйте позже."
    }
  }
  // An expired callback must never hold up unrelated bot updates.
  try { await api("answerCallbackQuery", { callback_query_id: query.id, text }, 3000) }
  catch { console.warn("[telegram-polling] Fuel like acknowledgement failed") }
  return true
}
