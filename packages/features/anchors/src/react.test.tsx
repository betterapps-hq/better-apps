// @vitest-environment happy-dom
import { act, configure, render, renderHook, waitFor } from "@testing-library/react"
import { useId, useRef, useState, type RefObject } from "react"
import { describe, expect, it, vi } from "vite-plus/test"
import { selectorFor } from "./dom.js"
import { useAnchorPosition } from "./react.js"

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

describe("selectorFor", () => {
  it("finds the same panel for someone who opened React's panels in another order", () => {
    function Panel({ name }: { name: string }) {
      return <p id={useId()}>{name}</p>
    }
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

  it("finds an element that mounts later, or takes another's place", async () => {
    let show: (body: string) => void = () => undefined
    // Mounts by itself, without drawing the component with the hook again.
    function Body({ root }: { root: RefObject<HTMLDivElement | null> }) {
      const [body, setBody] = useState("")
      show = setBody
      return body ? (
        <div key={body} ref={root}>
          <p id="total">{body}</p>
        </div>
      ) : null
    }
    const anchored = { anchorKind: "element", anchor: { selector: "#total" }, anchorVersion: null }
    function Pin() {
      const ref = useRef<HTMLDivElement>(null)
      const position = useAnchorPosition(anchored, ref)
      const text = position && position.status !== "detached" ? position.element.textContent : "none"
      return (
        <>
          <Body root={ref} />
          <output>{text}</output>
        </>
      )
    }
    render(<Pin />)
    const shown = () => document.querySelector("output")?.textContent
    expect(shown()).toBe("none")
    for (const body of ["first", "second", ""]) {
      act(() => show(body))
      await waitFor(() => expect(shown()).toBe(body || "none"))
    }
  })

  it("renders again only when the position changes", async () => {
    const root = document.createElement("main")
    root.innerHTML = '<p id="total">Total</p>'
    document.body.replaceChildren(root)
    const target = root.querySelector("#total") as Element
    const box = vi.spyOn(target, "getBoundingClientRect")
    const at = (left: number) => box.mockReturnValue({ left, top: 0, width: 10, height: 10 } as DOMRect)
    at(5)
    const thread = { anchorKind: "element", anchor: { selector: "#total" }, anchorVersion: null }
    const rendered = vi.fn<() => void>()
    const { result } = renderHook(() => {
      rendered()
      return useAnchorPosition(thread, useRef<Element | null>(root))
    })
    await waitFor(() => expect(result.current).toMatchObject({ x: 5 }))
    const before = rendered.mock.calls.length
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    // React may render once more before it finds the state is the same, and never after that.
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    expect(rendered.mock.calls.length).toBeLessThanOrEqual(before + 1)
    at(8)
    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    expect(result.current).toMatchObject({ x: 8 })
    target.remove()
    await waitFor(() => expect(result.current).toEqual({ status: "detached" }))
  })
})
