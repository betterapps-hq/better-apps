import type { Identity } from "better-apps"
import { limits, rulesFor, stepsOf, type Config, type StartableFlow } from "./config.js"
import { refuseInput } from "./errors.js"
import { countOf, keyOf } from "./flow.js"
import type { StartInput } from "./options.js"
import type { RunRow } from "./schema.js"

const encoder = new TextEncoder()

/** How many bytes a value takes as JSON. */
export function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length
}

/**
 * A value as the database gives it back, such as a date as text, so the app's code sees the same one before and after
 * it's saved. `undefined` for something JSON can't hold.
 */
export function asSaved(value: unknown): unknown {
  try {
    const json = JSON.stringify(value) as string | undefined
    return json === undefined ? undefined : JSON.parse(json)
  } catch {
    return undefined
  }
}

/** The flow a record's run can start with, or `INVALID_INPUT`. */
export function findFlow(config: Config, { subjectType, flow: key }: Pick<StartInput, "subjectType" | "flow">) {
  const flow = config.flows.get(key)
  if (!flow || !rulesFor(config, subjectType).flows?.includes(key)) {
    return refuseInput(`The "${subjectType}" subject type has no "${key}" flow.`)
  }
  return flow
}

/** Refuses a flow that counts everyone with a role, when the identity provider can't say who that is. */
export function requireRoles(identity: Identity, flow: StartableFlow): void {
  if (identity.listMembers) {
    return
  }
  for (const step of stepsOf(flow.definition)) {
    for (const requirement of step.requires) {
      if ("role" in requirement && (requirement.vote || typeof countOf(requirement) !== "number")) {
        refuseInput(
          `The identity provider can't list who has the "${requirement.role}" role, so "${keyOf(requirement)}" in the ` +
            `"${step.key}" step can only ask for a number of approvals.`
        )
      }
    }
  }
}

/** Refuses approvers that don't match the words the flow uses for people whoever starts it chooses. */
export function checkApprovers({ definition }: StartableFlow, approvers: StartInput["approvers"] = {}) {
  const words = new Set(
    stepsOf(definition).flatMap(({ requires }) => requires.flatMap((one) => ("chosen" in one ? one.chosen : [])))
  )
  const unknown = Object.keys(approvers).find((word) => !words.has(word))
  if (unknown !== undefined) {
    refuseInput(`This flow has nobody called "${unknown}" to choose.`)
  }
  const missing = [...words].find((word) => !approvers[word]?.length)
  if (missing !== undefined) {
    refuseInput(`Choose at least one person for "${missing}".`)
  }
  return Object.fromEntries(Object.entries(approvers).map(([word, people]) => [word, [...people]]))
}

/** Facts as a run keeps them. */
function keptFacts(facts: unknown): Record<string, unknown> | null {
  if (facts === undefined || facts === null) {
    return null
  }
  const saved = asSaved(facts)
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) {
    return refuseInput("The run's `data` must be an object that JSON can hold.")
  }
  if (jsonBytes(saved) > limits.dataBytes) {
    return refuseInput(`The run's \`data\` must be at most ${limits.dataBytes / 1024} KB.`)
  }
  return { ...saved }
}

/**
 * Checks a run's facts with the flow's own schema, and returns them as the schema does and as they were given. A flow in
 * code without a schema takes none.
 */
export async function checkFacts(
  { schema, version }: StartableFlow,
  data: Record<string, unknown> | undefined
): Promise<Pick<RunRow, "data" | "givenData">> {
  let facts: unknown = data
  if (schema) {
    const result = await schema["~standard"].validate(data)
    if (result.issues) {
      return refuseInput("The run's `data` isn't valid.", result.issues)
    }
    facts = result.value
  } else if (version === null && data !== undefined) {
    return refuseInput("This flow has no `data` schema, so it takes no `data`.")
  }
  return { data: keptFacts(facts), givenData: keptFacts(data) }
}
