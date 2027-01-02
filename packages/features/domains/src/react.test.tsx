// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { browser } from "../test/browser"
import { domainsRepository } from "./react"

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

function rendered() {
  const view = browser()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={view.client}>{children}</BetterAppsProvider>
  )
  return { ...view, wrapper }
}

describe("useDomains", () => {
  it("loads on first use and shows what changes", async () => {
    const { wrapper, requests, hold } = rendered()
    const { result } = renderHook(() => domainsRepository.views.useDomains(), { wrapper })
    expect(result.current.state).toBe("loading")
    await waitFor(() => expect(result.current.state).toBe("ready"))
    expect(requests).toEqual(["GET /api/apps/domains"])
    expect(result.current.list?.subdomainZone).toBe("yourapp.com")
    const add = renderHook(() => domainsRepository.useAddDomain(), { wrapper })
    const check = renderHook(() => domainsRepository.useCheckDomain(), { wrapper })
    const { domain } = await act(() => add.result.current.mutateAsync({ kind: "subdomain", label: "acme" }))
    await waitFor(() => expect(result.current.domains.map((domain) => domain.hostname)).toEqual(["acme.yourapp.com"]))
    const release = hold("POST")
    const checking = check.result.current.mutateAsync({ domainId: domain.id })
    try {
      await waitFor(() => expect(result.current.calls[domain.id]).toBe("check"))
    } finally {
      release()
    }
    await act(() => checking)
    await waitFor(() => expect(result.current.calls).toEqual({}))
    expect(result.current.error).toBeNull()
  })
})

it("keeps dates and pending state when a headless write updates the mounted domain list", async () => {
  const { wrapper, client, hold } = rendered()
  const view = renderHook(() => domainsRepository.views.useDomains(), { wrapper })
  await waitFor(() => expect(view.result.current.state).toBe("ready"))
  const { addDomain, removeDomain } = domainsRepository.endpoints
  const { domain } = await act(() => addDomain.run(client, { kind: "subdomain", label: "acme" }))
  expectTypeOf(domain.createdAt).toBeString()
  await waitFor(() => expect(view.result.current.domains[0]?.createdAt).toBeInstanceOf(Date))
  expect(view.result.current.domains[0]?.verifiedAt).toBeInstanceOf(Date)
  expect(view.result.current.domains[0]?.lastCheckedAt).toBeNull()
  const release = hold("DELETE")
  const removing = removeDomain.run(client, { domainId: domain.id })
  try {
    await waitFor(() => expect(view.result.current.calls).toEqual({ [domain.id]: "remove" }))
  } finally {
    release()
    await act(() => removing)
  }
  await waitFor(() => expect(view.result.current.calls).toEqual({}))
  expect(view.result.current.domains).toEqual([])
})
