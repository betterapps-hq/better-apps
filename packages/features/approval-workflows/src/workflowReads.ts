import { query, pages } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { largestPage, pageSize, type BetterAppsClient, type CallOptions, type Serialized } from "better-apps/client"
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
  let next = cursor
  do {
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
export function workflowReads<App>() {
  function load<K extends ReadName>(name: K) {
    return async (client: object, input: ReadInput<App, K>, signal: AbortSignal, cursor: string | null = null) => {
      const api = (client as { workflows: Api }).workflows
      const answer = await loadersFor(api)[name](input as Reads[K]["input"], { signal, cursor, wanted: pageSize })
      return revive[name](answer)
    }
  }
  function read<K extends Exclude<ReadName, PagedName>>(name: K) {
    return query("workflows", name, { read: load(name) })
  }
  function list<K extends PagedName>(name: K) {
    return pages<ReadInput<App, K>, Reads[K]["data"]>("workflows", name, {
      read: load(name),
      cursor: (last) => last.cursor
    })
  }
  return { read, list }
}
