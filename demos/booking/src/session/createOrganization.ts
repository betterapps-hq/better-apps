import { authRequest } from "./authRequest"

/** A short name for an organization's addresses, with a few random letters so two of them can share a name. */
function slugOf(name: string): string {
  const base = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  return `${base || "organization"}-${crypto.randomUUID().slice(0, 4)}`
}

/** Makes an organization that the signed-in person owns, and switches to it. Gives back why when it didn't work. */
export async function createOrganization(name: string): Promise<string | null> {
  const trimmed = name.trim()
  return trimmed
    ? authRequest("organization/create", { name: trimmed, slug: slugOf(trimmed) })
    : "Give your organization a name."
}
