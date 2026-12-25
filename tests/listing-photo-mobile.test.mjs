import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import ts from "typescript"
import sharp from "sharp"
import { chromium } from "playwright-core"

// Run explicitly with MOBILE_CHROME pointing to a local browser. No live requests.
test("mobile photo selection, compression, MIME recovery and API errors", {
  skip: !process.env.MOBILE_CHROME,
}, async () => {
  const browser = await chromium.launch({ executablePath: process.env.MOBILE_CHROME })
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
    let status = 200
    const received = []
    await page.route("**/*", async route => {
      const req = route.request()
      if (req.method() === "GET") return route.fulfill({ contentType: "text/html", body: '<input type="file" multiple accept="image/*">' })
      const data = await new Response(req.postDataBuffer(), { headers: req.headers() }).formData()
      const file = data.get("file")
      const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
      received.push([file.type, meta.width, meta.height, file.size])
      await route.fulfill({ status, json: { url: "/uploads/example.jpg" } })
    })
    await page.goto("https://mobile.invalid/")
    const source = readFileSync(new URL("../src/lib/listing-photo.ts", import.meta.url), "utf8")
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    await page.evaluate(async src => { window.photos = await import(src) }, "data:text/javascript;base64," + Buffer.from(js).toString("base64"))
    const send = async (buffer, mimeType, name) => {
      await page.locator("input").setInputFiles({ name, mimeType, buffer })
      return page.evaluate(() => window.photos.sendListingPhoto(document.querySelector("input").files[0]).catch(e => e.message))
    }
    const large = await sharp(randomBytes(2400 * 1800 * 3), { raw: { width: 2400, height: 1800, channels: 3 } }).png().toBuffer()
    assert.ok(large.length > 10 * 1024 ** 2)
    assert.equal(await send(large, "image/png", "big.png"), "/uploads/example.jpg")
    assert.deepEqual(received[0].slice(0, 3), ["image/jpeg", 1920, 1440])
    assert.ok(received[0][3] < 10 * 1024 ** 2)
    const jpg = await sharp(large).resize(300).jpeg().toBuffer()
    assert.equal(await send(jpg, "application/octet-stream", "mobile"), "/uploads/example.jpg")
    assert.equal(received[1][0], "image/jpeg")
    assert.match(await send(Buffer.from("invalid"), "image/jpeg", "bad.jpg"), /JPG/)
    assert.match(await send(Buffer.from("0000ftypheic0000"), "image/heic", "bad.heic"), /HEIC/)
    assert.equal(received.length, 2)
    for (const [code, message] of [[401, /вход/], [413, /большой/], [429, /лимит/], [500, /Сервер/]]) {
      status = code
      assert.match(await send(jpg, "image/jpeg", "test.jpg"), message)
    }
  } finally {
    await browser.close()
  }
})
