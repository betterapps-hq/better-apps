import { createRepository, query } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import {
  queryKey,
  largestPage,
  pageSize,
  type BetterAppsClient,
  type CallOptions,
  type Serialized
} from "better-apps/client"
import type { ReadInput } from "./client"
import type { WorkflowsFeature } from "./feature"
import { revive, type Loaded, type ReadName, type PagedName, type Reads } from "./reads"

type Api = BetterAppsClient<BetterApp<readonly [WorkflowsFeature]>>["workflows"]
type LoadOptions = CallOptions & {
  /** The page to start at, or `null` for the first. */
  cursor: string | null
  /** How many items a longer list should have. */
  wanted: number
}

type Loaders = {
  [Name in ReadName]: (input: Reads[Name]["input"], options: LoadOptions) => Promise<Serialized<Reads[Name]["data"]>>
}

/** Reads pages one after another until there are as many items as wanted. */
async function readPages<Item>(
  { cursor, wanted, signal }: LoadOptions,
  readPage: (page: { cursor?: string; limit: number }, options: CallOptions) => Promise<Loaded<Item>>
): Promise<Loaded<Item>> {
  const items: Item[] = []
  const seen = new Set<string>()
  let next = cursor
  do {
    signal?.throwIfAborted()
    if (next !== null) {
      if (seen.has(next)) {
        throw new Error("The workflow list returned a repeated cursor.")
      }
      seen.add(next)
    }
    const limit = Math.min(largestPage, wanted - items.length)
    const page = await readPage(next === null ? { limit } : { limit, cursor: next }, { signal })
    items.push(...page.items)
    next = page.cursor
  } while (next !== null && items.length < wanted)
  return { items, cursor: next }
}

function loadersFor(api: Api): Loaders {
  return {
    get: async (input, { signal }) => api.get(input, { signal }),
    getLatest: async (input, { signal }) => api.getLatest(input, { signal }),
    list: async (input, options) =>
      // A record has one latest run for each spot and flow, and a page draws them all.
      readPages(input.latest ? { ...options, wanted: Number.POSITIVE_INFINITY } : options, async (page, call) => {
        const { runs, cursor } = await api.list({ ...input, ...page }, call)
        return { items: runs, cursor }
      }),
    listCheckRuns: async (input, options) =>
      readPages(options, async (page, call) => {
        const { runs, cursor } = await api.listCheckRuns({ ...input, ...page }, call)
        return { items: runs, cursor }
      }),
    inbox: async (_input, options) => readPages(options, async (page, call) => api.inbox(page, call)),
    inboxCount: async (_input, { signal }) => (await api.inboxCount(undefined, { signal })).count,
    history: async (input, options) =>
      readPages(options, async (page, call) => {
        const { entries, cursor } = await api.history({ ...input, ...page }, call)
        return { items: entries, cursor }
      }),
    // `status` alone refuses a record the caller can't see, and this says `null` as it does for a list.
    status: async (input, { signal }) => (await api.statusMany({ records: [input] }, { signal })).statuses[0] ?? null,
    preview: async (input, { signal }) => api.preview(input, { signal }),
    listFlows: async (_input, { signal }) => (await api.listFlows(undefined, { signal })).flows,
    getFlow: async (input, { signal }) => (await api.getFlow(input, { signal })).flow,
    organizationHistory: async (input, options) =>
      readPages(options, async (page, call) => {
        const { entries, cursor } = await api.organizationHistory({ ...input, ...page }, call)
        return { items: entries, cursor }
      })
  }
}

export const paged = new Set<ReadName>(["list", "listCheckRuns", "inbox", "history", "organizationHistory"])

export type WorkflowReads<App> = { [K in ReadName]: { input: ReadInput<App, K>; output: Reads[K]["data"] } }

async function load<K extends ReadName>(
  client: object,
  name: K,
  input: Reads[K]["input"],
  signal: AbortSignal,
  cursor: string | null
) {
  const api = (client as { workflows: Api }).workflows
  const answer = await loadersFor(api)[name](input, { signal, cursor, wanted: pageSize })
  return revive[name](answer)
}

// The composed view can hydrate an existing preview. The public preview command never caches its input.
export const previewRead = query("workflows", "preview", {
  read: (client, input: Reads["preview"]["input"], signal) => load(client, "preview", input, signal, null)
})

function readWorkflow(client: object, name: ReadName, input: Record<string, unknown>, signal: AbortSignal) {
  return load(
    client,
    name,
    input as Reads[typeof name]["input"],
    signal,
    typeof input?.cursor === "string" ? input.cursor : null
  )
}

const source = { feature: "workflows", access: queryKey, read: readWorkflow }
// These calls have no app-specific input. Bind them once so emitted declarations need no app type.
const common = createRepository<WorkflowReads<unknown>, PagedName>(source).endpoints((build) => ({
  inbox: build.infiniteQuery("inbox", { rows: "items" }),
  inboxCount: build.query("inboxCount"),
  listFlows: build.query("listFlows")
}))

export function workflowReads<App = BetterApp>() {
  return createRepository<WorkflowReads<App>, PagedName>(source).endpoints((build) => ({
    ...common.endpoints,
    listRuns: build.infiniteQuery("list", { rows: "items" }),
    listCheckRuns: build.infiniteQuery("listCheckRuns", { rows: "items" }),
    run: build.query("get"),
    latestRun: build.query("getLatest"),
    runStatus: build.query("status"),
    runHistory: build.infiniteQuery("history", { rows: "items" }),
    organizationHistory: build.infiniteQuery("organizationHistory", { rows: "items" }),
    flow: build.query("getFlow")
  }))
}
