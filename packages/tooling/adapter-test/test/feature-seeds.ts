import type { DatabaseAdapter, Row } from "@better-apps/core"
import { getFeatureTables } from "../../../core/better-apps/src/tables.js"
import { seedAnchor } from "../../../features/anchors/test/seed.js"
import { workflowsSchema } from "../../../features/approval-workflows/src/schema.js"
import { seedWorkflows } from "../../../features/approval-workflows/test/seed.js"
import { attachmentsSchema } from "../../../features/attachments/src/schema.js"
import { seedAttachments } from "../../../features/attachments/test/seed.js"
import { commentModel, threadModel, commentsSchema } from "../../../features/comments/src/schema.js"
import { seedComments } from "../../../features/comments/test/seed.js"
import { domainModel, domainsSchema } from "../../../features/domains/src/schema.js"
import { seedDomains } from "../../../features/domains/test/seed.js"
import { mentionModel, mentionsSchema } from "../../../features/mentions/src/feature.js"
import { seedMentions } from "../../../features/mentions/test/seed.js"
import { seedPresence } from "../../../features/presence/test/seed.js"
import { reactionModel, reactionsSchema } from "../../../features/reactions/src/schema.js"
import { seedReactions } from "../../../features/reactions/test/seed.js"
import { schedulingSchema } from "../../../features/scheduling/src/schema.js"
import { seedScheduling } from "../../../features/scheduling/test/seed.js"
import { shortLinksSchema } from "../../../features/short-links/src/schema.js"
import { seedShortLinks } from "../../../features/short-links/test/seed.js"
import { webhooksSchema } from "../../../features/webhooks/src/schema.js"
import { seedWebhooks } from "../../../features/webhooks/test/seed.js"
import { seedContext } from "./seed-context.js"

export const featureSchema = getFeatureTables([
  { id: "workflows", schema: workflowsSchema },
  { id: "attachments", schema: attachmentsSchema },
  { id: "comments", schema: commentsSchema() },
  { id: "domains", schema: domainsSchema },
  { id: "mentions", schema: mentionsSchema },
  { id: "reactions", schema: reactionsSchema },
  { id: "scheduling", schema: schedulingSchema },
  { id: "shortLinks", schema: shortLinksSchema },
  { id: "webhooks", schema: webhooksSchema }
])

const defaults = { seed: 42, organizations: 10, usersPerOrganization: 100, threadsPerOrganization: 500 }
async function tenant({ seed, usersPerOrganization, threadsPerOrganization }: typeof defaults, index: number) {
  const stream = (feature: string) => seedContext(seed, index, feature)
  const identity = stream("identity")
  const orgId = identity.id(),
    users = Array.from({ length: usersPerOrganization }, identity.id)
  const owner = users[0]!
  const domains = seedDomains(stream("domains"), orgId, owner)
  const messages = seedComments(stream("comments"), orgId, users, threadsPerOrganization)
  const anchors = stream("anchors")
  const threads = messages.threads.map((thread) => {
    if (!anchors.chance(0.35)) {
      return thread
    }
    const { kind, value } = seedAnchor(anchors)
    return { ...thread, anchorKind: kind, anchor: value }
  })
  const { comments, mentions } = seedMentions(stream("mentions"), users, messages.comments)
  const reactions = seedReactions(stream("reactions"), users, commentModel, comments)
  const presence = stream("presence")
  const rooms = seedPresence(presence, users, threads, () => seedAnchor(presence))
  const rows = {
    [domainModel]: domains,
    [threadModel]: threads,
    [commentModel]: comments,
    [mentionModel]: mentions,
    [reactionModel]: reactions,
    ...seedAttachments(stream("attachments"), comments),
    ...seedShortLinks(stream("shortLinks"), domains[0]!, threads),
    ...(await seedWorkflows(stream("workflows"), orgId, users, threads)),
    ...seedScheduling(stream("scheduling"), orgId, users, 52),
    ...seedWebhooks(stream("webhooks"), orgId, owner, comments)
  } satisfies Record<string, Row[]>
  return { orgId, users, rooms, rows }
}

export async function createFeatureDataset(options = defaults) {
  const { organizations, usersPerOrganization, threadsPerOrganization } = options
  for (const [key, value] of Object.entries({ organizations, usersPerOrganization, threadsPerOrganization })) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(key + " must be a non-negative integer.")
    }
  }
  if (organizations && !usersPerOrganization) {
    throw new RangeError("Each organization needs at least one user.")
  }
  return Promise.all(Array.from({ length: organizations }, (_, index) => tenant(options, index)))
}

/** Each organization's rows commit together, with parents inserted before children. */
export async function seedFeatures(db: DatabaseAdapter, tenants: Awaited<ReturnType<typeof createFeatureDataset>>) {
  for (const { rows } of tenants) {
    await db.batch(
      Object.entries(rows)
        .filter(([, data]) => data.length > 0)
        .map(([model, data]) => ({ type: "createMany", model, data }))
    )
  }
}
