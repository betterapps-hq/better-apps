/** Google Analytics, which loads only after a visitor accepts its cookies. */

/** The website's stream in Google Analytics. It's public: every page that counts visits carries it. */
export const measurementId = "G-QFTJC570N9"

/** The only address where visits count, so previews and local copies never ask or send anything. */
export const countedHost = "betterapps.io"

export const storageKey = "analytics-cookies"

const choices = ["accepted", "declined"] as const
type Choice = (typeof choices)[number]

/** Google's script sends nothing and sets no cookies while this is true on the page. */
const disabled = `ga-disable-${measurementId}` as const

declare global {
  interface Window {
    dataLayer?: unknown[]
    [disabled]?: boolean
  }
}

type CountedPage = Pick<Window, "document" | "location" | "dataLayer" | typeof disabled>

/** What the visitor chose, or nothing when they haven't yet or their browser blocks storage. */
export function readChoice(page: Pick<Window, "localStorage"> = window): Choice | undefined {
  try {
    const saved = page.localStorage.getItem(storageKey)
    return choices.find((choice) => choice === saved)
  } catch {
    return undefined
  }
}

export function saveChoice(choice: Choice, page: Pick<Window, "localStorage"> = window) {
  try {
    page.localStorage.setItem(storageKey, choice)
  } catch {
    // Without storage the choice lasts until the visitor leaves the page.
  }
}

/** Lines that expire Google's cookies, which it sets on the site's own domain and its parent. */
export function expiredCookies(cookies: string, host: string): string[] {
  const names = cookies
    .split(";")
    .map((cookie) => cookie.split("=")[0]?.trim() ?? "")
    .filter((name) => name === "_ga" || name.startsWith("_ga_"))
  return names.flatMap((name) => [`${name}=; Max-Age=0; Path=/`, `${name}=; Max-Age=0; Path=/; Domain=${host}`])
}

/** Loads Google Analytics and counts this page. Loading it again only lifts an earlier `stopAnalytics`. */
export function startAnalytics(page: CountedPage = window) {
  const loaded = page[disabled] !== undefined
  page[disabled] = false
  if (loaded) {
    return
  }

  const layer = (page.dataLayer ??= [])
  // Google's script only reads commands that arrive as an `arguments` object.
  function gtag(..._command: unknown[]) {
    // oxlint-disable-next-line prefer-rest-params
    layer.push(arguments)
  }
  gtag("set", "allow_google_signals", false)
  gtag("set", "allow_ad_personalization_signals", false)
  gtag("js", new Date())
  gtag("config", measurementId)

  const script = page.document.createElement("script")
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`
  page.document.head.append(script)
}

/** Stops counting and deletes the cookies, for a visitor who changes their mind. */
export function stopAnalytics(page: CountedPage = window) {
  if (page[disabled] !== undefined) {
    page[disabled] = true
  }
  for (const cookie of expiredCookies(page.document.cookie, page.location.hostname)) {
    page.document.cookie = cookie
  }
}
