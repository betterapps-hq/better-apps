import type { accountantRole, ownerRole } from "./roles.ts"

/** The owner approves an invoice for this much or more too: 1,000.00, in cents. */
export const ownerLimit = 100_000

/** An invoice's approval, as the workflows feature and its hooks take it. */
export const approvalOf = (invoiceId: string) =>
  ({ subjectType: "invoice", subjectId: invoiceId, flow: "invoice-approval" }) as const

/** Someone an approval asks. */
export interface NamedPerson {
  userId: string | null
  name: string | null
}

/** The roles an approval can ask. */
export type ApproverRole = typeof accountantRole | typeof ownerRole

/** The people in an organization who have each role that an approval can ask. */
export type Approvers = Record<ApproverRole, NamedPerson[]>

/** The step where someone approves their own request, since nobody else in their organization can. */
export const ownStep = "own"

/**
 * Who a step asks: the people it names, and those with a role it asks for. A step says which roles it asks, and not who
 * has them. Whoever asked for the approval is only asked at the step that's there for them.
 */
export function peopleAsked(
  step: { key: string; people: readonly NamedPerson[]; roles: readonly string[] },
  approvers: Approvers,
  starterId: string | null | undefined
): NamedPerson[] {
  const withRoles = Object.entries(approvers).flatMap(([role, people]) => (step.roles.includes(role) ? people : []))
  return [...step.people, ...withRoles.filter(({ userId }) => step.key === ownStep || userId !== starterId)]
}
