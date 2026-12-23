// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { elementAnchorFor, resolveAnchor, resolveText, selectorFor, textAnchorFor } from "./dom.js"
import { textAnchor } from "./index.js"

function page(html: string) {
  const root = document.createElement("main")
  root.innerHTML = html
  document.body.replaceChildren(root)
  return root
}

function place(element: Element, box: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("selectorFor", () => {
  it("prefers a unique id, then a unique data attribute that names the element, then a position under the nearest one", () => {
    const root = page(`
      <section id="totals"><p>Subtotal</p><p id="tax">Tax</p><p data-line-id="3">Total</p></section>
      <ul data-testid="items"><li>One</li><li>Two</li></ul>
      <div><p>Loose</p><p>Second</p></div>
      <p id="dup">A</p><p id="dup">B</p><p id="has.dot">C</p><p data-id='a"b'>D</p>
    `)
    const pick = (selector: string, index = 0) => root.querySelectorAll(selector)[index] as Element
    expect(selectorFor(pick("#tax"), root)).toBe("#tax")
    expect(selectorFor(pick("[data-line-id]"), root)).toBe('[data-line-id="3"]')
    expect(selectorFor(pick("li", 1), root)).toBe('[data-testid="items"] > li:nth-of-type(2)')
    expect(selectorFor(pick("section p"), root)).toBe("#totals > p:nth-of-type(1)")
    expect(selectorFor(pick("div p", 1), root)).toBe(":scope > div > p:nth-of-type(2)")
    // A duplicated id isn't unique, so its position is used.
    expect(selectorFor(pick("p", 6), root)).toBe(":scope > p:nth-of-type(2)")
    expect(selectorFor(pick("p", 7), root)).toBe(":scope > p:nth-of-type(3)")
    expect(selectorFor(pick("p", 8), root)).toBe(":scope > p:nth-of-type(4)")
    for (const element of [pick("li", 1), pick("section p"), pick("div p", 1)]) {
      expect(root.querySelector(selectorFor(element, root))).toBe(element)
    }
  })

  it("finds an element by its place under the root, not a deeper one that comes first", () => {
    const root = page("<section><p>Nested one</p><p>Nested two</p></section><p>One</p><p>Two</p>")
    const second = root.children[2] as Element
    expect(root.querySelector(selectorFor(second, root))?.textContent).toBe("Two")
  })

  it("names the root itself", () => {
    const root = page("<p>One</p>")
    expect(selectorFor(root, root)).toBe(":scope")
  })

  it.each([
    {
      state: "the current link",
      mine: '<a data-status="active">Invoices</a><a>People</a>',
      theirs: '<a>Invoices</a><a data-status="active">People</a>'
    },
    {
      state: "an open panel",
      mine: '<a data-state="open">Invoices</a><a data-state="closed">People</a>',
      theirs: '<a data-state="closed">Invoices</a><a data-state="closed">People</a>'
    },
    {
      state: "a highlighted parent",
      mine: '<p data-highlighted=""><a>Invoices</a></p><p><a>People</a></p>',
      theirs: '<p><a>Invoices</a></p><p data-highlighted=""><a>People</a></p>'
    },
    {
      state: "a generated id",
      mine: '<a id="_r_0_">Invoices</a><a id="_r_1_">People</a>',
      theirs: '<a id="_r_1_">Invoices</a><a id="_r_0_">People</a>'
    },
    {
      state: "an id built around a generated one",
      mine: '<a id="radix-_r_0_-trigger">Invoices</a><a id="radix-_r_1_-trigger">People</a>',
      theirs: '<a id="radix-_r_1_-trigger">Invoices</a><a id="radix-_r_0_-trigger">People</a>'
    },
    {
      state: "a generated id in a data attribute",
      mine: '<a data-item-id=":r0:">Invoices</a><a data-item-id=":r1:">People</a>',
      theirs: '<a data-item-id=":r1:">Invoices</a><a data-item-id=":r0:">People</a>'
    }
  ])("finds the same element for someone whose page has $state elsewhere", ({ mine, theirs }) => {
    const root = page(mine)
    const selector = selectorFor(root.querySelector("a") as Element, root)
    expect(page(theirs).querySelector(selector)?.textContent).toBe("Invoices")
  })

  it.each(["cost_r_d_total", "fiscal_year_2024_total", "_private"])("uses an id the app wrote, such as %s", (id) => {
    const root = page(`<p id="${id}">Total</p>`)
    expect(selectorFor(root.querySelector("p") as Element, root)).toBe(`#${id}`)
  })

  it("uses other data attributes only when the app names them", () => {
    const root = page('<dl data-list="details"><dd data-field="due">Friday</dd><dd>Net 30</dd></dl>')
    const due = root.querySelector("dd:first-child") as Element
    const terms = root.querySelector("dd:last-child") as Element
    expect(selectorFor(due, root)).toBe(":scope > dl > dd:nth-of-type(1)")
    expect(selectorFor(due, root, { attributes: ["data-field"] })).toBe('[data-field="due"]')
    expect(selectorFor(terms, root, { attributes: ["data-list"] })).toBe('[data-list="details"] > dd:nth-of-type(2)')
    expect(elementAnchorFor(due, root, undefined, { attributes: ["data-field"] }).selector).toBe('[data-field="due"]')
  })
})

describe("resolveAnchor", () => {
  it("places a pin inside its element, relative to the root", () => {
    const root = page('<p id="total">Total</p>')
    place(root, { left: 100, top: 50, width: 800, height: 600 })
    place(root.querySelector("#total") as Element, { left: 300, top: 150, width: 200, height: 40 })
    const thread = {
      anchorKind: "element",
      anchor: { selector: "#total", offset: { x: 0.5, y: 1 } },
      anchorVersion: "v1"
    }
    expect(resolveAnchor(thread, root, "v1")).toMatchObject({ status: "attached", x: 300, y: 140 })
    expect(resolveAnchor(thread, root)).toMatchObject({ status: "attached" })
    expect(resolveAnchor(thread, root, "v2")).toMatchObject({ status: "outdated", x: 300 })
    expect(resolveAnchor({ ...thread, anchor: { selector: "#total" } }, root)).toMatchObject({ x: 200, y: 100 })
  })

  it("places a pin on the root itself", () => {
    const root = page("<p>One</p>")
    place(root, { left: 100, top: 50, width: 800, height: 600 })
    const thread = { anchorKind: "element", anchor: { selector: ":scope", offset: { x: 0.25, y: 0.5 } } }
    expect(resolveAnchor({ ...thread, anchorVersion: null }, root)).toEqual({
      status: "attached",
      element: root,
      x: 200,
      y: 300
    })
  })

  it("finds a stored anchor by any id or data attribute", () => {
    const root = page(
      '<ul data-list="items"><li>One</li><li data-line="3">Two</li></ul><a data-status="active">Now</a><p id="_r_0_">Panel</p>'
    )
    const found = (selector: string) => {
      const resolution = resolveAnchor({ anchorKind: "element", anchor: { selector }, anchorVersion: null }, root)
      return resolution?.status === "attached" ? resolution.element.textContent : resolution
    }
    expect(found('[data-line="3"]')).toBe("Two")
    expect(found('[data-list="items"] > li:nth-of-type(1)')).toBe("One")
    expect(found('[data-status="active"]')).toBe("Now")
    expect(found("#_r_0_")).toBe("Panel")
  })

  it("reports threads it can't place, and ignores threads on the whole subject", () => {
    const root = page('<p class="total">Total</p>')
    const thread = (anchor: unknown, anchorKind = "element") => ({ anchorKind, anchor, anchorVersion: null })
    expect(resolveAnchor({ anchorKind: null, anchor: null, anchorVersion: null }, root)).toBeNull()
    expect(resolveAnchor(thread({ selector: "#gone" }), root)).toEqual({ status: "detached" })
    expect(resolveAnchor(thread({ selector: ".total" }), root)).toEqual({ status: "detached" })
    expect(resolveAnchor(thread(null), root)).toEqual({ status: "detached" })
    expect(resolveAnchor(thread({ x: 1 }, "region"), root)).toEqual({ status: "detached" })
  })
})

describe("elementAnchorFor", () => {
  it("records the element, the point inside it and the viewport", () => {
    const root = page('<p id="total">Total</p>')
    const element = root.querySelector("#total") as Element
    place(element, { left: 100, top: 100, width: 300, height: 0 })
    expect(elementAnchorFor(element, root, { clientX: 200, clientY: 500 })).toEqual({
      selector: "#total",
      offset: { x: 0.333, y: 0 },
      viewport: { width: window.innerWidth, height: window.innerHeight }
    })
    expect(elementAnchorFor(element, root, { clientX: 900, clientY: 0 }).offset).toEqual({ x: 1, y: 0 })
    expect(elementAnchorFor(element, root)).not.toHaveProperty("offset")
  })
})

describe("text anchors", () => {
  /** Selects from one text node to another, by the text each starts or ends at. */
  function select(root: Element, from: string, to: string): Range {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.data.includes(from)) {
        range.setStart(node, node.data.indexOf(from))
      }
      if (node.data.includes(to)) {
        range.setEnd(node, node.data.indexOf(to) + to.length)
        return range
      }
    }
    throw new Error(`There's no "${to}".`)
  }

  /** Gives every range one box, since this DOM has no layout. */
  const layOut = (...boxes: { left: number; top: number; width: number; height: number }[]) =>
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue(boxes as unknown as DOMRectList)

  const invoice = `<h1>Invoice</h1><p id="note">Pay <b>within thirty</b> days, please.</p><p>Thank you</p>`

  it("find the same words again, with the lines they're on", async () => {
    const root = page(invoice)
    place(root, { left: 100, top: 50, width: 800, height: 600 })
    const anchor = textAnchorFor(select(root, "within", "days"), root)
    expect(anchor).toMatchObject({ selector: "#note", start: 4, end: 22 })
    expect(await textAnchor().schema["~standard"].validate(anchor)).toEqual({ value: anchor })
    layOut({ left: 120, top: 70, width: 90, height: 20 })
    // A page with the same words in other markup still has them.
    root.innerHTML = '<div><p id="note">Pay within <i>thirty days</i>, please.</p></div>'
    expect(resolveText(anchor, root)).toEqual({
      element: root.querySelector("#note"),
      text: "within thirty days",
      rects: [{ x: 20, y: 20, width: 90, height: 20 }]
    })
    expect(resolveAnchor({ anchorKind: "text", anchor, anchorVersion: "v1" }, root, "v2")).toEqual({
      status: "outdated",
      element: root.querySelector("#note"),
      x: 20,
      y: 20
    })
  })

  it("aren't found when the words changed or moved, or the anchor isn't one", () => {
    const root = page(invoice)
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const anchor = textAnchorFor(select(root, "within", "days"), root)
    root.querySelector("b")!.textContent = "within twenty"
    expect(resolveText(anchor, root)).toBeNull()
    expect(resolveAnchor({ anchorKind: "text", anchor, anchorVersion: null }, root)).toEqual({ status: "detached" })
    root.querySelector("#note")!.textContent = "Pay"
    expect(resolveText(anchor, root)).toBeNull()
    for (const value of [null, {}, { ...anchor, selector: ".note" }, { ...anchor, start: -1 }, { ...anchor, end: 0 }]) {
      expect(resolveText(value, root)).toBeNull()
    }
  })

  it("hold words across elements, which read with a space between blocks", () => {
    const root = page(invoice)
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const anchor = textAnchorFor(select(root, "please", "Thank"), root)
    expect(anchor?.selector).toBe(":scope")
    expect(resolveText(anchor, root)?.text).toBe("please. Thank")
  })

  it("read with a space for a line break, even around words the page hides", () => {
    const root = page(
      `<p>12 High Street<br>Leeds<br/><i style="display: none">UK</i>LS1 <b style="display: inline">4</b>AB</p>`
    )
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const anchor = textAnchorFor(select(root, "High", "AB"), root)
    expect(resolveText(anchor, root)?.text).toBe("High Street Leeds LS1 4AB")
  })

  it("count only the words inside the root", () => {
    const root = page(invoice)
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const outside = document.createElement("p")
    outside.textContent = "Outside"
    document.body.append(outside)
    const range = select(document.body, "Thank", "Outside")
    expect(resolveText(textAnchorFor(range, root), root)?.text).toBe("Thank you")
    range.selectNodeContents(outside)
    expect(textAnchorFor(range, root)).toBeNull()
    range.collapse()
    expect(textAnchorFor(range, root)).toBeNull()
  })

  it("leave out what people type and what the page doesn't show", () => {
    const root = page(
      `<p>Total <style>p { color: red }</style>due</p><div contenteditable="true"><p>A draft</p></div>
       <div contenteditable="false"><p>Fixed</p></div><textarea>Typed</textarea>`
    )
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const anchor = textAnchorFor(select(root, "Total", "due"), root)
    expect(anchor).toMatchObject({ start: 0, end: 9 })
    expect(resolveText(anchor, root)?.text).toBe("Total due")
    expect(textAnchorFor(select(root, "draft", "draft"), root)).toBeNull()
    expect(resolveText(textAnchorFor(select(root, "due", "draft"), root), root)?.text).toBe("due")
    expect(textAnchorFor(select(root, "Fixed", "Fixed"), root)).not.toBeNull()
    const typed = { selector: "[contenteditable]", start: 0, end: 5, hash: "0".repeat(14) }
    expect(resolveText({ ...typed, selector: ":scope > div:nth-of-type(1)" }, root)).toBeNull()
  })

  it("stay where they are while someone types in an editor around them", () => {
    const root = page(`<div contenteditable="true">Draft</div><p>Total due</p><p>Thank you</p>`)
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const anchor = textAnchorFor(select(root, "due", "Thank"), root)
    expect(anchor?.selector).toBe(":scope")
    root.querySelector("div")!.textContent = "A longer draft"
    expect(resolveText(anchor, root)?.text).toBe("due Thank")
  })

  it("quote only what the page shows, and are found on a screen that shows more", () => {
    const root = page(
      `<p id="note">Pay <span class="long">the full amount </span><b style="visibility: hidden">secretly </b>now</p>`
    )
    layOut({ left: 0, top: 0, width: 10, height: 10 })
    const long = root.querySelector<HTMLElement>(".long")!
    long.style.display = "none"
    const anchor = textAnchorFor(select(root, "Pay", "now"), root)
    expect(resolveText(anchor, root)?.text).toBe("Pay now")
    long.style.display = ""
    expect(resolveText(anchor, root)?.text).toBe("Pay the full amount now")
    root.querySelector<HTMLElement>("#note")!.style.display = "none"
    expect(resolveText(anchor, root)).toBeNull()
  })

  it("join boxes on one line, and keep lines and columns apart", () => {
    const root = page(invoice)
    const anchor = textAnchorFor(select(root, "Thank", "you"), root)
    layOut(
      { left: 0, top: 0, width: 50, height: 20 },
      { left: 52, top: 2, width: 40, height: 16 },
      { left: 300, top: 0, width: 40, height: 20 },
      { left: 0, top: 24, width: 30, height: 20 },
      { left: 30, top: 24, width: 0, height: 20 }
    )
    expect(resolveText(anchor, root)?.rects).toEqual([
      { x: 0, y: 0, width: 92, height: 20 },
      { x: 300, y: 0, width: 40, height: 20 },
      { x: 0, y: 24, width: 30, height: 20 }
    ])
  })
})
