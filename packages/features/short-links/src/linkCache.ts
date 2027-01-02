import { queryClientFor, type Denial, type InfiniteData } from "@better-apps/query"
import { queryKey, refusalStatus, type BetterAppsClient, type Serialized } from "better-apps/client"
import type { LinkFilter, BrowserLinkInput } from "./client"
import type { LinkPage } from "./feature"
import type { ShortLink, NewShortLink } from "./link"
import type { UpdateLinkInput, LinkInput } from "./options"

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
function change(client: object, apply: (links: Link[], filter: LinkFilter, first: boolean) => Link[], insert = false) {
  const cache = queryClientFor(client)
  for (const entry of cache.getQueryCache().findAll({ queryKey: ["shortLinks", "list"] })) {
    const filter = (entry.queryKey[2] ?? {}) as LinkFilter
    if (entry.state.fetchStatus === "fetching") {
      void entry.cancel({ silent: true, revert: true })
      if (!entry.state.data) {
        // No page to patch yet. Restart the read so it includes existing rows and the real cursor.
        void entry.fetch().catch(() => undefined)
        continue
      }
    }
    cache.setQueryData<Loaded>(entry.queryKey, (current) => {
      if (!current && !insert) {
        return undefined
      }
      const data = current ?? { pages: [{ links: [], cursor: null }], pageParams: [null] }
      return { ...data, pages: data.pages.map((page, i) => ({ ...page, links: apply(page.links, filter, i === 0) })) }
    })
  }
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
export function replaceLink(client: object, _input: UpdateLinkInput, { link }: LinkResult) {
  change(client, (links) => links.map((row) => (row.id === link.id && row.updatedAt <= link.updatedAt ? link : row)))
}
export function dropLink(client: object, { linkId }: LinkInput) {
  change(client, (links) => links.filter((link) => link.id !== linkId))
}
export async function createLink<S extends string>(client: object, input: BrowserLinkInput<S>, signal: AbortSignal) {
  const checks = pending.get(client) ?? new Set<LinkFilter[]>()
  pending.set(client, checks)
  const refused: LinkFilter[] = []
  checks.add(refused)
  try {
    const result = (await (client as BetterAppsClient).$call("shortLinks", "create", input, { signal })) as CreatedLink
    signal.throwIfAborted()
    const { link } = result
    if (!refused.some((filter) => belongs(filter, link))) {
      change(
        client,
        (links, filter, first) =>
          first && belongs(filter, link) && !links.some((row) => row.id === link.id) ? [link, ...links] : links,
        true
      )
    }
    return result
  } finally {
    checks.delete(refused)
  }
}
