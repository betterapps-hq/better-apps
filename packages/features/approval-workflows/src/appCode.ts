import type { Config } from "./config.js"
import type { Step } from "./flow.js"
import type { AskCondition } from "./moveRun.js"
import type { RouteResponse, RunInfo } from "./options.js"
import { peopleInput, starterOf, toParty, toPerson, type Party } from "./people.js"
import type { BlockedBy, ResponseRow, RunRow, StepRow } from "./schema.js"

/** Code of the app's that failed, named for its admins. The cause is the app's own error. */
export class AppCodeError extends Error {
  readonly blockedBy: BlockedBy

  constructor(blockedBy: BlockedBy, message: string, cause?: unknown) {
    super(message, { cause })
    this.name = "AppCodeError"
    this.blockedBy = blockedBy
  }
}

/** Runs some of the app's code, naming it when it fails. */
export async function naming<Result>(
  blockedBy: BlockedBy,
  message: string,
  call: () => Result | Promise<Result>
): Promise<Result> {
  try {
    return await call()
  } catch (error) {
    throw error instanceof AppCodeError ? error : new AppCodeError(blockedBy, message, error)
  }
}

/** Gives the app's own error back to a caller, since nothing was saved. */
export async function withAppErrors<Result>(call: () => Promise<Result>): Promise<Result> {
  try {
    return await call()
  } catch (error) {
    throw error instanceof AppCodeError ? (error.cause ?? error) : error
  }
}

export function runInfo(run: RunRow): RunInfo {
  const { id, subjectType, subjectId, flow, version, title, data, batch } = run
  return {
    id,
    orgId: run.orgId || null,
    subjectType,
    subjectId,
    spot: run.spot || null,
    flow,
    version,
    title,
    data,
    batch,
    starter: toPerson(starterOf(run))
  }
}

export function stepInfo(step: Pick<StepRow, "id" | "key">, definition: Step) {
  return { id: step.id, key: step.key, name: definition.name ?? definition.key }
}

export function routeResponse(response: ResponseRow | null): RouteResponse | null {
  return response && { decision: response.decision, check: response.check, note: response.note, data: response.data }
}

/** The app's functions, asked about one run. */
export type AppCode = {
  ask: AskCondition
  /** Asks a condition on a route of the step a response ended. */
  askRoute: (response: RouteResponse | null) => AskCondition
  groupPeople: (group: string) => Promise<Party[]>
  dueAt: (step: Pick<StepRow, "id" | "key">, definition: Step, openedAt: Date) => Promise<Date | null>
}

export function appCodeFor({ options }: Config, run: RunInfo): AppCode {
  const askWith = async (name: string, response: RouteResponse | null): Promise<boolean> =>
    naming({ condition: name }, `The "${name}" condition failed.`, async () => {
      const condition = options.conditions?.[name]
      if (!condition) {
        throw new Error(`There's no condition called "${name}".`)
      }
      const answer: unknown = await condition({ run, response })
      // An app without types could return nothing, and guessing what that means could skip a review.
      if (typeof answer !== "boolean") {
        throw new Error(`The "${name}" condition must return true or false.`)
      }
      return answer
    })
  // Asked once for each change, so one that changes its mind can't send a run two ways at once.
  const answers = new Map<string, Promise<boolean>>()
  return {
    ask: async (name) => {
      const answer = answers.get(name) ?? askWith(name, null)
      answers.set(name, answer)
      return answer
    },
    askRoute: (response) => async (name) => askWith(name, response),
    groupPeople: async (name) =>
      naming({ group: name }, `The "${name}" group failed.`, async () => {
        const group = options.groups?.[name]
        if (!group) {
          throw new Error(`There's no group called "${name}".`)
        }
        return peopleInput.parse(await group({ run })).map(toParty)
      }),
    dueAt: async (step, definition, openedAt) => {
      const { deadline } = definition
      if (!deadline) {
        return null
      }
      const { dueAt } = options
      if (!dueAt) {
        return new Date(openedAt.getTime() + deadline.dueAfter * 1000)
      }
      return naming({ dueAt: true }, "`dueAt` failed.", async () => {
        const due: unknown = await dueAt({
          run,
          step: stepInfo(step, definition),
          openedAt,
          dueAfter: deadline.dueAfter
        })
        if (!(due instanceof Date) || Number.isNaN(due.getTime())) {
          throw new Error("`dueAt` must return a valid Date.")
        }
        return due
      })
    }
  }
}
