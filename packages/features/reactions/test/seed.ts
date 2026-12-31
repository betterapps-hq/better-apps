import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { Reaction } from "../src/schema.js"

type Subject = { id: string; orgId: string; createdAt: Date }

export function seedReactions(
  random: SeedContext,
  users: readonly string[],
  subjectType: string,
  subjects: readonly Subject[]
): Reaction[] {
  const reactions: Reaction[] = []
  for (const subject of subjects) {
    if (!random.chance(0.4)) {
      continue
    }
    for (const userId of random.sample(users, 8)) {
      reactions.push({
        id: random.id(),
        orgId: subject.orgId,
        subjectType,
        subjectId: subject.id,
        userId,
        emoji: random.pick(["👍", "❤️", "🎉", "👀", "🤔"]),
        slot: 0,
        createdAt: random.later(subject.createdAt)
      })
    }
  }
  return reactions
}
