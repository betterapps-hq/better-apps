import { expect, it } from "vite-plus/test"
import { finishDrizzleCode } from "./drizzle-code"

const mysql = (code: string) => finishDrizzleCode(code, { id: "drizzle", options: { provider: "mysql" } }, {})

it("removes MySQL JSON mode with or without a trailing comma", () => {
  expect(mysql(`text("tags", { mode: "json" }), json('settings', { mode: 'json'  ,  })`)).toBe(
    `text("tags"), json('settings')`
  )
})

it("preserves additional options and incomplete MySQL column definitions", () => {
  const code = `text("tags", { mode: "json", other: true }), json("settings", { mode: "json"${" ".repeat(4096)}`
  expect(mysql(code)).toBe(code)
})
