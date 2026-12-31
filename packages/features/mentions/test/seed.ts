import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { Mention } from "../src/feature.js"
import { mentionToken, truncateText } from "../src/tokens.js"

type Message = { id: string; orgId: string; authorId: string; threadId: string; text: string; createdAt: Date }

/** Return the text with tokens alongside the matching inbox entries. */
export function seedMentions<T extends Message>(random: SeedContext, users: readonly string[], messages: readonly T[]) {
  const mentions: Mention[] = []
  const comments = messages.map((message) => {
    if (!random.chance(0.3)) {
      return message
    }
    const userId = random.pick(users)
    if (userId === message.authorId) {
      return message
    }
    const text = mentionToken(userId) + " " + message.text
    mentions.push({
      id: random.id(),
      orgId: message.orgId,
      userId,
      authorId: message.authorId,
      feature: "comments",
      subjectType: "comments.comment",
      subjectId: message.id,
      groupId: message.threadId,
      excerpt: truncateText(text, 280),
      createdAt: message.createdAt
    })
    return { ...message, text }
  })
  return { comments, mentions }
}
