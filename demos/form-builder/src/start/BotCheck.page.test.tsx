import { act, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vite-plus/test"
import { currentBrowser } from "../../test/browser"
import { openPage, press, isShown, type } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"

// The page reads this once, when it loads.
vi.hoisted(() => vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "a-site-key"))

startWithSamples()

interface Check {
  sitekey: string
  callback: (token: string) => void
  "expired-callback": () => void
}

const remove = vi.fn<() => void>()
let check: Check | undefined

beforeEach(() => {
  check = undefined
  Object.assign(window, {
    turnstile: {
      render: (_place: HTMLElement, options: Check) => {
        check = options
        return "check-1"
      },
      remove
    }
  })
})

async function fillIn() {
  await type("Your name", "Robin Vale")
  await type("Email", "robin@example.com")
  await type("Password", "a long enough password")
}

it("makes an account once Cloudflare says someone is a person", async () => {
  await openPage("/sign-up")
  await fillIn()
  await waitFor(() => expect(check?.sitekey).toBe("a-site-key"))
  await press("Create account")
  expect(await isShown("Wait for the check that you’re a person, and try again.")).toBe(true)
  const proofs: (string | null)[] = []
  currentBrowser().answerFirst = ({ url, headers }) => {
    if (url.includes("/sign-up/")) {
      proofs.push(headers.get("x-captcha-response"))
    }
    return undefined
  }
  act(() => check?.callback("a-token"))
  act(() => check?.["expired-callback"]())
  act(() => check?.callback("another-token"))
  await press("Create account")
  await waitFor(() => expect(proofs).toEqual(["another-token"]))
  await screen.findByRole("heading", { name: "Who are your forms from?" })
  expect(remove).toHaveBeenCalledWith("check-1")
})

it("loads the check from Cloudflare", async () => {
  delete (window as { turnstile?: object }).turnstile
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const scripts: HTMLScriptElement[] = []
  const append = document.head.appendChild.bind(document.head)
  // The script itself never gets on the page, so nothing leaves for Cloudflare.
  const add = vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    if (node instanceof HTMLScriptElement && node.src.startsWith("https://challenges.cloudflare.com/")) {
      scripts.push(node)
      return node
    }
    return append(node)
  })
  await openPage("/sign-up")
  await screen.findByRole("heading", { level: 1 })
  expect(scripts).toHaveLength(1)
  scripts[0]!.onerror?.(new Event("error"))
  await waitFor(() =>
    expect(errors).toHaveBeenCalledWith(new Error("The check that you’re a person didn’t load. Reload the page."))
  )
  add.mockRestore()
  errors.mockRestore()
})
