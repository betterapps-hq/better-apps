// @vitest-environment happy-dom
import { act, render, renderHook, waitFor } from "@testing-library/react"
import { useId, useRef } from "react"
import { describe, expect, it, vi } from "vite-plus/test"
import { selectorFor } from "./dom.js"
import { useAnchorPosition } from "./react.js"

function Panel({ name }: { name: string }) {
  return <p id={useId()}>{name}</p>
}

describe("selectorFor", () => {
  it("finds the same panel for someone who opened React's panels in another order", () => {
    const open = (order: string[]) => {
      const root = document.createElement("main")
      root.innerHTML = "<div></div><div></div>"
      for (const name of order) {
        render(<Panel name={name} />, { container: root.children[name === "Totals" ? 0 : 1] as Element })
      }
      return root
    }
    const mine = open(["Totals", "Notes"])
    const selector = selectorFor(mine.querySelector("p") as Element, mine)
    expect(open(["Notes", "Totals"]).querySelector(selector)?.textContent).toBe("Totals")
  })
})

describe("useAnchorPosition", () => {
  it("tracks an anchored record's position on the page", async () => {
    const root = document.createElement("main")
    root.innerHTML = '<p id="total">Total</p>'
    document.body.replaceChildren(root)
    const thread = { anchorKind: "element", anchor: { selector: "#total" }, anchorVersion: "v1" }
    const { result, rerender } = renderHook(
      ({ version, target }: { version: string; target: typeof thread | undefined }) => {
        const ref = useRef<Element | null>(root)
        return useAnchorPosition(target, ref, version)
      },
      { initialProps: { version: "v1", target: thread as typeof thread | undefined } }
    )
    await waitFor(() => expect(result.current).toMatchObject({ status: "attached" }))
    const spy = vi.fn<() => void>()
    window.addEventListener("resize", spy)
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    rerender({ version: "v2", target: thread })
    await waitFor(() => expect(result.current).toMatchObject({ status: "outdated" }))
    rerender({ version: "v2", target: undefined })
    await waitFor(() => expect(result.current).toBeNull())
    window.removeEventListener("resize", spy)
  })
})
