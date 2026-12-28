import { useEffect, useRef, useState } from "react"

/** What Cloudflare Turnstile puts on the page. */
interface Turnstile {
  render: (
    place: HTMLElement,
    options: { sitekey: string; size: "flexible"; callback: (token: string) => void; "expired-callback": () => void }
  ) => string
  remove: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY
const address = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"

async function loadTurnstile(): Promise<Turnstile> {
  if (!window.turnstile) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script")
      script.src = address
      script.onload = () => resolve()
      script.onerror = () => reject(new Error("The check that you’re a person didn’t load. Reload the page."))
      document.head.appendChild(script)
    })
  }
  return window.turnstile!
}

/**
 * Checks that someone is a person, where Turnstile is set up. The check shows in the element with `place` on it, and
 * `headers` prove it to the server.
 */
export function useBotCheck() {
  const place = useRef<HTMLDivElement>(null)
  const [token, setToken] = useState<string | null>(null)

  useEffect(() => {
    if (!siteKey) {
      return undefined
    }
    let isGone = false
    let shown: string | undefined
    void loadTurnstile().then((turnstile) => {
      if (!isGone && place.current) {
        shown = turnstile.render(place.current, {
          sitekey: siteKey,
          size: "flexible",
          callback: setToken,
          "expired-callback": () => setToken(null)
        })
      }
    }, console.error)
    return () => {
      isGone = true
      if (shown) {
        window.turnstile?.remove(shown)
      }
    }
  }, [])

  return {
    place,
    isOn: siteKey !== undefined,
    /** Whether there's nothing left to check. */
    isPerson: !siteKey || token !== null,
    headers: token ? { "x-captcha-response": token } : undefined
  }
}
