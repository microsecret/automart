// Regenerate the static Open Graph thumbnails after replacing site photography.
import sharp from "sharp"
import { mkdir } from "node:fs/promises"

const sources = {
  home: "home/automarket-hero.png",
  telegram: "telegram/promo-chats.jpg",
  ...Object.fromEntries(["buy", "fuel", "parts", "auctions", "sell"].map(key => [key, "home-quick/" + key + "-1280.webp"])),
  ...Object.fromEntries(["valuation", "garage", "legal-documents", "payments", "help", "store", "forum"].map(key => [key, "ui/scenic-v1/" + key + "-1600.webp"])),
}
await mkdir("public/share", { recursive: true })
for (const [key, source] of Object.entries(sources)) {
  await sharp("public/images/" + source)
    .resize(1200, 630, { fit: "cover", position: "centre" })
    .jpeg({ quality: 81, mozjpeg: true })
    .toFile("public/share/" + key + ".jpg")
}
