// How programs outside the app respond for a check: with an address made for one step, or with the check's token, for a
// program that names the record.
import { setupFeature, type RouteContext } from "better-apps"
import { answerRecord, answerStep, type CheckCaller } from "./checks.js"
import type { Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { workflowsEvents } from "./events.js"
import { hashOf } from "./ids.js"
import { routeInputs } from "./inputs.js"
import { limits } from "./limits.js"
import { assignmentModel, type AssignmentRow } from "./schema.js"

const { defineRoute } = setupFeature({ events: workflowsEvents })

/** Reads a small JSON body, and stops at the first byte too many. */
async function readBody(request: Request): Promise<unknown> {
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength
    if (bytes > limits.bodyBytes) {
      throw new WorkflowsError("PAYLOAD_TOO_LARGE", `Send at most ${limits.bodyBytes / 1024} KB.`)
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

function read<Value>(what: "address" | "query" | "body", schema: Schema<Value>, value: unknown): Value {
  const result = schema.safeParse(value)
  return result.success ? result.data : refuseInput(`The ${what} isn't valid.`, result.error.issues)
}

const queryOf = ({ url }: Pick<RouteContext, "url">) => Object.fromEntries(url.searchParams)

/** A program is nobody the app knows, even when its request happens to carry someone's sign-in. */
function callerOf(
  config: Config,
  { db, identity, subjects, emit, now, request }: RouteContext<typeof workflowsEvents>
): CheckCaller {
  return {
    engine: { config, db, identity, subjects, emit, now, author: null, eventId: null, canDoMore: () => true },
    actor: null,
    request
  }
}

/**
 * The answer for a request without a check's token, or `null` when it has it. Hashes are compared, so timing says nothing
 * about the token. A 401 has to say how to sign in, and that a token which was sent is wrong.
 */
async function refuseToken(request: Request, token: string | undefined): Promise<Response | null> {
  const [, given] = /^Bearer +(\S+)$/i.exec(request.headers.get("authorization") ?? "") ?? []
  if (token !== undefined && given !== undefined && (await hashOf([given])) === (await hashOf([token]))) {
    return null
  }
  const error = { code: "UNAUTHENTICATED", message: "Send this check's own token." }
  const challenge = `Bearer realm="checks"${given === undefined ? "" : ', error="invalid_token"'}`
  return Response.json({ error }, { status: 401, headers: { "www-authenticate": challenge } })
}

const counted = () => new Response(null, { status: 204 })

/** Takes the answer of a program that was given an address for one check at one step. */
export function respondByCode(config: Config) {
  return defineRoute({
    path: `${config.path}/responses/:code`,
    method: "PUT",
    docs: {
      params: {
        code: { description: "What names the check and the step. It's at the end of what `respondUrl` returns." }
      },
      body: { type: "application/json", schema: routeInputs.answer },
      answers: { 204: { description: "It counted, or had already." } }
    },
    handler: async (context) => {
      const row = await context.db.findOne<AssignmentRow>({
        model: assignmentModel,
        where: [{ field: "code", value: context.params.code }]
      })
      if (!row || row.check === null) {
        throw new WorkflowsError("NOT_FOUND", "There's nothing to respond to at this address.")
      }
      read("query", routeInputs.noQuery, queryOf(context))
      const said = read("body", routeInputs.answer, await readBody(context.request))
      const answer = { ...said, check: row.check }
      await answerStep(config, callerOf(config, context), row.stepId, answer, "everything")
      return counted()
    }
  })
}

/** Takes the answer of a program that has a check's token and names the record. */
export function respondWithToken(config: Config) {
  return defineRoute({
    path: `${config.path}/subjects/:subjectType/:subjectId/flows/:flow/checks/:check/responses`,
    method: "POST",
    docs: {
      bearer: "The `token` the app set for the check.",
      params: {
        subjectType: { description: "The kind of record, as the app names it." },
        subjectId: { description: "The record's id." },
        flow: { description: "The flow's key." },
        check: { description: "The check, as the app names it." }
      },
      query: {
        spot: {
          description: "The part of the record the run is for, such as `frame:hero`. The whole record, without one."
        }
      },
      body: { type: "application/json", schema: routeInputs.versionedAnswer },
      answers: { 204: { description: "The decision counts, or had already." } }
    },
    handler: async (context) => {
      const { params, request } = context
      const checks = config.options.checks ?? {}
      const { check = "" } = params
      const token = Object.hasOwn(checks, check) ? checks[check]?.token : undefined
      const refused = await refuseToken(request, token)
      if (refused) {
        return refused
      }
      const record = read("address", routeInputs.record, params)
      const { spot } = read("query", routeInputs.spotQuery, queryOf(context))
      const { version, ...said } = read("body", routeInputs.versionedAnswer, await readBody(request))
      const caller = callerOf(config, context)
      const result = await answerRecord(config, caller, { ...record, spot, version }, { ...said, check })
      if (result.runId === null) {
        throw result.hasEnded
          ? new WorkflowsError("CLOSED", "This has already ended, so it isn't waiting on this check.")
          : new WorkflowsError("CONFLICT", "No step is waiting on this check for that record. Try again later.")
      }
      return counted()
    }
  })
}
