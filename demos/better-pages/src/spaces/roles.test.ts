import { expect, it } from "vite-plus/test"
import { givesMore } from "./roles"

it.each([
  { role: "writer", current: "viewer", isMore: true },
  { role: "commenter", current: "viewer", isMore: true },
  { role: "writer", current: "writer", isMore: false },
  { role: "viewer", current: "commenter", isMore: false },
  { role: "writer", current: "owner", isMore: false }
] as const)("a link for a $role gives a $current more: $isMore", ({ role, current, isMore }) => {
  expect(givesMore(role, current)).toBe(isMore)
})
