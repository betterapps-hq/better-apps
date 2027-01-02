// Who else is in a page: their carets, what they've selected, their mice and what they're doing.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { minute, second } from "../../test/clock"
import { goAfter, pageText, pressKey, select, type } from "../../test/editing"
import { openElsewhere, type OtherTab } from "../../test/elsewhere"
import { corner, letter } from "../../test/layout"
import { addPage } from "../../test/openDay"
import { openPage, press, wait, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { user } from "../../test/user"
import { SocketEnd } from "../../test/workers/sockets"
import { isWriting } from "../people/person"

const day = setUpOpenDay()

/** Opens a page of six short lines as someone, with others in it too. */
async function openWith(others: Parameters<typeof openElsewhere>[0][], who = day.ada) {
  await addPage({ id: "open-day-order", title: "Running order" })
  const tabs: OtherTab[] = []
  for (const other of others) {
    const tab = openElsewhere(other, "open-day-order")
    // A page names people in the order they came in, so nobody comes in before the one ahead of them has.
    await waitFor(() => expect(tab.isIn()).toBe(true))
    tabs.push(tab)
  }
  await openPage("/pages/open-day-order", who)
  const text = await pageText()
  // Who's here has a connection of its own. Everyone sees everyone else once they've all joined.
  await waitFor(() => expect(tabs.map((tab) => tab.others("page").length)).toEqual(tabs.map(() => tabs.length)))
  return { text, tabs: tabs as [OtherTab, ...OtherTab[]] }
}

/** Let readers receive edits, but delay the writer's save receipts (wire tag 68). */
function holdReceipts() {
  const receipts: Array<() => void> = []
  const send = SocketEnd.prototype.send
  const delay = vi.spyOn(SocketEnd.prototype, "send").mockImplementation(function (this: SocketEnd, frame) {
    if (frame instanceof Uint8Array && frame[0] === 68) {
      receipts.push(() => {
        if (this.readyState === SocketEnd.OPEN) {
          send.call(this, frame)
        }
      })
    } else {
      send.call(this, frame)
    }
  })
  return {
    async confirm() {
      await waitFor(() => expect(receipts).toHaveLength(1))
      await act(async () => receipts.shift()!())
    },
    restore() {
      delay.mockRestore()
      for (const deliver of receipts) {
        deliver()
      }
    }
  }
}

/** Someone's caret, once it's drawn. */
const caretOf = async (name: string) => {
  const label = await waitFor(() => {
    const found = [...document.querySelectorAll(".caret-name")].find((each) => each.textContent === name)
    if (!found) {
      throw new Error(`${name}’s caret isn’t there.`)
    }
    return found
  })
  const mark = label.closest(".caret") as HTMLElement
  const place = mark.parentElement as HTMLElement
  return {
    mark,
    /** How many letters are before it on its line, and which line it's on, under the title. */
    at: () => [
      Number.parseFloat(place.style.getPropertyValue("--x")) / letter.width,
      Number.parseFloat(place.style.getPropertyValue("--y")) / letter.height
    ]
  }
}

describe("someone else's caret", () => {
  it("is where they write, and moves with the words around it", async () => {
    const { text, tabs } = await openWith([day.grace])
    await act(async () => tabs[0].goAfter("Eleven"))
    const caret = await caretOf("Grace")
    expect(caret.at()).toEqual(["Eleven".length, 2])

    await goAfter(text, "Ele")
    await type(text, "phants at ele")

    await waitFor(async () => expect((await caretOf("Grace")).at()).toEqual(["Elephants at eleven".length, 2]))
  })

  it("has their name for a moment, and at the end of a line for as long as they're there", async () => {
    const { tabs } = await openWith([day.grace])
    await act(async () => tabs[0].goAfter("Eleven"))
    const { mark } = await caretOf("Grace")
    expect(mark.dataset.named).toBe("true")
    await wait(3100)
    expect(mark.dataset.named).toBeUndefined()

    await act(async () => tabs[0].goAfter("She usually wins."))
    await wait(3100)

    expect((await caretOf("Grace")).mark.dataset.named).toBe("true")
  })

  it("shows what they've selected, on each line of it", async () => {
    const { tabs } = await openWith([day.grace])

    await act(async () => tabs[0].select("Noon: sandwiches"))
    await caretOf("Grace")
    const selected = () => document.querySelectorAll(".selected")
    expect(selected()).toHaveLength(1)

    await act(async () => tabs[0].selectFrom("doors open", "Eleven"))
    await waitFor(() => expect(selected()).toHaveLength(2))
  })

  it("shows bold words among them on the same line, in one piece", async () => {
    const { text, tabs } = await openWith([day.grace])
    await select(text, "sandwiches")
    await press("Bold")
    await waitFor(() => expect(tabs[0].html()).toContain("<strong>sandwiches</strong>"))

    await act(async () => tabs[0].selectFrom("Noon", "remembers"))

    await waitFor(() => expect(document.querySelectorAll(".selected")).toHaveLength(1))
    // It goes from the start of the line to the caret at its other end.
    const { mark, at } = await caretOf("Grace")
    expect((mark.parentElement as HTMLElement).style.getPropertyValue("--fixed-end")).toBe("0px")
    expect(at()).toEqual(["Noon: sandwiches, if Ada remembers".length, 3])
  })

  it("is gone once they've left", async () => {
    const { tabs } = await openWith([day.grace])
    await act(async () => tabs[0].goAfter("Eleven"))
    await caretOf("Grace")

    await act(async () => tabs[0].close())

    await waitFor(() => expect(document.querySelector(".caret-name")).toBeNull())
    expect(within(screen.getByRole("list", { name: "Who’s here" })).getAllByRole("listitem")).toHaveLength(1)
  })

  it("can be gone to when it's on a part of the page that isn't shown", async () => {
    const scrolled = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined)
    const { tabs } = await openWith([day.grace, day.dorothy])
    window.innerHeight = 200
    await act(async () => {
      // Line 6 is 100 pixels below the window, and line 4 is 40.
      tabs[0].goAfter("Five")
      tabs[1].goAfter("Two")
    })

    await press("Dorothy is further down")

    const twoIsAt = corner.top + 4 * letter.height
    expect(scrolled).toHaveBeenCalledWith({ top: twoIsAt - 100 })
    await act(async () => tabs[1].close())
    expect(await screen.findByRole("button", { name: "Grace is further down" })).toBeDefined()
  })

  it("can be gone to further up as well", async () => {
    const { tabs } = await openWith([day.grace])
    vi.spyOn(window, "scrollY", "get").mockReturnValue(150)
    act(() => void window.dispatchEvent(new Event("scroll")))

    await act(async () => tabs[0].goAfter("doors open"))

    expect(await screen.findByRole("button", { name: "Grace is further up" })).toBeDefined()
  })
})

