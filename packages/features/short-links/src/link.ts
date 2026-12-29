import type { LinkPerson, OwnerType, SharedLink } from "./options.js"
import type { LinkRow } from "./schema.js"

/** Where a link goes, as actions return it: any URL, or one of the app's records. */
export type ShortLinkTarget =
  | {
      type: "url"
      /** The full URL. */
      url: string
    }
  | {
      type: "subject"
      /** What kind of record it is, such as `invoice`. */
      subjectType: string
      /** The record's id in the app. */
      subjectId: string
    }

/** Who owns a link: a user, an organization, or the app, for one the server made for itself outside any organization. */
export type LinkOwner = { type: OwnerType; id: string } | { type: "app"; id: null }

/** A short link as actions and events return it. */
export interface ShortLink {
  id: string
  /**
   * The code in its address. `null` when only the server may have it. For a link made for a person who doesn't sign in,
   * whose code is all it takes to be them, that's always. For one the server made for itself that lets people see a
   * record, it's for everyone whom `canShare` wouldn't let make it. Whoever makes a link, and trusted calls, get it.
   */
  code: string | null
  /**
   * The address to share, such as `https://links.acme.com/s/k3f9`. `null` for a link made on its organization's own
   * domain while the organization has no domain that can open it, and whenever `code` is `null`.
   */
  shortUrl: string | null
  /** Whose it is: a user's, an organization's, or the app's own. */
  owner: LinkOwner
  /** The organization the link was made in, or `null` outside any. */
  orgId: string | null
  /** The user who made it, or `null` for one the server made for itself. */
  createdBy: string | null
  /** Where it goes: any URL, or one of the app's records. */
  target: ShortLinkTarget
  /** Whether opening it lets people see the record: anyone who has it, unless `for` or `signIn` says otherwise. */
  grantsView: boolean
  /** The app's own data on it, or `null`. */
  metadata: Record<string, unknown> | null
  /** The one person it's for, or `null` for anyone who has it. */
  for: LinkPerson | null
  /** Whether it gives nothing until the visitor signs in, and for a person, with their verified address. */
  signIn: boolean
  /** Whether it opens. A link that's off keeps its code and counts. */
  enabled: boolean
  /** When it stops opening, or `null` for never. */
  expiresAt: Date | null
  /** How many times it was opened. */
  clicks: number
  /** When it was last opened, or `null` when it never was. */
  lastClickedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** A link as `create` returns it. Whoever makes a link gets its code, even one nobody else can read later. */
export type NewShortLink = ShortLink & { code: string }

/** The `owner` column's value for an owner. */
export const ownerKey = (type: OwnerType, id: string): string => `${type}:${id}`

/** The `owner` column's value for links that belong to the app. */
export const appOwner = "app"

/** An owner from the `owner` column. */
export function ownerOf(key: string): LinkOwner {
  if (key === appOwner) {
    return { type: "app", id: null }
  }
  const split = key.indexOf(":")
  return { type: key.slice(0, split) as OwnerType, id: key.slice(split + 1) }
}

/** Whether the server made a link for itself, rather than someone making it. */
export const serverMade = (row: Pick<LinkRow, "createdBy">): boolean => row.createdBy === ""

/** The person a link was made for, or `null` for anyone. */
export function personOf(row: Pick<LinkRow, "forEmail" | "forName">): LinkPerson | null {
  return row.forEmail === null ? null : { email: row.forEmail, name: row.forName ?? "" }
}

/** What `canShare` is told about a link. */
export function sharedLink(
  row: Pick<LinkRow, "grantsView" | "metadata" | "forEmail" | "forName" | "signIn">
): SharedLink {
  return { grantsView: row.grantsView, metadata: row.metadata, for: personOf(row), signIn: row.signIn }
}

/**
 * Whether having the link is all it takes to be the person it's for. Its code stays between the server and that person,
 * even once the link no longer lets them in.
 */
export function isPersonalKey(row: Pick<LinkRow, "forEmail" | "signIn">): boolean {
  return row.forEmail !== null && !row.signIn
}

/**
 * Whether the server made a link for itself that lets people see a record. Nobody chose to share the record, so its code
 * is only for whom the server gives it to, and for people who may share the record that way themselves.
 */
export const isServersGrant = (row: Pick<LinkRow, "createdBy" | "grantsView">): boolean =>
  serverMade(row) && row.grantsView

/**
 * A row as actions return it, with its short URL under `prefix`, such as `https://app.example/s`, or none for `null`.
 * The code of a personal key, and of the server's own link that lets people in, is left out unless `reveal` says the
 * caller may have it.
 */
export function toLink(row: LinkRow, prefix: string | null, reveal: boolean): ShortLink {
  const hidden = (isPersonalKey(row) || isServersGrant(row)) && !reveal
  const target: ShortLinkTarget =
    row.url !== null
      ? { type: "url", url: row.url }
      : { type: "subject", subjectType: row.subjectType ?? "", subjectId: row.subjectId ?? "" }
  return {
    id: row.id,
    code: hidden ? null : row.code,
    shortUrl: hidden || prefix === null ? null : `${prefix}/${row.code}`,
    owner: ownerOf(row.owner),
    orgId: row.orgId === "" ? null : row.orgId,
    createdBy: serverMade(row) ? null : row.createdBy,
    target,
    grantsView: row.grantsView,
    metadata: row.metadata,
    for: personOf(row),
    signIn: row.signIn,
    enabled: row.enabled,
    expiresAt: row.expiresAt,
    clicks: row.clicks,
    lastClickedAt: row.lastClickedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** Whether a link opens now: it's turned on and hasn't expired. */
export function isOpen(row: Pick<LinkRow, "enabled" | "expiresAt">, now: Date): boolean {
  return row.enabled && (row.expiresAt === null || row.expiresAt.getTime() > now.getTime())
}
