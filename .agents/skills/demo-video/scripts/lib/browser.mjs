// Drives a Chromium browser over its debugging port, with nothing to install from npm.
import { spawn } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const pageScript = readFileSync(new URL("./page.js", import.meta.url), "utf8")
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// How long to wait for the app before giving up. A dev server can be slow the first time it's asked for a page.
const PATIENCE = 25_000
// How long a page that has loaded gets to finish its requests. One that keeps asking for news never does.
const REQUESTS = 4_000

const KEYS = {
  Enter: { keyCode: 13, text: "\r" },
  Tab: { keyCode: 9 },
  Escape: { keyCode: 27 },
  Backspace: { keyCode: 8 },
  Delete: { keyCode: 46 },
  ArrowLeft: { keyCode: 37 },
  ArrowUp: { keyCode: 38 },
  ArrowRight: { keyCode: 39 },
  ArrowDown: { keyCode: 40 },
  Home: { keyCode: 36 },
  End: { keyCode: 35 },
  Space: { keyCode: 32, key: " ", text: " " }
}

const PROFILE = "demo-video-"
/** Deletes profiles that an earlier run couldn't, because the browser still had them open. */
function sweep() {
  for (const name of readdirSync(tmpdir()).filter((each) => each.startsWith(PROFILE))) {
    const folder = join(tmpdir(), name)
    try {
      if (Date.now() - statSync(folder).mtimeMs > 3_600_000) {
        rmSync(folder, { recursive: true, force: true })
      }
    } catch {
      // Still in use. The next run tries again.
    }
  }
}