describe("words someone else just wrote", () => {
  it("have their color until they've dried", async () => {
    const { text, tabs } = await openWith([day.grace])
    await act(async () => tabs[0].goAfter("Eleven"))
    await act(async () => tabs[0].write(" sharp"))

    const fresh = () => [...text.querySelectorAll<HTMLElement>(".fresh-ink")]
    await waitFor(() => expect(fresh().map((each) => each.textContent)).toEqual([" sharp"]))
    const color = /var\((--ink-\d+), var\(--ink\)\)/.exec(fresh()[0]?.getAttribute("style") ?? "")?.[1] ?? ""
    const sheet = text.closest<HTMLElement>(".sheet")
    // Grace joined the space second, so they write in the second color.
    await waitFor(() => expect(sheet?.style.getPropertyValue(color)).toBe("var(--teal)"))

    await wait(4 * second)
    expect(fresh()).toEqual([])
  })

  it("don't color the viewer's own", async () => {
    const { text } = await openWith([])
    await goAfter(text, "Eleven")
    await type(text, " sharp")

    expect(text.querySelector(".fresh-ink")).toBeNull()
  })
})

describe("the mouse of someone else", () => {
  it("is over the same words as in their own tab, with their name on it instead of on their caret", async () => {
    const { text, tabs } = await openWith([day.grace])
    const [grace] = tabs
    await act(async () => grace.goAfter("She usually wins."))
    expect((await caretOf("Grace")).mark.dataset.named).toBe("true")
    // Grace points at what Ada points at.
    const noon = screen.getByText(/^Noon/)
    const place = { clientX: 250, clientY: corner.top + 3 * letter.height + 10 }
    await user.pointer({ target: noon, coords: place })
    await waitFor(() => expect(grace.page.cursors.getSnapshot()).toHaveLength(1))
    const [{ place: over } = { place: null }] = grace.page.cursors.getSnapshot()
    await act(async () => grace.page.shareCursor(() => over))
    await wait(second)
    expect(document.querySelector(".pointer")).toBeNull()

    await act(async () => grace.page.update({ isPointing: true }))

    const pointer = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".pointer")
      expect(found?.textContent).toBe("Grace")
      return found as HTMLElement
    })
    const at = () => ["--x", "--y"].map((side) => Math.round(Number.parseFloat(pointer.style.getPropertyValue(side))))
    expect(at()).toEqual([place.clientX, place.clientY])
    expect((await caretOf("Grace")).mark.dataset.named).toBeUndefined()

    // The words above now take a line more.
    await goAfter(text, "at the front.")
    await type(text, " They have the list of names.")
    await wait(second)
    await waitFor(() => expect(at()).toEqual([place.clientX, place.clientY + letter.height]))
  })
})

