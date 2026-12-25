import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { anonymous } from "better-auth/plugins"
import { expect, it } from "vite-plus/test"
import { handleAuth } from "./handleAuth"

const url = "https://pages.test"
const account = { email: "ada@example.com", password: "only-for-this-test" }

function setup() {
  const auth = betterAuth({
    baseURL: url,
    secret: "a".repeat(32),
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    plugins: [anonymous()],
    telemetry: { enabled: false }
  })
  /** Posts what someone's browser would, and returns the session cookie it has after that. */
  return async (path: string, body: object, cookie = "") => {
    const headers = { origin: url, "content-type": "application/json", cookie }
    const request = new Request(`${url}/api/auth/${path}`, { method: "POST", headers, body: JSON.stringify(body) })
    const response = await handleAuth(auth, request)
    expect(response.status).toBe(200)
    const session = response.headers.getSetCookie().find((one) => one.includes("session_token")) ?? ""
    return session.includes("Max-Age=0") ? "" : (session.split(";")[0] ?? "")
  }
}

it.each([
  { how: "an account", path: "sign-in/email", body: account },
  { how: "a new account", path: "sign-up/email", body: { ...account, email: "mae@example.com", name: "Mae" } },
  { how: "only a name", path: "sign-in/anonymous", body: {} }
])("signs someone in with $how when their last session has ended", async ({ path, body }) => {
  const post = setup()
  const ended = await post("sign-up/email", { ...account, name: "Ada" })
  await post("sign-out", {}, ended)
  expect(await post(path, body, ended)).toMatch(/session_token=.+/)
})
