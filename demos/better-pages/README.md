# Better Pages

A space where people write pages together. You see everyone's caret, what they've selected and each word as they write
it, and you can comment on any words in a page. Whoever opens one of a space's invite links joins it, with an account or
as a guest.

It runs on [TanStack Start](https://tanstack.com/start). Use [Void](https://void.cloud) for Cloudflare Workers or
[deploy on AWS or Azure](hosted.md) with the Better Apps CLI. The editor is [TipTap](https://tiptap.dev), and
[Yjs](https://yjs.dev) merges what people write. People sign in with [Better Auth](https://www.better-auth.com), and
each space is one of its organizations. These features run together:

- [Collaboration](../../packages/features/collaboration/README.md) shares the page text, cursors and selections. A
  separate room tracks who's in the space.
- [`@better-apps/comments`](../../packages/features/comments/README.md) keeps the threads, and
  [`@better-apps/anchors`](../../packages/features/anchors/README.md) keeps each one on its words while the page
  changes.
- [`@better-apps/mentions`](../../packages/features/mentions/README.md),
  [`@better-apps/reactions`](../../packages/features/reactions/README.md) and
  [`@better-apps/attachments`](../../packages/features/attachments/README.md) add people, emojis and files to comments.
- [`@better-apps/short-links`](../../packages/features/short-links/README.md) makes the invite link, on `btap.app`.

## Run it

Build the packages it uses once, then start it:

```sh
pnpm exec vp run --filter "@better-apps/better-pages^..." build
DEPLOY_TARGET=cloudflare pnpm --filter @better-apps/better-pages dev
```

Open <https://pages.localhost> and choose one of the sample accounts on the sign-in page. The first start fills an empty
database with a sample space. See [demo addresses](../../docs/demo-addresses.md) for the first start and for worktrees.

`DEPLOY_TARGET=cloudflare` makes `void.config.ts` export and bind the rooms' two classes: one shows who's there, and one
keeps the pages' text. It also changes `void.lock.json`, so leave that file out of commits.

## What to try

1. Sign in as Ada, and as Grace in a private window. Open the same page in both, write in one, and watch the other.
2. Select some words and choose **Comment**. Mention someone with `@`, add a file, or react to a reply.
3. Choose **Invite** and copy the link. It shows as `btap.app`, and opens at `btap.app.pages.localhost` on your machine.
   Open it in another browser to watch the page being written, then join as a guest. **Can write**, **Can comment** and
   **Can view** each have a link of their own.
4. Back as Ada, change what the guest can do to **Can comment**. Their page turns read-only while they have it open.
5. Email someone a link, and read it in Void's local inbox. `dev` prints the inbox's address when it starts.
6. Type `/` on an empty line for headings, lists and other blocks.

## Start over

Stop the server, delete `demos/better-pages/.void/v3`, and start it again. That folder has the database, the pages' text
and the files.

## Tests

`pnpm --filter @better-apps/better-pages test` applies every migration to your local database, then runs the tests.

They run on the app's own features, rules, rooms and schema, with what Cloudflare gives a Worker kept in memory:
[`test/workers`](test/workers) has the database, the files, the WebSockets and the Durable Objects. In
[`test/openDay.ts`](test/openDay.ts) there's a space with people in every role, who came in through the app's own
sign-up and invite links.

- `.page.test.tsx` opens whole pages in that space with [`openPage`](test/page.tsx), and clicks and types in them as one
  of those people. [`openElsewhere`](test/elsewhere.ts) has someone else write in the same page at the same time.
- The other tests call the server functions and the smaller parts directly.

`test:coverage` also measures how much of the app they run, and fails under 90% of its statements, branches, functions
or lines. That counts every file in `src`, so a page without tests counts too. CI runs it.

## Stories

`pnpm --filter @better-apps/better-pages stories` opens [Storybook](https://storybook.js.org) with every page and the
parts that pages are made of. Collaboration stories use sample documents, readers, selections and connection states. The
preview opens no room WebSocket. Run the [writing tests](src/page/writing.page.test.tsx) for reconnects and the
[home page tests](src/home/home.page.test.tsx) for updates from a second writer. Other features still use the demo's
in-memory test site. Each story starts with fresh data.

`test:stories` opens every story in Chromium, checks its accessibility, and clicks and types through the ones with a
`play`. CI does that for each pull request. To run it yourself, install the browser once:

```sh
pnpm --filter @better-apps/better-pages exec playwright install chromium
```

A new page or part gets its story beside it, in a `.stories.tsx` file. [`.storybook/page.tsx`](.storybook/page.tsx)
opens a page at its address, and [`.storybook/section.tsx`](.storybook/section.tsx) gives a part what it finds around it
in the app.

## How it works

**Each page** uses one Collaboration WebSocket for edits, names, typing, mouse positions, carets and selections. The app
admits each tab with a single-use ticket. Visitors watching an invite link stay invisible and read-only. Guests who join
the space participate according to their role. When access changes, the room asks tabs to rejoin.

The editor works on a Yjs document bound to the room. Each end of a selection identifies a position relative to the
surrounding text. The receiving browser draws the selection on its own lines, even at a different screen width. While
edits are pending, the previous position moves with the words. After confirmation the tab sends its latest selection.
Fast mouse motion glides between nearby samples. New gestures appear immediately.

**Saved** means the room has confirmed the edit. The tab combines unsent editor updates while waiting for a receipt. It
retries the same submitted change after a disconnect and keeps sending pending edits after in-app navigation. Pending
edits live in memory. Keep the tab open until it says **Saved**. A brief reconnect keeps the last visible positions.
After two seconds the page warns the writer.

[Try two devices](hosted.md#test-cursors-on-two-devices) on Cloudflare, AWS or Azure.

Whoever changes a page also has the server read its title and words from the room and save them in the database, where
lists and search find them.

**The space** has a presence room too. It knows which page each person has open and where they write, which is how Home
shows a page as it's being written. When someone changes what the lists show, a number in that room goes up, and
everyone else reads the lists again.

**The invite links**, one for each role, are how people come in, so they're also how someone could come back. Taking
someone out resets all of them, and letting someone do less resets the ones that give more. **Reset link** does it for
one. The new link keeps the old one's settings, and stays off if that one was off. Whoever looked at a page with an old
link loses it. Only people who write and have an account see everyone's email address, which the invite shows.

## The look

The components are [shadcn](https://ui.shadcn.com), installed by
[`@buildkitgg/shadcn-sync`](https://www.npmjs.com/package/@buildkitgg/shadcn-sync) when packages are, and never edited
here. `src/styles/theme.css` gives them the app's colors and type, light and dark. The page, everyone's carets and the
comments on its words are the app's own.

The forms for signing in, joining and starting a space use [TanStack Form](https://tanstack.com/form) with
[`@buildkitgg/shadcn-tanstack-form`](https://www.npmjs.com/package/@buildkitgg/shadcn-tanstack-form), which shows what's
wrong under each field and goes to the first one that needs a change. `src/session/EntryForm.tsx` is what they share.

## What's in it

- `src/server` sets up the features and sign-in.
- `src/roomRules.ts` says what presence sends. In a page's room, mouse cursors go off above 25 connections, and typing
  above 50.
- `src/text` binds the editor document, prepares the sample pages and extracts text for search.
- `src/editor` has the editor, its menus and toolbars, and where things are on the page.
- `src/people` draws everyone else: faces, carets, selections and mouse cursors.
- `src/comments` has the threads and marks their words in the page.
- `src/page` puts these together into a page, and `src/home` shows the space.
- `src/invite` and `src/join` have the two ends of an invite link.
- `src/demo` has the sample space and its accounts.
- `src/worker.ts` is the Worker entry that exports the rooms' classes.
