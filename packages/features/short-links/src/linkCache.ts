import { queryClientFor, type Denial, type InfiniteData } from "@better-apps/query"
import { queryKey, refusalStatus, type BetterAppsClient, type Serialized } from "better-apps/client"
import type { LinkPage } from "./feature"
import type { ShortLink, NewShortLink } from "./link"
import type { LinkFilter, BrowserLinkInput } from "./linkList"
import type { UpdateLinkInput, LinkInput, ListLinksInput } from "./options"

type LinkResult = { link: Link }
type CreatedLink = { link: Serialized<NewShortLink> }

function belongs(filter: LinkFilter, link: Serialized<ShortLink>): boolean {
  if (filter.owner !== undefined && filter.owner !== link.owner.type) {
    return false
  }
  if (filter.subjectType === undefined) {
    return true
  }
  return (
    link.target.type === "subject" &&
    link.target.subjectType === filter.subjectType &&
    link.target.subjectId === filter.subjectId
  )
}

type Link = Serialized<ShortLink>
type Loaded = InfiniteData<Serialized<LinkPage>, string | null>
const pending = new WeakMap<object, Set<LinkFilter[]>>()
function change(client: object, apply: (links: Link[]) => Link[], created?: Link) {
  const cache = queryClientFor(client)
  const reloads: Promise<unknown>[] = []
  for (const entry of cache.getQueryCache().findAll({ queryKey: ["shortLinks", "list"] })) {
    const filter = (entry.queryKey[2] ?? {}) as ListLinksInput
    if (created && !belongs(filter, created)) {
      continue
    }
    if (entry.state.fetchStatus === "fetching") {
      // Silent cancellation forwards the caller to a replacement fetch. Patched pages resume with their updated data.
      const restart = !entry.state.data || (created !== undefined && filter.sort === "clicks")
      void entry.cancel({ silent: restart, revert: true })
      if (!entry.state.data) {
        // No page to patch yet. Restart the read so it includes existing rows and the real cursor.
        void entry.fetch().catch(() => undefined)
        continue
      }
    }
    if (created && filter.sort === "clicks" && entry.state.data) {
      // The new link may belong on a later page. Let the server rebuild the loaded pages and their cursors.
      reloads.push(entry.fetch())
      continue
    }
    cache.setQueryData<Loaded>(entry.queryKey, (current) => {
      if (!current && !created) {
        return undefined
      }
      const data = current ?? { pages: [{ links: [], cursor: null }], pageParams: [null] }
      return {
        ...data,
        pages: data.pages.map((page, i) => (created && i > 0 ? page : { ...page, links: apply(page.links) }))
      }
    })
  }
  return reloads
}
export function refuse(client: object, input: LinkFilter | undefined, error: unknown) {
  const status = refusalStatus(error)
  if (!status) {
    return
  }
  const filter: LinkFilter = status === 401 ? {} : (input ?? {})
  for (const refused of pending.get(client) ?? []) {
    refused.push(filter)
  }
  // Other lists can contain the same links. Remove those rows even if the refused list was empty.
  const cache = queryClientFor(client)
  for (const entry of cache.getQueryCache().findAll({ queryKey: ["shortLinks", "list"] })) {
    const other = (entry.queryKey[2] ?? {}) as LinkFilter
    if (!filter.subjectType && !filter.owner) {
      continue
    }
    if (
      other.subjectType &&
      filter.subjectType &&
      (other.subjectType !== filter.subjectType || other.subjectId !== filter.subjectId)
    ) {
      continue
    }
    if (other.owner && filter.owner && other.owner !== filter.owner) {
      continue
    }
    if (entry.state.fetchStatus === "fetching" && queryKey("list", other) !== queryKey("list", filter)) {
      void entry.cancel({ revert: true })
    }
    if (entry.state.fetchStatus === "idle" && entry.state.data) {
      cache.setQueryData<Loaded>(
        entry.queryKey,
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({ ...page, links: page.links.filter((link) => !belongs(filter, link)) }))
          }
      )
    }
  }
}

export function linkAccess(name: string, input: LinkFilter, { status }: Denial) {
  if (name === "needsSignIn") {
    return queryKey(name, input)
  }
  if (status === 401) {
    return "management"
  }
  if (name === "list") {
    return input.subjectType ? queryKey(name, input) : "management"
  }
  return status === 404 ? queryKey(name, input) : "management"
}
function replaceLink(client: object, _input: UpdateLinkInput, { link }: LinkResult) {
  change(client, (links) => links.map((row) => (row.id === link.id && row.updatedAt <= link.updatedAt ? link : row)))
}
function dropLink(client: object, { linkId }: LinkInput) {
  change(client, (links) => links.filter((link) => link.id !== linkId))
}
async function createLink<S extends string>(client: object, input: BrowserLinkInput<S>, signal: AbortSignal) {
  const checks = pending.get(client) ?? new Set<LinkFilter[]>()
  pending.set(client, checks)
  const refused: LinkFilter[] = []
  checks.add(refused)
  try {
    const result = (await (client as BetterAppsClient).$call("shortLinks", "create", input, { signal })) as CreatedLink
    signal.throwIfAborted()
    const { link } = result
    if (!refused.some((filter) => belongs(filter, link))) {
      const reloads = change(
        client,
        (links) => (links.some((row) => row.id === link.id) ? links : [link, ...links]),
        link
      )
      // A failed refresh belongs to its list. The creation already succeeded.
      await Promise.allSettled(reloads)
    }
    return result
  } finally {
    checks.delete(refused)
  }
}

const details = [
  ["shortLinks", "get"],
  ["shortLinks", "clicksByDay"],
  ["shortLinks", "clickTotals"],
  ["shortLinks", "clicksBy"]
]
export const createsLink = <Subject extends string>() => ({ write: createLink<Subject>, invalidates: details })
export const updatesLink = { commit: replaceLink, invalidates: details }
export const removesLink = { commit: dropLink, ignoreMissing: true, invalidates: details } as const
