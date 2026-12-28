import { deburr, kebabCase } from "@buildkitgg/typescript-utils"
import { authClient } from "./authClient"

/** Makes an organization that the signed-in person owns, and switches to it. */
export async function createOrganization(name: string): Promise<void> {
  // With a few random letters, so two organizations can share a name.
  const slug = `${kebabCase(deburr(name)).slice(0, 40) || "organization"}-${crypto.randomUUID().slice(0, 4)}`
  await authClient.organization.create({ name, slug })
}
