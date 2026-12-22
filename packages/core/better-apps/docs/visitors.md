# Visitors and shared access

How someone without an account can use a record: open a design from a link, comment on it, or approve it. Better Apps
says who's visiting and what was shared with them. The app decides what that lets them do.

**Status (2026-12-22):** the first of its [three parts](#building-it) is built: core and the identity adapters. The rest
is a proposal: links can't hold data or name a person yet, and guests can't comment. It changes core `better-apps`,
[`@better-apps/short-links`](../../../features/short-links/docs/spec.md) and
[`@better-apps/comments`](../../../features/comments/README.md), and it's what approvals would build on for people
outside the app.

## In one example

A design tool where a link can let people comment, and a named client can approve:

```ts
const app = createBetterApps({
  database,
  identity,
  subjects: {
    design: {
      canView: ({ actor, subjectId }) => designs.isMember(actor, subjectId),
      getOrgId: ({ subjectId }) => designs.orgOf(subjectId)
    }
  },
  features: [
    comments({
      subjects: {
        design: {
          canComment: ({ actor, subjectId }) => designs.isMember(actor, subjectId),
          // Asked about people a link let in. `metadata` is what this app stored on the link.
          canCommentWhenShared: ({ share }) => share.metadata?.canComment === true
        }
      }
    }),
    shortLinks({
      baseUrl: "https://app.example",
      subjects: {
        design: {
          url: ({ subjectId }) => `/designs/${subjectId}`,
          // Who can share a design. Without it, nobody can make a link that lets people in.
          canShare: ({ actor, subjectId }) => designs.isMember(actor, subjectId),
          // Lets browsers set `canComment`. Without a schema, only server code writes metadata.
          metadata: z.object({ canComment: z.boolean() })
        }
      }
    })
  ]
})
```

```ts
const target = { subjectType: "design", subjectId: "des_123" }

// In the browser: anyone with the link can see the design and comment, without signing in.
await client.shortLinks.create({ target, grantsView: true, metadata: { canComment: true } })

// On the server, for the member who shared it: only Sam, who needs no account. The app emails Sam the link.
const { shortUrl } = await app.api.shortLinks.create(
  {
    target,
    grantsView: true,
    for: { email: "sam@client.example", name: "Sam Reyes" },
    metadata: { canApprove: true }
  },
  { actor }
)
```

## Facts and rules

If two apps could reasonably want different answers, the app decides.

| Better Apps says                                      | The app decides                                    |
| ----------------------------------------------------- | -------------------------------------------------- |
| Who's visiting: a user, a named person or a guest     | What each of them may do                           |
| Which links they opened, and whether those still work | Whether something needs sign-in, and where that is |
| What the app stored on those links                    | What it means                                      |

So a link has no list of roles or permissions to choose from. It has `metadata`: the app's own data, which Better Apps
stores and hands back but never acts on. Comment threads already have the same field.

For example, anyone with the link can see a list of saved videos, but has to sign in before adding one. That rule
belongs to the app, in the code that adds a video:

```ts
if (!actor) throw redirect({ to: "/sign-in" })
const { shares } = await app.subjects.getVisitor(list, { actor, request })
const mayEdit = (await lists.isOwner(actor, list)) || shares.some((share) => share.metadata?.canEdit === true)
if (!mayEdit) throw new Response("You can't edit this list.", { status: 403 })
```

## Who's visiting

| Visitor             | How they got in             | What features know                                         |
| ------------------- | --------------------------- | ---------------------------------------------------------- |
| **A user**          | They signed in              | Their user id, as today                                    |
| **A named person**  | A link made for them        | The name and email address it was made for, on that record |
| **A guest**         | A link for anyone           | A random id, on that record, and a name if they type one   |
| **Someone unknown** | A public page, with no link | Nothing                                                    |

- **A guest needs no name or email.** Someone who opens a design shared with anyone gives neither. Their id tells them
  apart from the next guest, so they can edit their own comment and nobody else's.
- **It works the same with any sign-in provider:** Better Auth, WorkOS, Clerk or an app's own. Named people and guests
  come from Better Apps, not the provider. `localIdentity` signs every request in as its one local user, so an app on it
  has neither.
- **A typed name proves nothing**, and features never ask a guest for an email address. Only a link made for someone, or
  their provider, says an address is theirs.

## Core

### `subjects.getVisitor`

One call says who's visiting a record and what was shared with them:

```ts
const visitor = await subjects.getVisitor({ subjectType, subjectId }, { actor, request })
```

```ts
interface Visitor {
  /** What was shared with them on this record, the latest last. Empty when nothing was. */
  shares: readonly Share[]
  /** Who their writes belong to: a user, a named person or a guest, or `null` for someone unknown. */
  author: Author | null
}

interface Share {
  /** Whatever the app stored with it, such as a link's `metadata`. Better Apps never acts on it. */
  metadata: Readonly<Record<string, unknown>> | null
  /** The person it was made for, or `null` for anyone. */
  person: { id: string; name: string; email?: string | undefined } | null
}
```

- **A share always lets its visitor see the record**, so `subjects.canView` with a request works as it does now.
  Anything more takes a rule the app wrote.
- **Nothing opens up by accident.** An action's `actor` and `author` stay `null` for guests and named people, and a
  feature that never calls `getVisitor` treats them as signed out, as it does today.
- **`author` is the one answer to who they are**, and signing in wins. When Bob is signed in and opens a link made for
  Sam, the share lets Bob see the record, and Bob is still Bob.
- **One person at a time.** When a browser opened links made for several people on one record, such as in a shared
  inbox, `shares` keeps the ones for whoever's link was opened last. Shares for anyone always stay, and never replace a
  person.
- `getVisitors(checks)` answers many at once, for lists and live connections, as `canViewMany` does.
- To act for a visitor, server code passes features the `request`. An `author` alone makes a
  [trusted call](../README.md#trusted-calls), which skips every check.

### Authors

`Author` gains a `guest`:

```ts
type Author =
  | { type: "user"; userId: string }
  | { type: "external"; name: string; id?: string } // someone the app or a link vouches for
  | { type: "guest"; name: string; id: string } // a guest: a typed name, or "" without one
  | { type: "system"; name: string; id?: string }
```

- **A named person is `external`**, with the share's `person.id`. For a link, that's their email address in lowercase,
  so they're the same author on their phone and their laptop, and with their next link.
- **A guest has their own type**, so every reader can be shown that nobody checked the name. An empty name leaves the
  label, such as "Guest", to the interface and its language.
- `emit` takes an `author`, so an event about a guest's comment says who wrote it: `emit(type, data, { author })`.

### The guest's id

- A cookie, `better-apps-guest`, holds a random secret. The id features see is a hash of the secret and the record, so
  showing it to other people never lets them act as that guest, and nobody can follow a guest from one record to
  another. There's no table.
- Core exports `guestCookie(request, { domain, maxAge })`, which returns the `Set-Cookie` header, keeping the secret the
  browser already has. It's HTTP-only, `Secure` over HTTPS and `SameSite=Lax`. Opening any link for anyone sets it,
  since a later comment is an action, which can't set a cookie.
- Clearing cookies, or another browser, makes a new guest. So nothing that counts people, such as a vote, can rely on a
  guest's id.

### Sharing without short links

A feature's `grants` says what's shared: `getShares(checks)` returns a list for each check, the latest last. Short links
are one source of shares. An app with its own guest system is another, through a small feature of its own:

```ts
const passes = defineFeature({
  id: "passes",
  grants: {
    getShares: async (checks) =>
      Promise.all(
        checks.map(async ({ request, subjectType, subjectId }) => {
          const pass = await readPass(request)
          return pass && subjectType === "design" && pass.designId === subjectId
            ? [{ person: { id: pass.guestId, name: pass.name }, metadata: { canComment: true } }]
            : []
        })
      )
  }
})
```

- Its guests bring their own ids and names, so comments work for them with the same `canCommentWhenShared`. An app that
  doesn't know its visitors sets `person` to `null` and sets the guest's cookie, so each still has an `author`.
- A `person.id` must differ from the id of anyone else the app names as an `external` author, such as `pass:42`, since
  features tell people apart by it.
- Each check has the `actor` it's about, so a share can depend on who's signed in. Repeated checks are asked once per
  actor, record and request.
- With several features that share, the last person comes from the feature listed last.

### What identity adds

- **`emailVerified`** on an `IdentityUser`: whether the provider has verified the address. Better Auth and WorkOS mark a
  user's address, and Clerk marks each one, of which the adapter reports the primary. The WorkOS adapter remembers a
  user for a minute, so a new answer can take that long. Without `getUsers` there's nothing to check, so `create`
  refuses a link for a person that needs sign-in.
- **`anonymous`** on an `Actor`: true for a session from Better Auth's anonymous sign-in, which has a user id but no
  person behind it. Rules can check it, and links that need sign-in don't accept it.

## Short links

### What a link holds

`create` takes three new fields beside `grantsView`, which still says whether opening the link lets people see the
record:

| Field      | Holds                                                                                        | Default |
| ---------- | -------------------------------------------------------------------------------------------- | ------- |
| `metadata` | The app's own data, up to 4 KB. Any link can have it                                         | `null`  |
| `for`      | One person, as `{ email, name }`. Without it, the link is for anyone who has it              | `null`  |
| `signIn`   | Whether the whole link waits until the visitor signs in, and for a person, with that address | `false` |

`for` and `signIn` need `grantsView`. A link without `grantsView` is never a share, so its metadata only reaches the
app's own code, such as a campaign name in an event.

| `for`    | `signIn` | Whose link it is                               | Good for                          |
| -------- | -------- | ---------------------------------------------- | --------------------------------- |
| Anyone   | `false`  | Whoever has it, as a guest                     | Sharing a design, as in Canva     |
| Anyone   | `true`   | Any signed-in user who has it                  | Sharing inside a community        |
| A person | `false`  | Whoever has it, as that person                 | A client's one-click sign-off     |
| A person | `true`   | A user whose verified address is that person's | A contract, or anything sensitive |

**`signIn` is about the whole link**, like an expiry date: until the visitor signs in, the link gives nothing, not even
a look at the record. It's here because the link is what lets people see the record, so the app's own rules can't hold
that back. When people may look first and sign in to do more, leave it out and check `actor` in the rule.

### Who can make one

**`canShare` decides.** It receives the `actor`, the record and the `link` being made: its `grantsView`, `metadata`,
`for` and `signIn`. An app where only owners can let a link edit checks `link.metadata?.canEdit` there.

- **Without `canShare`, nobody can make a link that lets people in**, or write metadata from a browser. Anyone who can
  see a record can still make a plain link to it, as now.
- It's asked again when a link's metadata changes, and when it's turned back on or given longer.
- **Browsers can't write metadata by default.** A `metadata` schema on the record type allows it, as in comments. The
  schema checks the shape, and `canShare` checks who's asking.
- **Server code can make a link for a member**, by passing their `actor` or their `request`. That asks `canShare`, and
  the link remembers who made it.
- **It can also make one for itself**, which it can't today, with a [trusted call](../README.md#trusted-calls), such as
  when an approval opens. Those links belong to the record's organization, or to the app when it has none, and keep
  working whoever leaves. An organization's managers can see them and turn them off. For the app's, only people
  `canShare` allows can.

### Links for a person without sign-in

Such a link is a key: its code is all it takes to be that person. So the code stays between the server and the person.

- **Only server code can make one**, for a member or for itself. A **Share with Sam** button calls the app's server,
  which emails Sam the link and doesn't return it to the browser.
- After that, only a trusted call can read the code. Everywhere else, `get`, `list`, `update` and events return `code`
  and `shortUrl` as `null`. The team still sees `for`, so they know Sam was invited and how often the link was opened.
- From a browser, the link can be turned off, turned back on or deleted, and nothing else.
- It's made on the app's own address, so `create` needs `baseUrl`. It opens on an organization's domain only when the
  record's own page is there, which `create` refuses today and would allow.
- The code never goes into the page's address, whatever `source` says. `link.notFound` reports only the start of a code
  long enough to let someone in, so a link that's off or mistyped doesn't give it away.
- **Clicks on it are one person's.** An app that shows those clicks should say so in its privacy notice.

### Opening one

- Opening works as it does now: it sets the links cookie, counts the click and redirects to the record. A link for
  anyone without `signIn` also sets the guest's cookie.
- **Opening never answers anything.** Mail scanners and chat previews open links too, so approving or commenting always
  takes a separate request.
- **`needsSignIn({ subjectType, subjectId })`** tells a page whether a link this browser opened is waiting for sign-in.
  If it's still `true` once they've signed in, the provider hasn't verified that the link's address is theirs.
- Metadata is never sent to visitors. The server reads it with `getVisitor` and decides what the page shows.

### Changing and ending one

- `update({ id, metadata })` replaces the app's data for everyone who has the link, such as from looking to commenting.
- **`for` and `signIn` never change**, since whoever made the link may have seen its code. A different person, or a
  different answer on sign-in, takes a new link.
- Turning a link off, removing it, letting it expire or setting `grantsView: false` counts from the next request, as
  now. So does moving the record to another organization.
- `removePerson({ id, orgId? })`, for trusted calls, removes the links made for someone, by email address, such as when
  a client leaves an organization. Leave `orgId` out to remove them everywhere.

### Stored

Four fields join the `shortLink` table, and `owner` can also be `app`:

| Field      | Type         | Holds                                                    |
| ---------- | ------------ | -------------------------------------------------------- |
| `metadata` | json, null   | The app's data                                           |
| `forEmail` | string, null | The person's address, in lowercase, or `null` for anyone |
| `forName`  | string, null | Their name, up to 100 characters                         |
| `signIn`   | boolean      | Whether the link waits for sign-in                       |

`forEmail` is indexed, for `removePerson`. `createdBy` is empty on links the server made for itself.

## Comments

### Who can comment

**`canCommentWhenShared`** says whether a share lets its visitor comment. It means what `canComment` means for a member:
starting threads, replying, resolving and reopening them, and changing their own.

- It receives the `share`, the `actor` or `null`, and the record, and nobody can by default. It's asked when
  `canComment` doesn't already allow it, once for each share, and one yes is enough.
- An app where people must sign in to comment adds `Boolean(actor) &&`. One where clients can't resolve threads refuses
  them in `hooks.before.resolveThread`, as it can for anyone.
- `canComment` still runs only for signed-in users who can see the record by the app's rules. Many of those checks never
  look at the actor, so asking them about guests would let anyone with a link comment.
- A share only ever reaches a record's default threads, never extra visibilities such as `staff`.
- Before hooks receive the visitor as the `author`, and the `request`, which they don't get today. So an app can refuse
  a guest without a name, limit how fast an address writes, or check a captcha.

### Who they comment as

`listThreads` and `getThread` return a `viewer`: the `author` their comments would have, and whether they `canComment`
and `canModerate`. Each comment says whether it's `mine`. So a page shows the right buttons without repeating the app's
rules:

```tsx
const { threads, viewer } = useThreads(design)

return viewer?.canComment ? <Composer askName={viewer.author?.type === "guest"} /> : null
```

- **Every write sends back the `author` it was shown**, with the name a guest typed. When that's no longer who the
  visitor is, the write is refused: as `UNAUTHENTICATED` when a user's session has ended, and as `CONFLICT` when it's
  now someone else. So nobody posts as a guest, or as Sam, without having seen that they would.
- The client package does this by itself. When a read shows a different person on the same record, it empties itself as
  `reset()` does today, so nothing typed by one person goes out as another's. It remembers a guest's name until the page
  reloads.
- A write that names no author works for a signed-in user, and fails as `UNAUTHENTICATED` for anyone else, as today.
- The id a browser gets for a named person is a hash, so a forwarded link doesn't show Sam's address.

### What they see

For people only a share let in, whether or not they're signed in:

- Reads, writes and live events return what someone with a link reads now: names, but no user ids, metadata or staff
  threads. Their own comments also have their `body`, so they can edit them, which means live events are built for each
  viewer.
- Mentions they type stay plain text, and `suggestMentions` refuses them, since it would list an organization's members.

### What's stored

- `authorType` can be `guest`. A thread gains `createdByType` and `resolvedByType`, so guests' ids and clients'
  addresses are never looked up as users at the sign-in provider.
- `removePerson({ id, orgId? })`, for trusted calls, erases someone who never had an account: their words, their name
  and their id, on comments already deleted too. The `id` is the share's `person.id`, which for a link is the email
  address, so an app can pass the same thing to short links and comments.

## Approvals and other features

Approvals would lean on this instead of making its own codes. The details belong in its own spec:

1. A step opens for `sam@client.example`, and approvals emits `step.opened` with the address.
2. The app's subscriber makes a link for Sam with `metadata: { canApprove: true }`, and emails it. Asking Sam again
   makes another link, and both work until they expire or are turned off.
3. Sam opens it and approves. Approvals checks that the visitor's `author` is the person with that address, and asks the
   app's rule:

   ```ts
   canApproveWhenShared: ({ share }) => share.metadata?.canApprove === true
   ```

4. It records the address and the name.

- **A teammate can't approve as Sam by accident.** Someone signed in who opens Sam's forwarded link is still themselves.
  Sam, signed in under another address, signs out first.
- **Alone**, approvals work for anyone who signs in, including an approver named by an address their provider verified.
- **With short links**, or an app's own shares, approvers need no account. A link sent only so Sam could look can't
  approve, since the app never said it could.
- **A guest can't approve**, since a share for anyone names nobody.

Reactions and attachments store a user id, so guests can't use them until they store an author. Mentions reach users
only.

## Keeping it safe

- **A link that doesn't need sign-in is as good as a key.** Whoever Sam forwards it to can sign out and act as Sam. An
  app uses `signIn: true` where that matters.
- **An organization's domain is the organization's.** It could read the codes and cookies that pass through. When a
  client's word counts against that organization, such as on a contract, use `signIn: true`.
- **Anyone can mean anyone.** A link that lets guests comment can attract spam. Turning it off stops it at once, and
  moderators can delete what was written. Limits are the app's, in a before hook.
- **Sharing only ever lets people see.** Core's rule that a grant never lets anyone change anything becomes: only a rule
  the app wrote for shares does.

## What changes for apps

- An app that shares nothing keeps its configuration, and gets no new cookie or query. Its generated schema gains the
  comments fields above.
- A feature with its own `grants` returns shares from `getShares`. Core and comments are published, so this is a
  breaking release for an app that wrote one, and for code that lists every kind of `Author`.
- Short links aren't published yet. `canShare` answers for `grantView` too, which goes, and `grantsView` stays.
- The example app's **Share** dialog offers "Anyone with the link can view" and "Anyone with the link can comment".
- Better Booking keeps its anonymous sign-in, whose guests have user ids already.

## Building it

Three PRs, in order:

1. **Core and the identity adapters** (built): `getVisitor`, guests, `getShares`, `emailVerified` and `anonymous`. Short
   links and comments move their `grants` to `getShares`, and still only let people see.
2. **Short links:** `metadata`, `for` and `signIn`, one `canShare`, links the server makes for itself, `needsSignIn` and
   `removePerson`.
3. **Comments and the example app:** `canCommentWhenShared`, `viewer` and `mine`, live events for each viewer, the
   `request` in hooks, `removePerson` and the **Share** dialog.

Tests that matter most:

- A link without the app's say-so never lets anyone comment, even when `canComment` always returns `true`.
- Two guests on one link can each edit only their own comments, and an id read from a comment can't be used as a cookie.
- A member whose session ended while typing gets `UNAUTHENTICATED`, even after opening another thread, with a link for
  anyone or for Sam in their cookie.
- Opening Ann's link and then Sam's, in two tabs, never posts one's words as the other.
- A guest who goes from one record to another keeps what the page has loaded.
- A guest can still edit their comment after its live event arrives.
- A guest who types Sam's name is a guest, and a user whose address isn't verified can't use Sam's link with `signIn`.
- A browser can't make a link that acts as Sam, change one, or read its code through any action or event.
- Without `canShare`, no browser can make a link that lets people in, or write metadata.
- Links the server made for itself work in an app without organizations.
- Turning a link off, or changing its metadata, counts for the next comment.
- `removePerson` for one organization leaves another's comments and links, and leaves no name or address in its own.

## Later

- Guests' reactions and uploads, once those features store an author.
- Letting people a link let in mention others.
- Moving a guest's comments to their account when they sign in.
- Commenting on public pages without a link.
- Forgetting the links a shared computer has opened.
- Storing only a hash of personal links' codes.
