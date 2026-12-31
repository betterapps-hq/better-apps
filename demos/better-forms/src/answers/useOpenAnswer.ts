import { useNavigate } from "@tanstack/react-router"
import { focusSoon } from "../lib/focusSoon"
import { useIsNarrow } from "../lib/useIsNarrow"

export const answerRowId = (id: string) => `answer-${id}`

/** Opens one answer, next to the others or in their place where there's room for one side. */
export function useOpenAnswer() {
  const navigate = useNavigate({ from: "/forms/$formId/answers" })
  const isNarrow = useIsNarrow()

  return {
    /** What a link to an answer takes, so going back leads to the list on a phone. */
    linkOptions: { resetScroll: isNarrow, replace: !isNarrow },
    open: (answer: string | undefined, show?: number) =>
      navigate({
        search: (previous) => ({ ...previous, answer, show: show ?? previous.show }),
        replace: true,
        resetScroll: false
      }),
    /** Goes back to the list, to the answer that was open. */
    async close(id: string) {
      await navigate({ search: (previous) => ({ ...previous, answer: undefined }), resetScroll: false })
      focusSoon(answerRowId(id))
    }
  }
}
