import { createServerFn } from "@tanstack/react-start"
import { linkHosts } from "../server/app.server"
import { hostMiddleware } from "../server/hostMiddleware"
import { appUrl } from "../server/url"

/** Where an organization's new short links open: on its own domain when one is ready, and on the app's otherwise. */
export const getLinkOrigin = createServerFn({ method: "GET" })
  .middleware([hostMiddleware])
  .handler(async ({ context: { host } }) => (await linkHosts.hosts.origin({ orgId: host.orgId })) ?? appUrl.origin)
