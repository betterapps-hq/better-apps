/** The hooks every app has, whose names no flow's own hook can take. */
export const sharedHooks = [
  "useWorkflow",
  "useRuns",
  "useWorkflowInbox",
  "useWorkflowInboxCount",
  "useRunHistory",
  "useRunStatus",
  "useRunStatuses",
  "useFlowPreview",
  "useManagedRuns",
  "useOrganizationFlows",
  "useOrganizationHistory"
] as const

type Joined<Key extends string> = Key extends `${infer First}-${infer Rest}`
  ? `${Capitalize<First>}${Joined<Rest>}`
  : Capitalize<Key>

/** The name of a flow's own hook. */
export type HookNameOf<Key extends string> = `use${Joined<Key>}`

/** The name of a flow's own hook, such as `useDesignApproval` for `design-approval`. */
export function hookNameOf(flow: string): string {
  const words = flow.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  return `use${words.join("")}`
}

/** The flow a hook is named after, such as `design-approval` for `useDesignApproval`. */
export function flowOfHook(hook: string): string {
  return hook
    .slice("use".length)
    .replaceAll(/\B[A-Z]/g, (letter) => `-${letter}`)
    .toLowerCase()
}
