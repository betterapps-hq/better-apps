import type { WorkflowsEventData } from "@better-apps/approval-workflows"
import { CommentsError } from "@better-apps/comments"
import { isReasoned, reasonIdOf } from "./approval-reason"
import { app } from "./better-apps.server"

/**
 * Posts why someone asked for changes to an invoice, or rejected it, as their comment. Its visibility keeps it to the
 * team, so nobody a link lets in sees it.
 */
export async function postReason(
  { run, response }: WorkflowsEventData["response.recorded"],
  createdAt: Date
): Promise<void> {
  const { person, decision, note } = response
  if (run.subjectType !== "invoice" || !person?.userId || !note?.trim() || !isReasoned(decision)) {
    return
  }
  const id = reasonIdOf(response.id)
  try {
    await app.api.comments.createThread(
      {
        id,
        commentId: id,
        subjectType: "invoice",
        subjectId: run.subjectId,
        visibility: "team",
        // What was typed is plain text, so nothing in it counts as a mention.
        body: note.trim().replaceAll("@[", "\\@["),
        metadata: { decision }
      },
      { author: { type: "user", userId: person.userId }, createdAt }
    )
  } catch (error) {
    // It's posted already, and has been edited or deleted since.
    if (!(error instanceof CommentsError && error.code === "CONFLICT")) {
      throw error
    }
  }
}
