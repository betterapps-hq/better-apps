import { defineEvent, type ReceivedEventData, type SubjectRef, type Subjects } from "better-apps"
import { exampleClick, exampleLink } from "./examples.js"
import type { LinkOwner, ShortLink } from "./link.js"
import type { LinkPerson, LinkSubject, OwnerType, UpdateLinkInput } from "./options.js"

/** Whose link was opened, as events about opening one carry it. */
export interface OpenedLink {
  linkId: string
  owner: LinkOwner
  /** The organization the link was made in, or `null` outside any. */
  orgId: string | null
  /** The record it opens, or `null` for a link to a URL. */
  subject: LinkSubject | null
  /** The app's own data on the link, such as a campaign's name, or `null`. */
  metadata: Record<string, unknown> | null
  /** The host it was opened on, such as `links.acme.com`. */
  host: string
}

/**
 * How an open went: `opened` redirected to the target, `granted` also set the access cookie, and `hopped` sent the
 * visitor on to the same link on another host, since the cookie couldn't reach the record from this one.
 */
export type ClickOutcome = "opened" | "granted" | "hopped"

/** What `link.clicked` carries: one open of a link, with `GET`. It holds no IP address or user agent. */
export interface LinkClick extends OpenedLink {
  outcome: ClickOutcome
  /**
   * The host a `hopped` open sent the visitor on to, or `null`. That host's open is a click of its own, and only that one
   * counts in `clicks`.
   */
  forwardedTo: string | null
  /** The visitor's country, such as `DE`, from Cloudflare's `request.cf`, or `null` elsewhere. */
  country: string | null
  /** The site the visitor came from, such as `https://news.example`: the origin of the `Referer`, or `null`. */
  referrer: string | null
  clickedAt: Date
  /** The share of opens that emit `link.clicked`, so each event stands for about `1 / sampleRate` opens. */
  sampleRate: number
}

/**
 * What `link.granted` carries: a link that lets people see a record set its access cookie for a new visitor. One with
 * `signIn` still gives them nothing until they sign in.
 */
export interface LinkGrant extends OpenedLink {
  subject: LinkSubject
  /** The one person the link was made for, or `null` for anyone who has it. Whoever opened it may be somebody else. */
  for: LinkPerson | null
  /** Whether the visitor still has to sign in before they can see the record. */
  signIn: boolean
  grantedAt: Date
}

/**
 * What `link.notFound` carries: a code that didn't open on a host. It's the same whether the code is unknown, turned off,
 * expired or another scope's, so it says nothing about whose code it is or whether it's a link anywhere else.
 */
export interface LinkNotFound {
  /** The host it was asked for on, such as `links.acme.com`. */
  host: string
  /** The organization whose domain the host is, or `null` for the app's own host. */
  orgId: string | null
  /**
   * The code as the visitor gave it, which may be anything, including another scope's code. One over 8 characters may be
   * most of a code that lets someone in, such as a link that's off or mistyped, so only its first 4 are here.
   */
  code: string
  requestedAt: Date
}

/** Something about a link that `update` can change, by its name there. */
export type LinkField = Exclude<keyof UpdateLinkInput, "linkId">

/** The link that an event is about, and the record it belongs to, if any. */
const toSubjects = (linkId: string, record: SubjectRef | null): SubjectRef[] => [
  { subjectType: "shortLinks.link", subjectId: linkId },
  ...(record ? [{ subjectType: record.subjectType, subjectId: record.subjectId }] : [])
]

/** Whose the events about a link are, and what they're about. */
const ofLink = {
  getOrgId: ({ link }: { link: Pick<ShortLink, "orgId"> }) => link.orgId,
  getSubjects: ({ link }: { link: Pick<ShortLink, "id" | "target"> }) =>
    toSubjects(link.id, link.target.type === "subject" ? link.target : null),
  /**
   * A link that lets people see its record stays with those who manage it, also one that's off or asks to sign in. So
   * does one made for one person, which still names them once it lets nobody in.
   */
  isRestricted: async (
    { link }: { link: Pick<ShortLink, "grantsView" | "for" | "target"> },
    { subjects }: { subjects: Subjects }
  ) =>
    link.grantsView ||
    link.for !== null ||
    (link.target.type === "subject" &&
      (await subjects.isRestricted({ subjectType: link.target.subjectType, subjectId: link.target.subjectId })))
}

/** The events short links emit. Those about one link, and `link.notFound`, say which organization they're about. */
export const shortLinkEvents = {
  "link.created": defineEvent<{ link: ShortLink }>({
    ...ofLink,
    example: { link: exampleLink }
  }),
  /** A link changed, with the names of what did. An update that changes nothing doesn't emit it. */
  "link.updated": defineEvent<{ link: ShortLink; changed: LinkField[] }>({
    ...ofLink,
    example: { link: exampleLink, changed: ["target"] }
  }),
  "link.removed": defineEvent<{ link: ShortLink }>({
    ...ofLink,
    example: { link: exampleLink }
  }),
  /** A link was opened, sampled by `events.clickRate`. */
  "link.clicked": defineEvent<LinkClick>({
    getOrgId: ({ orgId }) => orgId,
    getSubjects: ({ linkId, subject }) => toSubjects(linkId, subject),
    // Only a link that lets people see its record is ever `granted` or `hopped`, and it never is just `opened`.
    isRestricted: async ({ outcome, subject }, { subjects }) =>
      outcome !== "opened" || (subject !== null && (await subjects.isRestricted(subject))),
    example: exampleClick
  }),
  /**
   * A link that lets people see a record set its access cookie for a visitor whose cookie didn't hold it. It's about who
   * was let in, so it doesn't say which organization it's about, and stays inside.
   */
  "link.granted": defineEvent<LinkGrant>(),
  /** A code didn't open on a host that opens links, limited by `events.notFoundPerMinute`. */
  "link.notFound": defineEvent<LinkNotFound>({
    getOrgId: ({ orgId }) => orgId,
    example: { host: exampleClick.host, orgId: exampleClick.orgId, code: "k3f8", requestedAt: exampleClick.clickedAt }
  }),
  /** A link's click count reached one of `events.milestones`. */
  "link.milestone": defineEvent<{ link: ShortLink; clicks: number }>({
    ...ofLink,
    example: { link: { ...exampleLink, clicks: 100 }, clicks: 100 }
  }),
  /** A link's `expiresAt` passed. Nobody did that, so it has no actor and no author. */
  "link.expired": defineEvent<{ link: ShortLink }>({
    ...ofLink,
    example: { link: { ...exampleLink, expiresAt: exampleLink.updatedAt } }
  }),
  /** A record's links were removed, such as after the record was deleted. */
  "subject.removed": defineEvent<{ subjectType: string; subjectId: string }>(),
  /** A person's or an organization's links were removed. */
  "owner.removed": defineEvent<{ owner: { type: OwnerType; id: string } }>(),
  /** The links made for someone were removed, in one organization or, without `orgId`, in all of them. */
  "person.removed": defineEvent<{ id: string; orgId?: string | null | undefined }>(),
  /**
   * Short links' own: a link's expiry, which the outbox holds until `expiresAt`, delivered by a later
   * `app.deliverEvents()` run, which emits `link.expired` unless the expiry changed since.
   */
  "expiry.scheduled": defineEvent<{ linkId: string; token: string }>()
}

/** The data of each short links event as handlers get it, by type. Dates are ISO text. */
export type ShortLinksEventData = ReceivedEventData<typeof shortLinkEvents>
