import { z } from "zod"

/** What a form's short link remembers: the team's name for it, and what its poster says. */
export const linkNotes = z.object({
  name: z.string().trim().min(1).max(60),
  /** The poster's own words. Without them it uses the form's. */
  poster: z
    .object({
      title: z.string().trim().max(100),
      under: z.string().trim().max(300),
      beside: z.string().trim().max(100)
    })
    .optional()
})

export type LinkNotes = z.infer<typeof linkNotes>