describe("the viewer's own mouse and caret", () => {
  it("say which of the two they use", async () => {
    const { text, tabs } = await openWith([day.grace])
    const surface = screen.getByRole("main")
    const ada = () => tabs[0].others("page")[0]?.metadata
    const move = (by: number, buttons = 0) =>
      fireEvent.pointerMove(surface, { pointerType: "mouse", buttons, movementX: by, movementY: 0 })

    // The page scrolled under the mouse, which didn't move.
    move(0)
    await wait(second)
    expect(ada()?.isPointing).toBe(false)
    move(5)
    await waitFor(() => expect(ada()?.isPointing).toBe(true))

    await goAfter(text, "Eleven")
    await waitFor(() => expect(ada()).toMatchObject({ isPointing: false, caret: { at: expect.any(Number) as number } }))

    move(5)
    await waitFor(() => expect(ada()?.isPointing).toBe(true))
    fireEvent.pointerLeave(surface, { pointerType: "mouse" })
    await waitFor(() => expect(ada()?.isPointing).toBe(false))
  })

  it("moves the caret with each confirmed batch while the writer keeps typing", async () => {
    const {
      text,
      tabs: [grace]
    } = await openWith([day.grace])
    await goAfter(text, "Eleven")
    const caret = () => grace.beforeCaret("Ada Lovelace")
    await waitFor(() => expect(caret()).toBe("Eleven"))
    const receipts = holdReceipts()
    try {
      await type(text, "aaaaaa")
      await waitFor(() => expect(grace.sees().words).toContain("Elevena:"))
      await receipts.confirm()
      await waitFor(() => expect(caret()).toBe("Elevena"))
      expect(document.querySelector(".text-status")?.textContent).toBe("Saving…")
      await receipts.confirm()
      await waitFor(() => expect(caret()).toBe("Elevenaaaaaa"))
      expect(grace.sees().words).toContain("Elevenaaaaaa:")
    } finally {
      receipts.restore()
    }
  })

  it("keeps the caret beside the remaining words when Backspace repeats faster than saves", async () => {
    const {
      text,
      tabs: [grace]
    } = await openWith([day.grace])
    const line = "Five: switch it off, and count the visitors out."
    await goAfter(text, line)
    const caret = () => grace.beforeCaret("Ada Lovelace")
    await waitFor(() => expect(caret()).toBe(line))
    const receipts = holdReceipts()
    try {
      for (let i = 0; i < 5; i++) {
        // happy-dom leaves the DOM selection at the old offset after deleting a character.
        await goAfter(text, line.slice(0, line.length - i))
        await pressKey(text, "Backspace")
      }
      await waitFor(() => expect(grace.sees().words).toMatch(/visitors out$/))
      expect(caret()).toBe(line.slice(0, -1))
      await receipts.confirm()
      await waitFor(() => expect(grace.sees().words).toMatch(/the visitors$/))
      await receipts.confirm()
      await waitFor(() => expect(caret()).toBe(line.slice(0, -5)))
      expect(document.querySelector(".text-status")?.textContent).toBe("Saved")
    } finally {
      receipts.restore()
    }
  })

  it("share what's selected, from where it starts to where it ends", async () => {
    const { text, tabs } = await openWith([day.grace])

    await select(text, "sandwiches")

    await waitFor(() => expect(tabs[0].wordsOf("Ada Lovelace")).toBe("sandwiches"))
  })

  it("don't count as writing for someone who only reads", async () => {
    const { text, tabs } = await openWith([day.grace], day.katherine)

    await select(text, "sandwiches")

    await waitFor(() => expect(tabs[0].wordsOf("Katherine Johnson")).toBe("sandwiches"))
    expect(tabs[0].others("page").filter(isWriting)).toEqual([])
    expect(tabs[0].others("space")).toMatchObject([
      { name: "Katherine Johnson", metadata: { pageId: "open-day-order", caret: null } }
    ])
  })
})

describe("what the top of a page says", () => {
  const saying = () => document.querySelector(".people-status")?.textContent

  it("names everyone who's here, the viewer first", async () => {
    await openWith([day.dorothy, day.alan])

    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Who’s here" }))
          .getAllByRole("listitem")
          .map(wordsIn)
      ).toEqual(["Ada Lovelace (you)", "Dorothy Vaughan", "Alan Turing"])
    )
  })

  it("says who's typing, for as long as they are", async () => {
    const { text, tabs } = await openWith([day.grace, day.dorothy])
    await act(async () => {
      tabs[0].page.type()
      tabs[1].page.type()
    })
    await waitFor(() => expect(saying()).toBe("Grace and Dorothy are typing"))
    await act(async () => tabs[1].page.stopTyping())
    await waitFor(() => expect(saying()).toBe("Grace is typing"))
    await wait(20 * second)
    expect(saying()).toBe("")

    await goAfter(text, "Eleven")
    await type(text, "!")
    const ada = tabs[0].others("page").find(({ name }) => name === "Ada Lovelace")
    await waitFor(() => expect(tabs[0].page.typing.getSnapshot()).toMatchObject([{ personId: ada?.id }]))
  })

  it("says who's away, whose caret is put away too", async () => {
    const { tabs } = await openWith([day.grace])
    await act(async () => tabs[0].goAfter("Eleven"))
    await caretOf("Grace")

    // Nobody in this window has moved for a while, and Grace is in it as far as their tab knows.
    await wait(6 * minute)

    await waitFor(() => expect(saying()).toBe("Grace is away"))
    expect(document.querySelector(".caret-name")).toBeNull()
  })
})
