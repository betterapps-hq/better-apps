import type { Actor, GrantCheck, Share, SubjectContext, SubjectDefinition, SubjectGrants } from "better-apps"
import type { Config } from "./config.js"
import { findIn } from "./loadRun.js"
import { isSamePerson, partyOf, readAddresses, userParty, type Addresses } from "./people.js"
import { canManage, canSeeData } from "./rules.js"
import { assignmentModel, runModel, type AssignmentRow, type RunRow } from "./schema.js"

/** The subject type for a run, so other features can attach to one, such as a discussion or a signed form. */
export const workflowSubjectTypes = { run: "workflows.run" } as const

/** Runs as a subject type. Whoever sees a run's `data` sees what's attached to it, and nobody it only asks does. */
export function workflowSubjects(config: Config): Record<string, SubjectDefinition> {
  const runsFor = async ({ db }: SubjectContext, ids: readonly string[]) => {
    const runs = await findIn<RunRow>(db, runModel, "id", ids)
    const byId = new Map(runs.map((run) => [run.id, run]))
    return ids.map((id) => byId.get(id))
  }
  const canViewMany = async (
    pairs: readonly { actor: Actor; subjectId: string }[],
    context: SubjectContext
  ): Promise<boolean[]> => {
    const runs = await runsFor(
      context,
      pairs.map(({ subjectId }) => subjectId)
    )
    const checks = pairs.flatMap(({ actor }, index) => {
      const run = runs[index]
      return run ? [{ index, actor, run }] : []
    })
    const allowed = await canSeeData(context.subjects, checks)
    const answers = pairs.map(() => false)
    for (const [position, { index, actor, run }] of checks.entries()) {
      answers[index] = allowed[position] === true || (await canManage(config, actor, run.orgId))
    }
    return answers
  }
  const getOrgIds = async (refs: readonly { subjectId: string }[], context: SubjectContext) => {
    const runs = await runsFor(
      context,
      refs.map(({ subjectId }) => subjectId)
    )
    return runs.map((run) => run?.orgId || null)
  }
  return {
    [workflowSubjectTypes.run]: {
      canView: async (args, context) => (await canViewMany([args], context))[0] === true,
      canViewMany,
      getOrgId: async (ref, context) => (await getOrgIds([ref], context))[0] ?? null,
      getOrgIds,
      isRestricted: async ({ subjectId }, context) => {
        const [run] = await runsFor(context, [subjectId])
        return !run || context.subjects.isRestricted({ subjectType: run.subjectType, subjectId: run.subjectId })
      }
    }
  }
}

type SignedInCheck = GrantCheck & { actor: Actor }

/** Whether a row of a run asks someone signed in. */
function asks(row: AssignmentRow, run: RunRow, actor: Actor, addresses: Addresses): boolean {
  return row.role === null
    ? isSamePerson(partyOf(row), userParty(actor.userId), addresses)
    : (actor.orgId ?? "") === run.orgId && actor.roles.includes(row.role)
}

/** Lets someone signed in see a record while a run on it asks them, unless the app says not to. */
export function workflowGrants(config: Config): SubjectGrants {
  const isShared = (check: GrantCheck): check is SignedInCheck => {
    const { subjects } = config.options
    return (
      check.actor !== null &&
      Object.hasOwn(subjects, check.subjectType) &&
      subjects[check.subjectType]?.approversCanView !== false
    )
  }

  const findRuns = async (checks: readonly SignedInCheck[], { db, subjects }: SubjectContext) => {
    const types = [...new Set(checks.map(({ subjectType }) => subjectType))]
    const found = await Promise.all(
      types.map(async (subjectType) =>
        findIn<RunRow>(
          db,
          runModel,
          "subjectId",
          checks.filter((check) => check.subjectType === subjectType).map(({ subjectId }) => subjectId),
          [
            { field: "subjectType", value: subjectType },
            { field: "state", value: "running" }
          ]
        )
      )
    )
    const runs = found.flat()
    // A run stays with the organization its record had, so it says nothing about one that has moved since.
    const orgIds = runs.length > 0 ? await subjects.getOrgIds(runs) : []
    return runs.filter(({ orgId }, index) => (orgIds[index] ?? "") === orgId)
  }

  return {
    async getShares(checks, { reportError }, context) {
      const asked = checks.filter(isShared)
      const runs = asked.length > 0 ? await findRuns(asked, context) : []
      if (runs.length === 0) {
        return checks.map(() => [])
      }
      const rows = await findIn<AssignmentRow>(
        context.db,
        assignmentModel,
        "runId",
        runs.map(({ id }) => id)
      )
      const addresses: Addresses = rows.some(({ personId }) => personId !== null)
        ? await readAddresses(
            context.identity,
            asked.map(({ actor }) => actor.userId)
          ).catch((error: unknown) => {
            // Whoever is asked by their user id or a role can still be let in.
            reportError(error)
            return new Map()
          })
        : new Map()
      return checks.map((check): Share[] =>
        isShared(check)
          ? runs
              .filter(
                (run) =>
                  run.subjectType === check.subjectType &&
                  run.subjectId === check.subjectId &&
                  rows.some((row) => row.runId === run.id && asks(row, run, check.actor, addresses))
              )
              .map(({ id }) => ({ metadata: { runId: id }, person: null }))
          : []
      )
    }
  }
}
