# Short links spec

`@better-apps/short-links` gives an app short URLs, such as `https://app.example/s/k3Jd9xQa`, that redirect to one of
the app's records or to any URL. A user, an organization or the app owns each link. A link can also let people see the
record it points to: anyone who has it, people who sign in, or the one person it was made for. It can hold the app's own
data, for the app's rules to read. Opening a link counts a click, keeps it as its own event for clicks over time, and
can tell the page it opens which link that was.

It needs two things from core `better-apps`, described in [Core support](#core-support): public routes that
`app.handler` serves outside the action URLs, and access grants that a request carries.

## Tables

Two tables. In the database, their names start with `btap_short_links_`, such as `btap_short_links_link`. `link` holds
the links:

| Field           | Type         | Holds                                                                                                  |
| --------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| `code`          | string       | The code in the short URL, in lowercase, since codes aren't case-sensitive. Unique within its `scope`. |
| `scope`         | string       | Whose codes it's among: `""` for the app's, or an organization's id for one made on its domains.       |
| `owner`         | string       | `user:{userId}`, `org:{orgId}`, or `app` for one the server made for itself outside any organization.  |
| `orgId`         | string       | The organization the link was made in, or `""` outside any.                                            |
| `createdBy`     | string       | The user who made it, or `""` for one the server made for itself.                                      |
| `url`           | string, null | The target of a URL link.                                                                              |
| `subjectType`   | string, null | The target of a record link: its subject type.                                                         |
| `subjectId`     | string, null | The target of a record link: its id.                                                                   |
| `grantsView`    | boolean      | Whether opening the link lets people see the record.                                                   |
| `metadata`      | json, null   | The app's own data.                                                                                    |
| `forEmail`      | string, null | The address of the one person it's for, in lowercase, or `null` for anyone.                            |
| `forName`       | string, null | Their name, up to 100 characters.                                                                      |
| `signIn`        | boolean      | Whether it gives nothing until the visitor signs in.                                                   |
| `enabled`       | boolean      | Whether the link opens. Turning it off keeps its code and counts.                                      |
| `expiresAt`     | date, null   | When it stops opening, or never.                                                                       |
| `expiryToken`   | string, null | Matches the scheduled `link.expired` of the current `expiresAt`, as [Events](#events) describes.       |
| `clicks`        | number       | How many times it was opened.                                                                          |
| `lastClickedAt` | date, null   | When it was last opened.                                                                               |
| `createdAt`     | date         |                                                                                                        |
| `updatedAt`     | date         |                                                                                                        |

Indexes:

- The unique index on `(code, scope)` keeps codes unique within each scope. It serves opening a link, which is one read,
  and a second on an organization's domain only when the first misses, and reading the links a grant cookie holds by
  their codes.
- `(owner, orgId, createdAt)` serves lists of a person's or an organization's own links, newest first, and removing them
  when the owner goes.
- `(createdBy, orgId, createdAt)` serves the links a member made in their organization, whoever owns them.
- `(orgId, createdAt)` serves a manager's list of every link made in their organization.
- `(subjectType, subjectId, createdAt)` serves a record's links and removing them when the record goes.
- `(forEmail, orgId)` serves removing the links made for someone.

A link targets either a URL or a record, never both.

`click` holds one row per click:

| Field       | Type   | Holds                                                                                                        |
| ----------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| `linkId`    | string | The link opened. It references `link.id`, so removing the link removes its clicks.                           |
| `clickedAt` | date   | When it was opened.                                                                                          |
| `host`      | string | The host it was opened on, such as `links.acme.com`, or `null` for a recorded click without one.             |
| `country`   | string | The visitor's country, such as `DE`, from Cloudflare's `request.cf`, or `null`.                              |
| `referrer`  | string | The site the visitor came from, such as `https://news.example`, or `null`.                                   |
| `outcome`   | string | `opened`, or `granted` when the link also set the access cookie.                                             |
| `slot`      | date   | The start of the 15-minute slot, in UTC, that `clickedAt` falls in, so clicks per day are one grouped count. |

It keeps nothing about who opened the link, as [What a click keeps](#what-a-click-keeps) describes. Its index,
`(linkId, slot)`, serves a link's clicks over a range, and finding them when the link goes.

## Configuration

```ts
shortLinks({
  subjects: {
    invoice: {
      url: ({ subjectId }) => `/invoices/${subjectId}`,
      canShare: ({ actor, subjectId, link }) =>
        invoices.canEdit(actor, subjectId) && (!link.grantsView || actor.roles.includes("admin")),
      metadata: z.object({ canComment: z.boolean() })
    }
  },
  validateUrl: ({ url }) => url.protocol === "https:" || "Links must use https.",
  canManage: ({ actor }) => actor.roles.includes("admin"),
  path: "/s",
  baseUrl: "https://go.example.com",
  codeLength: 8,
  cookie: { name: "better-apps-links", maxAge: 30 * 24 * 60 * 60, domain: "example.com" },
  notFound: ({ request }) => Response.redirect(new URL("/link-not-found", request.url), 302),
  events: { clickRate: 1, milestones: [1, 10, 100, 1000, 10_000], notFoundPerMinute: 10 },
  source: { param: "via", urls: ({ url }) => url.hostname === "example.com", grants: false }
})
```

- `subjects` lists the subject types links can point to. The app or a feature must declare each one.
  - `url({ subjectType, subjectId, orgId })` returns where the record lives in the app: a path, resolved against the
    link's own address, or an absolute URL. It runs each time the link opens, so a link follows the app's routes as they
    change.
  - `canShare({ actor, subjectType, subjectId, link })` says who can make a link to a record, given what the link would
    let people do: its `grantsView`, `metadata`, `for` and `signIn`. Without it, everyone who can see a record can make
    plain links to it, and nobody but trusted server code can make one that grants access. Taking it away ends the
    access people's links give.
  - `metadata` is a schema that lets browsers write the app's own data on links, when `canShare` allows the link.
    Without one, or without `canShare`, only server code writes it.
- `validateUrl({ url, actor, orgId })` checks URL targets, with `actor` `null` for trusted server code. It returns
  `true` to allow one, or `false` or a message to refuse it. Without it, only server code makes links to URLs, as
  described in [URL targets](#url-targets).
- `canManage({ actor, orgId, subject })` says who manages an organization's links, the ones it owns and the ones its
  members made in it, and who makes its URL links. People with the `owner` or `admin` role, by default, as core's
  `isOrgAdmin` says. `subject` is the record the links open. It's `null` for a link to a URL, and when `list` asks for
  every link in the organization, so a manager of one kind of record lists its links a record at a time. Who shares
  records is up to `canShare`.
- `path` is where links open, `/s` by default. It can't be directly under the app's `basePath`, where a link's URL would
  look like an action's.
- `baseUrl` is where the short URLs the actions return start, such as a shorter domain that serves the same app. The
  request's origin, by default. `hosts` needs it. It's an `http` or `https` URL, which may have a path but no
  credentials, query or fragment, since short URLs follow it with the path and code.
- `hosts` opens links on organizations' own domains and shares them there, where each organization has codes of its own,
  as [Organizations' domains](#organizations-domains) describes. Without it, every host that serves the app opens every
  link, and codes are unique across the app.
- `codeLength` is the length of generated codes, from 6 to 32: 8 by default.
- `cookie` names the cookie that holds access grants, `better-apps-links` by default, and how long it lasts, in seconds:
  30 days by default. Its `domain` lets links on one host grant access on another under it, such as links on
  `go.example.com` for records on `app.example.com`. Without it, the cookie stays on the link's host. `baseUrl`'s host
  must be under the domain, or browsers drop the cookie.
- `notFound({ request, code })` answers a link that doesn't exist, is turned off or has expired. By default it's a plain
  404 page. It doesn't say which of those it was, so codes can't be probed for links that once existed.
- `events` sets how often opening links emits events, as [Volume](#volume) describes: `clickRate`, the share of opens
  that emit `link.clicked`, from 0 to 1, 1 by default; `milestones`, the click counts that emit `link.milestone`, 1, 10,
  100, 1,000 and 10,000 by default; and `notFoundPerMinute`, the most `link.notFound` events each host emits a minute in
  each running copy of the app, 10 by default.
- `source` tells the page a link opens which link that was, as [The page a link opens](#the-page-a-link-opens)
  describes. Off by default.

## Ownership

- A link is owned by a user or an organization. `create` takes `owner: "user" | "org"`. Without one, inside an
  organization, a link belongs to the organization when its maker manages the organization's links or the link grants
  access, and to its maker otherwise. Outside any organization, it belongs to its creator.
- A link the server makes for itself belongs to the record's organization. When the record has none, or it's a link to a
  URL, it belongs to the app, `{ type: "app", id: null }`. It takes no `owner`, and its `createdBy` is `null`.
- An organization's link stays when the person who made it leaves. A link a member made for themselves inside an
  organization is theirs, and the organization's managers manage it too, so they can turn it off after the member
  leaves.
- An organization's link to a record must target a record of that organization, or a record outside any.
- A link that grants access to an organization's record must be the organization's.

## Permissions

- **Making a link** needs someone signed in. Server code makes one for a member by passing their `actor`, or the
  `request` they made, and the same rules apply. The link remembers who made it.
  - A record link needs a person who can see the record, by the app's subject rules, and whom `canShare` allows.
  - An organization's link to a record needs a member of it who may share the record, as above. An organization's URL
    link needs a member whom `canManage` allows. So `canShare` decides who shares records, and `canManage` who looks
    after the organization's links.
  - A URL link needs a URL that passes `validateUrl`. Without `validateUrl`, one from a browser answers `FORBIDDEN`.
- **Reading and managing a link**, through `get`, `list`, `update` and `remove`, is for whoever manages it. For a link
  made outside any organization, that's its owner. For a link made in one, it's the member who owns or made it, while
  they're still a member, and the members `canManage` allows. Someone who leaves can't change or remove what they left
  behind; the organization's managers can. The app's links to a record are managed by whoever can see the record and
  could have made them, by `canShare`. A link someone can't manage answers `NOT_FOUND`, as if it didn't exist. `list`
  reads past the app's links someone can't manage, so its cursor never describes one.
- **Having a link's code** isn't part of managing it. A link's `code` and `shortUrl` are `null` for everyone but trusted
  calls when it's for a person who doesn't sign in. When the server made it for itself and it lets people see its
  record, they're `null` for everyone but trusted calls and people who can see the record and could have made the link,
  by `canShare`. Its managers can still turn it off or remove it.
- **Server code** that passes neither an actor nor a request is
  [trusted](../../../core/better-apps/README.md#trusted-calls): it can read, change and remove any link, list a record's
  links, and make links for itself, without asking `canShare`. With `actor: null`, it's a signed-out visitor and manages
  none.
- **Opening a link** needs nothing. Anyone with the short URL is redirected. Whether they can then see the record is up
  to the app's subject rules, unless the link grants access.

## Codes

- Generated codes are `codeLength` characters from the 36 lowercase letters and digits, picked with
  `crypto.getRandomValues` without bias. Eight characters give about 2.8 × 10¹² codes.
- `create` takes a custom `code`, such as one the app generates, or a readable one like `spring-sale`: 1 to 64 letters,
  digits, `-` and `_`.
- Codes aren't case-sensitive. They're stored in lowercase, so databases whose default collation ignores case, such as
  MySQL's, compare them the same way as the rest, and `/s/Spring-Sale` opens `spring-sale`.
- The code of a link that grants access is all it takes to see the record, so it has 12 random characters, about 4.7 ×
  10¹⁸ codes: a generated code is at least that long, whatever `codeLength` says, and a custom one, up to 51 characters,
  gets them after a `-`, as in `invoice-1042-k3j9x0a1bz7q`. A readable code alone, such as `invoice-1042`, would make
  the record as good as public.
- Codes are unique within their scope: the app's, which every link is in without `hosts`, or an organization's, for
  links it makes on its domains, as [Codes on organizations' domains](#codes-on-organizations-domains) describes. A
  custom code that's taken in the link's scope returns `TAKEN`, which tells the caller nothing about other scopes'
  codes. In an organization's scope, a code its own link has in the app's scope is taken too, since its domains open
  that link for the code. A code with a random part is tried up to three times, with a new one each time it's taken,
  before `TAKEN`. A collision is told apart from other failed writes by reading the code back in the same scope.
- A link's code never changes. A different code is a different link.

## URL targets

- Any absolute URL can be a target, as the WHATWG URL parser reads it, except `javascript:`, `data:`, `vbscript:` and
  `file:` URLs. The app decides anything stricter, such as which hosts are allowed, in `validateUrl`.
- Browsers make links to URLs only in an app with `validateUrl`. An app whose links open its own records never needs
  one, and without this rule anyone who can sign up could send people to any site under the app's name. Server code that
  passes an `actor` has chosen the URL itself, so it needs no `validateUrl`.
- URLs are up to 2048 characters.
- Changing a link's URL checks the new one the same way.

## Access through a link

A link to a record can let people see it: `grantsView: true`, which `canShare` must allow for the person making the
link. Access can't be turned on for an existing link, only off, since its code may not have the random part such a link
needs. [Who a link is for](#who-a-link-is-for) says whom it lets in.

1. Opening such a link sets an HTTP-only cookie, `Secure` over HTTPS, with `SameSite=Lax`. It holds the link's code and,
   for a link in an organization's scope, the scope, as `code~scope` with the scope in base64url. The cookie keeps the
   last 20 such links opened, or fewer when 20 would make it longer than 3,800 characters. A link for anyone, without
   `signIn`, also sets core's cookie for a guest, which keeps the secret the browser already has.
2. The feature declares a core access grant (see [Access grants](../../../core/better-apps/README.md#access-grants)).
   Core asks it once per check about every request in the check, such as one per live viewer. It reads their links by
   code, 90 codes to a query, or by record when the check names fewer records than that takes, and reads nothing when no
   request has the cookie. A link counts only for a cookie entry with both its code and its scope, so
   `pricing-k3j9x0a1bz7q` in one organization's scope never matches the same code in another's. It grants viewing a
   record to a request when a link in that request's cookie points to it, is turned on, hasn't expired, its subject type
   has `canShare` or the server made it for itself, and the record's organization, looked up once per record, is still
   the link's and owns it. A link with `signIn` also needs the right person signed in. Each such link is one share, with
   its `metadata` and the `person` it's for, and the one opened last comes last.
3. Read checks that pass the request, such as `app.subjects.canView(actor, ref, { request })`, then allow the record,
   for signed-in people and signed-out visitors alike.

The grant is for seeing the record only. Writes keep the app's and each feature's own rules, such as comments'
`canCommentWhenShared`, which reads the link's `metadata` to say whether its visitors can comment. Turning a link off,
letting it expire or removing it ends its grant at once, since each request reads the link again. A record that moves to
another organization stops being granted by its old organization's links. Turning a link that grants access back on,
giving it a later expiry, or changing its metadata checks again, as `create` does, that the caller can see and share the
record, so someone who has since lost access can't reopen it.

Whose access a link stands for depends on where it was made:

- A link someone made outside any organization stands for its maker. Once per check, the maker is rebuilt with
  `identity.getActorsFor`, and the link grants access only while they can still see the record, by a check that doesn't
  pass the request, and `canShare` still allows them the link. Someone who loses access to a record, or loses the right
  to share it, takes their links' access with them. A maker the identity adapter no longer finds grants nothing, and
  when the lookup or a check fails, such as while the identity service is down, these links grant nothing to any request
  in that check while other links still count, and the error goes to the app's `onError`.
- An organization's link stands for the organization and outlives the member who made it. A `canShare` check per record,
  such as an invoice's own "shareable" setting, runs when the link is made or changed, not on each request, so unsetting
  it doesn't end the access existing links give. The app ends it with `update({ linkId, grantsView: false })` on those
  links, or `removeSubject`.
- A link the server made for itself stands for nobody, so it grants access until it's turned off, expires or is removed,
  or its record changes organization.

The cookie only reaches the link's host, or every host under `cookie.domain`. Making a link that grants access fails
with `INVALID_INPUT` when the record's page is on a host the cookie wouldn't reach from the host the link is shared on,
rather than letting the grant fail without a word. With `hosts`, that's the organization's domain when the cookie
reaches the record from there, and the app's own host otherwise, as [Links that grant access](#links-that-grant-access)
describes. Checks only count the grant where they pass the request. The app's own pages do, and so do comments,
reactions, mentions and attachments, each deciding what a visitor with only a link sees: comments come as a signed-out
reader gets them, with names and no user ids, and who reacted shows only where it's public.

### Who a link is for

Two fields say whom a link that grants access lets in. Both are set when it's made and never change, since whoever made
the link may have seen its code. A different answer takes a new link.

- `for: { email, name }` makes it for one person. The address is trimmed and stored in lowercase, and it's the
  `person.id` of the link's share, so they're the same person with their next link. Without it, the link is for anyone
  who has it.
- `signIn: true` makes the whole link wait until its visitor signs in: until then it shares nothing, not even a look at
  the record. An anonymous sign-in, whose actor has `anonymous: true`, doesn't count. With `for`, it takes a user whose
  `emailVerified` address is the person's. Those users are looked up once per check with `identity.getUsers`, only when
  such a link was opened and someone's signed in. When the lookup fails, such links share nothing, other links still
  count, and the error goes to `onError`. `create` refuses one when the identity adapter has no `getUsers`.

`needsSignIn({ subjectType, subjectId })` answers whether a link this browser opened counts on the record and is waiting
for its visitor to sign in, so a page that can't show the record can ask them to. It's `true` for someone signed in
whose address isn't the link's or isn't verified. A failed lookup fails the call.

A link with `for` and without `signIn` is a key: its code is all it takes to be that person. So its code stays between
the server and the person:

- Only server code can make one, with an actor or a request, which asks `canShare`, or for itself. It can write to the
  person without its answer reaching a browser.
- `create` returns the code. After that, only trusted calls read it. `get`, `list`, `update` and every event give `code`
  and `shortUrl` as `null`, even once the link grants no access. Who it's `for` shows, with its clicks.
- From a browser, `update` takes only `enabled` for it, and `remove` works.
- It's in the app's scope and shared on `baseUrl`, which it needs. When the cookie from there wouldn't reach the
  record's page, `create` takes it only if the page's own host opens it: one of the app's, or a domain of the
  organization that owns the link. The app's host then sends the person on, as
  [Links that grant access](#links-that-grant-access) describes.
- `source` never adds its code to the page's address.
- Its clicks are one person's, so an app that shows them should say so in its privacy notice.

Opening a link never answers anything for its visitor. Mail scanners and chat previews open links too, so approving or
commenting takes a request of its own.

### The app's own data

`metadata` is a JSON object of up to 4 KB. Short links store it, return it to the link's managers and in events, and
hand it to the app's rules with the link's share. They never act on it, and never send it to visitors.

- Server code writes any, on any link. A browser writes it only on a link to a record type with both a `metadata`
  schema, whose output is what's stored, and `canShare`.
- `update({ linkId, metadata })` replaces it, after asking `canShare` about the link with the new value. Shares are read
  for each check, so it counts from the next request on.
- A link without `grantsView` shares nothing, so its metadata reaches only the app's own code, such as a campaign's name
  in `link.clicked`.

## Clicks

- Each `GET` of a link adds one to `clicks` and sets `lastClickedAt`, in one `incrementOne` statement, so clicks at the
  same moment all count. It writes a `click` row in the same batch, so the counter and the rows agree. `HEAD` requests
  don't count.
- The click is written after the response, through the route's `waitUntil`. Without the platform's `waitUntil`, the
  response waits for it. A failed write goes to the app's `onError` and doesn't change the redirect.
- Every `GET` counts, including link previews that chat apps fetch.
- A link that grants access, opened on a host whose cookie wouldn't reach the record, sends the visitor on to a host
  where it does, as [Opening a link](#opening-a-link) describes. Only that second host counts the click, so the visit
  counts once.
- Clicks follow their link. Removing it, alone, with `removeSubject` or with `removeOwner`, removes its clicks through
  the foreign key, in the same statement. That needs a database that enforces foreign keys, as D1, PostgreSQL and
  MySQL's InnoDB do, and SQLite does with `PRAGMA foreign_keys = ON`. Elsewhere, a removed link's clicks stay behind,
  though nothing reads them, since link ids aren't reused. A link stays in the organization it was made in when its
  record moves, and its clicks stay with it. A link removed while its click is being written fails the click row's
  foreign key, and that failed write goes to `onError` like any other.
- The events an open emits, such as `link.clicked`, are written in the same batch as the click, so a click and its
  events commit together.

### What a click keeps

Each click row says where the link was opened, and nothing that identifies who opened it:

- `host` is the request URL's hostname, lowercase and without a trailing dot, as `resolve` gets it. It says which of the
  app's hosts or an organization's domains the link was shared on.
- `country` is the two-character code Cloudflare puts in `request.cf.country`, such as `DE`, or its own codes such as
  `XX` and `T1`. Elsewhere it's `null`, since short links don't look up IP addresses. A country alone doesn't identify
  anyone.
- `referrer` is the origin of an http or https `Referer` header, such as `https://news.example`, without its path or
  query, which can hold search terms or ids. Other schemes, such as `android-app:`, and missing headers give `null`.
  Many browsers and apps send none, so `null` covers direct visits and hidden sources alike.
- `outcome` is `opened`, or `granted` for a link that grants access and set its cookie. An open that sends the visitor
  on to another host, `hopped` in `link.clicked`, writes no row, so every row counts in `clicks`.
- It keeps no IP address, user agent, city or cookie.

### Clicks over time

Since 2011, every IANA time zone's offset has been a whole number of 15 minutes, such as Kathmandu's 5:45, and has
changed only at the edge of a 15-minute slot, without stepping the date back. So each click's `slot` falls on one day in
every zone, and a day's clicks are the sum of its slots' counts. Before 2011 some zones broke this, such as St. John's,
whose clocks went back from 00:01 to 23:01 the day before until November 2010, so ranges start in 2011 at the earliest.

The queries take a range of calendar days, `from` and `to` as `YYYY-MM-DD`, both included, up to 366 days, from
`2011-01-01` to `9998-12-31`, in an IANA `timeZone`, `UTC` by default. Offsets such as `+05:30` aren't taken as zones. A
range starts at the first moment of `from` in the zone and ends at the first moment after `to`. The days come from
date-fns and `@date-fns/tz`. A day starts at the earlier of its midnight and the moment after the previous day ends, of
those that fall on it: date-fns reads a midnight that happens twice, as in Havana each November, as the second, and a
23:59 the clocks skip, as in Nuuk each March, as the moment after the jump. Days with a change of offset are shorter or
longer than 24 hours, and a day a zone skipped, such as 30 December 2011 in Samoa, has no clicks.

- `clicksByDay({ linkId, from, to, timeZone? })` counts one link's clicks on each day: one `countGroups` query by
  `slot`, which returns at most one group per 15 minutes, however many clicks there were. It returns `{ days, total }`,
  with every day of the range in `days` as `{ date, clicks }`, days without clicks included.
- `clickTotals({ linkIds, from, to, timeZone? })` counts up to 50 links' clicks over the range, such as a page of `list`
  or a dashboard's top links: one read for the links and one `countGroups` query by `linkId`, each 90 to a query. It
  returns `{ links, total }`, with `links` as `{ id, clicks }` in the order asked. Ids of no link and links the caller
  doesn't manage are left out alike, so the answer doesn't tell them apart.
- `clicksBy({ linkIds, by, from, to, timeZone?, limit? })` counts up to 50 links' clicks over the range by `host`,
  `country`, `referrer` or `outcome`, such as a dashboard's top domains, countries and referring sites: one read for the
  links and one `countGroups` query by that field, each 90 to a query. It returns `{ values, total }`, with `values` as
  `{ value, clicks }`, the most clicked first and ties in alphabetical order, up to `limit`, 10 by default and 50 at
  most. `null` counts the clicks without a value, such as visits with no `Referer`, after the others with as many.
  `total` counts every click of the links over the range, including those past `limit`. It leaves out links like
  `clickTotals` does.

The three are actions with the permissions of `get`: a link's managers, and trusted server code. They take links by
their `id`, as `recordClicks` does, since an id names one link however its code is shared. Lifetime counts are each
link's `clicks`, and `list({ sort: "clicks" })` lists the most opened links first.

### Recorded clicks

`recordClicks({ linkId, clicks })`, server only, records up to 500 clicks, such as a demo's history. Each click is
`{ at, host?, country?, referrer? }`: a time, a hostname, two capital letters or digits, and an http or https address
whose origin is kept. Its outcome is `granted` for a link that grants access and `opened` for any other. It writes their
rows, adds them to `clicks`, and sets `lastClickedAt` to the latest of them and the link's last click, in one batch, so
a seeded link's counter, last click and chart agree. The rows take about 20 statements at most, well under D1's limit of
queries per invocation. It refuses times later than now or before 2011, and links the caller doesn't manage, including
one removed while the batch runs, and returns the link. Where foreign keys aren't enforced, such a batch writes the rows
anyway, and they're deleted again before `NOT_FOUND`. It reads the link's last click before the batch, so a live click
in between can leave `lastClickedAt` at the latest recorded time rather than that click's.

## The page a link opens

`source: { param, urls?, grants? }` adds the link's code to the address it redirects to, as the query parameter `param`,
such as `/book/intro?via=intro-linkedin`. The page reads it from its own address, so an app can record where a visit
came from, such as a booking's source. A query parameter reaches the page on whatever host it's on. A cookie set on the
link's host wouldn't, such as when the page is on an organization's domain and the link on the app's host.

- `param` is 1 to 64 letters, digits, `_`, `-` and `.`. It replaces a parameter of that name already in the address, and
  keeps the rest of the query as it was written, without encoding it again, since servers differ in how they read `+`,
  `;` and names without values. The fragment stays too.
- Links to records carry it, since their pages are where the app's `url` says.
- Links to web addresses carry it only where `urls({ url })` returns `true`, such as the app's own sites, or everywhere
  with `urls: true`. By default they don't, so codes don't reach other sites. Only `http` and `https` addresses carry
  it.
- A link that grants access carries it only with `grants: true`. Its code is all it takes to see the record, so the code
  would show in the page's address, the browser's history, the page's server logs and any analytics or error reporting
  on the page. An app that turns it on can keep the code, such as in a cookie of its own, and redirect to the address
  without it. A link for a person who doesn't sign in never carries it.
- When a link sends the visitor on to another host, as a link that grants access can, that hop carries no code. The link
  on the next host adds it.
- With `hosts`, a code is unique only within its scope, as
  [Codes on organizations' domains](#codes-on-organizations-domains) describes. So two links to the same page, such as
  an organization's link on its domain and a member's own on the app's host, can add the same code. The code labels the
  visit with the link's code, not with one link.

## Opening a link

`GET {path}/{code}`:

1. With `hosts`, asks `resolve` whose links the request's host opens: the app's scope or an organization's. A host that
   opens none gets `notFound` without reading the link. Without `hosts`, every host opens the app's scope.
2. Reads the link by its code in that scope: one read through the unique index. On an organization's domain, a miss
   reads the organization's own link with that code in the app's scope, as
   [Which host opens which links](#which-host-opens-which-links) describes.
3. A code neither read finds, or a link that's turned off or has expired, gets `notFound`.
4. A record link's target is its subject type's `url`, for a subject type the feature still has. A URL link's is its
   URL.
5. Answers `302 Found` with the target as `Location`, with the code added when `source` says so, and
   `Cache-Control: private, no-store`, so turning a link off or changing it takes effect at once. A link that grants
   access also sets the cookie, and one for anyone without `signIn` the guest's. With `hosts`, when that cookie couldn't
   reach the record from this host, it can answer `302 Found` to the same link where the cookie does reach it instead,
   without the cookie or a click, as [Links that grant access](#links-that-grant-access) describes.
6. Records the click and writes the open's events after the response.

## Expiry and turning a link off

- `expiresAt` must be later than now when set. `update` can change it or clear it with `null`.
- `update({ linkId, enabled: false })` turns a link off and `enabled: true` turns it back on. A link that's off keeps
  its code, owner and counts.
- An expired or turned-off link opens nothing and grants nothing. Both still show in lists, so their managers can turn
  them on again or extend them.
- `link.expired` is emitted when `expiresAt` passes, whether or not anyone opens the link, as [Events](#events)
  describes.

## Actions

Paths start at `/api/apps/short-links`, so `/` is that address itself. Server code calls the same actions as
`app.api.shortLinks.<action>`. The [OpenAPI file](../../../../api-reports/better-apps-short-links.openapi.json) has
every field and answer.

| Action          | Address                                        | Input                                                                          | Returns             |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------------------------ | ------------------- |
| `list`          | `GET /`                                        | `{ subjectType?, subjectId?, owner?, sort?, cursor?, limit? }`                 | `{ links, cursor }` |
| `create`        | `POST /`                                       | `{ target, code?, owner?, grantsView?, metadata?, for?, signIn?, expiresAt? }` | `{ link }`          |
| `get`           | `GET /:linkId`                                 | `{ linkId }`                                                                   | `{ link }`          |
| `update`        | `PATCH /:linkId`                               | `{ linkId, target?, grantsView?, metadata?, enabled?, expiresAt? }`            | `{ link }`          |
| `remove`        | `DELETE /:linkId`                              | `{ linkId }`                                                                   | nothing             |
| `clicksByDay`   | `GET /:linkId/daily-clicks`                    | `{ linkId, from, to, timeZone? }`                                              | `{ days, total }`   |
| `clickTotals`   | `GET /click-totals`                            | `{ linkIds, from, to, timeZone? }`                                             | `{ links, total }`  |
| `clicksBy`      | `GET /click-breakdown`                         | `{ linkIds, by, from, to, timeZone?, limit? }`                                 | `{ values, total }` |
| `needsSignIn`   | `GET /subjects/:subjectType/:subjectId/access` | `{ subjectType, subjectId }`                                                   | `{ needsSignIn }`   |
| `recordClicks`  | none, server only                              | `{ linkId, clicks }`                                                           | `{ link }`          |
| `removeSubject` | none, server only                              | `{ subjectType, subjectId }`                                                   | `{ removed }`       |
| `removeOwner`   | none, server only                              | `{ owner: { type, id } }`                                                      | `{ removed }`       |
| `removePerson`  | none, server only                              | `{ id, orgId? }`                                                               | `{ removed }`       |

- `create` takes a `target` of `{ url }` or `{ subjectType, subjectId }`, with or without the `type` a link's own
  `target` has, and `for` as `{ email, name }`. `for` and `signIn` need `grantsView`.
- The actions that manage a link take its `id`, since a code is only unique within its scope, so one person can manage
  two links with the same code.
- `list` pages through links newest first, 20 by default, up to 50: a record's links, or every link, that the caller
  manages. Those are the links made in their current organization that they manage, and their own made outside any, such
  as before they joined one. `owner` narrows it to the caller's own, `user`, or their organization's, `org`.
- `list` with `sort: "clicks"` lists the most opened first, then the newest, such as for top links. `createdAt` is the
  default. Clicks keep coming while someone pages, so a link can move between pages, and a cursor works only with the
  order it came from. No index covers this order, so the database sorts the caller's links for each page, which suits
  the hundreds of links an organization has, not millions. [How a list is read](#how-a-list-is-read) has the queries.
- `update` takes a `target` only for a URL link, and only another URL. `grantsView` only takes `false`. An update that
  asks for what the link already has writes nothing, keeps its `updatedAt` and emits no event.
- `remove` gives `NOT_FOUND` for a link that isn't there, or is already gone. The browser's client takes that as done.
- `expiresAt` and the `at` of a recorded click are a `Date`, or ISO text with a time and an offset, such as
  `2027-01-05T09:00:00Z`.
- `needsSignIn` says whether a link this browser opened is waiting for sign-in, as
  [Who a link is for](#who-a-link-is-for) describes. Without a request, it's `false`.
- `removeSubject`, `removeOwner` and `removePerson` each remove the links in one statement and return how many.
  `removePerson` takes an email address as the `id`. `orgId` keeps it to one organization's links, or with `null` to
  those made outside any.
- `clicksByDay`, `clickTotals` and `clicksBy` count as [Clicks over time](#clicks-over-time) describes, and
  `recordClicks` adds clicks as [Recorded clicks](#recorded-clicks) does.

Each link comes back as a `ShortLink`: its `id`, `code`, `shortUrl`, its `owner` as `{ type, id }`, `orgId`,
`createdBy`, its `target`, `grantsView`, `metadata`, `for`, `signIn`, `enabled`, `expiresAt`, `clicks`, `lastClickedAt`,
`createdAt` and `updatedAt`. `code` and `shortUrl` are `null` for a person who doesn't sign in, and for the server's own
link that lets people in, except from `create` and to whoever [may have the code](#permissions). `shortUrl` is
`baseUrl`, or the request's origin, followed by the path and code. For server code with neither, it's the path alone.
With `hosts`, it's on a host that opens the link, as [Short URLs](#short-urls) describes, and `null` for a link in an
organization's scope while `hosts.origin` returns `null` for the organization, or while the cookie wouldn't reach the
record the link grants access to from the host `origin` gives.

Errors are `ShortLinksError`s:

| Code              | Status | When                                                                                             |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------ |
| `UNAUTHENTICATED` | 401    | Nobody is signed in                                                                              |
| `FORBIDDEN`       | 403    | A rule refuses, or only the app's server can do it                                               |
| `NOT_FOUND`       | 404    | The link or the record doesn't exist, or the caller can't manage the link or see the record      |
| `INVALID_INPUT`   | 400    | A code, URL, target, owner, expiry or range that isn't allowed, or a field the call doesn't take |
| `TAKEN`           | 409    | The code is taken in the link's scope, or no generated code was free                             |

### How a list is read

`list` asks for each kind of link the caller manages with a query of its own, then puts the answers together:

| Caller                    | Queries                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| In no organization        | The links they own that were made outside any.                                                                 |
| Member of an organization | The links they own in it, the links they made in it, and the links they own that were made outside any.        |
| Manager of its links      | Every link made in it, and the links they own that were made outside any.                                      |
| Any, with `owner: "user"` | The links they own in their organization, if they have one, and the links they own that were made outside any. |
| Any, with `owner: "org"`  | The links their organization owns, or, for a member who isn't a manager, the ones of those they made.          |
| Any, for one record       | Each of the above for that record and, without `owner`, the app's own links to it.                             |

- One query for all of them would join them with `OR`, which no index serves. SQLite then reads every link made outside
  any organization, by anyone. Each query here follows an index that starts with the owner, the maker or the caller's
  organization, so it reads none of those but the caller's own.
- `orgId` is part of the owner and maker indexes for the same reason. With `(owner, createdAt)`, SQLite without
  statistics rates that index and `(orgId, createdAt)` equal, and can take the second.
- The app's own links are read only for someone who can see the record, when its type has `canShare`. That's then asked
  about each one on the page, and those it refuses are left out, so a page can hold fewer than `limit` and still have a
  next one.
- Each query has the page's order, cursor and size, so the first links of their answers together are the page. A link in
  two answers, such as one a member both owns and made, is listed once.
- Links that tie on every key but `id` are put in order by one more query for those ids. Databases compare strings in
  their own ways, and the next page starts after an id as the database compares it, so an order made in JavaScript could
  skip or repeat a link. A page where more than 90 links tie is read in halves, to stay under D1's limit of 100 bound
  parameters.

## Events

- `link.created`, `link.updated` and `link.removed` carry the link. As in every event with a link, `code` and `shortUrl`
  are `null` for a person who doesn't sign in.
- `link.updated` also carries what `changed`: `target`, `grantsView`, `metadata`, `enabled` or `expiresAt`, the names
  `update` takes. An update that asks for what the link already has writes nothing and emits nothing.
- `subject.removed` carries the record whose links went.
- `owner.removed` carries the owner whose links went.
- `person.removed` carries the `id` of the person whose links went, and the `orgId` it was kept to, if any.
- `link.expired` carries the link once its `expiresAt` passes, whether or not anyone opens it, and whether or not it's
  on. It has no `actor` and no `author`, since whoever set the expiry had no part in the moment it passed.
- `link.milestone` carries the link and `clicks`, the milestone its click count reached, one of `events.milestones`.

Opening a link emits these, only for `GET`, never `HEAD`, and writes them after the response. They have no actor, since
reading the visitor would cost a lookup on every open.

- `link.clicked` is one open. It carries the link's `linkId`, `owner`, `orgId`, `metadata` and `subject`, which is
  `null` for a URL link, the `host` it opened on, its `outcome`, `forwardedTo`, `country`, `referrer`, `clickedAt` and
  `sampleRate`. It holds no IP address or user agent.
  - `outcome` is `opened` for a redirect to the target, and `granted` when it also set the access cookie. A link that
    grants access, opened on a host whose cookie can't reach the record, sends the visitor on to the same link on a host
    where it does: its `outcome` is `hopped`, `forwardedTo` names that host, and it counts no click. The open on the
    other host emits its own and counts. So to count opens, skip the `hopped` ones.
  - `country` is the two-letter country Cloudflare puts in `request.cf`, such as `DE`, or `null` elsewhere.
  - `referrer` is the site the visitor came from: the origin of an `http` or `https` `Referer`, such as
    `https://news.example`, without its path or query, or `null`.
- `link.granted` is a link that grants access setting its cookie for a visitor whose cookie didn't hold it. It carries
  the same link fields as `link.clicked`, with the `host`, `grantedAt`, `for`, the person the link was made for, or
  `null` for anyone who has it, and `signIn`, whether the visitor still has to sign in before they see the record. A
  forwarded link may be opened by somebody else than the person it's for. A visitor who opens the link again with the
  cookie emits only `link.clicked`.
- `link.notFound` is a code that didn't open on a host that opens links. It carries the `host`, `orgId`, the
  organization whose domain the host is, or `null` for the app's own host, the `code` as the visitor gave it, and
  `requestedAt`. A code over eight characters may be most of one that lets someone in, such as a link that's off or
  missing its last letter, so only its first four are there. It's the same whether the code is unknown, turned off,
  expired, in another scope, or a record link of a subject type the feature no longer has, so it says nothing about
  whose code it is or whether it's a link on another host. A host that opens no links emits nothing.

`expiry.scheduled` is short links' own event, which they subscribe to. Subscribers to `link.expired` don't need it.

Events nobody subscribes to aren't written, as with every feature.

### Volume

- Each event is one outbox row, delivered once written and then removed.
- `link.clicked` is emitted for every open by default. `events.clickRate` samples them instead: at 0.1, about 1 open in
  10 emits it. Each event carries `sampleRate`, so a subscriber estimates opens as events divided by `sampleRate`. Exact
  totals stay in `clicks`. Sampling needs no storage or scheduled job, which batching clicks into one event would.
- An open's events go in the batch that counts its click. On D1, an open is one read before the response, or two on an
  organization's domain when the first misses, then one batch after it, and each delivered event adds two statements,
  one to claim it and one to remove it, besides what its subscribers do. That's well under D1's limit of 50 queries a
  request. Event rows go in one insert, split to stay under 100 bound parameters a statement.
- `link.granted` is emitted once per visitor and link, until their cookie forgets it, after 30 days by default or 20
  newer links.
- `link.notFound` is limited to `events.notFoundPerMinute` a host each minute, 10 by default. It's counted in memory, so
  it costs no query, and the limit applies in each running copy of the app, such as each Worker isolate, rather than
  across all of them. Guessing codes can fill the outbox with at most that many rows a minute per copy.
- `link.milestone` and `link.expired` are rare.

### Exactly once

- A milestone is emitted by the click whose increment returned that count. The increment is one statement that adds one
  and returns the new count, so each count goes to one click, and each milestone is emitted once, however many clicks
  land at the same moment. The event is written after the increment commits, so a crash between the two loses the
  milestone rather than emitting it twice.
- Making a link with `expiresAt`, or changing it, gives the link a new `expiryToken` and writes `expiry.scheduled` with
  it, in the same batch. The outbox holds the event until `expiresAt`. Clearing the expiry clears the token. When the
  event is delivered, a link that's gone, or whose token has changed, emits nothing, so a changed, cleared or removed
  expiry never fires. Otherwise `link.expired` is written in one batch with the token's removal, so a retried delivery
  emits it once.
- `link.expired` needs `app.deliverEvents()` on a schedule, such as every minute. The first run at or after `expiresAt`
  emits it.

## Cleanup

Removing a record doesn't remove its links by itself. When a record is deleted, server code calls
`app.api.shortLinks.removeSubject({ subjectType, subjectId })`, when a user or an organization leaves the app,
`removeOwner`, and when someone links were made for leaves, such as a client, `removePerson`. Each removes every
matching link with one `deleteMany`, without a page per call, since links emit one event for the whole removal rather
than one per link. The links' clicks go with them, through the foreign key. The delete and its event are written in one
batch, so neither happens without the other. A record link whose record is gone, before the cleanup runs, still
redirects; the app's own page answers for the missing record.

## Organizations' domains

An organization with a ready domain, a subdomain such as `acme.yourapp.com` or its own such as `links.acme.com`, can
share its links there: `links.acme.com/s/abc123`. Short links never import the domains feature. The app connects them
through `hosts`, usually with [`@better-apps/domains`](../../domains/docs/spec.md#hosts-for-other-features)'
`domainHosts`, which answers from domains' server-only `lookup` and `getPrimary`. The app's file imports the features,
so the app connects its domains once it exists, as the [README](../README.md#organizations-domains) shows:

```ts
const appUrl = "https://app.yourapp.com"
const linkHosts = domainHosts({ url: appUrl })

shortLinks({ baseUrl: appUrl, hosts: linkHosts.hosts })
// Once the app is created:
linkHosts.connect(app.api.domains)
```

`hosts` needs `baseUrl`, the app's own origin, which `resolve` calls `"app"`. An action can be called from an
organization's domain, and the request's origin there doesn't open everyone's links.

### Codes on organizations' domains

On the app's own host, codes are unique across the app, so `/s/pricing` there is one link. An organization with a ready
domain has codes of its own on it: once Acme's domain is ready, the links Acme makes are shared there, and their codes
only need to be unique among Acme's. Globex can have `pricing` on its own domain at the same time. No two organizations
share a domain, so `/s/pricing` is still one link on each host. An organization's domains, such as a subdomain and one
of its own, share its codes.

A link's scope is set when it's made and never changes:

- An organization's own link, made while `origin` returns the organization's domain, is in the organization's scope,
  unless it grants access to a record the cookie wouldn't reach from that domain. Its `scope` is the organization's id.
- Every other link is in the app's scope: a member's own links, links made outside any organization, an organization's
  links made before its domain was ready, and links that grant access from the app's host. Its `scope` is `""`.

So a domain appearing or going away never moves a link, and a host opens one link at most for a code:

- When an organization's domain becomes ready, its links made before then keep their codes and their short URLs on the
  app's host, which still opens them. Its domains open them too, for a code its own codes don't have, so a link that
  sends visitors on to a record now on the domain keeps working. New links go on the domain, with codes those older
  links don't have.
- When `origin` returns `null` for an organization, such as when it has no ready domain left, the links in its scope
  open only on whichever domains `resolve` still gives it, and their `shortUrl` is `null` until `origin` names a domain
  again. The app's host never opens them, since another organization's link, or one in the app's scope, may have the
  same code. New links go in the app's scope meanwhile.
- A hostname that passes to another organization, such as a released subdomain someone else takes, opens the new
  holder's codes from then on. A short URL the old holder shared there opens the new holder's link with that code, if it
  has one, and nothing otherwise.

### Which host opens which links

`resolve({ hostname, request })` runs for each link opened. `hostname` is the request URL's, lowercase and without its
port or a trailing dot, so `Links.Acme.com.:443` is `links.acme.com`. Headers such as `X-Forwarded-Host` play no part.
It returns:

- `"app"`: the app's own host, which opens the links in the app's scope.
- `{ orgId }`: a domain the organization verified, which opens the links in that organization's scope. For a code its
  scope doesn't have, it also opens the organization's own link with that code in the app's scope, such as one made
  before the domain was ready, with a second read only on that miss. Members' links and other organizations' never open
  there.
- `null`: any other host, such as a domain that's pending or failed, or one the app has never heard of. It opens none,
  and the link isn't read.

Opening a link is one read of its code in the host's scope, and on a domain a second only when the first misses. A code
the host doesn't open answers as a missing link does, through `notFound`, which isn't told why. So `links.acme.com`
never opens Globex's links and gives nothing away about which codes Globex has.

An app without organizations, such as one whose workspace has its own domains, can return `"app"` for its workspace's
ready domains, so they open every link. `domainHosts` does.

### Where links open

Links open at the same `path` on every host: `links.acme.com/s/abc123`, not `links.acme.com/abc123`. A route at the root
would match every one-segment path the framework passes to `app.handler`, on the app's own host too, while a literal
`path` segment keeps links apart from the app's pages. On Workers with the `*/*` route, and with a framework catch-all
route at `path`, every host already reaches the link route.

### Short URLs

`origin({ orgId })` gives the origin of an organization's ready domain, such as `https://links.acme.com`, or `null` for
none. It decides which links go in the organization's scope: `create` asks `resolve` about its host, once per
organization in a call, and makes the link in the organization's scope only when `resolve` gives the organization that
host. Otherwise, such as for an origin on one of the app's hosts, the link goes in the app's scope. Links made outside
any organization ask with `orgId` `null`, for a host `resolve` calls `"app"`, or `null` for `baseUrl`. It runs once per
organization in a call, so `list` asks once for a page of one organization's links.

- A link in an organization's scope is shared on the domain `origin` gives, such as the organization's primary one.
  While `origin` returns `null`, its `shortUrl` is `null`. So is that of such a link that grants access while the cookie
  wouldn't reach its record from that domain, such as after `origin` moves from a subdomain under `cookie.domain` to one
  of the organization's own domains. No other host would grant the access.
- A link made outside any organization is shared on `origin({ orgId: null })` when it returns a host, and on `baseUrl`
  otherwise.
- Every other link is in the app's scope and shared on `baseUrl`.

An app's share dialog, and anything else that shows `shortUrl`, then shows the organization's domain for links made
since it was ready, and the app's host for links made before.

### Links that grant access

The grant cookie is set on the host that opens the link, and browsers only send it to that host, or to every host under
`cookie.domain`. On a host outside `cookie.domain`, such as an organization's own domain, it's set for that host alone,
since browsers drop a cookie for a domain that doesn't cover the host setting it.

- A subdomain such as `acme.yourapp.com`, with records on `app.yourapp.com`, works with
  `cookie: { domain: "yourapp.com" }`: the link is made in the organization's scope, shared on the subdomain, and grants
  access on the app's host.
- A domain of the organization's own, such as `links.acme.com`, can't share a cookie with `app.yourapp.com`. A link that
  grants access to a record there is made in the app's scope and shared on the app's host.
- A record the domain serves itself is reached from the domain, so such links are made in the organization's scope and
  shared there. That's a record whose `url` returns a path the app serves on every host, or an absolute URL on the
  domain, such as a white-label app's `https://billing.acme.com/invoices/1` with `origin` returning
  `https://billing.acme.com`.
- A record that neither the organization's domain nor `baseUrl` reaches can't have a link that grants access: `create`
  refuses it with `INVALID_INPUT`.

A link opened on a host whose cookie wouldn't reach the record sends the visitor on to the same link where it does,
without the cookie or a click. That host sets the cookie and counts the click. It's never the one the link was opened
on, so a link sends a visitor on once at most.

- A link in the app's scope goes to `baseUrl` when the cookie reaches the record from there, and to the record's host
  otherwise. The record's host opens the link when `resolve` calls it the app's, or when it's a domain of the
  organization that owns the link.
- A link in an organization's scope goes to the domain `origin` gives when the cookie reaches the record from there,
  such as from one of its own domains to its subdomain. Otherwise it opens where it is, and its cookie doesn't reach the
  record.

Writing the short URL of a link that grants access asks the record's `url`, to see which host reaches it. It's asked
once per record in a call, so `list` asks once per record on the page, however many of its links there are.

## Core support

Short links use two pieces of core `better-apps`:

- [Public routes](../../../core/better-apps/README.md#routes) serve `GET {path}/:code`. The route reads the link with
  the `db`, sees the host in its `url`, records the click with its `waitUntil`, and writes the open's events with its
  `emit`. `createBetterApps` refuses a `path` where links could be mistaken for action URLs, such as one directly under
  `basePath`.
- [Access grants](../../../core/better-apps/README.md#access-grants) let a link's cookie widen read checks that pass the
  request. Without a request, grants play no part, so writes and checks for other people never count them.
