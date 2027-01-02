import { betterAuthIdentity } from "@better-apps/identity-better-auth"
import { createStartBindings } from "@better-apps/tanstack-start"
import { spacesOf } from "../pages/pages.server"
import { auth } from "../server/auth.server"
import { appUrl } from "../server/url"
import { rooms } from "./documents.server"
import { env } from "./environment.server"
import { pages } from "./pages"

export const identity = betterAuthIdentity(auth)
export { rooms, readPage, readPeople } from "./documents.server"
const { provider } =
  import.meta.env.MODE === "aws" ? await import("../../aws.config") : await import("../../azure.config")
export const app = pages(provider, { identity, spacesOf, rooms, url: appUrl, secret: env.BETTER_AUTH_SECRET })
export const { api, handlers, client } = createStartBindings(app, {
  waitUntil: () => (promise) => {
    void promise.catch(() => console.error("Better Pages could not complete a background task."))
  }
})
