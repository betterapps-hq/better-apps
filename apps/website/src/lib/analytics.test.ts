import { describe, expect, it } from "vite-plus/test"
import { expiredCookies, measurementId, readChoice, saveChoice, startAnalytics, stopAnalytics } from "./analytics.ts"

const disabled = `ga-disable-${measurementId}` as const

/** As much of a browser window as the module touches. */
function fakePage(cookie = "") {
  const scripts: { src?: string }[] = []
  const written: string[] = []
  const document = {
    get cookie() {
      return cookie
    },
    set cookie(value: string) {
      written.push(value)
    },
    createElement: () => ({}),
    head: { append: (script: { src?: string }) => scripts.push(script) }
  }
  const page = { document, location: { hostname: "betterapps.io" } } as unknown as Parameters<
    typeof startAnalytics
  >[0] & {}
  return { page, scripts, written }
}

function fakeStorage() {
  const saved = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  }
  return { localStorage } as unknown as Window
}

describe("the visitor's choice", () => {
  it("is nothing until they answer, and is remembered after", () => {
    const page = fakeStorage()
    expect(readChoice(page)).toBeUndefined()
    saveChoice("declined", page)
    expect(readChoice(page)).toBe("declined")
    saveChoice("accepted", page)
    expect(readChoice(page)).toBe("accepted")
  })

  it("is nothing when the browser blocks storage", () => {
    const page = {
      get localStorage(): Storage {
        throw new Error("Blocked")
      }
    }
    expect(() => saveChoice("accepted", page)).not.toThrow()
    expect(readChoice(page)).toBeUndefined()
  })
})

describe("startAnalytics", () => {
  it("loads Google's script once, with the advertising features off", () => {
    const { page, scripts } = fakePage()
    startAnalytics(page)
    startAnalytics(page)

    expect(scripts.map(({ src }) => src)).toEqual([`https://www.googletagmanager.com/gtag/js?id=${measurementId}`])
    const commands = page.dataLayer?.map((command) => [...(command as Iterable<unknown>)])
    expect(commands).toEqual([
      ["set", "allow_google_signals", false],
      ["set", "allow_ad_personalization_signals", false],
      ["js", expect.any(Date)],
      ["config", measurementId]
    ])
  })

  it("counts again after a visitor declines and then accepts", () => {
    const { page, scripts } = fakePage()
    startAnalytics(page)
    stopAnalytics(page)
    expect(page[disabled]).toBe(true)
    startAnalytics(page)
    expect(page[disabled]).toBe(false)
    expect(scripts).toHaveLength(1)
  })
})

describe("stopAnalytics", () => {
  it("deletes Google's cookies and leaves the others", () => {
    const { page, written } = fakePage("_ga=GA1.1.1; theme=dark; _ga_ABC=GS2.1; _gallery=1")
    stopAnalytics(page)
    expect(written).toEqual(expiredCookies("_ga=1; _ga_ABC=1", "betterapps.io"))
    expect(written).toHaveLength(4)
  })

  it("lets a visitor who declined first accept later", () => {
    const { page, scripts } = fakePage()
    stopAnalytics(page)
    startAnalytics(page)
    expect(scripts).toHaveLength(1)
  })
})
