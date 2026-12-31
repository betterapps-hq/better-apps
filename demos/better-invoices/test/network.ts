// The network between the open page and the app's server, with the trouble it can have.
import { currentVisitor, track } from "./visitor"

interface Trouble {
  method: string
  path: RegExp
  meet(request: Request): Promise<Response | null>
  /** Ends it, for requests that wait on it too. */
  end?(): void
}

let troubles: Trouble[] = []

/** Ends every trouble, so the next test starts without any. */
export function clearTroubles(): void {
  troubles.forEach((trouble) => trouble.end?.())
  troubles = []
}

const lost = () => new TypeError("Failed to fetch")

/** What the page gets for a request, as `fetch` gives it. */
export async function answer(address: string | URL | Request, init?: RequestInit): Promise<Response> {
  const visitor = currentVisitor()
  const request = visitor.request(address, init)
  const { pathname } = new URL(request.url)
  const trouble = troubles.find(({ method, path }) => method === request.method && path.test(pathname))
  return (trouble && (await track(trouble.meet(request)))) ?? visitor.send(address, init)
}

/** Where opening an address leads, through any short links, in the browser of whoever is looking. */
export async function follow(address: string): Promise<string> {
  let url = new URL(address, window.location.href)
  while (url.pathname.startsWith("/s/")) {
    const response = await answer(url)
    url = new URL(response.headers.get("location") ?? "", url)
  }
  return url.href
}

/** Loses every request like this one from now on, until `mend` is called. */
export function lose(method: string, path: RegExp) {
  const trouble: Trouble = { method, path, meet: async () => Promise.reject(lost()) }
  troubles.push(trouble)
  return {
    mend() {
      troubles = troubles.filter((other) => other !== trouble)
    }
  }
}

/** Holds back every request like this one until they're let go or fail, and counts them. */
export function hold(method: string, path: RegExp) {
  const { promise, resolve, reject } = Promise.withResolvers<null>()
  // It may never be waited for.
  promise.catch(() => undefined)
  const held = { count: 0, letGo: () => resolve(null), fail: () => reject(lost()) }
  troubles.push({
    method,
    path,
    async meet() {
      held.count += 1
      return promise
    },
    end: held.fail
  })
  return held
}

/** Answers every request like this one with something else, such as a server's error page. */
export function replace(method: string, path: RegExp, response: () => Response): void {
  troubles.push({ method, path, meet: async () => response() })
}
