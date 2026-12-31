// Someone's browser: where it is and its cookies.
import { appOrigin } from "./origins"

export interface Browser {
  /** The site the page is on. */
  origin: string
  /** The cookies of that site. A page can't read the ones for the server only, as in any browser. */
  cookies: Map<string, string>
  /** Answers a request in the site's place, such as while it's down. */
  answerFirst?: ((request: Request) => Response | undefined | Promise<Response | undefined>) | undefined
  /** The network it's on, as Cloudflare tells the site. */
  network?: string
  /** The addresses the page left for, with a full load. */
  wentTo: string[]
  /** The status the last page had, when it wasn't 200. */
  status?: number
}

let browser: Browser = { origin: appOrigin, cookies: new Map(), wentTo: [] }

/** Opens a new browser, without cookies. */
export function newBrowser(origin = appOrigin): Browser {
  browser = { origin, cookies: new Map(), wentTo: [] }
  return browser
}

export const currentBrowser = (): Browser => browser

/** What a browser sends with each request. */
export function requestHeaders(): Record<string, string> {
  const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
  return {
    origin: browser.origin,
    ...(cookie && { cookie }),
    ...(browser.network && { "cf-connecting-ip": browser.network })
  }
}

/** Keeps the cookies that an answer brings. */
export function keepCookies(response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line) ?? []
    if (name && value && !/max-age=0/i.test(line)) {
      browser.cookies.set(name, value)
    } else if (name) {
      browser.cookies.delete(name)
    }
  }
}