/** Starts a browser with an empty profile of its own. `scale` makes the recording sharper than the page's own size. */
export async function launch(exe, { width, height, scale, colorScheme }) {
  sweep()
  const profile = mkdtempSync(join(tmpdir(), PROFILE))
  const browser = spawn(
    exe,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      // The page's scale has to be set here. Set later, the recording comes out at the page's own size.
      `--force-device-scale-factor=${scale}`,
      `--window-size=${width + 200},${height + 300}`,
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--password-store=basic",
      "--use-mock-keychain",
      // Chromium won't start as root with its sandbox on, which is how most containers run.
      ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      "about:blank"
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  )
  let log = ""
  const port = await new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`${exe} didn't start in 30 seconds.\n${log}`)), 30_000)
    browser.stderr.on("data", (part) => {
      log = (log + part).slice(-4000)
      const found = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)
      if (found) {
        clearTimeout(late)
        resolve(found[1])
      }
    })
    browser.on("error", reject)
    browser.on("exit", (code) => reject(new Error(`${exe} stopped as it started (${code}).\n${log}`)))
  })
  let ask
  const close = async () => {
    const gone = new Promise((resolve) => browser.once("exit", resolve))
    // Asked to close, the browser ends its helpers too. Killed, it can leave them running on Windows.
    ask?.().catch(() => {})
    await Promise.race([gone, sleep(ask ? 5000 : 0)])
    if (browser.exitCode === null) {
      browser.kill()
      await Promise.race([gone, sleep(3000)])
    }
    for (let tries = 0; tries < 30; tries++) {
      try {
        rmSync(profile, { recursive: true, force: true })
        return
      } catch {
        await sleep(300)
      }
    }
    console.warn(`The browser still has its temporary profile open. A later run deletes it: ${profile}`)
  }

  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    const socket = new WebSocket(pages.find(({ type }) => type === "page").webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = () => reject(new Error("Couldn't connect to the browser."))
    })
    const page = await openPage(socket, { width, height, colorScheme })
    ask = () => page.send("Browser.close")
    return { ...page, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function openPage(socket, { width, height, colorScheme }) {
  const pending = new Map()
  // The requests under way, each with the page that made it.
  const loading = new Map()
  const listeners = new Map()
  let nextId = 0
  // A document that just loaded isn't ready to be clicked until its scripts have arrived.
  let fresh = false
  let quietSince = Date.now()

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject, method })
      socket.send(JSON.stringify({ id, method, params }))
    })
  const on = (method, listener) => listeners.set(method, listener)
  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data)
    if (id) {
      const { resolve, reject, method: asked } = pending.get(id)
      pending.delete(id)
      error ? reject(new Error(`${asked}: ${error.message}`)) : resolve(result)
    } else {
      listeners.get(method)?.(params)
    }
  }
  socket.onclose = () => {
    for (const { reject, method } of pending.values()) {
      reject(new Error(`The browser closed during ${method}.`))
    }
  }

  const finished = ({ requestId }) => {
    loading.delete(requestId)
    quietSince = Date.now()
  }
  on("Network.requestWillBeSent", ({ requestId, loaderId, type }) => {
    if (type !== "EventSource" && type !== "WebSocket" && type !== "Ping") {
      loading.set(requestId, loaderId)
    }
  })
  on("Network.responseReceived", ({ requestId, response }) => {
    // A live connection stays open for as long as the page does.
    if (response.mimeType === "text/event-stream") {
      finished({ requestId })
    }
  })
  on("Network.loadingFinished", finished)
  on("Network.loadingFailed", finished)
  on("Page.frameNavigated", ({ frame }) => {
    if (!frame.parentId) {
      fresh = true
      quietSince = Date.now()
      // The browser never says what became of the last page's requests.
      for (const [requestId, loaderId] of loading) {
        if (loaderId !== frame.loaderId) {
          loading.delete(requestId)
        }
      }
    }
  })
  on("Page.javascriptDialogOpening", ({ message }) => {
    console.warn(`The page asked "${message}", and the recorder said OK. Browser dialogs don't show in the video.`)
    void send("Page.handleJavaScriptDialog", { accept: true })
  })

  await send("Page.enable")
  await send("Network.enable")
  await send("Page.setBypassCSP", { enabled: true })
  // A scale of 0 keeps the one the browser started with.
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false })
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: colorScheme }] })
  await send("Page.addScriptToEvaluateOnNewDocument", { source: pageScript })

  async function js(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    })
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    }
    return result.value
  }
  /** Runs something in the page, or gives undefined when the page is changing under it. */
  const attempt = (expression) =>
    js(expression).catch((error) => {
      if (/context|navigated|Inspected target|reading '(target|show|move|press|text)'/i.test(error.message)) {
        return undefined
      }
      throw error
    })

  /** Waits until a page that just opened has loaded and its requests have gone quiet. */
  async function settle() {
    const from = Date.now()
    let loadedAt
    while (fresh && Date.now() - from < PATIENCE) {
      const loaded = await attempt("return document.readyState === 'complete' && !!window.__demo")
      loadedAt = loaded ? (loadedAt ?? Date.now()) : undefined
      const isQuiet = loading.size === 0 && Date.now() - quietSince > 400
      if (loaded && (isQuiet || Date.now() - loadedAt > REQUESTS)) {
        fresh = false
      } else {
        await sleep(100)
      }
    }
    fresh = false
    loading.clear()
  }

  async function goto(url) {
    const { errorText } = await send("Page.navigate", { url })
    if (errorText) {
      throw new Error(`Couldn't open ${url}: ${errorText}`)
    }
    fresh = true
    quietSince = Date.now()
    await settle()
  }

  return { send, on, js, attempt, settle, goto, keys: KEYS }
}

