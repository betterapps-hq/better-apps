import { expect, it } from "vite-plus/test"
import { isReasoned, reasonIdOf } from "./approval-reason"

it.each([
  ["00000000-0000-0000-0000-000000000000", "00000000000000000000000000"],
  ["00000000-0000-0000-0000-000000000001", "00000000000000000000000001"],
  // 32 is the first number that takes two of a ULID's digits.
  ["00000000-0000-0000-0000-000000000020", "00000000000000000000000010"],
  ["ffffffff-ffff-ffff-ffff-ffffffffffff", "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"]
])("writes the answer %s as the comment id %s", (answer, comment) => {
  expect(reasonIdOf(answer)).toBe(comment)
})

it("asks for a reason with every answer but an approval", () => {
  expect(["approve", "changes", "reject", "abstain", null].map((decision) => isReasoned(decision))).toEqual([
    false,
    true,
    true,
    false,
    false
  ])
})
