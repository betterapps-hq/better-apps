# @better-apps/short-links

Short links, such as `https://app.example/s/k3Jd9xQa`, to records an app owns or to any URL. A user, an organization or
the app itself owns each link. A link to a record can also let people see it: anyone who has the link, people who sign
in, or the one person it was made for. It can hold the app's own data, for the app's rules to read. Opening a link
redirects and counts the click, which is kept for clicks over time, and can tell the page which link opened it. The
[spec](docs/spec.md) covers the design in full.

## Usage

```ts
import { shortLinks } from "@better-apps/short-links"
import { createBetterApps } from "better-apps"
import { z } from "zod"

export const app = createBetterApps({
  database,
  identity,
  subjects: {
    invoice: {
      getOrgId: ({ subjectId }) => invoices.orgOf(subjectId),
      canView: ({ actor, subjectId }) => invoices.canRead(actor, subjectId)
    }
  },
  features: [
    shortLinks({
      subjects: {
        invoice: {
          url: ({ subjectId }) => `/invoices/${subjectId}`,
          canShare: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
          metadata: z.object({ canComment: z.boolean() })
        }
      },
      validateUrl: ({ url }) => url.protocol === "https:" || "Links must use https."
    })
  ]
})
```

Links open at `GET /s/{code}`, which `app.handler` serves. Route that path to it the way you route the actions, such as
with a catch-all route at `/s` in TanStack Start.

