# Better Booking

A booking app for people who run one-on-one meetings and repeating classes. It's a
[TanStack Start](https://tanstack.com/start) app on Cloudflare Workers, built with [Void](https://void.cloud), and it
runs these features together:

- [`@better-apps/scheduling`](../../packages/features/scheduling/README.md) has the event types, classes, hours,
  bookings, waitlists and rooms.
- [`@better-apps/domains`](../../packages/features/domains/README.md) puts an organization's booking pages and links on
  its own domain.
- [`@better-apps/short-links`](../../packages/features/short-links/README.md) makes links to share, counts their clicks
  and lets guests open their own bookings.
- [`@better-apps/attachments`](../../packages/features/attachments/README.md) keeps files on bookings and classes, and
  the photos of locations and rooms.

The app only shows what these features do. When one of them can't do something, the app goes without it. The
[spec](docs/spec.md) describes what the app does, and [lists what's missing](docs/spec.md#not-in-the-app).

## Run it

Build the packages it uses once, then start it:

```sh
pnpm exec vp run --filter "@better-apps/better-booking^..." build
pnpm --filter @better-apps/better-booking dev
```

Open <https://booking.localhost> and choose one of the sample accounts on the sign-in page. The first start fills an
empty database with a sample music studio, so its first page takes about half a minute.

Domains open below the app's address. See [demo addresses](../../docs/demo-addresses.md) for the first start and for
worktrees:

| Address                                                           | What's there                           |
| ----------------------------------------------------------------- | -------------------------------------- |
| <https://booking.localhost>                                       | The app, for hosts                     |
| <https://book.hollisstreet.example.com.booking.localhost>         | The sample studio's booking page       |
| <https://hollis-street.booking.localhost>                         | The same page at the studio's free one |
| <https://book.hollisstreet.example.com.booking.localhost/s/intro> | A short link to the intro call         |
| `https://btap.app.booking.localhost/s/{code}`                     | Links of a studio without a domain     |

## What to try

1. Sign in as Ada, who owns the studio. Open Mira Chen's booking in the calendar, and ask to move one of her lessons.
2. Open the studio's booking page in a private window. Book a piano lesson every week for four weeks, or sign up for a
   date of Beginner guitar. Pick another time zone to see the times move.
3. Read the guest's email in Void's local inbox, whose address `dev` prints when it starts. The link in it opens the
   booking in any browser, where the guest can move or cancel it.
4. Back as Ada, open Beginner guitar and check people in, or give someone on the waitlist a seat.
5. In the calendar, pick **Rooms** to see a day of both buildings. Make a class in the Hall at a time when it's taken,
   and put those dates in another room. Then change the room of one date, and read the email that everyone coming gets.
6. In **Locations**, open a building to see its rooms and hours, or add one of your own with photos.
7. In **Availability**, add time off, or change the time zone of your hours. Your open times on the booking page follow.
8. In **Links**, make a short link to an event type. In **Domains**, add a domain of your own. The app plays its DNS
   provider, so **Check now** finds the records.
9. Sign in as Alan to see an organization that's just starting.

## Start over

Stop the server, then remove the data and start again:

```sh
pnpm --filter @better-apps/better-booking exec void db reset --yes
```

Dates in the samples move to the week you start in.

After changing a feature's options or the app's own tables, run `pnpm --filter @better-apps/better-booking db:generate`
for a migration. When it drops or renames something, also an index, Void only applies it with
`-- void:allow-destructive` on a line of its own.

## Tests

`pnpm --filter @better-apps/better-booking test` applies every migration to your local database, then runs the tests. CI
does that with an empty one.

Most tests run in [`test/studio.ts`](test/studio.ts): a music studio on the app's own features, rules and emails, with
its database in memory and the clock stopped. Two kinds have an ending of their own:

- `.page.test.tsx` opens whole pages in that studio, with [`openPage`](test/page.tsx), and clicks through them as a
  guest or a host.
- `.d1.test.ts` needs real accounts, so it runs on a local D1 database through Void, which is slower.

CI also measures how much of the app they run, with `test:coverage`, and fails under 90% of its statements, branches,
functions or lines. That counts every file in `src`, so a page without tests counts too.

## Stories

`pnpm --filter @better-apps/better-booking stories` opens [Storybook](https://storybook.js.org) with every page and the
parts that pages are made of. It needs no server or database: a page's story opens the page at its address, in a studio
of its own that runs in the browser. What you do in a story lasts until you open another one.

`test:stories` opens every story in Chromium, checks its accessibility, and clicks and types through the ones with a
`play`. CI does that for each pull request. To run it yourself, install the browser once:

```sh
pnpm --filter @better-apps/better-booking exec playwright install chromium
```

A new page or part gets its story beside it, in a `.stories.tsx` file. [`.storybook/page.tsx`](.storybook/page.tsx)
opens a page, and [`.storybook/section.tsx`](.storybook/section.tsx) gives a part what it finds around it in the app.
Every page's story also checks, at several widths, that no table cuts off a button or a status.

## Timed jobs

The app's jobs are in [`crons`](crons):

| Job                 | How often        | What it does                                                                                                         |
| ------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| `deliver-events`    | Every minute     | Does what waits for its time, such as ending requests nobody answered, adding dates to a class, and checking domains |
| `optimize-database` | Every day        | Runs `PRAGMA optimize`, which [scheduling asks for](../../packages/features/scheduling/README.md#usage) on D1        |
| `sweep-files`       | Every 15 minutes | Removes uploads that never finished                                                                                  |

On your machine, Void only runs a job when it's asked to. `dev` asks for `deliver-events` each minute, and the database
is optimized once the sample studio is in it. To run another one, use the command that `dev` prints when it starts.

## Deploy it

`pnpm --filter @better-apps/better-booking exec void deploy --platform cloudflare` puts the app on your Cloudflare
account, with D1 for data and R2 for files. Set these first:

| Setting                                      | What it's for                                                                                            |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `VITE_BOOKING_URL`                           | Where the app answers. The build needs it too.                                                           |
| `BETTER_AUTH_SECRET`, `ATTACHMENTS_SECRET`   | At least 32 random characters each                                                                       |
| `BOOKING_EMAIL_FROM`                         | Who emails come from, on a domain in your account. The build needs it.                                   |
| `BOOKING_ZONE`                               | The app's zone on Cloudflare, such as `betterbooking.example`. The build needs it too.                   |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID` | Serve custom domains, as the [adapter](../../packages/adapters/hostnames-cloudflare/README.md) describes |
| `BOOKING_CNAME_TARGET`                       | Where custom domains point. `customers.` and the zone when left out.                                     |
| `BOOKING_SUBDOMAIN_ZONE`                     | What free addresses end in. Without it, organizations get none. The build needs it too.                  |
| `BOOKING_DEMO`                               | `true` adds the sample studio and offers its accounts to anyone                                          |

Without the Cloudflare settings, domains are only pretend, as they are on your machine. With them, the sample studio
starts without any. The app hasn't been deployed yet.

### Domains

The [domains setup for Cloudflare](../../packages/features/domains/docs/spec.md#one-time-cloudflare-setup) lists the
records and the token to make. The app adds the routes itself, including `*/*`, which catches every custom domain. That
route also catches everything else in the zone. When other apps share it, add two routes without a Worker before the
first deploy, `{zone}/*` and `*.{zone}/*`, so their addresses skip this app.

Cloudflare's free certificate covers one level of a zone. Free addresses under a deeper name, such as
`hollis-street.booking.betterbooking.example`, need an advanced certificate for `*.booking.betterbooking.example`.

## Design

The components are stock [shadcn](https://ui.shadcn.com) in its Vega style, with teal as the only accent.
[`@buildkitgg/shadcn-sync`](https://www.npmjs.com/package/@buildkitgg/shadcn-sync) builds them into `@buildkitgg/shadcn`
on install, from the snapshot in `shadcn-registry.json`. Commit that file when it changes, so every install builds the
same components.

Forms use [TanStack Form](https://tanstack.com/form) with the fields from
[`@buildkitgg/shadcn-tanstack-form`](https://www.npmjs.com/package/@buildkitgg/shadcn-tanstack-form). `src/forms` adds
the app's own fields and checks. A form checks its fields when it's sent, says what's wrong under each one, and goes to
the first that needs a change.
