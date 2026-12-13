// A referrer is an attribution hint, never proof of identity or a reward trigger.
export function searchEntry(referrer: string) {
  try {
    const { protocol, hostname } = new URL(referrer)
    return /^https?:$/.test(protocol) && /(^|\.)(google\.(com|ru|kz|by|co\.uk|de|com\.tr)|yandex\.(ru|com|by|kz|uz|com\.tr)|ya\.ru|bing\.com|go\.mail\.ru|duckduckgo\.com)$/i.test(hostname)
  } catch {
    return false
  }
}

export function searchSignup(saved: string | null) {
  try {
    const entry = JSON.parse(saved || "null")
    return !entry?.utmSource && typeof entry?.referer === "string" && searchEntry(entry.referer)
  } catch {
    return false
  }
}
