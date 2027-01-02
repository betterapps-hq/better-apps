# How components are built

What every component of the [components spec](spec.md) has in common. **This is a design. Nothing of it is built.**

## The provider

`ComponentsProvider` goes inside `BetterAppsProvider`, once. All of it is optional:

```tsx
<ComponentsProvider
  addOns={addOns}
  text={{ comments: { reply: "Answer" } }}
  locale="en-GB"
  timeZone="Europe/London"
  weekStartsOn={1}
  searchPeople={searchPeople}
  link={Link}
  formats={formats}
>
  {children}
</ComponentsProvider>
```

| Prop           | Sets                                                                                                      | Without it                        |
| -------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `addOns`       | What features add to [each other's records](#add-ons)                                                     | Each feature alone                |
| `text`         | [Other words](#words-and-languages) for what components say                                               | English                           |
| `locale`       | How dates and numbers are written                                                                         | The browser's                     |
| `timeZone`     | The time zone [times are shown in](#dates-and-times)                                                      | The browser's                     |
| `weekStartsOn` | The first day of a week, from `0` for Sunday                                                              | What's usual for the `locale`     |
| `searchPeople` | [Finds people](#people) for every picker                                                                  | Pickers take an email address     |
| `formats`      | [What text can be formatted with](collaboration.md#rich-text), in comments and wherever else people write | The usual ones                    |
| `styles`       | `false` when the app [imports the file](#apps-that-want-a-file) instead                                   | The components bring their styles |
| `nonce`        | The one from the app's [content security policy](#apps-that-want-a-file)                                  | None                              |
| `link`         | The app's own link component, so its router handles a click                                               | A plain `<a>`                     |

## Styles and theme

**There's nothing to import or set up.** The first component on a page brings the styles for all of them, as a
[`<style>` that React moves to the head](https://react.dev/reference/react-dom/components/style#rendering-an-inline-css-stylesheet).
They're in the HTML from the server too, so nobody sees a page without them. The app needs no Tailwind, no shadcn and no
build step. Only an app with a strict content security policy [has something to do](#apps-that-want-a-file).

**Our styles don't change the app's own design.** Every rule is for a class with our name in it, and all that's set for
the whole page is variables with our name. What an app puts inside a component does take its text size and color, as
inside any other element.

### The theme

**Each color is the first of these that the app has:**

| Order | Where it comes from                   | Such as                                     |
| ----- | ------------------------------------- | ------------------------------------------- |
| 1     | What the app chose for our components | `--ba-primary`                              |
| 2     | The app's shadcn theme                | `--primary`                                 |
| 3     | Our theme                             | Shadcn's neutral colors, for light and dark |

**An app with shadcn does nothing.** Our components have its colors and corners, change with its dark mode, and follow a
part of the page that has a theme of its own.

**Any other app overrides what it wants:**

```css
:root {
  --ba-primary: #0f766e;
  --ba-primary-foreground: #ffffff;
  --ba-radius: 4px;
}
```

| Variable                                                                                           | Sets                                                        |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `--ba-background`, `--ba-card`, `--ba-popover`                                                     | The page, boxes on it, and what opens over it               |
| `--ba-primary`, `--ba-secondary`, `--ba-accent`, `--ba-muted`                                      | Main buttons, other buttons, what's pointed at, quiet areas |
| `--ba-foreground`, and the others with `-foreground` after them, such as `--ba-primary-foreground` | The text on them                                            |
| `--ba-destructive`, `--ba-success`, `--ba-warning`                                                 | States, always together with a word or an icon              |
| `--ba-border`, `--ba-input`, `--ba-ring`                                                           | Lines, the edges of fields, and what has focus              |
| `--ba-radius`, `--ba-font`                                                                         | Corners and type. Without `--ba-font` it's the app's font   |

- **The names are shadcn's**, so any theme made for shadcn also works in an app without it, pasted into its CSS as it
  is.
- **They work on any element**, such as one section, or a single component's `style`.
- **A shadcn theme counts once it has `--muted-foreground`.** Many other apps have a `--background`, such as every new
  Next.js one. Half a theme could put dark text on a dark background.
- **Themes from before Tailwind 4 work too.** They hold only the numbers of a color, such as `222 47% 11%`.
- **Dark mode** follows `.dark`, as shadcn does, `data-theme="dark"`, or CSS's own
  [`color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme).
- `--ba-success` and `--ba-warning` aren't in shadcn. Without them, a green and an amber are mixed with the text's
  color, so they can be read on a light and a dark theme.
- A dialog or a menu opens at the end of the page. In a page with one dark part, it has the page's theme, as in shadcn.

### An app's own classes

- **Tailwind's classes win over ours**, in versions 3 and 4: `<Thread threadId={id} className="p-12" />` has that
  padding. Our class for the same thing is left out, so it doesn't matter which styles come first. In Tailwind 3 before
  3.4.2, its reset can clear the background of our buttons.
- **One that only counts at times needs Tailwind's `!`**, such as `md:p-12!` or `hover:bg-red-500!`. Ours stays for the
  rest of the time, and would win.
- **Each part also has a class without styles**, such as `ba-thread` and `ba-thread-actions`, for an app that writes
  plain CSS. States are attributes, such as `data-status="resolved"`. A rule with one more class than ours always wins:
  `.invoice .ba-thread { padding: 40px }`.
- **Those names are part of the API**, and changing one is a breaking change. Classes such as `ba:p-4` aren't.

### How the styles are made

- **The small parts are shadcn's**, from
  [`shadcn-sync`](https://github.com/betterapps-hq/buildkit/tree/main/packages/shadcn/shadcn-sync), in the version on
  Base UI. We don't write controls of our own. Tailwind turns their classes into plain CSS when we build the package.
- **Every class and animation starts with `ba`**, with `shadcn-sync --prefix ba`. That keeps ours and the app's apart.
  Without it, an app's own dialog opened with our animation.
- **Only the names change, not where colors come from.** `ba:bg-primary` still has the color of the app's `--primary`,
  in dark mode too. The browser looks it up on the page, so an app passes no theme to React.
- **The styles aren't in a layer, on purpose.** Styles outside a layer always win from styles inside one. In a layer, an
  app's `button { background: gold }` changed our buttons.
- **The reset is made of classes too**, such as `ba:m-0`. A rule for all our elements would win from an app's `p-12`,
  since Tailwind 4 puts that in a layer.
- **All features share one set of styles.** Two would repeat classes, and the second would undo the order of the first.
  It's built from every feature's components, and each feature asks for a version of `@better-apps/components` that has
  its classes.
- **While developing, a component warns** when the styles are too old for it.
- **Colors are registered with [`@property`](https://developer.mozilla.org/en-US/docs/Web/CSS/@property)**, so a
  variable that isn't a color is passed over.
- A component takes its container's width, and changes with
  [container queries](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries), not with the
  window. So a calendar in a side panel looks like one on a phone.

### How they stay small

Shadcn's controls stay exactly as they are. What makes them big is that a page gets all of them at once, and two things
change that:

- **A menu's or dialog's code loads when someone is about to use it.** Until then there's only shadcn's button. Pointing
  at it or focusing it starts the download, and pressing it hands the press to shadcn's own trigger, so the focus and
  the keys work the same from the first time. A menu is 60 KB and a dialog 23 KB, and a page that only shows comments
  gets neither.
- **On a slow connection, a press waits** and opens it once it's there. If the download fails, the next press tries
  again.
- **A smaller helper decides which class wins.** Shadcn's `cn` knows every class Tailwind has, in 10.4 KB. Ours knows
  the ones in our components, in 1.9 KB. An app's own shadcn components keep theirs.

An app whose shadcn components use Base UI too has much of the rest already, and shares it.

### Apps that want a file

Some apps would rather have the styles as a file, which a browser keeps between pages, or have a content security policy
that refuses a `<style>`. They turn ours off and import it:

```tsx
import "@better-apps/components/styles.css"
```

```tsx
<ComponentsProvider styles={false}>{children}</ComponentsProvider>
```

A policy with a nonce can also pass it as `nonce`. On a page from the server, React only takes it when the app's
framework gives React the same one for styles.

## Changing a part

From least to most work:

1. **A variable or a class**, for its looks.
2. **`text`**, for its words.
3. **A prop**, for what it shows, such as `<Comment showReactions={false} />`.
4. **`render`**, to make a part another element, as [in Base UI](https://base-ui.com/react/utils/use-render). This puts
   in the app's own button. Leaving our `className` out leaves our looks out too:

   ```tsx
   <ThreadResolveButton render={({ className, ...props }) => <Button {...props} variant="outline" />} />
   ```

5. **Its smaller components**, put together by the app.
6. **The primitives**, then the hooks.

There's no list of parts to replace by name. Putting the smaller ones together does the same, and TypeScript checks it.

## Add-ons

**An add-on is what one feature adds to the records another feature shows.** Every feature already names its records in
the same way: a comment is `comments.comment`, a thread is `comments.thread`, and an event is `scheduling.event`. An
add-on says which of them it's for.

| Place     | Where it is                                                  | Such as                                   |
| --------- | ------------------------------------------------------------ | ----------------------------------------- |
| `Content` | Under what the record says                                   | A comment's files, or a thread's approval |
| `Actions` | In its row of buttons                                        | Reactions                                 |
| `Draft`   | Around the form where a record is written, before it's saved | Files dropped into a comment              |
| `Status`  | In the record's header                                       | "Approved", or who's typing               |

- **An app writes one for its own things too**, with `defineAddOn`:

  ```tsx
  const priority = defineAddOn({
    name: "priority",
    records: ["comments.thread"],
    Status: ({ subjectId }) => <PriorityBadge threadId={subjectId} />
  })
  ```

- **A draft add-on takes part in sending.** It can hold the button while a file uploads, take files that are dropped or
  pasted anywhere on the form, and run once the record has its id. Comments needs no code for any of it.
- **When the record is saved and an add-on then fails, only that part says so.** The comment is posted, its file stays
  in the form with "Try again", and nobody posts the comment twice.
- Several add-ons in one place are shown in the order of the list.
- A component also takes `addOns` itself, for one place that needs others.

| Add-on             | From          | For                                               |
| ------------------ | ------------- | ------------------------------------------------- |
| `attachmentsAddOn` | Attachments   | Comments, bookings and the app's own records      |
| `reactionsAddOn`   | Reactions     | Comments and events                               |
| `approvalsAddOn`   | Approvals     | Threads, comments, and any record that has a flow |
| `commentsAddOn`    | Comments      | Approvals and events: a thread about them         |
| `typingAddOn`      | Collaboration | Threads                                           |

## Words and languages

- **All words are in `text`**, a typed object that each package exports, such as `commentsText`. An app replaces one or
  all of them. A translation that misses a line doesn't compile.
- **Lines with numbers or names are functions**, so other languages can put them in their own order:
  `waitingOn: (people) => ...`. Lists of names use `Intl.ListFormat`, and plurals `Intl.PluralRules`.
- **English is the only language that comes with them.** Translations can be added later without changing anything.
- **Right to left works**, since the styles use `inline-start` and `inline-end`. Base UI gets the direction from its own
  provider.
- Every string is written with the [writing style guide](../../.agents/skills/writing-style-guide/SKILL.md).

## Dates and times

**Server and browser are often in different time zones**, so a page that writes times on the server can be wrong, and
React then reports a mismatch.

- With a `timeZone`, times are in the server's HTML, and the browser writes the same.
- Without one, a time keeps its place and appears once the browser takes over, so nobody sees a wrong time first.
- "5 minutes ago" is only written in the browser. The exact time is in a `<time>` with a `title`.
- **A time zone is named wherever it could be mistaken**, such as on a booking page. A calendar shows it above the
  hours.

## People

- **Names and pictures come with what the hooks return**, such as `users` of a thread and `hosts` of an event. Someone
  who's gone is "Unknown".
- **Pickers search with `searchPeople`**, which the app passes once:

  ```ts
  const searchPeople = async (query: string) => client.team.search({ query })
  // [{ userId: "user_7", name: "Kim Ortiz", image: null }]
  ```

  The app decides who can be found, and must check it on its server. Each feature still checks who may be asked, invited
  or made a host.

- **Without it**, the approver picker and the invite form take a name and an email address. The host picker offers
  whoever is signed in.
- Comments has a search of its own for mentions, which knows who may see the record.

## Loading, empty and wrong

Every component has the same states, from its hook's `state`:

| State                      | Shows                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `loading`, the first time  | The shape of what's coming, at its size, after 200 ms. Something faster just appears |
| `ready`, and loading again | What was there, with `aria-busy`. Nothing jumps                                      |
| Nothing yet                | What it's for, and the button to start, for whoever can                              |
| `error`                    | What went wrong and "Try again". What was there stays                                |
| A refused change           | A sentence beside what was pressed, read out as an alert. What was typed stays       |

- **Errors are in our words, by their `code`.** A server's `message` is for developers. `TAKEN` is "Someone else just
  booked that time. Choose another."
- **Buttons follow `viewer`**, so nobody sees one that would be refused.
- **Someone who can't see the record sees nothing**, unless the app gives a `fallback`.
- Deleting asks first, and says what goes. Anything that can be undone is done at once, with "Undo".

## Accessibility

The goal is [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/), for every component.

- **Everything works with a keyboard.** Lists of things to pick, such as days, slots and emoji, are one tab stop, with
  arrow keys inside.
- **Nothing needs dragging.** A file has a button, a list has "Move up", and a calendar event has "Move".
  [WCAG asks for this](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html).
- **Focus goes somewhere sensible.** After a comment is deleted it's on the next one, and a dialog that closes gives it
  back.
- **What changes by itself is announced**, politely: an upload that's done, a new comment, slots that loaded. Not each
  percent of an upload.
- **Color is never the only sign.**
- Things to press are at least 24 pixels, and 44 on a touch screen.
- Motion follows `prefers-reduced-motion`.
- Each component takes `headingLevel` where it has a heading, so it fits the page's own.

## Server rendering

- Everything renders on a server, from what the page loaded with `dehydrate` and `hydrate`, as
  [the hooks do](../../packages/features/comments/README.md#in-the-browser).
- **Each file starts with `"use client"`**, so a page made of server components can use them.
- A dialog, a pop-up or the calendar's drag code only does something in the browser.

## Types

- **Every component is a plain import**, so a page loads only the ones it uses. The hooks of approvals, scheduling and
  webhooks are made with a function, such as `createWorkflowsRepository`. Components can't be: in a test with esbuild
  and Vite, a page that took one component from such a function loaded all of them.
- **An app's own types go in the tag**, where they matter. A flow the app doesn't have then doesn't compile:

  ```tsx
  import { ApprovalCard } from "@better-apps/approval-workflows/components"
  import type { app } from "./better-apps.server"

  export function DesignApproval({ subjectId }: { subjectId: string }) {
    return <ApprovalCard<typeof app> record={{ subjectType: "design", subjectId }} flow="design-approval" />
  }
  ```

- Without the type it works the same, and `flow` takes any text. Add-ons take it too, as `approvalsAddOn<typeof app>`.
- **Columns the app added** are its own to show, with an add-on or a component's `children`, which gets the typed
  record.

## Tests

- **Every component has a story for each state**, in both themes, at phone and desktop width.
- **Interaction tests run in a real browser** and use what a person would: a role and a name, never a class.
- **Each story is checked with axe.** Someone also goes through each feature with a keyboard and a screen reader before
  its first release.
- **Bringing the styles is tested** on a page from the server, a page made in the browser, and a component that comes
  later, with and without a strict policy.
- **The theme is tested inside other apps:** without styles, with a reset, with a theme for `--ba-*`, and with Tailwind
  3 and 4 and a shadcn theme. Each is tried in light and dark, with the app's stylesheet before and after ours. The
  app's own elements have to stay exactly the same.
- **Each entry has a size limit**, and a pull request that goes over it fails. What loads later has a limit of its own.
- **A menu or dialog that loads when it's used is compared with one that's there from the start:** the first press with
  a mouse, a finger and each key, also on a slow connection.
- **Our `cn` is compared with shadcn's**, for every class our components have.
- **Calendar and time code gets random tests**, with both nights the clocks change and time zones that are half an hour
  off.
- Server rendering is tested for each component, with a server and a browser in different time zones.
- Dates in stories are fixed, so pictures only change when something does.

## Documentation

The [website](../../apps/website/README.md) gets a page for each component with a live example, its props, its parts,
its variables and what its keys do. The props come from the types, so they can't go out of date.
