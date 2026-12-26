import type { StandardSchemaV1 } from "better-apps"

/** How many must approve: a number, everyone, more than half, or a share such as two thirds. */
export type Count = number | "all" | "majority" | Share

/** The fewest who must vote before a vote is won or lost. */
export type Quorum = number | "majority" | Share

/** A part of the people asked. */
type Share = {
  /** A fraction, such as `0.5` for half. */
  share: number
}

/** How a vote is counted. */
export type VoteOptions = {
  /** Closes the vote at the step's deadline, once this many have voted. `0` lets silence decide. */
  quorum?: Quorum | undefined
  /** Counts whoever abstains toward the quorum. They still aren't counted for or against. */
  quorumCountsAbstentions?: boolean | undefined
  /** Keeps who voted which way private. */
  closed?: boolean | undefined
}

/** Someone to ask: a user, or a person without an account. */
export type Person =
  | {
      /** A user's id. */
      userId: string
    }
  | {
      /** What people see. */
      name: string
      /** The address they're known by, for a person without an account. */
      email: string
    }
  | {
      /** What people see. */
      name: string
      /** What the app knows them by, for a person without an account or an email address. */
      id: string
    }

type RequirementBase = {
  /** Names the requirement. The word it already has, such as `legal`, by default. */
  key?: string | undefined
  /** A condition. The requirement is left out when it says `false`. */
  when?: string | undefined
}

/** A requirement that a program meets. */
export type CheckRequirement = RequirementBase & {
  /** The check, as the app names it, such as `brand`. */
  check: string
}

/** A requirement that people meet. */
export type PeopleRequirement = RequirementBase & {
  /** 1 by default, or `"majority"` with a `vote`. */
  count?: Count | undefined
  /** Makes a rejection a vote against, instead of ending the step. */
  vote?: true | VoteOptions | undefined
} & (
    | {
        /** Whoever starts the run chooses them, in `approvers` under this name. */
        chosen: string
      }
    | {
        /** A group the app names. */
        group: string
      }
    | {
        /** Everyone in the organization with this role. */
        role: string
      }
    | {
        /** These people. */
        people: readonly Person[]
      }
    | {
        /** Whoever started the run. */
        starter: true
      }
  )

/** Something a step needs before it's approved. */
export type Requirement = CheckRequirement | PeopleRequirement

/** How a step can end. */
export type Outcome = "approve" | "reject" | "changes" | "overdue"

/** Where an outcome leads: another step's key, `approved` or `rejected`. */
export type Route = {
  /** The key of a step, or `approved` or `rejected` to end the run. */
  to: string
  /** A condition. The route is only taken when it says `true`. */
  when?: string | undefined
  /** How many times the route can be taken, up to 20. */
  max?: number | undefined
}

/** One route, or several to try in order. A key on its own is a route that's always taken. */
export type Routes = string | Route | readonly (string | Route)[]

/** When a step is overdue, in seconds. */
export type Deadline = {
  /** Seconds from when the step opens until it's due, such as `432000` for 5 days. */
  dueAfter: number
  /** Seconds before the deadline to remind people. */
  remindBefore?: number | undefined
  /** Seconds between reminders after the deadline. */
  remindEvery?: number | undefined
}

/** One step of a flow. */
export type Step = {
  /** Names the step in the flow, such as `legal`. */
  key: string
  /** What people see. The key, by default. */
  name?: string | undefined
  /** What it needs before it's approved: all of these. */
  requires: readonly Requirement[]
  /** Where each outcome leads, when it isn't the usual place. */
  on?: { readonly [O in Outcome]?: Routes | undefined } | undefined
  /** When it's due, with every length in seconds. Never, by default. */
  deadline?: Deadline | undefined
  /** Whether the people here make the changes, so a new version doesn't interrupt them. Such a step can't have a check. */
  revises?: boolean | undefined
  /** Whether the person who started the run can approve here. */
  selfApproval?: boolean | undefined
}

/** A step outside the list, which a run only goes to when a route says so. */
export type Detour = Step & { on: { approve: Routes } }

