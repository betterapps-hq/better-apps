import { formType, responseType } from "../server/recordTypes"

/** A copy, as far as it says what it's of. */
interface AboutCopy {
  event: { subjects: readonly { subjectType: string; subjectId: string }[] }
}

const idIn = ({ event }: AboutCopy, type: string): string | null =>
  event.subjects.find(({ subjectType }) => subjectType === type)?.subjectId ?? null

/** The id of the form that a copy is about, or that its answer is to. A test is about none. */
export const formOf = (copy: AboutCopy): string | null => idIn(copy, formType)

/** The id of the answer that a copy is of, or `null` when it's about the form itself, or a test. */
export const responseOf = (copy: AboutCopy): string | null => idIn(copy, responseType)
