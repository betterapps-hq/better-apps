# Better Apps example

Better Invoices, a small invoicing app built with [TanStack Start](https://tanstack.com/start) that runs
[Better Apps](../../packages/core/better-apps/README.md) features on SQLite locally or PostgreSQL on [Azure](azure.md)
or [AWS](aws.md), wired with [`@better-apps/tanstack-start`](../../packages/integrations/tanstack-start/README.md).
People sign in with [Better Auth](https://www.better-auth.com), and
[`@better-apps/identity-better-auth`](../../packages/adapters/identity-better-auth/README.md) tells features who they
are. People belong to organizations, each with its own invoices. Teammates approve invoices before they're sent, discuss
them in formatted comments, mention each other, react to comments, share invoices through short links and attach files
to invoices and comments.

## Who’s viewing an invoice

Team members see **Also viewing** in the invoice summary when another teammate opens it. A person with several tabs
appears once. A shared link gives no access to that list. The
[Collaboration](../../packages/features/collaboration/README.md) room carries only presence. Invoice amounts, approvals
and payments still go through the app’s actions.

AWS and Azure start the room server alongside the app. Locally, the viewer list is optional. To enable it, start the
[room server](../../servers/collaboration/README.md) with `COLLAB_ORIGIN` set to the app’s exact origin. Give both
processes the same `COLLAB_SECRET` and set `COLLAB_URL` for the invoice app if the room server runs somewhere other than
`http://127.0.0.1:8091`. Restart both processes after changing the secret.

## Run locally

Build the packages it uses once, then start it.

```sh
pnpm exec vp run --filter "@better-apps/better-invoices^..." build
pnpm --filter @better-apps/better-invoices dev
```

Then open <https://better-invoices.localhost>. `build` and `preview` run the production build at
<https://better-invoices-preview.localhost>. See [demo addresses](../../docs/demo-addresses.md) for the first start and
for worktrees.

## What's in it

- **Organizations** come from Better Auth's organization plugin, set up in `src/auth.server.ts`. Everything in the app
  belongs to one: invoices with their comments, files, approvals and links, and notes and domains. The server checks the
  organization that someone has open for every read and change (`src/invoices.server.ts` and the rules in
  `src/features.ts`), so nobody reaches another organization's records, even one they're also in, until they switch to
  it. A link to an invoice is the only way in from outside, and it shows no more than it shares. The menu at the top of
  the sidebar switches between someone's organizations and makes new ones. Both load the page again, so nothing of the
  last organization stays in the browser, and another open tab does the same when someone comes back to it. Whoever
  makes an organization owns it, and its list of invoices starts empty. Nothing in the app creates invoices, so the list
  says so and leads to a sample organization. Someone who isn't in an organization gets `/organizations/new`, where they
  make one. The UI is in `src/organization-menu.tsx` and `src/new-organization-form.tsx`.
- **Roles** come from membership, as `owner`, `accountant` or `member` (`src/roles.ts`). An owner approves large
  invoices, deletes anyone's comments, reactions and files, manages the domains and every link, and can withdraw any
  request for approval. An accountant checks invoices. Someone can have a different role in each organization. The app
  has no way to invite people or change their roles.
- **Invoices** are the app's own tables, `invoice` and `invoice_line` in `src/db/schema.ts`. The list has a tab for open
  invoices and one for paid ones. Open invoices come in groups: what's waiting for you, what's overdue, what's sent, and
  drafts, each with its total. Paid ones come by month. Beside them is what customers owe in each currency, and how much
  of it is overdue. People can search numbers, customers and emails, and sort each group by date, amount or customer.
  The tab, the search and the order are kept in the URL. The list is in `src/invoice-list.tsx`. An invoice's own page
  shows it as the customer gets it: who it bills, its dates, line items, tax and totals. Beside it are the amount, the
  button for what's next and the invoice's files. On a phone the amount comes first, and the button stays at the bottom
  of the screen. The timeline runs below. People in its organization can mark an approved draft as sent, record a
  payment, or move an invoice back, through the server functions in `src/invoices.functions.ts`. Each organization
  numbers its own, and its name and address are at the top of them. On its first start the app adds 15 sample invoices
  for Better Apps Studio and 4 for Hopper Bookkeeping, from `src/db/seed.ts`, dated around that day.
- **The timeline** shows everything that happened to an invoice in order: when it was created, sent and paid, each
  request for approval and its answers, and the comments in between. What's still to come ends it, such as who approves
  it next or when payment is due. `src/activity.functions.ts` puts it together from the app's own `invoice_event` table
  and the invoice's approval requests, and the page adds the comments. `setInvoiceStatus` saves each event together with
  the change it's about. Anyone with a link who isn't in the organization only sees when the invoice was sent and paid,
  without names. The UI is in `src/invoice-timeline.tsx`.
- **Approvals** from [`@better-apps/approval-workflows`](../../packages/features/approval-workflows/README.md) decide
  when a draft can be sent. Anyone in the organization can ask for approval. An accountant checks the invoice, then an
  owner approves it too when it's for 1,000.00 or more in its currency. Nobody is asked about their own request, so in
  the sample studio one from Grace, the only accountant, goes straight to Ada, the owner, and one from Ada only goes to
  Grace. Without an accountant to check it, an owner approves an invoice for any amount. An owner with nobody else to
  ask, such as in a new organization, approves their own with one button. That's a step of its own with `selfApproval`,
  so the request and the answer are both on record. Once someone else can approve, the next request goes to them.
  Whoever is asked can approve it, reject it, or ask for changes, which sends it back to whoever asked. Approving takes
  one click. Rejecting it and asking for changes need a reason, which is posted as that person's comment for the team
  only, so people can reply to it. The app posts it when it hears the answer's `response.recorded` event, so the answer
  counts even if the comment fails, and a failed one is tried again. The comment's id comes from the answer's, so an
  event that arrives twice still posts one comment (`src/approval-reason.server.ts`). While it waits on someone else,
  whoever asked can withdraw the request, and so can an owner. The flow in `src/features.ts` asks for roles, and
  `src/invoice-approval.server.ts` says which steps a request needs. It reads the amount from the invoice and the people
  from the organization, so nothing a browser sends can get around them. `setInvoiceStatus` calls `requireApproval`
  before a draft leaves drafts, so the server refuses an unapproved one whatever the page shows. Nothing in the app
  edits an invoice, so an approval has no `version` and still counts when a sent invoice goes back to drafts. On a
  draft, the page says whose turn it is and holds the buttons for whoever's reading. When the invoice was rejected or
  needs changes, the reason is quoted there too, and choosing the quote jumps to the comment on the timeline, where
  people can reply. The timeline ends with who's still to approve it, from a preview made as whoever asked, since that
  decides who approves it (`src/approvals.functions.ts`). The list says how each draft's approval stands, and the
  sidebar counts what's waiting for you. The UI is in `src/invoice-approval.tsx`.
- **Comments** from [`@better-apps/comments`](../../packages/features/comments/README.md) attach to invoices and show on
  the timeline, each thread where it started. People write them in a [Tiptap](https://tiptap.dev) editor with bold,
  italic, strikethrough, links, lists, quotes and emoji. Each is saved with its plain text and with the editor's JSON as
  its `body`, which `src/rich-text-schema.ts` checks on the server and `src/comment-body.tsx` shows. Before posting,
  people choose who can read a thread: everyone who can see the invoice, or the team only. A team thread has the `team`
  visibility, says "Team only", and never shows to someone with a link. The reasons people give in approvals are team
  threads too. Threads can be replied to, resolved and reopened, and their authors can edit and delete their own
  comments. Someone outside the organization can comment when their link was shared for it. Without an account they can
  give a name, and a badge beside it says they're a guest. They read others' comments without the formatting. The page
  asks `viewer` what whoever's reading can do, and `mine` which comments are theirs. The UI is in
  `src/invoice-comments.tsx`; the hooks and the store come from `@better-apps/comments/react`.
- **Mentions** use `useSuggestMentions`. Typing `@` in any comment box suggests people in the organization, and picking
  one puts them in the comment by id, so it always shows their current name. The comment's text has a token for each,
  which is how [`@better-apps/mentions`](../../packages/features/mentions/README.md) knows them. Guests get no
  suggestions. The editor is `src/comment-editor.tsx`.
- **Reactions** from [`@better-apps/reactions`](../../packages/features/reactions/README.md) attach to comments. Each
  person reacts once (`maxPerUser: 1` in `src/features.ts`), with one of four emoji. After that, the button to add one
  is gone until they take theirs back. Hovering or focusing a reaction shows who reacted with it. An owner can remove a
  comment's reactions, all of them or one emoji's, from the comment's menu. The UI is in `src/comment-reactions.tsx`; a
  thread's comments load their reactions in one call.
- **Short links** from [`@better-apps/short-links`](../../packages/features/short-links/README.md) share invoices. The
  invoice's **Share** button opens a dialog that creates a link at `/s/{code}` and lists the ones you made to the
  invoice, or everyone's for an owner, with how often each was opened. Two switches say whether anyone with the link can
  view the invoice, and whether they can also comment. With both off, the link gives no access itself: it leads to the
  invoice, which only opens for the organization's own people. The dialog stores the second as the link's `metadata`,
  `{ canComment }`, which comments' `canCommentWhenShared` reads in `src/features.ts`. Each link can be copied, turned
  off and on, or deleted. Under them, the last 30 days show on which domain the links were opened, from which country
  and referring site, and whether they gave access, through `clicksBy`. Countries come from Cloudflare, so they show as
  unknown on your machine. Links are shared on the organization's primary domain once it's ready, such as
  `acme.better-invoices.localhost/s/{code}`, or else on its first ready domain, and on `btap.app` while none is ready.
  On your machine `btap.app` opens at `btap.app.better-invoices.localhost`, which is what **Copy** copies. A ready
  domain opens its own organization's links and no other's, and any other host, such as a pending domain, opens none.
  Invoices open on the app's own address, where people are signed in. A link that gives access sets a cookie for
  `better-invoices.localhost` and every name under it, so the invoice gets it whichever address the link is on. At plain
  `localhost`, a cookie from `btap.app` couldn't reach the app, so links open on the app's own address. Short links
  never import domains: `src/features.ts` gives short links `hosts` from domains' `domainHosts`, and
  `src/better-apps.server.ts` connects them once the app exists. Browsers can't reach a custom domain such as
  `go.acme.com` on your machine, so it opens at `go.acme.com.better-invoices.localhost`, where its links are shared too.
  Invoices are for their organization, so the invoice page checks `app.subjects.canView(actor, ref, { request })`, which
  a link allows too. Someone who only has the link, signed in or not, also reads the invoice's comments, with their
  reactions and files. They see no approvals, files panel or team threads, and can't share or change the invoice.
  Someone signed out who opens a link for the organization gets the sign-in page, which says who can open the invoice.
  The dialog is `src/invoice-share.tsx`, its activity `src/link-activity.tsx`, the links are set up in
  `src/features.ts`, and `src/routes/s/$.ts` serves them.
- **Files** from [`@better-apps/attachments`](../../packages/features/attachments/README.md) go on invoices and on
  comments. The invoice page has a Files panel: add files with the button or by dropping them on the panel, watch each
  upload's progress, try a failed one again, open or download a file, move it up or down, and delete it. Whoever added a
  file can delete it, and so can an owner. Comment boxes have a paperclip: files upload while the comment is written and
  attach once it's posted. Files picked while a comment posts wait for the next one. Uploads go through
  [`@better-apps/uploadcn`](../../packages/integrations/uploadcn/README.md), with UploadCN's `Upload` primitives styled
  with the generated components, `useAttachmentsUploader` in the panel and `useDraftUploader` in comment boxes. Images
  show a thumbnail. Uploads, failures, moves and deletions are announced in polite live regions, with files picked
  together said in one message, and a failure also shows beside its upload. The Files panel is for the organization. The
  UI is in `src/invoice-files.tsx`. The bytes go in a folder through the storage adapter in
  `src/folder-storage.server.ts`, where a Worker would use
  [`@better-apps/storage-r2`](../../packages/adapters/storage-r2/README.md). On start, the server sweeps away uploads
  that never finished and drafts that were never posted.
- **Notes**, at `/notes`, is a tiny feature in `src/features.ts`, with a list for each organization. Its loader calls a
  server function that calls `api.notes.list()` as the request's user, and the form posts to `/api/apps/notes` from the
  browser.
- **Domains** from [`@better-apps/domains`](../../packages/features/domains/README.md), at `/settings/domains`, give an
  organization a subdomain of `better-invoices.localhost` and domains it owns. Everyone in it sees them, and only an
  owner can change them. Custom domains run on `localHostnames()`, a provider kept in memory with its own DNS, so the
  example never calls Cloudflare. Pending domains show the records to add, with copy buttons, and when they're checked
  next. The app plays the customer, in `src/event-handlers.ts`: it adds a new domain's records to the local DNS, so the
  next check proves the organization owns the domain and the one after finds it ready. The provider and its DNS forget
  everything when the server restarts, so the server puts the domains' records back on start, and the next check
  registers them again. The UI is in `src/domain-settings.tsx`, on `useDomains` from `@better-apps/domains/react`.
- **Webhooks** from [`@better-apps/webhooks`](../../packages/features/webhooks/README.md), at `/settings/webhooks`, tell
  an organization's own systems what happens to its invoices. Its owner adds an address, picks the events and gets a
  secret to check requests with. Instead of an address it can be a queue of theirs at Azure, through
  [`@better-apps/queue-azure`](../../packages/adapters/queue-azure/README.md), at Cloudflare, through
  [`@better-apps/queue-cloudflare`](../../packages/adapters/queue-cloudflare/README.md), or
  [at Amazon](#offer-queues-at-amazon). A webhook's page has what was sent, about which invoice, and what came back,
  sends a test, sends something again, pauses the webhook and creates a new secret. The list and the page say how many
  events wait or failed. When nothing arrives, the page says so, and why when a queue's service no longer lets the app
  in. `src/app-events.ts` has the app's own events, such as `invoice.paid`, and `src/invoices.functions.ts` saves each
  with the change it's about. `src/webhook-events.ts` says which events can be picked. The UI is in
  `src/webhook-settings.tsx`, `src/webhook-form.tsx`, `src/queue-fields.tsx` and `src/webhook-details.tsx`, on
  `useWebhookDestinations` and `useWebhookDestination` from `@better-apps/webhooks/react`.
  [Try a webhook](#try-a-webhook) has a receiver for your own machine.
- **Payments from Stripe** come in the other way, on the same settings page. An owner connects their own Stripe account,
  and a payment that has an invoice's number in its metadata marks that invoice as paid. The source is in
  `src/features.ts`, and `src/stripe-payments.server.ts` compares the amount and says what's wrong, such as "INV-1013 is
  still a draft." The owner reads that on the connection's page, and tries it again there. The UI is in
  `src/webhook-connections.tsx` and `src/webhook-connection.tsx`, on `useWebhookConnections`, `useWebhookConnection` and
  `useReceivedEvents`. [Try a payment](#try-a-payment) has one without Stripe.
- Node has no cron trigger, so `src/event-delivery.server.ts` calls `app.deliverEvents()` every minute, which runs
  domains' scheduled checks and tries webhooks again that didn't arrive.
- Pages render on the server with their comments and approvals. Loaders call server functions in
  `src/comments.functions.ts` and `src/approvals.functions.ts`, which load a store through the bound `client()` and
  return its snapshot, and the router in `src/router.tsx` carries the stores to the browser, so the first paint has the
  threads and approvals and the browser doesn't fetch them again.
- `src/better-apps.server.ts` creates the app and its Start bindings. `src/routes/api/apps/$.ts` serves the actions.
- **Sign-in** is Better Auth's email and password sign-in, in `src/auth.server.ts`, served at `/api/auth`. Without a
  session, every page but a shared invoice leads to `/sign-in`, which has the screen to itself and brings people back to
  where they were going. Each page's loader sends them there, with `src/sign-in-redirect.ts`. On its first start the app
  signs up three demo people, Ada, Grace and Alan, with the password `better-apps-example`, and the sign-in page has a
  button for each. In Better Apps Studio, Ada is the owner, Grace the accountant and Alan a member. Grace also owns
  Hopper Bookkeeping, so signing in as Grace shows what switching does (`src/db/seed-organizations.ts`). Everyone starts
  in the first organization they joined. On the first start the app also writes a few conversations on the studio's
  invoices as the demo people, with mentions and reactions, from `src/db/seed-comments.server.ts`. It also has Alan ask
  for approval of two drafts, from `src/db/seed-approvals.server.ts`: one waits on Ada, and Grace asked for changes to
  the other in a comment for the team. Signing in or out reloads the page, so nothing loaded for one person stays in the
  browser. When that happens in another tab, comments notice on their next read and empty themselves, and
  `src/router.tsx` then empties the approvals and loads the rest of the page again.
- `src/start.ts` only lets same-origin requests call server functions.

## Try a webhook

Press **Add webhook** at `/settings/webhooks` as Ada, enter `http://localhost:4100`, and copy the secret. Then start the
receiver with it, in `demos/better-invoices`:

```sh
node receiver.ts whsec_…
```

Press **Send test** on the webhook's page, or mark an invoice as paid. The receiver prints each event once it has
checked who it's from. Stop it to see what happens when a system is down. The app only sends to `http` and to your own
machine while its own address ends in `localhost`.

## Offer queues at Amazon

The page offers queues at Amazon through [`@better-apps/queue-aws`](../../packages/adapters/queue-aws/README.md) once
the app has an AWS account of its own. Set these before `pnpm dev`:

- **`AWS_ACCOUNT_ID`** has the account's 12 digits. Without it there are only Azure and Cloudflare to choose.
- **`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`** are a key of that account that can use other accounts' roles.
  `AWS_SESSION_TOKEN` goes with one that ends by itself.
- **`AWS_ROLE_TEMPLATE_URL`** is where a copy of the package's `role-template.json` is in S3. Without it, the page has
  the steps to make the role by hand.

[Setting it up](../../packages/adapters/queue-aws/README.md#setting-it-up) has how to get each.

## Try a payment

Press **Connect Stripe** at `/settings/webhooks` as Ada, make up a secret that starts with `whsec_`, and save it. Then
send a payment with the page's address and that secret, in `demos/better-invoices`:

```sh
node pay.ts <address> whsec_… INV-1009 770.15
```

INV-1009 is paid now, and the connection's page says so. Try another amount to see a payment that isn't recorded, or
another secret to see one that's refused.

## Interface

The UI is stock shadcn on Base UI in the Nova style. On install,
[`@buildkitgg/shadcn-sync`](https://www.npmjs.com/package/@buildkitgg/shadcn-sync) builds the components into
`@buildkitgg/shadcn`, a package inside the app's `node_modules`, from the snapshot in `shadcn-registry.json`. Commit
that file when it changes, so every install builds the same components. Each component brings its own styles.
`src/styles.css` imports the shadcn theme tokens and a reset for the app's own pages, lays those pages out with the
tokens, and adds colors for invoice and approval statuses, mentions, reactions and places to drop files.

- `src/app-shell.tsx` is the frame. People in an organization get the shadcn sidebar with the organization menu, a
  header with the way back to the list, and the account menu with the appearance and sign-out. Everyone else gets a
  header with a button to sign in or out.
- `src/ui.ts` creates the light and dark theme with
  [`@buildkitgg/shadcn-theme`](https://www.npmjs.com/package/@buildkitgg/shadcn-theme), saved in the browser and applied
  before the first paint by a script in the page's head, the confirmations and the question that a rejection asks with
  [`@buildkitgg/shadcn-modals-manager`](https://www.npmjs.com/package/@buildkitgg/shadcn-modals-manager), and the alerts
  that stay until dismissed with
  [`@buildkitgg/shadcn-alerts-manager`](https://www.npmjs.com/package/@buildkitgg/shadcn-alerts-manager). Short
  confirmations, such as a resolved thread, use shadcn's toasts.
- Forms, such as signing in, adding a note or a domain, and giving a reason, are
  [TanStack Form](https://tanstack.com/form) with the fields from
  [`@buildkitgg/shadcn-tanstack-form`](https://www.npmjs.com/package/@buildkitgg/shadcn-tanstack-form). They check what
  someone filled in when it's sent, and go to the first field that needs fixing. `src/submit-button.tsx` sends each one
  once. The comment box and the files have forms of their own.
- Icons are [Lucide](https://lucide.dev), which the components use too.

## Local database

The app stores its data in `.data/example.db`, which it creates on start. Set `DATABASE_FILE` to use another file, or
`:memory:` for a database that lasts until the server stops. Delete the file to start over, which also brings back the
sample conversations and approvals. Files' bytes go in `.data/files`, or the folder `FILES_FOLDER` names; delete it
along with the database.

The local build only runs at an address under `localhost`, since its secrets and the demo people's password are in this
repository. `BETTER_AUTH_URL` is that address, and a built app needs it set.

Tables come from migrations in `drizzle/`, which the app applies on start with Drizzle's migrator. The migrations cover
the app's tables, Better Auth's in `src/db/auth-schema.ts`, and the features' tables, which `better-apps generate`
writes to `src/db/better-apps-schema.ts`. After adding a feature or changing a table, run:

```sh
pnpm --filter @better-apps/better-invoices db:generate
```

It regenerates the features' schema from `better-apps.config.ts`, then writes a new migration with `drizzle-kit`. Commit
both.

## Tests

`pnpm --filter @better-apps/better-invoices test` runs the tests. CI runs `test:coverage`, which also fails when they
cover less than 90% of the app's lines, statements, functions or branches.

They run the app itself, in memory. [`test/workspace.ts`](test/workspace.ts) starts its server on a SQLite database made
with its migrations, with the sample data in it and Ada, Grace and Alan signed in through Better Auth. Every test gets
all of that back as the first start left it, at noon on November 6, 2026.

- `.page.test.tsx` opens whole pages with [`openPage`](test/page.tsx) and clicks through them as Ada, Grace, Alan or
  someone with a link. [`test/organizations.ts`](test/organizations.ts) adds people and organizations.
  [`test/network.ts`](test/network.ts) can lose a page's requests, or hold them back.
- Every other `.test.ts` calls the features' actions and the app's server functions as one of those people, or checks a
  single function.

## Stories

`pnpm --filter @better-apps/better-invoices stories` opens [Storybook](https://storybook.js.org) with every page and the
parts that pages are made of. It needs no server or database: the app's own server runs in the browser too, with SQLite
and the files in memory. A page's story opens the page at its address as Ada, Grace, Alan or someone with a link. What
you do in a story lasts until you open another one.

`test:stories` opens every story in Chromium, clicks and types through the ones with a `play`, and checks each one's
accessibility once it has everything it asked for. CI does that for each pull request. To run it yourself, install the
browser once:

```sh
pnpm --filter @better-apps/better-invoices exec playwright install chromium
```

A new page or part gets its story beside it, in a `.stories.tsx` file. [`.storybook/page.tsx`](.storybook/page.tsx)
opens a page at its address, and [`.storybook/section.tsx`](.storybook/section.tsx) gives a part what it finds around it
in the app.

## Times and dates

Pages are rendered on the server and again in the browser, so dates and times use a fixed locale and time zone. Times
are shown in UTC.
