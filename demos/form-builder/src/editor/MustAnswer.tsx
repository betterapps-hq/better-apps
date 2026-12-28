import { SwitchLine } from "../components/SwitchLine"
import type { Question } from "../questions/question"
import { useQuestions } from "./useQuestions"

/** Whether people can leave a question empty. */
export function MustAnswer({ question: { id, isRequired } }: { question: Question }) {
  const { edit } = useQuestions()
  return <SwitchLine label="Has to be answered" isOn={isRequired} onChange={(isOn) => edit(id, { isRequired: isOn })} />
}
