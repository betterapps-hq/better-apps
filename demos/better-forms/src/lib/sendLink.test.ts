import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { copyText } from "./copyText"
import { sendLink } from "./sendLink"

vi.mock("./copyText", () => ({ copyText: vi.fn<typeof copyText>() }))

const share = vi.fn<Navigator["share"]>()

beforeEach(() => vi.stubGlobal("navigator", { share }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it("opens the phone’s own way to send a link", async () => {
  await sendLink("https://btap.app/s/door", "What’s broken?")
  expect(share).toHaveBeenCalledWith({ title: "What’s broken?", url: "https://btap.app/s/door" })
  expect(copyText).not.toHaveBeenCalled()
})

it("does nothing when someone closes it without sending", async () => {
  share.mockRejectedValueOnce(new DOMException("Closed", "AbortError"))
  await sendLink("https://btap.app/s/door", "What’s broken?")
  expect(copyText).not.toHaveBeenCalled()
})

it("copies the link where it can’t be sent", async () => {
  share.mockRejectedValueOnce(new Error("Not allowed"))
  await sendLink("https://btap.app/s/door", "What’s broken?")
  vi.stubGlobal("navigator", {})
  await sendLink("https://btap.app/s/library", "What’s broken?")
  expect(vi.mocked(copyText).mock.calls).toEqual([
    ["https://btap.app/s/door", "Link"],
    ["https://btap.app/s/library", "Link"]
  ])
})
