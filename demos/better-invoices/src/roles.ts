/** The roles that decide what someone can do in an organization, by the names Better Auth stores. */
export const ownerRole = "owner"
export const accountantRole = "accountant"

/** What each role is called, the one that can do the most first. */
const roleNames = [
  [ownerRole, "Owner"],
  ["admin", "Admin"],
  [accountantRole, "Accountant"]
] as const

/** What someone with these roles is called, by the one that lets them do the most. */
export const roleNameOf = (roles: readonly string[]) =>
  roleNames.find(([role]) => roles.includes(role))?.[1] ?? "Member"

/** Whether someone owns the organization they're acting in, so they moderate it and manage its approvals and domains. */
export const isOwner = ({ roles }: { roles: readonly string[] }) => roles.includes(ownerRole)
