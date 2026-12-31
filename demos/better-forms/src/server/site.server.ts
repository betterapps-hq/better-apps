import { organization } from "@schema"
import { db, eq } from "void/db"

/** Where an organization's forms are: on its own domain once that works, and on its free address until then. */
export async function siteOrigin(orgId: string): Promise<string> {
  const { linkHosts } = await import("./app.server")
  const origin = await linkHosts.hosts.origin({ orgId })
  if (origin) {
    return origin
  }
  // Every organization takes a free address when it starts, so this is only for one that lost it.
  const { appUrl } = await import("./url")
  const [found] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, orgId))
  return `${appUrl.origin}/f/${found?.slug ?? orgId}`
}

/** The organization whose forms a page is for, by the host it's on or by its short name, or `null`. */
export async function findSite(hostOrSlug: string): Promise<{ id: string; name: string } | null> {
  let match = eq(organization.slug, hostOrSlug)
  if (hostOrSlug.includes(".")) {
    const { linkHosts } = await import("./app.server")
    const owner = await linkHosts.hosts.resolve({ hostname: hostOrSlug })
    if (!owner || owner === "app") {
      return null
    }
    match = eq(organization.id, owner.orgId)
  }
  const [found] = await db.select({ id: organization.id, name: organization.name }).from(organization).where(match)
  return found ?? null
}
