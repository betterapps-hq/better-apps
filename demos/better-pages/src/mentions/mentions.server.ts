import { replaceMentions } from "@better-apps/mentions"
import { btapCommentsThread, mentionsSeen } from "@schema"
import type { Actor } from "better-apps"
import { and, db, eq, inArray } from "void/db"
import { app } from "../server/app.server"
import type { MentionSummary } from "./mention"

/** The most mentions the app lists. */
const mostListed = 50

/** Where someone was mentioned in the space they have open, the latest first. */
export async function listMentions(actor: Actor & { orgId: string }): Promise<MentionSummary[]> {
  const [{ mentions, users }, [seen]] = await Promise.all([
    app.api.mentions.listMentions({ limit: mostListed }, { actor }),
    db
      .select({ at: mentionsSeen.seenAt })
      .from(mentionsSeen)
      .where(and(eq(mentionsSeen.userId, actor.userId), eq(mentionsSeen.orgId, actor.orgId)))
  ])
  const threadIds = [...new Set(mentions.flatMap(({ groupId }) => groupId ?? []))]
  const threads =
    threadIds.length > 0
      ? await db
          .select({ id: btapCommentsThread.id, pageId: btapCommentsThread.subjectId })
          .from(btapCommentsThread)
          .where(inArray(btapCommentsThread.id, threadIds))
      : []
  const pages = new Map(threads.map(({ id, pageId }) => [id, pageId]))
  return mentions.flatMap(({ id, groupId, authorId, excerpt, createdAt }) => {
    const pageId = groupId && pages.get(groupId)
    return pageId
      ? {
          id,
          pageId,
          threadId: groupId,
          authorId,
          text: replaceMentions(excerpt ?? "", (userId) => users[userId]?.name?.split(" ")[0]),
          createdAt,
          isNew: !seen || createdAt > seen.at
        }
      : []
  })
}

/** Notes that someone has looked at their mentions. */
export async function markSeen({ userId, orgId }: { userId: string; orgId: string }): Promise<void> {
  const seenAt = new Date()
  await db
    .insert(mentionsSeen)
    .values({ userId, orgId, seenAt })
    .onConflictDoUpdate({ target: [mentionsSeen.userId, mentionsSeen.orgId], set: { seenAt } })
}
