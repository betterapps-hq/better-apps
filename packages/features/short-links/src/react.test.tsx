// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import { createBetterAppsClient } from "better-apps/client"
import type { ReactNode } from "react"
import { describe, expect, it } from "vite-plus/test"
import { browser } from "../test/browser.js"
import { shortLinksHttp } from "./http.js"
import { useLinks, useNeedsSignIn, useShortLinks } from "./react.js"

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const

function rendered() {
  const view = browser("ada")
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={view.client}>{children}</BetterAppsProvider>
  )
  return { ...view, wrapper }
}

describe("short links hooks", () => {
  it("share one short links client per Better Apps client", () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => [useShortLinks(), useShortLinks()], { wrapper })
    expect(result.current[0]).toBe(result.current[1])
  })

  it("load a record's links on first use, once, and show links made through the client", async () => {
    const { api, as, requests, wrapper } = rendered()
    await api.create({ target: inv1 }, as("ada"))
    const { result } = renderHook(() => ({ first: useLinks(inv1), second: useLinks(inv1) }), { wrapper })
    await waitFor(() => expect(result.current.first.state).toBe("ready"))
    expect(requests).toEqual(["GET /api/apps/short-links"])
    expect(result.current.second.links).toHaveLength(1)
    await act(async () => {
      await result.current.first.client.create({ target: inv1 })
    })
    expect(result.current.second.links).toHaveLength(2)
    await act(async () => {
      await result.current.first.loadMore()
    })
    expect(requests).toEqual(["GET /api/apps/short-links", "POST /api/apps/short-links"])
  })

  it("tell a page that a link the visitor opened is waiting for sign-in, asking once for each record", async () => {
    const requests: string[] = []
    // A stand-in for the server, since happy-dom's requests don't carry cookies. The client's test asks the real one.
    const client = createBetterAppsClient({
      baseURL: "https://app.test",
      http: { shortLinks: shortLinksHttp },
      fetch: async (url) => {
        requests.push(url)
        return Response.json({ needsSignIn: true })
      }
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
    )
    const { result } = renderHook(() => [useNeedsSignIn(inv1), useNeedsSignIn({ ...inv1 })], { wrapper })
    expect(result.current[0]?.needsSignIn).toBe(false)
    await waitFor(() => expect(result.current[1]).toEqual({ needsSignIn: true, state: "ready", error: null }))
    expect(requests).toEqual(["https://app.test/api/apps/short-links/subjects/invoice/inv-1/access"])
  })
})
