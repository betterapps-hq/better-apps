import { currentVisit } from "../visit"

export async function findOrganization(slug: string) {
  const { organization } = currentVisit().studio
  return slug === organization.slug ? organization : null
}
