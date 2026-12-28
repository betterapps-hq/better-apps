# Better Apps website

The landing page, a page for each feature, and a page for Better Apps Cloud, at <https://betterapps.io>.
[Astro](https://astro.build) builds them into static pages with almost no JavaScript to load.

## Run it

```sh
pnpm --filter @better-apps/website dev
```

Open <https://better-apps.localhost>. See [demo addresses](../../docs/demo-addresses.md) for the first start and for
worktrees. `build` writes the site to `.cloudflare/output`, and `preview` serves it.

## Cloud waitlist

The form on the Cloud page posts to `/api/cloud-waitlist`, the only address that runs on the server. It adds the person
to the "Better Apps Cloud waitlist" segment in Resend. One visitor can sign up five times a minute.

To try it on your machine, put a Resend key that can manage contacts in `apps/website/.env`. Git ignores the file.
Without a key the form says that the signup didn't go through.

```sh
RESEND_API_KEY=re_...
```

## Visits and cookies

Google Analytics counts visits, in the "Better Apps" property. It needs cookies, so nothing from Google loads until a
visitor accepts them in the banner. "Cookie settings" in the footer opens the banner again. Declining there stops the
counting and deletes the cookies.

`src/lib/analytics.ts` has the measurement ID and the address that counts, `betterapps.io`. Elsewhere, such as on your
machine, the banner only opens from "Cookie settings", and nothing is sent.

`src/pages/privacy.astro` says what the site collects. Change it, and its date, together with what it describes.

## Deploy it

<https://betterapps.io> is a Cloudflare Worker. `cloudflare.config.ts` has its name, address and settings. Sign in with
`cf auth login` once, then from `apps/website`:

```sh
pnpm exec cf deploy
```

Cloudflare keeps the Resend key between deploys. To replace it, put the new one in a file and add
`--secrets-file {file}`.

## Where things are

| Folder           | What's in it                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| `src/pages`      | One file per page                                                                                   |
| `src/data`       | Names, colors, links and the words of the feature pages                                             |
| `src/components` | `site` has shared parts such as the header, `art` the pieces of sample screens, `scenes` the puzzle |
| `src/lib`        | The shapes, projection, clouds and motion that the scenes are drawn from, and facts for searches    |
| `src/server`     | What the waitlist address does                                                                      |
| `src/styles`     | Colors, fonts and text styles, as CSS variables                                                     |

Pictures of apps are HTML and CSS, so they stay sharp and can move. `Art` gives each one a description for screen
readers. Motion is CSS too. It stops for people whose system asks for less motion, and for anyone who chooses "Pause
motion".

## Keep it fast

The goal for every page is 100 in every [Lighthouse](https://developer.chrome.com/docs/lighthouse) category, on phones
and desktops. A score can drop a point or two by chance, so repeat a low one before looking for a cause.

- Put each section below the first screen in `Later`, so the browser draws it only when it comes near. Give it the
  section's height on a phone, a tablet and a wide screen.
- Show photos with `Photo`, which makes small files in the sizes a page needs.
- Tell a `Canvas` its width with `room` when it's on the first screen, so the page is laid out once.

Measure the output of `build`, not `dev`. Give a new page a title of about 60 characters and a description under 160.
Pass `facts` to `Page` to tell search engines where it belongs, or `unlisted` to keep it out of results.

## What a page may load

`security.csp` in `astro.config.ts` is the site's content security policy. A script only runs when the build has put its
hash on the page's list. That happens by itself for scripts in `<script>` tags, and for the ones in
`src/scripts/inline`, which run before a page is drawn. To load something from another site, or send something to it,
add its address to the policy.

The policy is only in built pages, so check a change to it with `build` and `preview`.

## Add a feature page

1. Add the feature to `src/data/features.ts`. The menus, footer and install picker read it from there.
2. Write its words in `src/data/feature-content.ts`.
3. Add `src/pages/features/{name}.astro` with the `Feature` layout. It draws everything but the hero picture and the two
   panels.
4. Add its tile to `src/components/landing/FeatureGrid.astro`.

`vp check` doesn't read `.astro` files, so keep logic in `.ts` files, where it's type-checked and tested.

Look at style changes with `build` and `preview` too. The build puts rules in another order, so a rule that changes a
shared part has to be more specific than the part's own, such as `.sheet.booking`.
