import type { Actor } from "better-apps"

/** Whether someone runs their organization: they delete, and change its people, brand and domains. */
export const isManager = ({ roles }: Pick<Actor, "roles">): boolean =>
  roles.some((role) => role === "owner" || role === "admin")
