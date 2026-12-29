import { z } from "zod"

/** What a webhook for all of an organization's forms has in place of a form's id. */
export const everyForm = "all"

/** What a webhook remembers: the form whose answers it gets, by its id, or `everyForm`. */
export const webhookNotes = z.object({ form: z.string().min(1).max(100) })

/** How many days the log of copies goes back. */
export const daysOfCopies = 30

/** How many days an app can take nothing before it's paused. An answer that never arrives is tried for as long. */
export const daysOfTrying = 3
