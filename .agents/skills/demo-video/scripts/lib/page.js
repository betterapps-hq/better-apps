// Runs inside the page being recorded. It finds things for the recorder and draws the pointer above everything else.
;(() => {
  if (window.top !== window || window.__demo) {
    return
  }

  /** Every match, including inside open shadow roots. */
  const all = (root, selector) => [
    ...root.querySelectorAll(selector),
    ...[...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot ? all(el.shadowRoot, selector) : []))
  ]
  const tidy = (text) => (text ?? "").replace(/\s+/g, " ").trim()
  const namesOf = (el) =>
    [
      el.innerText ?? el.textContent,
      el.getAttribute("aria-label"),
      el.getAttribute("placeholder"),
      el.getAttribute("title"),
      ...[...(el.labels ?? [])].map((label) => label.innerText)
    ]
      .map(tidy)
      .filter(Boolean)
  const shows = (el) => el.getClientRects().length > 0 && (el.checkVisibility?.({ visibilityProperty: true }) ?? true)

  /** The first visible match. With text, one named exactly that comes before one that only contains it. */
  const find = (selector, text) => {
    const visible = all(document, selector).filter(shows)
    if (!text) {
      return visible[0]
    }
    return (
      visible.find((el) => namesOf(el).includes(text)) ??
      visible.find((el) => namesOf(el).some((name) => name.includes(text)))
    )
  }

  const hasKey = (el, start) => Object.keys(el).some((key) => key.startsWith(start))
  /**
   * Whether React runs this page but hasn't taken this element over yet, so a click would do nothing. It never takes
   * over what a formatted text editor makes, which is ready once it can be edited.
   */
  const waitsForReact = (el) =>
    !el.isContentEditable &&
    [document, document.body, ...document.body.children].some((root) => hasKey(root, "__reactContainer$")) &&
    !hasKey(el, "__reactProps$")

  const middle = (el) => {
    const box = el.getClientRects()[0]
    // Long rows are pointed at near their start, where their words are.
    return { x: box.left + Math.min(box.width / 2, 260), y: box.top + box.height / 2 }
  }
  const contains = (outer, inner) => {
    for (let el = inner; el; el = el.parentNode ?? el.host) {
      if (el === outer) {
        return true
      }
    }
    return false
  }
  const deepest = (x, y) => {
    let el = document.elementFromPoint(x, y)
    while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) {
      el = el.shadowRoot.elementFromPoint(x, y)
    }
    return el
  }

  const scrolled = new WeakMap()
  /** Scrolls to something, unless that was just done: the end of a page can't come to its middle. */
  const scroll = (el) => {
    if (performance.now() - (scrolled.get(el) ?? -Infinity) < 2000) {
      return false
    }
    scrolled.set(el, performance.now())
    el.scrollIntoView({ block: "center", behavior: "smooth" })
    return true
  }

  /** Where to click, or why it can't be clicked yet. */
  const target = (selector, text, forClick) => {
    const el = find(selector, text)
    if (!el) {
      return { waiting: "it isn't on the page" }
    }
    if (forClick && waitsForReact(el)) {
      return { waiting: "React hasn't taken it over" }
    }
    const { x, y } = middle(el)
    if ((y < 60 || y > innerHeight - 60 || x < 0 || x > innerWidth) && scroll(el)) {
      return { waiting: "it's being scrolled to" }
    }
    if (forClick) {
      if (el.disabled || el.getAttribute("aria-disabled") === "true") {
        return { waiting: "it's disabled" }
      }
      const top = deepest(x, y)
      if (!top || !(contains(el, top) || [...(el.labels ?? [])].some((label) => contains(label, top)))) {
        scroll(el)
        return { waiting: `it's covered by ${top ? top.outerHTML.slice(0, 120) : "the edge of the page"}` }
      }
    }
    const box = el.getClientRects()[0]
    return { x, y, below: box.height < 60 ? Math.min(box.bottom - 1, innerHeight - 10) : y }
  }

  let layer
  let arrow
  let ring
  let at = { x: innerWidth * 0.62, y: innerHeight * 0.7 }
  const place = ({ x, y }) => `translate(${x - 4}px, ${y - 2}px)`
  const style = (el, rules) => {
    for (const [name, value] of Object.entries(rules)) {
      el.style.setProperty(name, value, "important")
    }
  }
  /** Draws the pointer, or lifts it above a dialog that opened since. */
  const show = (from) => {
    at = from ?? at
    if (!layer?.isConnected) {
      layer = document.createElement("div")
      layer.setAttribute("aria-hidden", "true")
      layer.setAttribute("popover", "manual")
      style(layer, {
        all: "initial",
        position: "fixed",
        inset: "0",
        width: "100vw",
        height: "100vh",
        "pointer-events": "none",
        overflow: "hidden",
        "z-index": "2147483647"
      })
      const root = layer.attachShadow({ mode: "closed" })
      ring = document.createElement("div")
      style(ring, {
        position: "absolute",
        width: "46px",
        height: "46px",
        margin: "-23px 0 0 -23px",
        "border-radius": "50%",
        background: "rgba(37, 99, 235, .4)",
        opacity: "0"
      })
      const svg = (name) => document.createElementNS("http://www.w3.org/2000/svg", name)
      arrow = svg("svg")
      arrow.setAttribute("viewBox", "0 0 24 24")
      style(arrow, {
        position: "absolute",
        left: "0",
        top: "0",
        width: "30px",
        height: "30px",
        filter: "drop-shadow(0 2px 3px rgba(0, 0, 0, .4))"
      })
      const path = svg("path")
      path.setAttribute("d", "M4 2l15 11.5-6.6.9 3.8 7-2.9 1.5-3.7-7.1L4 20.5z")
      path.setAttribute("fill", "#111")
      path.setAttribute("stroke", "#fff")
      path.setAttribute("stroke-width", "1.4")
      arrow.append(path)
      root.append(ring, arrow)
      document.documentElement.append(layer)
    }
    arrow.style.transform = place(at)
    if (from) {
      arrow.style.opacity = "1"
    }
    if (layer.showPopover) {
      if (layer.matches(":popover-open")) {
        layer.hidePopover()
      }
      layer.showPopover()
    }
  }
  // A dialog opens above everything drawn before it, so the pointer is lifted again whenever one does.
  let open = 0
  setInterval(() => {
    const now = document.querySelectorAll(":modal, [popover]:popover-open").length - (layer?.isConnected ? 1 : 0)
    if (layer && now > open) {
      show()
    }
    open = now
  }, 50)
  const move = async (to, instant) => {
    show()
    const far = Math.hypot(to.x - at.x, to.y - at.y)
    const from = at
    at = to
    arrow.style.transform = place(to)
    arrow.style.opacity = "1"
    if (!instant && far > 2) {
      const duration = Math.min(850, Math.max(350, far * 0.9))
      await arrow.animate([{ transform: place(from) }, { transform: place(to) }], {
        duration,
        easing: "cubic-bezier(.4, 0, .2, 1)"
      }).finished
    }
    return at
  }
  /** Out of the way while typing, as a real pointer is, until it next moves. */
  const hide = () => {
    if (arrow) {
      arrow.style.opacity = "0"
    }
  }
  const press = () => {
    show()
    ring.style.left = `${at.x}px`
    ring.style.top = `${at.y}px`
    ring.animate(
      [
        { opacity: 1, transform: "scale(.3)" },
        { opacity: 0, transform: "scale(1.4)" }
      ],
      { duration: 480, easing: "ease-out" }
    )
  }

  const choose = (selector, text) => {
    const el = find(selector)
    const option = [...el.options].find((each) => tidy(each.textContent) === text || each.value === text)
    if (!option) {
      throw new Error(`${selector} has no option "${text}"`)
    }
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, option.value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
    el.dispatchEvent(new Event("change", { bubbles: true }))
  }
  const text = () => tidy(document.body?.innerText)

  Object.defineProperty(window, "__demo", { value: { target, show, move, hide, press, choose, text } })
})()
