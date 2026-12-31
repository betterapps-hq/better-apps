# Better Forms

A form builder: an organization makes a form, people answer it without an account, and the team reads the answers
together. It's a [TanStack Start](https://tanstack.com/start) app on Cloudflare Workers, built with
[Void](https://void.cloud), with [Drizzle](https://orm.drizzle.team) on D1 and
[Better Auth](https://www.better-auth.com) for accounts. It runs these features together:

- [`@better-apps/short-links`](../../packages/features/short-links/README.md) makes a form's links and counts how often
  they're opened. It also makes the private link that lets someone change their own answer.
- [`@better-apps/domains`](../../packages/features/domains/README.md) puts an organization's forms on its own domain.
- [`@better-apps/attachments`](../../packages/features/attachments/README.md) keeps the photos and documents in answers,
  the forms' cover photos and the logos.
- [`@better-apps/webhooks`](../../packages/features/webhooks/README.md) sends a copy of each answer to other apps, or to
  a queue at Cloudflare with [`@better-apps/queue-cloudflare`](../../packages/adapters/queue-cloudflare/README.md).

Forms, questions and answers are the app's own code. The [spec](docs/spec.md) describes what the app does, and
[lists what's missing](docs/spec.md#not-in-the-app).

## Run it

Build the packages it uses once, then start it:

```sh
pnpm exec vp run --filter "@better-apps/better-forms^..." build
pnpm --filter @better-apps/better-forms dev
```

Open <https://forms.localhost> and choose one of the sample accounts on the sign-in page. The first start fills an empty
database with a sample repair café, so its first page takes about a minute and a half.

Domains open below the app's address. See [demo addresses](../../docs/demo-addresses.md) for the first start and for
worktrees:

| Address                                                             | What's there                     |
| ------------------------------------------------------------------- | -------------------------------- |
| <https://forms.localhost>                                           | The app, for the team            |
| <https://forms.harbor-repair.example.com.forms.localhost>           | The sample café's forms          |
| <https://harbor-repair.btap.app.forms.localhost>                    | The same forms at its free one   |
| <https://forms.harbor-repair.example.com.forms.localhost/s/library> | The short link on a poster       |
| `https://btap.app.forms.localhost/s/{code}`                         | Links of a team without a domain |

## What to try

1. Sign in as Alex, who owns the café. Open **What's broken?**, change a question and watch the phone beside it. Then
   publish the change, or drop it.
2. Add a question, then paste a list of questions into its title. Each line becomes a question, with its kind guessed
   from its words.
3. Open the form in a private window. Answer it with a photo, close the tab halfway and open it again: what was typed is
   still there. Send it, then change the answer.
4. Back as Alex, find the answer in **Answers**, marked "Changed". Look at the charts and the table, and download the
   answers as CSV or all photos at once.
5. In **Share**, make a link for a new poster and print it. Scan the code with a phone.
6. In **Your brand**, add a logo and pick one of its colors. Every form follows.
7. In **Domains**, add a domain of your own. The app plays its DNS provider, so the records are found by themselves. One
   that starts with `soon.` stays waiting.
8. In a form's **Copies**, [send its answers to another app](#send-copies-to-another-app).
9. Sign in as Theo, a member, to see the app without what only owners and admins can do.
10. Switch to Dockside Choir from the menu at the top for a brand with another look.

## Send copies to another app

`receiver.ts` plays an app that gets copies of answers. As Alex, open **What's broken?**, then **Copies**, and press
**Add an app**. Enter `http://localhost:4100` and a name, pick **All forms** if it should get the answers to every form,
and add it. Copy the secret, and start the receiver with it in `demos/better-forms`:

```sh
node receiver.ts whsec_…
```

Press **Send a test**, or answer the form. The receiver prints each copy once it has checked who it's from. To see what
happens when an app has trouble, type `500` in the receiver and answer the form again. Type `200` to have it take copies
again.

The app only sends to `http` and to your own computer in development. Once it's built, an address has to be public.

## Start over

Stop the server, then remove the data and start again:

```sh
pnpm --filter @better-apps/better-forms exec void db reset --yes
```

After changing a feature's options or the app's own tables, run `pnpm --filter @better-apps/better-forms db:generate`
for a migration.

## Tests

`pnpm --filter @better-apps/better-forms test` applies every migration to your local database, then runs the tests.

Most tests run the whole app in one process, on a database in memory with the sample café in it. Only what TanStack
Start and Void bring has [stand-ins](test/standIns), and webhooks go to a [pretend app](test/receiver.ts) in place of
the internet. Two kinds have an ending of their own:

- `.page.test.tsx` opens whole pages with [`openPage`](test/page.tsx), and clicks and types through them.
- `.d1.test.ts` runs on a real local D1 database through Void, which is slower.

CI also measures how much of the app they run, with `test:coverage`, and fails under 90% of its statements, branches,
functions or lines. That counts every file in `src`, so a page without tests counts too.

## Stories

`pnpm --filter @better-apps/better-forms stories` opens [Storybook](https://storybook.js.org) with every page and some
of the parts that pages are made of. It needs no server: a page's story opens the page at its address, with a database
of its own in the browser. What you do in a story lasts until you open another one.

`test:stories` opens every story in Chromium, checks its accessibility, that nothing sticks out of the page and that the
console stays quiet, and clicks and types through the ones with a `play`. To run it yourself, install the browser once:

```sh
pnpm --filter @better-apps/better-forms exec playwright install chromium
```

A new page or part gets its story beside it, in a `.stories.tsx` file. [`.storybook/page.tsx`](.storybook/page.tsx)
opens a page, and [`.storybook/section.tsx`](.storybook/section.tsx) gives a part what it finds around it in the app.

## Timed jobs

The app's jobs are in [`crons`](crons):

| Job                 | How often        | What it does                                                                    |
| ------------------- | ---------------- | ------------------------------------------------------------------------------- |
| `deliver-events`    | Every minute     | Does what waits for its time, such as checking domains and sending copies again |
| `forget-networks`   | Every hour       | Forgets which networks sent answers                                             |
| `optimize-database` | Every day        | Runs `PRAGMA optimize` on D1                                                    |
| `sweep-files`       | Every 15 minutes | Removes uploads that never finished                                             |

On your machine, Void only runs a job when it's asked to. `dev` asks for `deliver-events` each minute. To run another
one, use the command that `dev` prints when it starts.

## Deploy it

`pnpm --filter @better-apps/better-forms exec void deploy --platform cloudflare` puts the app on your Cloudflare
account, with D1 for data and R2 for files. Set these first:

| Setting                                                    | What it's for                                                                                                                                       |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_FORMS_URL`                                           | Where the app answers, such as its `workers.dev` address. The build needs it too.                                                                   |
| `BETTER_AUTH_SECRET`, `ATTACHMENTS_SECRET`, `WEBHOOKS_KEY` | At least 32 random characters each. The last one encrypts the secrets of webhooks, so keep it: with another one, nobody can read them.              |
| `FORMS_ZONE`                                               | The zone on Cloudflare for short links and free addresses, such as `btap.app`. The build needs it too.                                              |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`               | Serve custom domains on that zone, as the [adapter](../../packages/adapters/hostnames-cloudflare/README.md) describes                               |
| `FORMS_CNAME_TARGET`                                       | Where custom domains point. `customers.` and the zone when left out.                                                                                |
| `VITE_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`          | Check that whoever makes an account is a person, with [Turnstile](https://developers.cloudflare.com/turnstile/). The build needs the first one too. |
| `FORMS_DEMO`                                               | `true` adds the sample café and offers its accounts to anyone                                                                                       |

Without `FORMS_ZONE`, short links open on the app's own address, and free addresses and custom domains don't work. The
app adds the zone's routes itself, including `*/*`, which catches every custom domain and everything else in the zone.

The [domains setup for Cloudflare](../../packages/features/domains/docs/spec.md#one-time-cloudflare-setup) lists the
records and the token to make. The app hasn't been deployed yet.

## Design

The app has a theme of its own on [shadcn](https://ui.shadcn.com): a blue pen on white paper, with yellow and pink for
the copies underneath. [`@buildkitgg/shadcn-sync`](https://www.npmjs.com/package/@buildkitgg/shadcn-sync) builds the
components into `@buildkitgg/shadcn` on install, from the snapshot in `shadcn-registry.json`. Commit that file when it
changes, so every install builds the same components.

Files go through [UploadCN](../../packages/integrations/uploadcn/README.md), and the app's own forms use
[TanStack Form](https://tanstack.com/form) with the fields from
[`@buildkitgg/shadcn-tanstack-form`](https://www.npmjs.com/package/@buildkitgg/shadcn-tanstack-form). Dialogs, messages
that stay, light and dark, tabs and remembered choices come from Buildkit too. `package.json` lists all of them.
