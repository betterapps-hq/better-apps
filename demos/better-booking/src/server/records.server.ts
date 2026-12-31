import { organization } from "@schema"
import { db, eq } from "void/db"
import { createRecords } from "./records"

/** Where an organization's booking pages are: on its own domain when one is ready, and under the app's otherwise. */
export async function bookingSite(orgId: string): Promise<string> {
  const [{ linkHosts }, { appUrl }] = await Promise.all([import("./app.server"), import("./url")])
  const origin = await linkHosts.hosts.origin({ orgId })
  if (origin) {
    return origin
  }
  const [found] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, orgId))
  return `${appUrl.origin}/book/${found?.slug ?? orgId}`
}

export const { records, freeSlug } = createRecords({
  readApp: async () => (await import("./app.server")).app,
  siteOf: bookingSite
})
