// Stand-ins for what happy-dom doesn't do as a browser would: load another page, reach the app's server, and upload.
import { cleanup, configure } from "@testing-library/react"
import { afterEach, vi } from "vite-plus/test"
import { answer, clearTroubles, follow } from "./network"
import { load } from "./page"
import "./workspace"

configure({
  // A busy computer can take longer than the second that this library waits.
  asyncUtilTimeout: 10_000,
  // What the page says is enough to tell what went wrong, and its elements would fill the terminal.
  getElementError: (message) => {
    const said = `The page says: ${document.body.textContent}`
    const [problem = ""] = (message ?? "").split("\n\nHere are the accessible roles:")
    return new Error(problem.includes(said) ? problem : `${problem}\n\n${said}`)
  }
})

afterEach(() => {
  cleanup()
  clearTroubles()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

vi.stubGlobal("fetch", answer)
// The router reads which host it's on from this, and happy-dom doesn't have it.
vi.stubGlobal("origin", window.location.origin)

// Leaving the page for an address loads it from scratch.
const { prototype } = window.location.constructor as { prototype: Location }
const leave = (address: string | URL) => void follow(String(address)).then(load)
vi.spyOn(prototype, "assign").mockImplementation(leave)
vi.spyOn(prototype, "replace").mockImplementation(leave)
vi.spyOn(prototype, "href", "set").mockImplementation(leave)

/** Sends an upload's bytes, which only this can report the progress of. */
class PageUpload {
  upload: { onprogress: ((event: { lengthComputable: true; loaded: number; total: number }) => void) | null } = {
    onprogress: null
  }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  status = 0
  responseText = ""
  readonly #headers = new Headers()
  #address = ""
  #method = "GET"
  #isOver = false

  open(method: string, address: string) {
    this.#method = method
    this.#address = address
  }

  setRequestHeader(name: string, value: string) {
    this.#headers.set(name, value)
  }

  getAllResponseHeaders() {
    return ""
  }

  send(body: Blob) {
    void this.#send(body)
  }

  abort() {
    if (!this.#isOver) {
      this.#isOver = true
      this.onabort?.()
    }
  }

  async #send(file: Blob) {
    const body = await file.arrayBuffer()
    // Half of it goes at once, so there's progress to see while the rest is held back.
    this.upload.onprogress?.({ lengthComputable: true, loaded: Math.floor(file.size / 2), total: file.size })
    const response = await answer(this.#address, { method: this.#method, headers: this.#headers, body }).catch(
      () => null
    )
    if (this.#isOver) {
      return
    }
    this.#isOver = true
    if (!response) {
      this.onerror?.()
      return
    }
    this.status = response.status
    this.responseText = await response.text()
    this.onload?.()
  }
}
vi.stubGlobal("XMLHttpRequest", PageUpload)
