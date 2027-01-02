# Components for comments, files, reactions and presence

Part of the [components spec](spec.md). **This is a design. Nothing of it is built.** [How they're built](building.md)
has what they share.

## Comments

From `@better-apps/comments/components`.

| Component         | Shows                                                                      | Hook                                                       |
| ----------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `ThreadList`      | A record's threads, with open and resolved, and a field to start one       | `commentsRepository.views.useThreads`                      |
| `Thread`          | One thread: its comments, a reply field, resolve and reopen                | `commentsRepository.views.useThread`                       |
| `Comment`         | One comment, with edit and delete for whoever can                          | The thread's                                               |
| `Composer`        | Where a comment is written                                                 | `useCreateThread`, `useReply`, `useEditComment`            |
| `CommentText`     | What a comment says, with mentions                                         | None                                                       |
| `ThreadPins`      | A pin for each thread on a spot of the page                                | `commentsRepository.views.useThreads`, `useAnchorPosition` |
| `PlaceThread`     | A button that lets someone click a spot, or select words, to comment there | `useCreateThread`                                          |
| `FloatingThread`  | A thread in a pop-up beside its pin                                        | `commentsRepository.views.useThread`                       |
| `AnchoredThreads` | Threads in a column, each beside the words it's about                      | `commentsRepository.views.useThreads`, `useAnchorPosition` |
| `ThreadCount`     | "3 open", such as in a table                                               | `commentsRepository.views.useThreadCounts`                 |
| `GuestName`       | Asks someone without an account what to call them                          | The viewer's `author`                                      |

```tsx
<ThreadList record={invoice} status="open" />

<div ref={pageRef}>
  <Invoice />
  <ThreadPins record={invoice} root={pageRef} version={revisionId} />
  <PlaceThread record={invoice} root={pageRef} version={revisionId} />
</div>
```

### The composer

**People write rich text in it, and an app picks the formats.** With [an empty list](#rich-text) it's a plain text box.

- After an `@`, people are suggested in a list. Arrow keys move, Enter or Tab picks, and Escape closes it. Whoever Enter
  would pick is read out. A mention is sent as `@[user:user_7]` in the comment's `text`.
- In a plain text box, **a mention that's changed becomes plain words**, so nobody is told about a comment that no
  longer names them. In rich text a mention is one piece, and goes as a whole.
- Ctrl+Enter or ⌘+Enter sends. Enter makes a new line. `sendOn="enter"` turns that around, for something like a chat.
- An emoji button opens the [emoji picker](#reactions).
- **Files are dropped or pasted anywhere on it**, or picked with a button, through [attachments' add-on](#files). While
  one is over the page, the composer says where to drop it. Text that's copied together with a picture of itself pastes
  as text.
- **Sending shows the comment at once.** When it's refused, it goes, and its words are back in the box.
- What someone was writing is lost when the page closes, unless the app passes `draftKey`, which keeps it in the
  browser. Signing out clears it.
- When a moderator mentions someone who can't see the thread, the composer says who won't hear of it, from
  `droppedMentions`. Nobody else is told, since that would give away who can see it.
- **A comment needs some words**, since one without any text is refused. A comment that's only a screenshot is common,
  so that's [on the list](spec.md#what-features-need-first).

### Rich text

**The app lists the formats once**, for its server and its pages:

```ts
// src/formats.ts
import type { Format } from "@better-apps/components/rich-text"

export const formats: Format[] = ["bold", "italic", "link", "bulletList"]
```

```ts
// On the server.
import { richText } from "@better-apps/components/rich-text"

comments({ body: richText({ formats }), subjects })
```

```tsx
// Around the app's pages.
<ComponentsProvider formats={formats}>{children}</ComponentsProvider>
```

| Without a list, comments have                                                                         | An app can add            |
| ----------------------------------------------------------------------------------------------------- | ------------------------- |
| `bold`, `italic`, `strike`, `code`, `link`, `bulletList`, `orderedList`, `blockquote` and `codeBlock` | `underline` and `heading` |

- **The list decides everything:** the buttons in the toolbar, the shortcuts, what typing `**` or `- ` does, and what's
  left of something that's pasted. Words are never lost, only their looks.
- **The server checks it too**, with `richText`. It refuses other formats, and links to anything but `http`, `https` and
  `mailto`.
- **`formats={[]}` gives a plain text box**, which never loads the editor. One component can also have `formats` of its
  own.
- **`toolbar`** is `"bottom"`, `"selection"`, which only shows it over selected words, or `false`. Shortcuts work either
  way.
- **`extensions`** adds to it, such as a table, in the form of [the editor library we choose](spec.md#later).
  `CommentText` then takes a component to show it with, and the server's check takes its name.
- **The editor loads when someone points at the box or starts to write.** Until then it's a text box. What's typed while
  it loads comes along.
- A comment keeps its formatting as the `body`, and its plain words as `text`, which search, emails and mentions use.
  The server makes the `text` from the `body`, so they always match.
- `CommentText` shows a comment without loading the editor.
- Someone with only a shared link sees other people's comments as plain text, since they don't get the `body`.
- When an app shortens its list, older comments stay as they were written.
- It's in `@better-apps/components`, so an approval's note and an event's description can have it too.

### A thread

- Its comments are a list, oldest first, with "Show more" when there are over 50.
- Someone's own comment has "Edit" and "Delete". Moderators have "Delete" on all of them.
- Resolving folds it up. It says who resolved it, and has "Reopen".
- A comment that was just posted looks the same as the others. Only when it takes long does it say "Sending".
- **A new comment from someone else doesn't move what's being read.** When it's further down, "1 new comment" goes
  there.
- `<Thread>` has [add-ons](building.md#add-ons) for `comments.thread` in its header and under its comments, and for
  `comments.comment` on each comment.

### An approval in a thread

`approvalsAddOn({ records: ["comments.thread"], flow: "sign-off" })` puts [an approval](approvals.md#in-a-thread) in
each thread. For a single comment, such as a proposal in a longer thread, it's `comments.comment`.

### On a spot

- **A pin sits on an element or on words**, wherever they are on each person's page. It has the thread's first author
  and how many comments there are.
- Pins that would cover each other stack, and open as a list.
- **When the page has changed**, a pin that's `outdated` or `detached` isn't drawn in the wrong place. Its thread is
  still in `ThreadList`, which says "On an earlier version" or "Its spot is gone".
- `PlaceThread` works with a keyboard too: it goes from one element that can be named to the next, and Enter picks one.

## Files

From `@better-apps/attachments/components`.

| Component         | Does                                                           | Hook                                         |
| ----------------- | -------------------------------------------------------------- | -------------------------------------------- |
| `Dropzone`        | Takes files that are dropped, pasted or picked, onto a record  | `useUpload`                                  |
| `UploadButton`    | The same, as a button alone                                    | `useUpload`                                  |
| `UploadList`      | How far each one is, with cancel, try again and why it failed  | `useUpload`                                  |
| `AttachmentField` | Files in a form that isn't saved yet                           | `useDraftAttachments`                        |
| `AttachmentList`  | A record's files, with download, remove and an order to change | `attachmentsRepository.views.useAttachments` |
| `AttachmentGrid`  | The same, with pictures                                        | `attachmentsRepository.views.useAttachments` |
| `FileViewer`      | One file over the whole page, with next and previous           | `attachmentsRepository.views.useAttachments` |

```tsx
<Dropzone record={invoice}>
  <AttachmentList record={invoice} />
</Dropzone>
```

- **`Dropzone` goes around anything**, such as a whole page. While a file is over it, it says what happens when it's let
  go. Without `children` it's a box with a button in it.
- **What can't be uploaded is said before it's sent**, from the record's limits: the wrong kind, too big, or one too
  many. The others still go.
- **Folders are taken apart**, and the files in them uploaded.
- "Try again" starts one file over. The rest carry on.
- **The order is changed by dragging a handle**, or with "Move up" and "Move down" in each file's menu. It's saved once
  it's let go.
- **Pictures come from `fileUrl` with a `width`** when the app has `previews`. Everything else has an icon for its kind,
  and its name and size.
- **`FileViewer` opens pictures, PDFs, video and sound with what the browser has.** Any other kind has "Download". It
  never loads a file into another company's viewer.
- Uploads go through the app's server, as [attachments](../../packages/features/attachments/docs/spec.md) always does.
- **UploadCN isn't needed.** An app can still upload with it, through
  [`@better-apps/uploadcn`](../../packages/integrations/uploadcn/README.md), and show the files with `AttachmentList`,
  since both use one list.

`attachmentsAddOn({ records })` puts a file button in the composer, takes what's dropped on it, and shows the files
under each comment.

## Reactions

From `@better-apps/reactions/components`.

| Component        | Shows                                                                      | Hook                                            |
| ---------------- | -------------------------------------------------------------------------- | ----------------------------------------------- |
| `ReactionBar`    | Each emoji with its count. One press adds or removes yours                 | `reactionsRepository.views.useSubjectReactions` |
| `ReactionPicker` | A button that opens the emoji to pick from                                 | `reactionsRepository.useReactionSettings`       |
| `ReactorList`    | Who reacted with one, on hover, focus or a long press                      | `reactionsRepository.views.useReactors`         |
| `EmojiPicker`    | Every emoji, with search and the ones used lately. The composer has it too | None                                            |

- **When the app lists its emoji, only those are offered**, and `EmojiPicker` isn't loaded.
- Each emoji button says its name, its count and whether it's yours: "Thumbs up, 3 people, including you".
- An app's own emoji, such as `:shipit:`, have a picture and a name from the `emojis` prop.

## Presence

Proposed components built on `useCollaboration` from `@better-apps/collaboration/react`.

| Component          | Shows                                                           | Hook                                           |
| ------------------ | --------------------------------------------------------------- | ---------------------------------------------- |
| `AvatarStack`      | Who's on the record, with "+4" for the rest                     | `useCollaboration`                             |
| `PresenceStatus`   | Here or away, on a person's picture                             | `useCollaboration`                             |
| `Cursors`          | Everyone's cursor with their name                               | `useCollaboration`                             |
| `TextSelections`   | What others have selected, and who                              | `useCollaboration`                             |
| `TypingIndicator`  | "Kim is typing"                                                 | `useCollaboration`                             |
| `FieldPresence`    | Who's in this field of a form                                   | `useCollaboration`, with a value in `metadata` |
| `ConnectionNotice` | That live updates have stopped, once that's been so for a while | `useCollaboration`                             |

```tsx
<AvatarStack record={invoice} max={5} />
<Cursors record={invoice} root={pageRef} />
```

- **Each person has one color everywhere**: on their cursor, their selection and the ring around their picture. It's
  picked from their id, out of a set that can be read on both themes.
- Cursors move as smoothly as `createGlide` makes them, and jump for someone who prefers less motion. They're hidden
  from screen readers.
- `AvatarStack` is a list of names to a screen reader, and doesn't announce each person who comes and goes.
- **`FieldPresence` warns and doesn't lock.** Two people can still type in one field.
- `ConnectionNotice` says what it means for someone: "You're offline. Others can't see you, and you may miss changes."
- When someone can't join, these show nothing. A page never needs presence to work.

## Activity

**The activity timeline shows everything that happened to a record**, whichever feature it came from: comments, files,
approvals, bookings, and the app's own events.

| Component          | Shows                                                        |
| ------------------ | ------------------------------------------------------------ |
| `ActivityTimeline` | A record's activity, the latest first, with a filter by kind |
| `ActivityItem`     | One line: who, what and when                                 |

It needs a feature that isn't there: something has to keep those lines, and check who may see each one. Core's events
say which record they're about, and an app can hear all of them in one place, so that feature can be small. It gets a
spec of its own.

Until then, [an approval's own timeline](approvals.md#one-approval) works from the history approvals keeps.
