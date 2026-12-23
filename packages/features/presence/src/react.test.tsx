// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, cleanup, render, screen } from "@testing-library/react"
import { StrictMode, useRef, useState, type ReactNode, type RefObject } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { invoice, setup, type Page } from "../test/app.js"
import { browser } from "../test/browser.js"
import type { AppPresenceTypes } from "./client.js"
import { useCursors, usePresence, useTextSelections, useTyping } from "./react.js"

type Types = AppPresenceTypes<ReturnType<typeof setup>["app"]>

const tick = async (ms = 120) => act(async () => vi.advanceTimersByTimeAsync(ms))
const nothing = { selectedRows: [], activeField: null }

/** A page Ada has open, with Bob in the room to see it. */
async function page(ui: ReactNode, rules: Parameters<typeof setup>[0] = {}) {
  const server = setup(rules)
  const ada = browser(server, { userId: "ada" })
  const view = render(<BetterAppsProvider client={ada.client}>{ui}</BetterAppsProvider>)
  const bob = await server.enter({ userId: "bob" })
  await tick()
  return { server, ada, view, bob, seen: () => bob.others()[0] }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-05T09:00:00Z") })
  vi.spyOn(document, "hasFocus").mockReturnValue(false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("usePresence", () => {
  function Header({ onRender }: { onRender?: () => void }) {
    onRender?.()
    const { me, others, update, connection, error } = usePresence<Types["invoice"]>(invoice, { metadata: nothing })
    const editor = others.find((person) => person.metadata?.activeField === "due")
    return (
      <header>
        <p data-testid="state">{[connection, me?.name, me?.metadata?.activeField, error?.code].join(",")}</p>
        <p data-testid="others">{others.map(({ name }) => name).join(",")}</p>
        <button type="button" onClick={() => update({ activeField: "due" })}>
          {editor ? `${editor.name} is editing` : "Edit"}
        </button>
      </header>
    )
  }
  const text = (id: string) => screen.getByTestId(id).textContent

  it("shows who's here and shares this tab's values", async () => {
    const { bob, seen, view } = await page(
      <StrictMode>
        <Header />
      </StrictMode>
    )
    expect(text("state")).toBe("open,Ada Lovelace,,")
    expect(text("others")).toBe("Bob Babbage")
    expect(seen()?.metadata).toEqual(nothing)
    bob.send({ metadata: { seq: 1, value: { ...nothing, activeField: "due" } } })
    await tick()
    expect(screen.getByRole("button").textContent).toBe("Bob Babbage is editing")
    act(() => screen.getByRole("button").click())
    expect(text("state")).toBe("open,Ada Lovelace,due,")
    await tick()
    expect(seen()?.metadata).toEqual({ ...nothing, activeField: "due" })
    view.unmount()
    await tick()
    expect(bob.others()).toEqual([])
  })

  it("shows nobody on the server", () => {
    const { client } = browser(setup(), { userId: "ada" })
    const html = renderToString(
      <BetterAppsProvider client={client}>
        <Header />
      </BetterAppsProvider>
    )
    expect(html).toContain("connecting,,,")
  })

  it("isn't drawn again for a cursor, a selection or a key", async () => {
    const onRender = vi.fn<() => void>()
    const { bob } = await page(<Header onRender={onRender} />)
    const before = onRender.mock.calls.length
    const place = { kind: "element", value: { selector: "#a" } }
    bob.send({ cursor: { ...place, at: 2, since: 1 }, selection: { ...place, kind: "text" }, typing: "" })
    await tick()
    expect(onRender).toHaveBeenCalledTimes(before)
  })

  it("moves to another record's room", async () => {
    function Invoice({ id }: { id: string }) {
      const { others } = usePresence<Types["invoice"]>({ subjectType: "invoice", subjectId: id })
      return <p data-testid="others">{others.map(({ name }) => name).join(",")}</p>
    }
    const { view, ada, bob } = await page(<Invoice id="inv-1" />)
    expect(text("others")).toBe("Bob Babbage")
    view.rerender(
      <BetterAppsProvider client={ada.client}>
        <Invoice id="inv-2" />
      </BetterAppsProvider>
    )
    expect(text("others")).toBe("")
    await tick()
    expect(bob.others()).toEqual([])
  })

  it("starts each record's room with that record's values, and only the first ones it's given", async () => {
    function Invoice({ id, field }: { id: string; field: string }) {
      const metadata = { selectedRows: [], activeField: field }
      const { me } = usePresence<Types["invoice"]>({ subjectType: "invoice", subjectId: id }, { metadata })
      return <p data-testid="field">{me?.metadata?.activeField}</p>
    }
    const { view, ada } = await page(<Invoice id="inv-1" field="due" />)
    const show = async (invoice: ReactNode) => {
      view.rerender(<BetterAppsProvider client={ada.client}>{invoice}</BetterAppsProvider>)
      await tick()
    }
    expect(text("field")).toBe("due")
    await show(<Invoice id="inv-1" field="total" />)
    expect(text("field")).toBe("due")
    await show(<Invoice id="inv-2" field="notes" />)
    expect(text("field")).toBe("notes")
  })
})

describe("on the page", () => {
  /** Gives an element a box, since this DOM has no layout. */
  const place = (element: Element, box: { left: number; top: number; width: number; height: number }) =>
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(box as DOMRect)

  function Cursors() {
    const ref = useRef<HTMLDivElement>(null)
    const cursors = useCursors<Types["invoice"]>(invoice, ref)
    return (
      <div ref={ref} data-testid="page">
        <p id="total">Total</p>
        {cursors.map(({ person, x, y }) => (
          <span key={person.id} data-testid="cursor">{`${person.name} ${x},${y}`}</span>
        ))}
      </div>
    )
  }
  const move = (target: Element, clientX: number, clientY: number, pointerType = "mouse") =>
    act(() =>
      target.dispatchEvent(
        Object.assign(new Event("pointermove", { bubbles: true }), { clientX, clientY, pointerType })
      )
    )

  it("shares a cursor on the element under it, and draws others' where they are here", async () => {
    const { bob, seen } = await page(<Cursors />)
    const [root, total] = [screen.getByTestId("page"), document.querySelector("#total") as Element]
    place(root, { left: 10, top: 10, width: 400, height: 200 })
    place(total, { left: 50, top: 30, width: 100, height: 20 })
    move(total, 100, 35)
    await tick()
    expect(seen()?.cursor).toMatchObject({
      kind: "element",
      value: { selector: "#total", offset: { x: 0.5, y: 0.25 } }
    })
    move(root, 210, 110)
    await tick()
    expect(seen()?.cursor).toMatchObject({ value: { selector: ":scope", offset: { x: 0.5, y: 0.5 } } })
    move(total, 60, 35, "touch")
    await tick()
    expect(seen()?.cursor).toMatchObject({ value: { selector: ":scope" } })
    act(() => root.dispatchEvent(new Event("pointerleave")))
    await tick()
    expect(seen()?.cursor).toBeNull()

    const cursor = (selector: string) => ({
      kind: "element",
      value: { selector, offset: { x: 1, y: 0.5 } },
      at: 2,
      since: 1
    })
    bob.send({ cursor: cursor("#total") })
    await tick()
    expect(screen.getByTestId("cursor").textContent).toBe("Bob Babbage 140,30")
    place(total, { left: 60, top: 30, width: 100, height: 20 })
    act(() => window.dispatchEvent(new Event("resize")))
    expect(screen.getByTestId("cursor").textContent).toBe("Bob Babbage 150,30")
    bob.send({ cursor: cursor("#only-on-bobs-page") })
    await tick()
    expect(screen.queryByTestId("cursor")).toBeNull()
  })

  it("works on an element that mounts later, or takes another's place", async () => {
    let show: (body: string) => void = () => undefined
    // Mounts by itself, as a part of the page that loads does, without drawing the component with the hook again.
    function Body({ root }: { root: RefObject<HTMLDivElement | null> }) {
      const [body, setBody] = useState("")
      show = setBody
      return body ? (
        <div key={body} ref={root} data-testid="page">
          <p id="total">{body}</p>
        </div>
      ) : null
    }
    function Invoice() {
      const ref = useRef<HTMLDivElement>(null)
      const cursors = useCursors<Types["invoice"]>(invoice, ref)
      return (
        <>
          <Body root={ref} />
          {cursors.map(({ person, x, y }) => (
            <span key={person.id} data-testid="cursor">{`${x},${y}`}</span>
          ))}
        </>
      )
    }
    const { bob, seen } = await page(<Invoice />)
    bob.send({ cursor: { kind: "element", value: { selector: "#total", offset: { x: 0, y: 0 } }, at: 2, since: 1 } })
    await tick()
    expect(screen.queryByTestId("cursor")).toBeNull()
    for (const body of ["first", "second"]) {
      await act(async () => show(body))
      await tick()
      expect(screen.getByTestId("cursor").textContent).toBe("0,0")
      expect(seen()?.cursor ?? null).toBeNull()
      move(document.querySelector("#total") as Element, 5, 5)
      await tick()
      expect(seen()?.cursor).toMatchObject({ value: { selector: "#total" } })
    }
    await act(async () => show(""))
    await tick()
    expect(screen.queryByTestId("cursor")).toBeNull()
    expect(seen()?.cursor).toBeNull()
  })

  it("shares nothing while the room doesn't send it", async () => {
    const { ada } = await page(<Cursors />, { sends: {} })
    const send = vi.spyOn(ada.sockets[0] as { send(data: string): void }, "send")
    move(document.querySelector("#total") as Element, 100, 35)
    await tick()
    expect(send).not.toHaveBeenCalled()
  })

  it("shares selected words, and quotes others' from its own copy", async () => {
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([
      { left: 0, top: 0, width: 50, height: 10 }
    ] as unknown as DOMRectList)
    function Selections() {
      const ref = useRef<HTMLDivElement>(null)
      const selections = useTextSelections<Types["invoice"]>(invoice, ref)
      return (
        <>
          <div ref={ref}>
            <p id="note">Pay within thirty days</p>
          </div>
          {selections.map(({ person, text, rects, anchor }) => (
            <q key={person.id}>{`${person.name}: ${text} (${rects.length}, ${anchor.kind})`}</q>
          ))}
        </>
      )
    }
    const { bob, seen } = await page(<Selections />)
    const words = document.querySelector("#note")?.firstChild as Text
    const selection = document.getSelection() as Selection
    act(() => {
      selection.setBaseAndExtent(words, 4, words, 17)
      document.dispatchEvent(new Event("selectionchange"))
    })
    await tick()
    const shared = seen()?.selection
    expect(shared).toMatchObject({ kind: "text", value: { selector: "#note", start: 4, end: 17 } })
    bob.send({ selection: shared ?? null })
    await tick()
    expect(document.querySelector("q")?.textContent).toBe("Bob Babbage: within thirty (1, text)")
    // After an edit, the words there aren't the ones Bob selected.
    await act(async () => void (words.data = "Pay within twenty days"))
    expect(document.querySelector("q")).toBeNull()
    act(() => {
      selection.removeAllRanges()
      document.dispatchEvent(new Event("selectionchange"))
    })
    await tick()
    expect(seen()?.selection).toBeNull()
  })
})

describe("useTyping", () => {
  function Composer({ thread }: { thread: string }) {
    const { people, onInput, stop } = useTyping<Types["invoice"]>(invoice, thread)
    return (
      <form onSubmit={(event) => (event.preventDefault(), stop())}>
        <textarea onInput={onInput} />
        <p>{people.map(({ name }) => name).join(",")}</p>
        <button type="submit">Send</button>
      </form>
    )
  }
  const typists = () => document.querySelector("p")?.textContent
  const typingOf = (page: Page) => page.messages.flatMap(({ changes = [] }) => changes).at(-1)?.typing

  it("shows who types in the same place, and says when this person does", async () => {
    const { bob } = await page(<Composer thread="one" />)
    bob.send({ typing: "two" })
    await tick()
    expect(typists()).toBe("")
    bob.send({ typing: "one" })
    await tick()
    expect(typists()).toBe("Bob Babbage")
    await tick(4000)
    expect(typists()).toBe("")
    act(() => document.querySelector("textarea")?.dispatchEvent(new Event("input", { bubbles: true })))
    await tick()
    expect(typingOf(bob)).toBe("one")
    act(() => screen.getByRole("button").click())
    await tick()
    expect(typingOf(bob)).toBeNull()
  })
})
