// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { elementAnchorFor, resolveAnchor, selectorFor } from "./dom.js"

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
    expect(selectorFor(pick("div p", 1), root)).toBe("div > p:nth-of-type(2)")
    // A duplicated id isn't unique, so its position is used.
    expect(selectorFor(pick("p", 6), root)).toBe("p:nth-of-type(2)")
    expect(selectorFor(pick("p", 7), root)).toBe("p:nth-of-type(3)")
    expect(selectorFor(pick("p", 8), root)).toBe("p:nth-of-type(4)")
    for (const element of [pick("li", 1), pick("section p"), pick("div p", 1)]) {
      expect(root.querySelector(selectorFor(element, root))).toBe(element)
    }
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
    expect(selectorFor(due, root)).toBe("dl > dd:nth-of-type(1)")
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
