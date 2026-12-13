import test from "node:test"
import assert from "node:assert/strict"
import sharp from "sharp"
import { stat } from "node:fs/promises"
import { buildSeoMetadata } from "../src/lib/seo-metadata.ts"

const title = "LeWheel"
const description = "Описание страницы"
test("service previews use accessible lightweight JPEGs and page-specific SEO", async () => {
  const paths = ["/", "/services/valuation", "/services/fuel-map/ufa", "/services/history-check",
    "/services/legal-documents", "/services/safe-deal", "/services/smart-matching",
    "/services/publication-access", "/telegram", "/parts-finder", "/auctions", "/forum", "/help", "/store/shop"]
  const covers = new Set()
  for (const canonical of paths) {
    const { openGraph, twitter } = buildSeoMetadata({ title, description, canonical })
    assert.equal(openGraph.url, canonical)
    assert.equal(openGraph.title, title)
    assert.equal(openGraph.description, description)
    const [image] = openGraph.images
    assert.equal(twitter.images[0], image.url)
    covers.add(image.url)
    const file = "public" + image.url
    const info = await sharp(file).metadata()
    assert.deepEqual([info.width, info.height, info.format], [1200, 630, "jpeg"])
    assert.ok((await stat(file)).size < 250000)
  }
  assert.equal(covers.size, paths.length)
})

test("a page photo takes priority and does not inherit cover dimensions", () => {
  const image = "/uploads/vehicle.jpg"
  const meta = buildSeoMetadata({ title, description, canonical: "/category/cars", image })
  assert.deepEqual(meta.openGraph.images, [{ url: image, alt: title }])
  assert.deepEqual(meta.twitter.images, [image])
})
