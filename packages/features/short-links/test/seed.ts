import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import { linkModel, clickModel, type LinkRow, type ClickRow } from "../src/schema.js"

export function seedShortLinks(
  random: SeedContext,
  domain: { orgId: string; hostname: string },
  subjects: readonly { id: string; createdBy: string; createdAt: Date }[]
) {
  const links: LinkRow[] = [],
    clicks: ClickRow[] = []
  const { orgId, hostname } = domain
  for (const subject of subjects) {
    const id = random.id(),
      createdAt = random.later(subject.createdAt),
      count = random.popularity(24)
    let lastClickedAt: Date | null = null
    for (let i = 0; i < count; i++) {
      const clickedAt = random.later(createdAt)
      if (!lastClickedAt || clickedAt > lastClickedAt) {
        lastClickedAt = clickedAt
      }
      clicks.push({
        id: random.id(),
        linkId: id,
        clickedAt,
        host: hostname,
        country: random.pick(["US", "DE", "GB", null]),
        referrer: null,
        outcome: "opened",
        slot: new Date(Math.floor(clickedAt.getTime() / 900000) * 900000)
      })
    }
    links.push({
      id,
      code: id,
      scope: orgId,
      owner: "org:" + orgId,
      orgId,
      createdBy: subject.createdBy,
      url: null,
      subjectType: "comments.thread",
      subjectId: subject.id,
      grantsView: false,
      metadata: null,
      forEmail: null,
      forName: null,
      signIn: false,
      enabled: true,
      expiresAt: null,
      expiryToken: null,
      clicks: count,
      lastClickedAt,
      createdAt,
      updatedAt: createdAt
    })
  }
  return { [linkModel]: links, [clickModel]: clicks }
}
