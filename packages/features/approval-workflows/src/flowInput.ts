import { z } from "zod"
import { personInput } from "./people.js"
import type { Definition } from "./schema.js"

// The shape of a flow that comes from a browser. `checkFlow` says what else is wrong with it, all at once.

const word = z.string().min(1).max(64)
const name = z.string().trim().min(1).max(255)
const share = z.strictObject({ share: z.number() })

const named = { key: word.optional(), when: word.optional() }
const asked = {
  ...named,
  count: z.union([z.number(), z.enum(["all", "majority"]), share]).optional(),
  vote: z
    .union([
      z.literal(true),
      z.strictObject({
        quorum: z.union([z.number(), z.literal("majority"), share]).optional(),
        quorumCountsAbstentions: z.boolean().optional(),
        closed: z.boolean().optional()
      })
    ])
    .optional()
}

const requirement = z.union([
  z.strictObject({ ...named, check: word }),
  z.strictObject({ ...asked, chosen: word }),
  z.strictObject({ ...asked, group: word }),
  z.strictObject({ ...asked, role: word }),
  z.strictObject({ ...asked, people: z.array(personInput) }),
  z.strictObject({ ...asked, starter: z.literal(true) })
])

const route = z.union([word, z.strictObject({ to: word, when: word.optional(), max: z.number().optional() })])
const routes = z.union([route, z.array(route)])
const on = z.strictObject({
  approve: routes.optional(),
  reject: routes.optional(),
  changes: routes.optional(),
  overdue: routes.optional()
})

const step = z.strictObject({
  key: word,
  name: name.optional(),
  requires: z.array(requirement),
  on: on.optional(),
  deadline: z
    .strictObject({ dueAfter: z.number(), remindBefore: z.number().optional(), remindEvery: z.number().optional() })
    .optional(),
  revises: z.boolean().optional(),
  selfApproval: z.boolean().optional()
})

/** A flow an organization writes. It's the shape of one in code, without a `data` schema. */
export const definitionInput: z.ZodType<Definition, Definition> = z.strictObject({
  name,
  steps: z.array(step),
  detours: z.array(step.extend({ on: on.extend({ approve: routes }) })).optional(),
  separate: z.boolean().optional(),
  keepPlace: z.boolean().optional(),
  valid: z.strictObject({ for: z.number(), remindBefore: z.number().optional() }).optional()
})
