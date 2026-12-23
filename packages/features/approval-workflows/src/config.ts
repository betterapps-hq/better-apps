import type { AnchorKind } from "@better-apps/anchors"
import type { StandardSchemaV1 } from "better-apps"
import { checkFlow, type FlowProblem, type KnownNames } from "./checkFlow.js"
import { refuseInput } from "./errors.js"
import { planFlow, type Flow, type Step } from "./flow.js"
import type { SubjectRules, WorkflowsOptions } from "./options.js"
import type { Definition } from "./schema.js"

/** The most of everything that isn't about a flow's own shape. */
export const limits = {
  /** People one requirement can ask, and members of a role that can be counted. */
  people: 100,
  note: 2000,
  responseBytes: 4 * 1024,
  dataBytes: 16 * 1024,
  anchorBytes: 4 * 1024,
  /** What a program outside the app can send: a note and data, however they're escaped. */
  bodyBytes: 32 * 1024,
  /** The fewest characters of a check's token, which works for every organization's records. */
  tokenLength: 32,
  /** Runs in one `startMany`, steps in one `approveMany` and records in one `statusMany`. */
  bulk: 50,
  page: 20,
  maxPage: 50,
  inboxCount: 100
} as const

/** A flow a run can start with: how it's kept, and the schema that checks its data. */
export type StartableFlow = {
  key: string
  definition: Definition
  /** The version of an organization's flow, or `null` for one in code. */
  version: number | null
  schema: StandardSchemaV1 | null
}

/** The options, checked once when the feature is created. */
export type Config = {
  options: WorkflowsOptions
  flows: ReadonlyMap<string, StartableFlow>
  names: KnownNames
  anchors: ReadonlyMap<string, AnchorKind>
  /** Where programs outside the app respond, without a trailing slash. */
  path: string
  /** The app's own address, or `null` when it hasn't said. */
  baseUrl: string | null
}

const flowKeyPattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** A flow's problems, one to a line, each with the step it's about. */
export function describeProblems(problems: readonly FlowProblem[]): string {
  return problems.map(({ step, message }) => `- ${step === null ? "" : `"${step}": `}${message}`).join("\n")
}

/** A flow as it's stored with each run, which leaves out its `data` schema. */
function definitionOf({ data: _data, ...definition }: Flow): Definition {
  return definition
}

function resolvePath(path: string): string {
  const trimmed = `/${path.replace(/^\/+|\/+$/g, "")}`
  if (!/^(?:\/[\w\-.~!$&'()*+,;=@]+)+$/.test(trimmed)) {
    throw new Error(`The workflows \`path\` "${path}" must be a path such as "/api/apps/workflows".`)
  }
  return trimmed
}

function resolveBaseUrl(baseUrl: string | undefined): string | null {
  if (baseUrl === undefined) {
    return null
  }
  const url = new URL(baseUrl)
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`The workflows \`baseUrl\` "${baseUrl}" must be an origin, such as "https://app.example.com".`)
  }
  return url.origin
}

function resolveAnchors(kinds: readonly AnchorKind[] = []): ReadonlyMap<string, AnchorKind> {
  const anchors = new Map<string, AnchorKind>()
  for (const anchor of kinds) {
    if (anchors.has(anchor.kind)) {
      throw new Error(`The "${anchor.kind}" anchor kind is registered twice.`)
    }
    anchors.set(anchor.kind, anchor)
  }
  return anchors
}

export function resolveConfig(options: WorkflowsOptions): Config {
  if (Object.keys(options.subjects).length === 0) {
    throw new Error("Workflows need at least one subject type.")
  }
  const names: KnownNames = {
    groups: new Set(Object.keys(options.groups ?? {})),
    conditions: new Set(Object.keys(options.conditions ?? {})),
    checks: new Set(Object.keys(options.checks ?? {}))
  }
  const flows = new Map<string, StartableFlow>()
  for (const [key, flow] of Object.entries(options.flows)) {
    if (!flowKeyPattern.test(key)) {
      throw new Error(
        `The flow "${key}" must have a key of lowercase words joined by hyphens, such as design-approval.`
      )
    }
    const problems = checkFlow(flow, names)
    if (problems.length > 0) {
      throw new Error(`The "${key}" flow can't be used:\n${describeProblems(problems)}`)
    }
    flows.set(key, { key, definition: definitionOf(flow), version: null, schema: flow.data ?? null })
  }
  for (const [subjectType, rules] of Object.entries(options.subjects)) {
    for (const flow of rules.flows ?? []) {
      if (!flows.has(flow)) {
        throw new Error(`The "${subjectType}" subject type uses the "${flow}" flow, which doesn't exist.`)
      }
    }
  }
  for (const [check, { token }] of Object.entries(options.checks ?? {})) {
    if (token !== undefined && token.length < limits.tokenLength) {
      throw new Error(`The "${check}" check's token must be at least ${limits.tokenLength} characters.`)
    }
  }
  return {
    options,
    flows,
    names,
    anchors: resolveAnchors(options.anchors),
    path: resolvePath(options.path ?? "/api/apps/workflows"),
    baseUrl: resolveBaseUrl(options.baseUrl)
  }
}

/** The rules for a kind of record, or `INVALID_INPUT`. */
export function rulesFor(config: Config, subjectType: string): SubjectRules {
  const { subjects } = config.options
  const rules = Object.hasOwn(subjects, subjectType) ? subjects[subjectType] : undefined
  return rules ?? refuseInput(`Workflows aren't set up for the "${subjectType}" subject type.`)
}

/** Every step a flow has, with its detours and the `starter` step. */
export function stepsOf(definition: Definition): readonly Step[] {
  return [...planFlow(definition).steps.values()]
}
