import { expect, it } from "vite-plus/test"
import { whyNotFile } from "./whyNotFile"

const rules = { maxSize: 10 * 1024 * 1024, wrongType: "This one isn’t a photo. Choose a photo." }
const refused = (code: string) => ({ issues: [{ code, message: "" }], size: 24 * 1024 * 1024 }) as never

it.each([
  ["file-too-large", "This one is 24 MB. Choose one under 10 MB."],
  ["file-invalid-type", rules.wrongType],
  ["too-many-files", "You can add up to 10 files."],
  ["duplicate", "This one is there already."],
  ["file-empty", "This one can’t be read. Choose another."]
])("says why a file with “%s” isn’t added", (code, words) => {
  expect(whyNotFile(refused(code), rules)).toBe(words)
})

it("says when a file didn’t go through, and nothing while it’s fine", () => {
  expect(whyNotFile({ issues: [], size: 1, error: new Error("offline") } as never, rules)).toBe(
    "It didn’t go through. Check your connection, and try again."
  )
  expect(whyNotFile({ issues: [], size: 1 } as never, rules)).toBeNull()
})
