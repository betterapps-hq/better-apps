// How programs outside the app respond for a check: `POST {path}/respond/:code` with an address made for one step, and
// `POST {path}/checks/:check` with the check's token, for a program that names the record.
import { defineRoute, type RouteContext, type RouteDefinition } from "better-apps"
import { answerRecord, answerStep, type CheckCaller } from "./checks.js"
import type { Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { hashOf } from "./ids.js"
import { inputs } from "./inputs.js"
import { limits } from "./limits.js"
import { assignmentModel, type AssignmentRow } from "./schema.js"

/** Reads a small JSON body, and stops at the first byte too many. */
async function readBody(request: Request): Promise<unknown> {
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength
    if (bytes > limits.bodyBytes) {
      return refuseInput(`Send at most ${limits.bodyBytes / 1024} KB.`)
    }
    text += decoder.decode(chunk, { stream: true })
  }
  try {
    return JSON.parse(text + decoder.decode())
  } catch {
    return refuseInput('Send JSON, such as { "decision": "approve" }.')
  }
}

type Schema<Value> = {
  safeParse: (value: unknown) => { success: true; data: Value } | { success: false; error: { issues: Issues } }
}
type Issues = readonly { message: string; path: PropertyKey[] }[]

async function readAnswer<Value>(request: Request, schema: Schema<Value>): Promise<Value> {
  const result = schema.safeParse(await readBody(request))
  return result.success ? result.data : refuseInput("The body isn't valid.", result.error.issues)
}

/** A program is nobody the app knows, even when its request happens to carry someone's sign-in. */
function callerOf(config: Config, { db, identity, subjects, emit, now, request }: RouteContext): CheckCaller {
  return { engine: { config, db, identity, subjects, emit, now, author: null, eventId: null }, actor: null, request }
}

/** Whether a request carries a check's token. Hashes are compared, so timing says nothing about the token. */
async function hasToken(request: Request, token: string | undefined): Promise<boolean> {
  const [, given] = /^Bearer +(\S+)$/i.exec(request.headers.get("authorization") ?? "") ?? []
  return token !== undefined && given !== undefined && (await hashOf([given])) === (await hashOf([token]))
}

const done = () => Response.json({ ok: true })

export function checkRoutes(config: Config): Record<"respond" | "check", RouteDefinition> {
  return {
    respond: defineRoute({
      path: `${config.path}/respond/:code`,
      method: "POST",
      handler: async (context) => {
        const row = await context.db.findOne<AssignmentRow>({
          model: assignmentModel,
          where: [{ field: "code", value: context.params.code }]
        })
        if (!row || row.check === null) {
          throw new WorkflowsError("NOT_FOUND", "There's nothing to respond to at this address.")
        }
        const answer = await readAnswer(context.request, inputs.answer)
        await answerStep(config, callerOf(config, context), row.stepId, { ...answer, check: row.check })
        return done()
      }
    }),
    check: defineRoute({
      path: `${config.path}/checks/:check`,
      method: "POST",
      handler: async (context) => {
        const { check = "" } = context.params
        const checks = config.options.checks ?? {}
        const token = Object.hasOwn(checks, check) ? checks[check]?.token : undefined
        if (!(await hasToken(context.request, token))) {
          throw new WorkflowsError("UNAUTHENTICATED", "Send this check's own token.")
        }
        const { decision, note, data, ...record } = await readAnswer(context.request, inputs.recordAnswer)
        const answer = { check, decision, note, data }
        if ((await answerRecord(config, callerOf(config, context), record, answer)) === null) {
          throw new WorkflowsError("CONFLICT", "No step is waiting on this check for that record. Try again later.")
        }
        return done()
      }
    })
  }
}
