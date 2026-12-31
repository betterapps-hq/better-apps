import { authClient } from "./auth-client"

/** An address-safe name for an organization, such as `cafe-luna-3f9a`. The end lets two organizations share a name. */
function slugOf(name: string): string {
  const plain = name.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase()
  const words = plain.match(/[a-z\d]+/g) ?? ["organization"]
  return `${words.join("-").slice(0, 40)}-${crypto.randomUUID().slice(0, 4)}`
}

/** Makes an organization that the signed-in person owns, and switches to it. */
export async function createOrganization(name: string): Promise<void> {
  await authClient.organization.create({ name, slug: slugOf(name) })
}