/** What a beat's `run` is given. In a rehearsal nothing waits for the voice, and the pointer jumps. */
export function actions(page, { url, rehearsal, heard }) {
  const { js, attempt, settle, send } = page
  const quote = (value) => JSON.stringify(value ?? "")
  const label = (selector, text) => (text ? `${selector} with "${text}"` : selector)
  const wait = (ms) => sleep(rehearsal ? Math.min(ms, 30) : ms)
  let at

  const failed = async (problem) => {
    const said = (await attempt("return __demo.text()")) ?? ""
    return new Error(`${problem}\nThe page is ${await attempt("return location.href")} and says:\n${said.slice(0, 1200)}`)
  }

  const look = async (selector, text, forClick) =>
    attempt(`return __demo.target(${quote(selector)}, ${quote(text)}, ${forClick})`)

  /** Waits until something is there, has stopped moving, and can be used. */
  async function locate(selector, text, forClick) {
    await settle()
    const from = Date.now()
    let last
    let still = 0
    let why = "it isn't on the page"
    while (Date.now() - from < PATIENCE) {
      const now = await look(selector, text, forClick)
      still = now?.x !== undefined && last?.x === now.x && last?.y === now.y ? still + 1 : 0
      if (still === 2) {
        return now
      }
      why = now?.waiting ?? why
      last = now
      await sleep(60)
    }
    throw await failed(`Couldn't ${forClick ? "click" : "point at"} ${label(selector, text)}: ${why}.`)
  }

  async function moveTo(selector, text, forClick) {
    const { x, y, below } = await locate(selector, text, forClick)
    // Pointing at a line of words from just under it leaves them readable.
    const place = { x, y: forClick ? y : below }
    if (at) {
      await attempt(`__demo.show(${JSON.stringify(at)})`)
    }
    await attempt(`return __demo.move(${JSON.stringify(place)}, ${rehearsal})`)
    at = place
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at })
  }

  const t = {
    /** Opens a path of the app, or a whole address. */
    async open(path) {
      await page.goto(new URL(path, url).href)
      if (at) {
        await attempt(`__demo.show(${JSON.stringify(at)})`)
      }
    },
    /** Moves the pointer to something, scrolling to it first. */
    async point(selector, text) {
      await moveTo(selector, text, false)
    },
    async click(selector, text) {
      await moveTo(selector, text, true)
      await wait(180)
      // The page may have started moving since, such as gliding to a comment after the click before this one.
      for (let tries = 0; tries < 5; tries++) {
        const now = await look(selector, text, true)
        if (now?.x === at.x && now?.y === at.y) {
          break
        }
        await moveTo(selector, text, true)
      }
      await attempt("__demo.press()")
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 })
      }
      await sleep(50)
    },
    /** Types into whatever has focus. `replace` clears what's there first. */
    async type(text, { replace = false } = {}) {
      if (replace) {
        // Select all, as a person would, works in plain fields and formatted text editors alike.
        const all = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: process.platform === "darwin" ? 4 : 2 }
        await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...all, commands: ["selectAll"] })
        await send("Input.dispatchKeyEvent", { type: "keyUp", ...all })
        await t.key("Backspace")
      }
      await attempt("__demo.hide()")
      for (const letter of text) {
        await send("Input.insertText", { text: letter })
        await wait(35 + Math.random() * 25)
      }
      await wait(250)
    },
    async key(name) {
      const known = page.keys[name]
      if (!known) {
        throw new Error(`There's no key "${name}". Use one of ${Object.keys(page.keys).join(", ")}, or type().`)
      }
      const key = {
        key: known.key ?? name,
        code: name,
        windowsVirtualKeyCode: known.keyCode,
        ...(known.text ? { text: known.text } : {})
      }
      await send("Input.dispatchKeyEvent", { type: known.text ? "keyDown" : "rawKeyDown", ...key })
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...key, text: undefined })
    },
    /** Picks from a plain <select>, whose own list never shows in a recording. */
    async select(selector, option) {
      await moveTo(selector, "", true)
      await js(`__demo.choose(${quote(selector)}, ${quote(option)})`)
      await wait(400)
    },
    /** Waits until the page says something. Use it after each click that matters: it's how a take proves itself. */
    async see(text, ms = PATIENCE) {
      const from = Date.now()
      while (Date.now() - from < ms) {
        if (await attempt(`return __demo.text().includes(${quote(text)})`)) {
          return
        }
        await sleep(60)
      }
      throw await failed(`The page never said "${text}".`)
    },
    async gone(text, ms = PATIENCE) {
      const from = Date.now()
      while (Date.now() - from < ms) {
        if ((await attempt(`return !__demo.text().includes(${quote(text)})`)) === true) {
          return
        }
        await sleep(60)
      }
      throw await failed(`The page still says "${text}".`)
    },
    /** Waits until the voice has said these words of this beat's line. */
    async heard(words) {
      const ms = heard(words)
      if (!rehearsal) {
        await sleep(ms)
      }
    },
    wait,
    /** Runs JavaScript in the page and gives back what it returns. */
    js
  }
  return t
}