/** How long an approval lasts, in seconds. */
export type Validity = {
  /** Seconds an approval lasts from when it's given. */
  for: number
  /** Seconds before it runs out to say so, with `run.lapsing`. */
  remindBefore?: number | undefined
}

/** The steps a record goes through before it's approved. */
export type Flow = {
  /** What people see. */
  name: string
  /** What happens when everyone approves, in order. */
  steps: readonly Step[]
  /** Where a run can go otherwise, such as an appeal. */
  detours?: readonly Detour[] | undefined
  /** Checks the facts a run carries, such as `{ amount: 30000 }`. Without it, a run carries none. */
  data?: StandardSchemaV1 | undefined
  /** Keeps someone who responded at one step of a run from responding at a different one. */
  separate?: boolean | undefined
  /** Keeps a run at its step when the record changes, instead of sending it back to the first. */
  keepPlace?: boolean | undefined
  /** How long an approval lasts, in seconds. Forever, by default. */
  valid?: Validity | undefined
}

export const outcomes: readonly Outcome[] = ["approve", "reject", "changes", "overdue"]

/** Whether a place is where a run ends, and not a step. */
export function isEnd(place: string): place is "approved" | "rejected" {
  return place === "approved" || place === "rejected"
}

/** A flow's steps by key, with the `starter` detour every flow has. */
export type Plan = {
  steps: ReadonlyMap<string, Step>
  /** The keys of the steps in the list, without the detours. */
  order: readonly string[]
  first: string
}

export function planFlow(flow: Flow): Plan {
  const steps = new Map([...flow.steps, ...(flow.detours ?? [])].map((step) => [step.key, step]))
  const order = flow.steps.map((step) => step.key)
  const [first] = order
  if (first === undefined) {
    throw new Error("A flow needs at least one step.")
  }
  if (!steps.has("starter")) {
    steps.set("starter", {
      key: "starter",
      name: "Changes requested",
      requires: [{ starter: true }],
      revises: true,
      on: { approve: first }
    })
  }
  return { steps, order, first }
}

export function getStep(plan: Plan, key: string): Step {
  const step = plan.steps.get(key)
  if (!step) {
    throw new Error(`The flow has no step called "${key}".`)
  }
  return step
}

/** The routes a flow gives for an outcome, without the usual place. */
export function writtenRoutes(step: Step, outcome: Outcome): readonly Route[] {
  const routes = step.on?.[outcome]
  if (routes === undefined) {
    return []
  }
  const list = typeof routes === "string" || "to" in routes ? [routes] : routes
  return list.map((route) => (typeof route === "string" ? { to: route } : route))
}

export function isAlwaysTaken(route: Route): boolean {
  return route.when === undefined && route.max === undefined
}

function usualPlace(plan: Plan, step: Step, outcome: Outcome): string | undefined {
  switch (outcome) {
    case "approve": {
      const index = plan.order.indexOf(step.key)
      return index === -1 ? undefined : (plan.order[index + 1] ?? "approved")
    }
    case "reject":
      return "rejected"
    case "changes":
      return "starter"
    case "overdue":
      return undefined
  }
}

/** Every route an outcome can take, in the order they're tried, ending with the usual place when it can be reached. */
export function routesFor(plan: Plan, step: Step, outcome: Outcome): readonly Route[] {
  const written = writtenRoutes(step, outcome)
  const usual = usualPlace(plan, step, outcome)
  return usual === undefined || written.some(isAlwaysTaken) ? written : [...written, { to: usual }]
}

/** A requirement's key: its own, or the word it already has. */
export function keyOf(requirement: Requirement): string {
  if (requirement.key !== undefined) {
    return requirement.key
  }
  if ("check" in requirement) {
    return requirement.check
  }
  if ("chosen" in requirement) {
    return requirement.chosen
  }
  if ("group" in requirement) {
    return requirement.group
  }
  if ("role" in requirement) {
    return requirement.role
  }
  return "people" in requirement ? "people" : "starter"
}

export function voteOf(requirement: PeopleRequirement): VoteOptions | undefined {
  return requirement.vote === true ? {} : requirement.vote
}

export function countOf(requirement: PeopleRequirement): Count {
  return requirement.count ?? (requirement.vote ? "majority" : 1)
}
