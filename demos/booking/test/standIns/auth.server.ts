import { fullOrganization, organizationsOf, sessionOf } from "../accounts"
import { currentVisit } from "../visit"

export const auth = {
  api: {
    getSession: async () => sessionOf(currentVisit().who),
    listOrganizations: async () => organizationsOf(currentVisit().who),
    getFullOrganization: async () => fullOrganization(currentVisit().who)
  }
}
