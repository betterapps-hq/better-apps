import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { Comment, CommentThread } from "../src/schema.js"

export function seedComments(random: SeedContext, orgId: string, users: readonly string[], threadCount: number) {
  const threads: CommentThread[] = []
  const comments: Comment[] = []
  const subjects = Array.from({ length: Math.max(1, Math.ceil(threadCount / 2)) }, random.id)
  for (let i = 0; i < threadCount; i++) {
    const id = random.id(),
      createdAt = random.date(),
      createdBy = random.pick(users)
    const commentCount = 1 + random.popularity(16)
    let lastActivityAt = createdAt
    for (let j = 0; j < commentCount; j++) {
      if (j > 0) {
        lastActivityAt = random.later(lastActivityAt)
      }
      comments.push({
        id: random.id(),
        threadId: id,
        orgId,
        authorType: "user",
        authorId: j === 0 ? createdBy : random.pick(users),
        authorName: null,
        text: random.text(),
        body: null,
        createdAt: lastActivityAt,
        editedAt: null,
        deletedAt: null,
        metadata: null
      })
    }
    const resolved = random.chance(0.25)
    threads.push({
      id,
      orgId,
      subjectType: "document",
      subjectId: subjects[random.popularity(subjects.length)]!,
      visibility: "default",
      anchorKind: null,
      anchor: null,
      anchorVersion: null,
      status: resolved ? "resolved" : "open",
      resolvedAt: resolved ? random.later(lastActivityAt) : null,
      resolvedBy: resolved ? random.pick(users) : null,
      resolvedByType: resolved ? "user" : null,
      createdBy,
      createdByType: "user",
      createdAt,
      lastActivityAt,
      commentCount,
      metadata: null
    })
  }
  return { threads, comments }
}
