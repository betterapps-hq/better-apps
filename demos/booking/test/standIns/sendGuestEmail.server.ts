import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { records } from "./records.server"

export const guestLinks = {
  get: async (subjectId: string) => records.urlOf({ subjectType: schedulingSubjectTypes.booking, subjectId })
}
