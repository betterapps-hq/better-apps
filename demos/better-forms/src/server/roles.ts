import { isOrgAdmin } from "better-apps"

/** Whether someone runs their organization: they delete, and change its people, brand and domains. */
export const isManager = isOrgAdmin
