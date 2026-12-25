import { mentionToken } from "@better-apps/mentions"
import { describe, expect, it } from "vite-plus/test"
import { escapeText, partsOf } from "./commentParts"

const [ada, alan] = [mentionToken("ada"), mentionToken("alan")]

describe("partsOf", () => {
  it("splits a comment at everyone it mentions, as often as it does", () => {
    expect(partsOf(`${ada}, ask ${alan}. Or ask ${ada} again`)).toEqual([
      { userId: "ada" },
      ", ask ",
      { userId: "alan" },
      ". Or ask ",
      { userId: "ada" },
      " again"
    ])
  })

  it("keeps a token someone typed as the words it is", () => {
    const typed = `Type ${ada} to mention Ada`
    expect(partsOf(escapeText(typed))).toEqual([typed])
  })
})
