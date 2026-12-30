// The longest ids that comments take fit their columns on every database.
import { createTestApp } from "@better-apps/testing"
import { maxIdLength } from "better-apps"
import { expect, it } from "vite-plus/test"
import { comments, commentModel, threadModel } from "./index.js"

const longest = (letter: string) => letter.repeat(maxIdLength)

it("saves the longest ids of a record, a person and an organization", async () => {
  const record = { subjectType: "t".repeat(64), subjectId: longest("s") }
  const { app, identity } = createTestApp({
    subjects: { [record.subjectType]: { canView: () => true, getOrgId: () => longest("o") } },
    features: [comments({ subjects: { [record.subjectType]: { canComment: () => true } } })],
    users: [{ id: longest("u"), orgId: longest("o") }]
  })
  const author = { actor: identity.actor(longest("u")) }

  const { thread } = await app.api.comments.createThread({ ...record, comment: { text: "Hi" } }, author)
  await app.api.comments.moveSubject({ ...record, toOrgId: longest("n") })

  expect(await app.db.findMany({ model: threadModel })).toMatchObject([{ ...record, orgId: longest("n") }])
  expect(await app.db.findMany({ model: commentModel })).toMatchObject([
    { threadId: thread.id, authorId: longest("u") }
  ])
  const tooLong = { ...record, subjectId: `${record.subjectId}s`, comment: { text: "Hi" } }
  await expect(app.api.comments.createThread(tooLong, author)).rejects.toMatchObject({ code: "INVALID_INPUT" })
})