- `subjects` lists the subject types links can point to. The app or a feature must declare each one. `url` says where a
  record lives: a path, resolved against the link's address, or an absolute URL. It runs each time a link opens.
  `canShare` says who can make which links to a record, and `metadata` lets browsers store the app's own data on them,
  as [Who can share](#who-can-share) and [The app's own data](#the-apps-own-data) describe.
- `validateUrl({ url, actor, orgId })` lets people make links to web addresses, and checks each one. It returns `true`,
  or `false` or a message to refuse it. Without it, only server code makes them. See
  [Links to web addresses](#links-to-web-addresses).
- `canManage({ actor, orgId, subject })` says who manages an organization's links, the ones it owns and the ones its
  members made in it, and who makes its URL links: people with the `owner` or `admin` role, by default. Everyone manages
  the links they made, and who shares records is up to `canShare`. `subject` is the record the links open, so
  `isAdmin(actor) || subject?.subjectType === "poll"` lets every member look after the links to polls. It's `null` for
  links to web addresses, and when it asks who lists all of the organization's links.
- `path` is where links open, `/s` by default. `baseUrl`, such as `https://go.example.com`, is where the short URLs
  actions return start, before the path and code: the request's origin, by default.
- `hosts` opens links on organizations' own domains, each only its organization's, and shares them there, with codes of
  the organization's own. It needs `baseUrl`. See [Organizations' domains](#organizations-domains).
- `codeLength` sets the length of generated codes, from 6 to 32: 8 by default.
- `cookie` names the cookie that holds access grants, `better-apps-links` by default, and sets its `maxAge` in seconds,
  30 days by default. Its `domain`, such as `example.com`, lets links on one host, such as `go.example.com`, grant
  access on another, such as `app.example.com`. Without it, the cookie stays on the link's host, and making a link that
  grants access to a record on another host fails, since the grant couldn't reach it.
- `notFound({ request, code })` answers links that don't exist, are turned off or have expired. A plain 404 page, by
  default. It isn't told which, so visitors can't tell which codes were links once.
- `source: { param, urls?, grants? }` adds the link's code to the address it redirects to, such as
  `?via=intro-linkedin`, so the page knows which link's code opened it. See
  [Which link opened a page](#which-link-opened-a-page).

## Owners and permissions

- `create` takes `owner: "user" | "org"`. Without one, inside an organization, a link belongs to the organization when
  its maker manages the organization's links or the link grants access, and to its maker otherwise. Outside any
  organization, it belongs to its maker. An organization's links stay when the person who made them leaves.
- Making a link needs someone signed in. Server code makes one for a member by passing their `actor`, or the `request`
  they made, or [makes one for itself](#links-the-server-makes-for-itself). A link to a record needs someone who can see
  it and whom `canShare` allows, and any such member can make it the organization's. An organization's URL link needs a
  member `canManage` allows. An organization's link needs a record of that organization or of none.
- Only a link's managers read, change and remove it. For a link made outside any organization, that's its owner. For a
  link made in one, it's the member who owns or made it, while they're a member, and the members `canManage` allows. So
  someone who leaves can't change what they left behind, and the organization can turn it off. Others get `NOT_FOUND`.
  Server code that passes neither an actor nor a request is [trusted](../../core/better-apps/README.md#trusted-calls),
  so it can manage any link. With `actor: null`, it's a signed-out visitor and manages none.
- Opening a link needs nothing. Whether the visitor can then see the record is up to the app, unless the link grants
  access.

### Who can share

`canShare({ actor, subjectType, subjectId, link })` says who can make a link to a record. `link` is what the link would
let people do: whether it `grantsView`, its `metadata`, who it's `for` and whether it takes `signIn`. So an app where
anyone can share a list, but only its owner can let people edit it, writes that rule here:

```ts
canShare: ({ actor, subjectId, link }) =>
  lists.isOwner(actor, subjectId) || (link.metadata?.canEdit !== true && lists.isMember(actor, subjectId))
```

- Without `canShare`, everyone who can see a record can make plain links to it, and nobody but
  [the server](#links-the-server-makes-for-itself) can make one that lets people in. Taking it away ends the access
  people's links give.
- It's asked again when a link's metadata changes, and when a link that grants access is turned back on or given a later
  expiry.

### Links to web addresses

A link to any address sends people to it under the app's name, which is just what a scam needs. So browsers can't make
one until the app says which addresses are fine:

```ts
validateUrl: ({ url, actor }) => {
  if (actor?.anonymous) return "Sign in to make this link."
  return url.hostname.endsWith(".example.com") || "Links can go to example.com only."
}
```

- `actor` is whoever makes the link, or `null` for trusted server code. With anonymous sign-in, anyone can be an
  `anonymous` one, so an app that allows any address refuses them.
- `update` checks a new address the same way.
- No link goes to a `javascript:`, `data:`, `vbscript:` or `file:` URL, whatever `validateUrl` says.
- Links to records don't need it.

## Codes

Generated codes are lowercase letters and digits from `crypto.getRandomValues`, without bias. `create` also takes a
custom `code`, such as one the app generates: 1 to 64 letters, digits, `-` and `_`. Codes aren't case-sensitive: they're
stored in lowercase, so every database compares them alike, and `/s/Sale` opens `sale`. Codes are unique across the app,
except on organizations' domains, where each organization has its own, as
[Codes on organizations' domains](#codes-on-organizations-domains) describes. A custom code that's taken in the link's
scope returns `TAKEN`; a generated one that collides is tried again with a new one, up to three tries in all.

The code of a link that grants access is all it takes to see the record, so it always has 12 random characters: a
generated code is at least that long, whatever `codeLength` says, and a custom one, up to 51 characters, gets them after
a `-`, as in `invoice-1042-k3j9x0a1bz7q`.

## Access through a link

A link with `grantsView: true` lets people see its record. `for` and `signIn` say who:

| `for`    | `signIn` | Whose link it is                               | Good for                          |
| -------- | -------- | ---------------------------------------------- | --------------------------------- |
| Anyone   | `false`  | Whoever has it, as a guest                     | Sharing a design with a team      |
| Anyone   | `true`   | Any signed-in user who has it                  | Sharing inside a community        |
| A person | `false`  | Whoever has it, as that person                 | A client's one-click sign-off     |
| A person | `true`   | A user whose verified address is that person's | A contract, or anything sensitive |

Opening it adds its code, and the organization whose codes it's among, if any, to an HTTP-only cookie, `SameSite=Lax`,
and `Secure` over HTTPS, which keeps the last 20 such links. So a cookie never grants another organization's link with
the same code. The feature declares a core [access grant](../../core/better-apps/README.md#access-grants), so checks
that pass the request allow the record:

```ts
const allowed = await app.subjects.canView(actor, { subjectType: "invoice", subjectId }, { request })
```

The grant is for seeing the record only, for signed-in people and signed-out visitors alike. Writes keep the app's and
each feature's own rules, such as comments' [`canCommentWhenShared`](../comments/README.md#visitors-without-an-account),
which can let a link's visitors comment. A link that's turned off, has expired or was removed grants nothing from the
next request on, and nor does one whose record moved to another organization. Only checks that pass the request count
the grant: the app's own, and those in comments, reactions, mentions and attachments.

A link to an organization's record that grants access must be the organization's, so it doesn't depend on one member. A
link someone made outside any organization stands for them instead: each time it's asked, it grants access only while
they can still see the record and `canShare` still allows the link. For an organization's link, `canShare` runs when the
link is made or changed, not on each request, so a new answer doesn't end existing links' access. Turn those links'
access off with `update({ linkId, grantsView: false })`, or remove them with `removeSubject`.

Access can't be turned on for an existing link, only off: a link that grants it is made that way. `for` and `signIn`
never change either, since whoever made the link may have seen its code.

### The app's own data

`metadata` is the app's own data on a link, up to 4 KB as JSON. Short links never act on it. It comes back with the
link's share in [`getVisitor`](../../core/better-apps/README.md#visitors), for the app's rules to read:

```ts
// In the browser: anyone with the link can see the design and comment on it.
const target = { subjectType: "design", subjectId: "des_123" }
await client.shortLinks.create({ target, grantsView: true, metadata: { canComment: true } })

// On the server, in the app's own rules. This one is comments', which hands it each share.
canCommentWhenShared: ({ share }) => share.metadata?.canComment === true

// Anywhere else, ask who's visiting.
const { shares } = await app.subjects.getVisitor(target, { actor, request })
const mayRename = shares.some((share) => share.metadata?.canRename === true)
```

- A browser can write it only to a record type with a `metadata` schema, which checks its shape, and with `canShare`,
  which checks who's asking. Server code can write any, on links to web addresses too, such as a campaign's name.
- `update({ linkId, metadata })` replaces it for everyone who has the link, from their next request on.
- Visitors never get it. The server reads it and decides what the page shows. The link's managers see it, and it's in
  the link's events.

### Links that wait for sign-in

A link with `signIn: true` gives nothing, not even a look at the record, until its visitor signs in. With `for`, it also
takes an account with that person's address, checked by the app's sign-in provider. Users from an anonymous sign-in
don't count.

```ts
await client.shortLinks.create({
  target: { subjectType: "contract", subjectId: "con_7" },
  grantsView: true,
  for: { email: "sam@client.example", name: "Sam Reyes" },
  signIn: true
})
```

- `needsSignIn({ subjectType, subjectId })` tells a page whether a link this browser opened is waiting for sign-in, so
  it can ask for it. If it's still `true` once they've signed in, the provider hasn't checked that the link's address is
  theirs. It's about the link alone, so ask it when the page can't show the record.
- A link for a person needs an identity adapter with `getUsers`, which says whose address is whose. `create` refuses one
  without it.
- `signIn` is about the whole link. When people may look first and sign in to do more, leave it out and check `actor` in
  the app's own rule.

### Links for a person who doesn't sign in

A link with `for` and without `signIn` makes whoever opens it that person, with no account. In `getVisitor`, its share's
`person` has their address as its `id`, so they're the same author with their next link:

```ts
const { link } = await app.api.shortLinks.create(
  {
    target: { subjectType: "design", subjectId: "des_123" },
    grantsView: true,
    for: { email: "sam@client.example", name: "Sam Reyes" },
    metadata: { canApprove: true }
  },
  { actor }
)
await sendEmail({ to: "sam@client.example", link: link.shortUrl })
```

- **Its code is a key to being Sam**, so it stays between the server and Sam. Only server code can make one, and
  `create` returns its code. After that, only a [trusted call](../../core/better-apps/README.md#trusted-calls) can read
  it: `get`, `list`, `update` and events give `code` and `shortUrl` as `null`. The team still sees who it's `for` and
  how often it was opened.
- From a browser, it can be turned off, on again or removed, and nothing else.
- It's made on the app's own address, so it needs `baseUrl`. It opens on an organization's domain only when the record's
  own page is there.
- Its code never goes in the page's address, whatever `source` says.
- Clicks on it are one person's, so an app that shows them should say so in its privacy notice.
- When a browser opened links for several people on one record, `getVisitor` keeps the shares of whoever's was opened
  last, beside the ones for anyone.

### Guests

Opening a link for anyone, without `signIn`, also sets core's `better-apps-guest` cookie, on `cookie.domain` when there
is one. It tells one guest from the next in what they write later. See
[the guest's id](../../core/better-apps/docs/visitors.md#the-guests-id).

## Links the server makes for itself

A [trusted call](../../core/better-apps/README.md#trusted-calls) to `create` makes a link that's nobody's in particular,
such as when an approval opens:

```ts
await app.api.shortLinks.create({ target: { subjectType: "invoice", subjectId: "inv_1" }, grantsView: true })
```

- It belongs to the record's organization, or to the app, as `{ type: "app", id: null }`, when the record has none or
  it's a link to a web address. Its `createdBy` is `null`. It takes no `owner`.
- No rule is asked, and it keeps working whoever leaves.
- An organization's managers see it, turn it off and remove it like the organization's other links. The app's links are
  managed by people who can see the record and whom `canShare` allows, and show in the record's `list`.
- When it lets people see the record, its code is for whomever the server sends it to. So `code` and `shortUrl` are
  `null` for its managers and in events, except for a manager who sees the record and whom `canShare` lets make the same
  link. For links nobody else should open, such as the one someone changes their own answer with, use
  `canShare: () => false`.

## Actions

Each action answers at [an address of its own](docs/spec.md#actions), such as `GET /api/apps/short-links/:linkId`.

- `create({ target, code?, owner?, grantsView?, metadata?, for?, signIn?, expiresAt? })`, where `target` is `{ url }` or
  `{ subjectType, subjectId }` and `for` is `{ email, name }`, makes a link.
- `get({ linkId })` reads a link. The actions that manage a link take its `id`, since one person can manage two links
  with the same code, such as their organization's on its domain and their own on the app's host.
- `list({ subjectType?, subjectId?, owner?, sort?, cursor?, limit? })` pages through the links the caller manages,
  newest first: 20 by default, up to 100. Those are the links made in their current organization that they manage, and
  their own made outside any, such as before they joined one. Pass `subjectType` and `subjectId` for one record's,
  `owner` for only the caller's own, `user`, or their organization's, `org`, and `sort: "clicks"` for the most opened
  first, such as for top links. `canShare` is asked about each of the app's own links on a record, and a page has as
  many as `limit` says without the ones it refuses.
- `update({ linkId, target?, grantsView?, metadata?, enabled?, expiresAt? })` changes a link. `target` takes a new
  `{ url }`, for URL links, `grantsView: false` ends the access a link gives, `metadata` replaces the app's data,
  `enabled: false` turns a link off, and `expiresAt: null` clears its expiry. Each change is checked like `create`. One
  that asks for what the link already has writes nothing and emits no event.
- `remove({ linkId })` removes a link and returns nothing. Its code is free again. A link that isn't there gives
  `NOT_FOUND`.
- `needsSignIn({ subjectType, subjectId })` returns `{ needsSignIn }`: whether a link this browser opened is waiting for
  sign-in.
- `clicksByDay`, `clickTotals`, `clicksBy` and the server-only `recordClicks` read and record clicks, as
  [Clicks over time](#clicks-over-time) shows.
- `expiresAt` is a `Date`, or ISO text with a time and an offset, such as `2027-01-05T09:00:00Z`.
- `create`, `get` and `update` return the link as `{ link }`, and `list` returns `{ links, cursor }`. Each has its `id`,
  `code`, `shortUrl`, `owner` as `{ type, id }`, `orgId`, `createdBy`, `target`, `grantsView`, `metadata`, `for`,
  `signIn`, `enabled`, `expiresAt`, `clicks`, `lastClickedAt`, `createdAt` and `updatedAt`. `code` and `shortUrl` are
  `null` for [a person who doesn't sign in](#links-for-a-person-who-doesnt-sign-in), and for a
  [link the server made for itself](#links-the-server-makes-for-itself) that lets people in, unless the caller could
  make it. With `hosts`, `shortUrl` is also `null` for a link on an organization's domain while `origin` returns `null`
  for the organization, or while the cookie wouldn't reach the record the link grants access to from the domain `origin`
  gives.
- Errors are `ShortLinksError`s: `UNAUTHENTICATED`, `FORBIDDEN` when a rule refuses, `NOT_FOUND` for links and records
  the caller can't see or manage, `INVALID_INPUT`, and `TAKEN` for a code that's taken in the link's scope.

## Opening a link

`GET {path}/{code}` reads the link by its code, among the codes the host opens, then answers `302 Found` to its target
with `Cache-Control: private, no-store`, so a change to the link takes effect at once. Each `GET` adds a click and sets
`lastClickedAt` in one statement, and keeps the click as a row of its own in the same batch, after the response, through
the request's `waitUntil`; without one, the response waits. `HEAD` requests don't count. Every `GET` does, including
link previews chat apps fetch. A click row holds the link, the time, the host it was opened on, the visitor's country
from Cloudflare's `request.cf` (`null` elsewhere), the referring site without its path, and whether the link `opened` or
`granted` access. It keeps no IP address, user agent or city. The open's events, such as `link.clicked`, are written in
the same batch.

## Clicks over time

Three actions count clicks over a range of calendar days, `from` and `to` as `YYYY-MM-DD`, both included, up to 366
days, from 2011 on, in an IANA `timeZone`, `UTC` by default. Each is for the links' managers and trusted server code,
like `get`:

```ts
const { days, total } = await app.api.shortLinks.clicksByDay(
  { linkId: link.id, from: "2026-10-12", to: "2026-11-10", timeZone: "Europe/Paris" },
  { actor }
)
// days: [{ date: "2026-10-12", clicks: 14 }, ...], one per day, days without clicks included.

const { links } = await app.api.shortLinks.clickTotals(
  { linkIds: page.links.map((link) => link.id), from: "2026-10-12", to: "2026-11-10", timeZone: "Europe/Paris" },
  { actor }
)
// links: [{ id, clicks: 412 }, ...], for up to 100 links, in the order asked.

const { values } = await app.api.shortLinks.clicksBy(
  { linkIds: page.links.map((link) => link.id), by: "country", from: "2026-10-12", to: "2026-11-10" },
  { actor }
)
// values: [{ value: "DE", clicks: 31 }, { value: "FR", clicks: 12 }, { value: null, clicks: 4 }], most first.
```

`clicksBy` counts by `host`, `country`, `referrer` or `outcome`, up to `limit` values, 10 by default and 50 at most,
with `null` for clicks without one, such as visits with no `Referer`. Its `total` counts every click. `clickTotals` and
`clicksBy` leave out ids of no link and links the caller doesn't manage. Lifetime counts are each link's `clicks`, and
`list({ sort: "clicks" })` lists the most opened links first.

`recordClicks({ linkId, clicks })`, server only, records up to 500 clicks, each `{ at, host?, country?, referrer? }`,
such as a demo's history, from 2011 to now. It adds them to `clicks` and moves `lastClickedAt` to the latest of them and
the link's last click, in one batch with their rows, so a seeded link's counter and chart agree, and returns `{ link }`.

## Which link opened a page

With `source: { param: "via" }`, a link to a record redirects to its page with its code added, such as
`/book/intro?tab=times&via=intro-linkedin`. The page reads it from its own address to record where the visit came from,
such as a booking's source. It works whichever host the page is on, unlike a cookie on the link's host.

- Links to web addresses carry it only where `urls({ url })` returns `true`, such as the app's own sites, or everywhere
  with `urls: true`. By default they don't, so codes don't reach other sites.
- Links that grant access carry it only with `grants: true`, since their code is all it takes to see the record, and it
  would show in the page's address, history, logs and analytics. An app that turns it on can keep the code, such as in a
  cookie of its own, and redirect to the address without it. A link for a person who doesn't sign in never carries it.
- A link that sends the visitor on to another host, as a link that grants access can, adds the code only on that host.
- With `hosts`, a code is unique only within its scope, so two links to the same page, such as an organization's on its
  domain and a member's own on the app's host, can add the same code.

## Organizations' domains

`hosts` lets an organization share its links on its own domain, such as `links.acme.com/s/abc123` or
`acme.yourapp.com/s/abc123`. Short links never import the domains feature. The app connects the two with
[`@better-apps/domains`](../domains/README.md)' `domainHosts`, which asks domains whose host it is and where an
organization's links are shared. The app's file imports the features, so the features can't import the app. The app
connects its domains once it exists:

```ts
// features.ts
import { domainHosts } from "@better-apps/domains"

const appUrl = "https://app.yourapp.com"
export const linkHosts = domainHosts({ url: appUrl })

export const links = shortLinks({
  subjects: { invoice: { url: ({ subjectId }) => `${appUrl}/invoices/${subjectId}`, canShare: () => true } },
  baseUrl: appUrl,
  hosts: linkHosts.hosts
})

// app.ts
const app = createBetterApps({ features: [links, domains({ subdomains: { zone: "yourapp.com" } })] })
linkHosts.connect(app.api.domains)
```

An app can write its own `hosts` instead, with the rules below.

- `baseUrl` is the app's own origin, which `resolve` calls `"app"`. `hosts` needs it: links that no organization's
  domain opens are shared there, whichever host an action is called from.
- `resolve({ hostname, request })` says whose links a host opens: `"app"` for the app's own host, which opens the links
  with the app's codes; `{ orgId }` for a domain the organization verified, which opens the links with the
  organization's codes, and the organization's own links with the app's codes that its codes don't take; or `null` for
  any other host, such as a domain that's still pending, which opens none. A code the host doesn't open answers as a
  missing link does, through `notFound`, so a domain gives nothing away about other organizations' codes. `hostname` is
  the request URL's, lowercase and without its port or a trailing dot. Headers such as `X-Forwarded-Host` play no part.
- `origin({ orgId })` is the origin of an organization's ready domain, or `null` for none, asked once per organization
  in a call. A link is made in the organization's scope only when `resolve` gives the organization that host. Links made
  outside any organization ask with `orgId` `null`, for a host of the app's, or `null` for `baseUrl`.
- Links open at the same `path` on every host, so the catch-all route that serves `/s` serves them on every domain.
- A link that grants access sets its cookie on the host that opens it, for that host alone outside `cookie.domain`. When
  that cookie can't reach the record, such as a record on `app.yourapp.com` from a link on `links.acme.com`, the link is
  made with the app's codes and shared on the app's host. A subdomain such as `acme.yourapp.com` reaches the app's host
  with `cookie: { domain: "yourapp.com" }`. A record on the organization's own domain, such as a white-label app's
  `https://billing.acme.com/invoices/1`, is shared there when `origin` returns that domain. `create` refuses a link that
  grants access with `INVALID_INPUT` when neither the organization's domain nor `baseUrl` reaches the record. Opened on
  a host whose cookie doesn't reach the record, a link sends the visitor once to the same link on a host where it does,
  if one opens it: `baseUrl` or the record's host for a link with the app's codes, and the domain `origin` gives for one
  with an organization's. Otherwise it opens where it is, and grants nothing. Writing such a link's short URL asks the
  record's `url`, once per record in a call.

### Codes on organizations' domains

On the app's own host, codes are unique across the app. An organization with a ready domain has codes of its own there,
so Acme and Globex can both have `links.acme.com/s/pricing` and `links.globex.com/s/pricing`. No two organizations share
a domain, so a code is one link on each host. An organization's domains share its codes.

- An organization's own links, made while `origin` returns its domain, get the organization's codes and are shared on
  its domain, unless one grants access to a record the cookie wouldn't reach from there. Every other link gets the app's
  codes and is shared on the app's host: a member's own links, links made outside any organization, an organization's
  links made before its domain was ready, and links that grant access from the app's host.
- A link keeps its codes for good. Links made before an organization's domain was ready keep their short URLs on the
  app's host, which still opens them, and its domains open them too, unless the organization has the same code on its
  domains. Links made on its domain open on whichever ready domain it has. While `origin` returns `null` for it, their
  `shortUrl` is `null`, since the app's host may have the same code for another link.
- `create` says `TAKEN` only for a code taken among the link's own codes, or, on an organization's domain, by one of its
  older links that the domain opens, so it tells nobody about another organization's codes. The
  [spec](docs/spec.md#codes-on-organizations-domains) has the details.

## Records, owners and people that go

Call `app.api.shortLinks.removeSubject({ subjectType, subjectId })` when a record is deleted,
`removeOwner({ owner: { type, id } })` when a user or an organization leaves, and `removePerson({ id, orgId? })` when
someone links were made for does, such as a client. A person's `id` is their email address. With `orgId`, only that
organization's links to them go, or with `null`, only the ones made outside any. All three are server only, remove every
matching link in one statement, written in one batch with their event, and return `{ removed }`. The links' clicks go
with them. Until then, a link to a deleted record still redirects, and the app's page answers for the missing record.

## Events

`link.created`, `link.updated` and `link.removed` carry the link, without the code of one for a person who doesn't sign
in, or of one the server made for itself that lets people in. `link.updated` also has what `changed`, such as
`["enabled"]`, and an update that changes nothing doesn't emit it. `subject.removed` carries the record, `owner.removed`
the owner and `person.removed` the person's `id`, and any `orgId`, whose links went. Opening a link with `GET`, never
`HEAD`, emits these after the response:

- `link.clicked`: an open, with the link's id, owner, organization, record and `metadata`, the host, the `outcome`
  (`opened`, `granted` or `hopped`), the visitor's country from Cloudflare, the site they came from and the time. It
  holds no IP address or user agent. `events.clickRate` samples them for busy apps, such as `0.1` for 1 open in 10, and
  each carries its `sampleRate`.
- `link.granted`: a link that grants access set its cookie for a visitor whose cookie didn't hold it. `for` is the
  person the link was made for, and `signIn` says whether the visitor still has to sign in.
- `link.notFound`: a code didn't open on a host, with the host, its organization and the code, or only its first four
  characters when it's over eight, since it could be most of one that lets someone in. It's the same for an unknown,
  turned off, expired or other scope's code. `events.notFoundPerMinute` limits each host, 10 a minute by default.
- `link.milestone`: a link's click count reached one of `events.milestones`, 1, 10, 100, 1,000 and 10,000 by default.
  Each fires once, even when clicks land at the same moment.

`link.expired` carries the link once its `expiresAt` passes, whether or not anyone opens it. Nobody did that, so its
`actor` and `author` are `null`. It's scheduled in the outbox when the expiry is set, so run `app.deliverEvents()` on a
schedule. Changing or clearing the expiry, or removing the link, cancels it. See the [spec](docs/spec.md#events) for
each event's fields and costs.

The events about one link, and `link.notFound`, say
[which organization they're about](../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature
that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets them, with everything in them:

- **About**: the link, as `shortLinks.link`, and the record it belongs to, if any. `link.notFound` names none.
- **Restricted**: those of a link that lets people see its record, also while it's off or asks them to sign in, those of
  a link made `for` one person, and those of a link to a record that the app says is restricted. An update that stops a
  link from letting just anyone in isn't, since it only has the link as it is now.
- **Stays inside**: `link.granted`, which says who was let in, `subject.removed`, `owner.removed`, `person.removed` and
  short links' own `expiry.scheduled`.

## In the browser

If the server denies access to a list, the client removes matching links from all lists. A pending creation that matches
the denied filter still returns its result to the caller but leaves the cached lists unchanged. A 401 on a list clears
the session’s cached records. A temporary outage keeps the last successful result.

Configure the HTTP actions on your client. `@better-apps/short-links/client` uses the shared cache for its lists.

```ts
import { createShortLinksClient } from "@better-apps/short-links/client"
import { shortLinksHttp } from "@better-apps/short-links/http"
import { createBetterAppsClient } from "better-apps/client"

const client = createBetterAppsClient<App>({ http: { shortLinks: shortLinksHttp } })
const links = createShortLinksClient(client)
await links.load({ subjectType: "invoice", subjectId: "inv-1" })
const link = await links.create({ target: { subjectType: "invoice", subjectId: "inv-1" }, grantsView: true })
await links.update({ linkId: link.id, enabled: false })
await links.remove(link.id)
```

- `load(filter)` loads a list's first page, `loadMore(filter)` the next. A filter is a record, an `owner`, or nothing
  for every link the person manages. Read `links.list(filter)` for the current links, `state` and `error`.
- `create` puts the new link first in the loaded lists it belongs in. `update` and `remove` show in every list. A list
  that was loading when one of them answered keeps the change, even when its answer was read before it. Removing a link
  that's already gone is done too.
- `create` takes `signIn: true` with `for`, since only the app's server makes a link for a person who doesn't sign in.
- `createShortLinksRepository().endpoints.needsSignIn.run(client, subject)` checks whether a visitor must sign in.
- Dates arrive as `Date`s.
- Lists are newest first. For top links and charts, call the actions on the Better Apps client, such as
  `client.shortLinks.list({ sort: "clicks", limit: 5 })` and `client.shortLinks.clicksByDay(range)`.
- `reset()` clears cached links and cancels calls under way, for when someone else signs in without a page load.

`@better-apps/short-links/react` provides hooks that read from the same client cache.

### `useLinks`

A list of links, loaded on first use: a record's, or every link the person manages. It comes with the client that
changes them:

```tsx
import { useLinks } from "@better-apps/short-links/react"

const subject = { subjectType: "invoice", subjectId } as const
const { links, state, error, cursor, loadMore, client } = useLinks(subject)

const share = () => client.create({ target: subject, grantsView: true, metadata: { canComment: true } })
const stop = (linkId: string) => client.update({ linkId, enabled: false })
```

`code` and `shortUrl` are `null` on a link for a person who doesn't sign in, so show `link.for?.name` instead of its
address. They're also `null` on a link the server made that lets people in, unless this person could make it.

### `useShortLinks`

The client alone, for a component that changes links without listing them:

```tsx
import { useShortLinks } from "@better-apps/short-links/react"

const links = useShortLinks<typeof app>()
const inviteToSign = (person: { email: string; name: string }) =>
  links.create({ target: subject, grantsView: true, for: person, signIn: true })
```

### `useNeedsSignIn`

Whether a link this browser opened to a record is waiting for sign-in, for the page someone gets when they can't see it:

```tsx
import { useNeedsSignIn } from "@better-apps/short-links/react"

function CantSeeInvoice({ subjectId, user }: { subjectId: string; user: User | null }) {
  const { needsSignIn, state } = useNeedsSignIn({ subjectType: "invoice", subjectId })
  if (state === "idle" || state === "loading") return <Spinner />
  if (!needsSignIn) return <NotFound />
  return user ? <p>Sign in with the email address this was shared with.</p> : <SignIn />
}
```

## Tables

`btap_short_links_link` holds the links, with a unique index on `code` and `scope`, the organization whose codes it's
among, or `""` for the app's. For lists it has indexes on the owner and on the maker, each with the organization and
creation time, and one on the organization and creation time, so listing someone's links doesn't read everyone else's.
One on the record and creation time is for a record's links and their cleanup, and one on the address of the person a
link is for and the organization is for `removePerson`. `btap_short_links_click` holds a row per click, with a foreign
key to its link, so removing a link removes its clicks where the database enforces foreign keys, as D1, PostgreSQL and
MySQL's InnoDB do, and SQLite does with `PRAGMA foreign_keys = ON`. It has an index on the link and the click's
15-minute slot for clicks over time. Run `better-apps generate` from [`@better-apps/cli`](../../tooling/cli/README.md)
to add them to your schema.

## Query repository

Use `createShortLinksRepository<typeof app>().endpoints` from `@better-apps/short-links/query` in loaders and
`createShortLinksRepository<typeof app>()` from `@better-apps/short-links/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
