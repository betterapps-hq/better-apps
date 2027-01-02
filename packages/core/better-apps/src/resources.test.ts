import { expect, it } from "vite-plus/test"
import { deploymentResources } from "./resources.js"

it("separates names whose readable parts would otherwise collide", () => {
  const first = deploymentResources({ project: "red-green", environment: "blue" }, "example")
  const second = deploymentResources({ project: "red", environment: "green-blue" }, "example")
  expect(first.name("db")).not.toBe(second.name("db"))
  expect(first.name("st", 21, true)).toMatch(/^[a-z0-9]{21}$/)
  expect(() => first.name("database", 12)).toThrow("shorter resource role")
})
