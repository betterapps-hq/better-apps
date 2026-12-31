import { organization } from "@schema"
import { db, eq } from "void/db"
/** An organization as pages name it. */
export interface OrganizationSummary {
  id: string
  name: string
  slug: string
}

/** Finds the organization a booking page is for, by the host it's on, such as `book.example.com`, or by its short name. */
export async function findOrganization(hostOrSlug: string): Promise<OrganizationSummary | null> {
  let match = eq(organization.slug, hostOrSlug)
  if (hostOrSlug.includes(".")) {
    const { linkHosts } = await import("./app.server")
    const owner = await linkHosts.hosts.resolve({ hostname: hostOrSlug })
    if (!owner || owner === "app") {
      return null
    }
    match = eq(organization.id, owner.orgId)
  }
  const [found] = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(match)
  return found ?? null
}
