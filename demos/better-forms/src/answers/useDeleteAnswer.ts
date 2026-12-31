import { useRouter } from "@tanstack/react-router"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import type { ResponseDetails } from "../server/responses.server"
import { modals } from "../ui"
import { removeAnswer } from "./answers.functions"

/** What goes with an answer, such as " and its photo". */
function filesOn({ files }: Pick<ResponseDetails, "files">): string {
  const all = Object.values(files)
  if (all.length === 0) {
    return ""
  }
  const isPhotos = all.every(({ contentType }) => contentType.startsWith("image/"))
  return ` and its ${isPhotos ? "photo" : "file"}${all.length === 1 ? "" : "s"}`
}

/** Asks whether to delete an answer, and deletes it. `leave` shows something else before it's gone. */
export function useDeleteAnswer(formId: string) {
  const router = useRouter()
  const { writeError, run } = useAction()
  useRefusal(writeError)

  return async (answer: ResponseDetails, leave: () => Promise<void>) => {
    const { title } = answer.summary
    const isMeant = await modals.confirm({
      title: "Delete this answer?",
      description: `You can’t get “${title}”${filesOn(answer)} back.`,
      confirmLabel: "Delete the answer",
      cancelLabel: "Keep it"
    })
    if (isMeant) {
      const remove = () => removeAnswer({ data: { formId, responseId: answer.id } })
      if (await run(remove, `“${title}” is deleted`)) {
        await leave()
        await router.invalidate({ sync: true })
      }
    }
  }
}
