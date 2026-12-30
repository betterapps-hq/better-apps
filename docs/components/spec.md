# Components spec

Ready-made screens for every feature, such as a comment thread, an approval, a booking page and a calendar. An app puts
one on a page and it works, with no stylesheet to import. They're for React, look like
[shadcn/ui](https://ui.shadcn.com) and come with a theme. An app that has a shadcn theme sees its own colors in them,
without setting anything up. An app without shadcn or Tailwind doesn't need either.

**Status (2026-12-30): this is a design. Nothing of it is built, and it isn't approved.** A small
[prototype](#what-was-tried) checked the parts that could have gone wrong. [Settled](#settled) has what was decided, and
[Later](#later) what waits. Notifications get components with that feature, and aren't in here.

| Page                                                        | Has                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| This one                                                    | What an app gets, how it fits together, the order to build it in, and what's settled  |
| [How they're built](building.md)                            | The theme, size, words, languages, add-ons, accessibility, server rendering and tests |
| [Comments, files, reactions and presence](collaboration.md) | Everything around people working on the same record                                   |
| [Approvals](approvals.md)                                   | From a card with two buttons to a builder for an organization's own flows             |
| [Scheduling](scheduling.md)                                 | Booking pages, availability, the event and series builders, and the calendar          |
| [Domains, webhooks and short links](settings.md)            | What an organization sets up                                                          |

## In brief

An invoice page with comments that take files, have reactions and can be approved:

```tsx
// src/better-apps-components.tsx
import { approvalsAddOn } from "@better-apps/approval-workflows/components"
import { attachmentsAddOn } from "@better-apps/attachments/components"
import { ComponentsProvider } from "@better-apps/components"
import { reactionsAddOn } from "@better-apps/reactions/components"
import type { ReactNode } from "react"

const addOns = [
  attachmentsAddOn({ records: ["comments.comment"] }),
  reactionsAddOn({ records: ["comments.comment"] }),
  approvalsAddOn({ records: ["comments.thread"], flow: "sign-off" })
]

export function Components({ children }: { children: ReactNode }) {
  return <ComponentsProvider addOns={addOns}>{children}</ComponentsProvider>
}
```

```tsx
// src/invoice-page.tsx
import { ThreadList } from "@better-apps/comments/components"

export function InvoiceComments({ invoiceId }: { invoiceId: string }) {
  return <ThreadList record={{ subjectType: "invoice", subjectId: invoiceId }} />
}
```

Without the add-ons it's comments alone, and none of the other packages has to be installed.

## Three ways to use a feature

| An app wants                             | It uses                                                                     | It writes                      |
| ---------------------------------------- | --------------------------------------------------------------------------- | ------------------------------ |
| A screen that works                      | The **components**                                                          | Nothing, or a theme of its own |
| Its own look for something hard to build | The **primitives**: behavior, keyboard use and accessibility, with no looks | The markup and the CSS         |
| Its own everything                       | The **hooks**, which are there                                              | All of it                      |

- **A big component is made of small ones, and all of them are exported.** A booking page is a date picker, time slots,
  a form and a confirmation. An app that wants the form somewhere else puts the parts on the page itself. Nylas calls
  this [composable mode](https://developer.nylas.com/docs/v3/scheduler/customize-scheduler/).
- **They use only the hooks that apps have.** A component and an app's own code on the same page share one store, so a
  comment posted in one shows in the other. When a component needs something no hook gives, the hook gets it first.
- **Only what's hard to build has a primitive:** the comment field with its mentions, the dropzone, the date picker, the
  time slots, the hours editor, the repeat editor, the calendar and the flow diagram. A badge or a card without looks
  would be an empty `<div>`.

## Packages

| Where                                | Has                                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `@better-apps/components`            | New. The provider, the add-ons, and shadcn's small parts, such as a button, an avatar and a dialog |
| `@better-apps/components/rich-text`  | What a comment's formatting is checked with, on the server. It has no React in it                  |
| `@better-apps/components/styles.css` | The same styles as a file, for [apps that want one](building.md#apps-that-want-a-file)             |
| `@better-apps/<feature>/components`  | That feature's components                                                                          |
| `@better-apps/<feature>/primitives`  | Its primitives, for the features that have any                                                     |

- **A feature's components live in its own package**, next to its hooks. They change together, so one version always
  fits the other.
- **`@better-apps/components` is an optional peer of each feature**, as `react` is. An app that only uses hooks installs
  nothing new.
- **No feature imports another one's components.** They meet through [add-ons](building.md#add-ons), so each feature
  works alone. Domains, webhooks and short links don't need any.
- **Something heavy has its own entry**, so only pages that use it load it:
  `@better-apps/scheduling/components/calendar`, `@better-apps/scheduling/components/series-builder` and
  `@better-apps/approval-workflows/components/flow-builder`.

## What features need first

These came up while matching each component with its hook. Everything else can be built on the hooks as they are.

| Feature              | Needs                                                                                                              | For                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Comments             | A comment that's only a file. One without any text is refused                                                      | The composer                                |
| Comments             | One ready-made shape for rich text, which the server checks and makes the plain text from                          | The composer                                |
| Approvals            | Which answers the open step takes. Someone who's only there to vote can't ask for changes, and the page can't tell | The approval buttons                        |
| Approvals            | The steps a run still has ahead. It has the ones it reached                                                        | The list of steps                           |
| Approvals            | A preview of a flow that isn't saved. It refuses one that's turned off or not there                                | "Try it" in the flow builder                |
| `@better-apps/react` | A `"use client"` line, so a server component can render the provider                                               | Apps with server components                 |
| Domains              | What uses a domain, such as short links or a booking page                                                          | Removing a domain                           |
| Scheduling           | Questions that are kept as data. They're in the app's code today, as the `additionalFields` schema                 | The questions editor                        |
| Scheduling           | Why a time isn't free, for hosts and managers                                                                      | An answer to "why can't they book me at 3?" |
| A new feature        | [A record's activity](collaboration.md#activity), from every feature's events                                      | The activity timeline                       |

**Nobody can look up people except in comments.** Approvals and scheduling take a person's id or address, and have no
search. So [the app passes one](building.md#people), once, for every picker.

## What was tried

A prototype with real servers, hooks and browsers, on 2026-12-29 and 2026-12-30. It was only for these questions, and
isn't in the repository.

| Question                                                                    | Answer                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Can comments show files, reactions and an approval without knowing of them? | Yes. Two people posted a comment with a dropped file, reacted, asked for an approval inside the thread and gave it. With the add-ons left out, only comments were there                                |
| Can shadcn's parts ship in ours, with nothing for an app to set up?         | Yes. A thread and its dialog were right in 20 kinds of app: without any styles, with a reset, and with Tailwind 3 and 4                                                                                |
| Does an app's shadcn theme win over ours?                                   | Yes, for every color and corner, in light, in dark, and with one dark part on a light page. So did classes such as `p-12`                                                                              |
| Do our styles change anything of the app's?                                 | No. 59 elements of the app's own page, from headings to tables and forms, kept every style in all 20, and so did its own shadcn button and dialog                                                      |
| Can menus and dialogs load only when they're used?                          | Yes. The first press did the same as with shadcn's there from the start, in all 30 things tried: with a mouse, a finger and each key, on a slow connection, right to left, and after a failed download |
| Can a smaller `cn` decide which class wins?                                 | Yes. It agreed with shadcn's in all but 26 of 359,352 pairs of classes. Those are `line-clamp`, `isolation-auto`, and the same class twice                                                             |
| Can components bring their styles themselves?                               | Yes, with React 19. They were there before any script ran, once however many components there were, and also when a component came later                                                               |
| Can an app pick what comments are formatted with?                           | Yes. The toolbar, shortcuts, pasting and the server's check all kept to the list                                                                                                                       |
| Can the editor load only when someone writes?                               | Yes. What was typed while it loaded came along, with the caret in its place                                                                                                                            |
| Does a page rendered on the server carry over?                              | Yes, without a mismatch. The comment was in the HTML                                                                                                                                                   |
| Is it accessible?                                                           | An automated check for WCAG 2.2 AA found nothing in light, dark and phone sizes, once file links were taller and shadcn's gray text a little darker. A person still has to check with a screen reader  |
| Can a plain text box hold mentions, for comments without formatting?        | Yes. In 99,709 random edits it never named someone who wasn't on screen. In 17 it kept a mention that was typed over with the same letters                                                             |
| Can the calendar be ours?                                                   | Yes. A week placed 13,126 overlaps without covering anything, was right on both nights the clocks change, and moved an event by dragging                                                               |
| Is it fast?                                                                 | A week with 70 events took 6 ms to draw, 500 took 30 ms, and 2,000 took 119 ms, on a desktop computer                                                                                                  |

What it adds to a page, compressed and without React:

| Part                                           | At first | When it's used | All at once, with shadcn's `cn` |
| ---------------------------------------------- | -------- | -------------- | ------------------------------- |
| A button                                       | 6.1 KB   |                | 14.8 KB                         |
| A checkbox                                     | 11.8 KB  |                | 20.7 KB                         |
| A dialog, with its button                      | 7.6 KB   | 22.6 KB        | 37.5 KB                         |
| A menu, with its button                        | 8.2 KB   | 59.6 KB        | 75.1 KB                         |
| Comments, with their hooks                     | 17.7 KB  |                | 26.7 KB                         |
| With files too                                 | 22.4 KB  |                | 31.5 KB                         |
| With reactions and approvals too, and a dialog | 33.9 KB  | 22.3 KB        | 62.7 KB                         |
| With a menu too                                | 34.6 KB  | 65.0 KB        | 103.8 KB                        |
| A calendar week, on its own                    | 2.9 KB   |                |                                 |
| The styles for all of the above                | 6.4 KB   |                |                                 |
| A rich text editor made with TipTap            |          | 123.3 KB       |                                 |

Parts share code, so together they're less than the sum. The hooks of comments alone are 6.5 KB. On a page from the
server, the styles are in the HTML as well as in the script. [How they stay small](building.md#how-they-stay-small) says
what loads when.

The looks were tried apart from the rest: the comments that people posted in had simple styles of their own. The
prototype is smaller than the real thing will be. It shows what each choice costs, and
[every package gets a limit](building.md#tests).

## Order to build it in

Each step is used in a demo before the next one starts, in place of what that demo wrote by hand.

| Step                                 | Has                                                                                                                                                       | Replaces                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1. The base                          | `@better-apps/components` with shadcn's parts and the theme, and the fixes to hooks in [the table above](#what-features-need-first) that later steps need |                                                                 |
| 2. Comments, files and reactions     | [Those components](collaboration.md), together, since comments take dropped files, and the rich text editor                                               | The comments of Better Pages and Better Invoices                |
| 3. Approvals                         | [The card, buttons, steps, timeline and inbox](approvals.md), and the approval in a thread                                                                | The approvals of Better Invoices                                |
| 4. Presence                          | [Avatars, cursors, selections and typing](collaboration.md#presence)                                                                                      | The presence of Better Pages                                    |
| 5. Booking a time                    | [The booking page and availability](scheduling.md#booking-a-time)                                                                                         | Better Booking's public pages and hours                         |
| 6. Classes and series                | [Sign-up, waitlists, and the event and series builders](scheduling.md#classes-and-series)                                                                 | Better Booking's classes                                        |
| 7. The calendar                      | [Every view](scheduling.md#calendar), and running it all                                                                                                  | Better Booking's calendar and bookings                          |
| 8. Domains, webhooks and short links | [Those components](settings.md)                                                                                                                           | Those pages in Better Invoices, Better Forms and Better Booking |
| 9. Flows for organizations           | [The flow builder](approvals.md#flows), and the approvals admin                                                                                           |                                                                 |

The activity timeline and the questions editor wait for the features they need.

## Later

**Which library the rich text editor is made with.** That's chosen when step 2 gets to it. The prototype used
[TipTap](https://tiptap.dev), which worked and is 123 KB, loaded only when someone starts to write. What an app sees,
such as `formats`, doesn't depend on it, except for `extensions`.

## Settled

Decided on 2026-12-29:

- Every feature gets components, and no app has to have shadcn for them, or UploadCN's finished blocks.
- They come with styles and a theme, and an app can override the theme. They bring the styles themselves, so there's
  nothing to import.
- They're made with shadcn's own components, and we write no controls ourselves. An app's shadcn theme overrides ours,
  and there's nothing special to set up. Shadcn's components bring [Base UI](https://base-ui.com), Lucide's icons and
  two small helpers for class names, as dependencies of `@better-apps/components`.
- They have to be small, so menus and dialogs load when they're used.
- Our names for shadcn's styles, such as `ba:flex`, are an option of Buildkit's `shadcn-sync`, where others who ship
  components can use it too.
- Comments have rich text from the start, and an app picks the formats.
- The calendar is our own, instead of a library.
- They're for React only. Other frameworks have the stores in each feature's `./client`.
- Files can be dragged and dropped, also into a comment.
- A comment thread can have an approval.
- Setting up a domain is several components.
- For scheduling, Nylas is the measure. It needs a calendar, time slots, a scheduler, availability, and an event and
  series builder, among others.
- Notifications come later, with components of their own.

## Left out

- **For later:** a look for Fluent, a tool that copies a component's source into an app, an image editor, taking a photo
  or a recording, and following a record.
- **Not offered:** a page we host, or one in a frame. The components run in the app, as its own code.
- **The app's own:** its navigation, its settings pages around ours, its emails, and what its records are.
