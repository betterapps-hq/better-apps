/** What someone in an organization can be. Its owner stays its owner. */
export const roleChoices = [
  { value: "member", label: "Member", about: "Makes forms and reads answers" },
  {
    value: "admin",
    label: "Admin",
    about: "Also deletes forms and answers, and manages your brand, domains and people"
  }
] as const

export type Role = (typeof roleChoices)[number]["value"]

export const readRole = (role: string): Role => (role === "admin" ? "admin" : "member")

/** Such as "Admin". */
export const roleLabel = (role: string): string =>
  role === "owner" ? "Owner" : roleChoices.find(({ value }) => value === readRole(role))!.label

/** Such as "an admin". */
export const asRole = (role: string): string => (readRole(role) === "admin" ? "an admin" : "a member")
