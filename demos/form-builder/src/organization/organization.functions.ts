import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { z } from "zod"
import { toSlug, whyNotSlug } from "../forms/slug"
import { auth } from "../server/auth.server"
import { saveBrand } from "../server/brand.server"
import { readExample } from "../server/example.server"
import { Refused } from "../server/forms.server"
import { managerMiddleware, memberMiddleware } from "../server/memberMiddleware"
import { deleteOrganization, freeZone, isAddressFree, readTeam, startOrganization } from "../server/organization.server"

const label = z.string().trim().toLowerCase().max(60)

/** Whether nobody has a free address yet, such as `harbor-repair`. */
export const checkFreeAddress = createServerFn({ method: "GET" })
  .validator(z.object({ label }))
  .handler(async ({ data }) => !whyNotSlug(data.label) && isAddressFree(data.label))

/** Makes an organization for whoever is signed in, and gives back its id. */
export const makeOrganization = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().trim().min(1).max(80), label }))
  .handler(async ({ data }) => {
    const wrong = whyNotSlug(toSlug(data.label) === data.label ? data.label : "?")
    if (wrong) {
      throw new Refused(wrong)
    }
    return startOrganization(data.name, data.label, getRequest().headers)
  })

export const getTeam = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .handler(() => readTeam(getRequest().headers))

/** Saves an organization's name and how people reach it. */
export const saveOrganization = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .validator(
    z.object({
      name: z.string().trim().min(1).max(80),
      contactEmail: z.email().nullable(),
      privacyUrl: z.url({ protocol: /^https?$/ }).nullable()
    })
  )
  .handler(async ({ context: { member }, data: { name, contactEmail, privacyUrl } }) => {
    await auth.api.updateOrganization({
      headers: getRequest().headers,
      body: { organizationId: member.orgId, data: { name } }
    })
    await saveBrand(member.orgId, { contactEmail, privacyUrl })
  })

export const removeOrganization = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .handler(({ context: { member } }) => deleteOrganization(member, getRequest().headers))

/** What free addresses end in, such as `btap.app`. */
export const getFreeZone = createServerFn({ method: "GET" }).handler(() => freeZone)

/** One of the organization's forms, for the pages that show what its people will see. */
export const getExample = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .handler(({ context: { member } }) => readExample(member.orgId))
