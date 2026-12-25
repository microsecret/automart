const MB = 1024 * 1024

export async function prepareListingPhoto(file: File): Promise<File> {
  if (!file.size) throw new Error("Пустой файл. Сохраните снимок на телефон и выберите снова.")
  if (file.size > 32 * MB) throw new Error("Фото больше 32 МБ. Выберите уменьшенную копию.")
  const buffer = await file.slice(0, 16).arrayBuffer().catch(() => null)
  if (!buffer) throw new Error("Скачайте фото из облака на телефон и выберите его снова.")
  const bytes = new Uint8Array(buffer)
  const header = String.fromCharCode(...bytes)
  const mime = header.startsWith("\xff\xd8\xff") ? "image/jpeg"
    : header.startsWith("\x89PNG\r\n\x1a\n") ? "image/png"
    : header.startsWith("RIFF") && header.slice(8, 12) === "WEBP" ? "image/webp" : ""
  const modern = header.slice(4, 8) === "ftyp" && /^(heic|heix|mif1|hevc|avif)$/.test(header.slice(8, 12))
  if (!mime && !modern) throw new Error("Выберите фото в формате JPG, PNG или WebP.")
  const original = mime && file.type !== mime ? new File([file], file.name, { type: mime }) : file
  if (mime && file.size <= MB) return original

  // Decode one local file at a time. Never send an unsupported format to the API.
  const url = URL.createObjectURL(original)
  const img = new Image()
  const canvas = document.createElement("canvas")
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("decode timeout")), 30000)
      img.onload = () => { clearTimeout(timer); resolve() }
      img.onerror = () => { clearTimeout(timer); reject(new Error("decode")) }
      img.src = url
    })
    const scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("canvas")
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9))
    if (!blob?.size || blob.size > 10 * MB || blob.type !== "image/jpeg") throw new Error("encode")
    if (mime && blob.size >= file.size) return original
    return new File([blob], "photo.jpg", { type: blob.type })
  } catch {
    if (modern) throw new Error("Браузер не открыл HEIC или AVIF. Сохраните фото как JPG и выберите снова.")
    if (file.size <= 10 * MB) return original
    throw new Error("Не удалось уменьшить фото. Выберите копию до 10 МБ.")
  } finally {
    img.removeAttribute("src")
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}

export async function sendListingPhoto(file: File) {
  const data = new FormData()
  data.append("file", await prepareListingPhoto(file))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90000)
  try {
    const response = await fetch("/api/upload", { method: "POST", body: data, signal: controller.signal })
    if (response.status === 401 || response.status === 403) throw new Error("Проверьте вход в аккаунт и повторите загрузку.")
    if (response.status === 429) throw new Error("Достигнут часовой лимит загрузок. Повторите позже.")
    if (response.status === 413) throw new Error("Слишком большой снимок. Выберите копию до 10 МБ.")
    if (response.status === 400 || response.status === 415) throw new Error("Не удалось прочитать фото. Попробуйте сохранить его в JPG.")
    const result = await response.json().catch(() => null)
    if (!response.ok || typeof result?.url !== "string" || !result.url.startsWith("/uploads/")) {
      throw new Error("Сервер не принял фото. Повторите попытку позже.")
    }
    return result.url as string
  } catch (error) {
    if (controller.signal.aborted || error instanceof TypeError) throw new Error("Проверьте соединение и выберите фото повторно.")
    throw error
  } finally {
    clearTimeout(timer)
  }
}
