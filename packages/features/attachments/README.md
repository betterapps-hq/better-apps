# @better-apps/attachments

Files on any record an app owns, such as an invoice, on another feature's records, such as comments, or on their own.
Files store only their record's type and id; the app's subject types say who can see the record, so whoever can see it
sees its files. Bytes go to a storage adapter, such as [`@better-apps/storage-r2`](../../adapters/storage-r2/README.md),
straight from the browser when the adapter signs uploads, or through the app's server otherwise.

The [spec](docs/spec.md) explains the design: the tables, ownership, how uploads and downloads work, and cleanup.

## Usage

```ts
import { attachments } from "@better-apps/attachments"
import { commentSubjectTypes, comments } from "@better-apps/comments"
import { r2Storage } from "@better-apps/storage-r2"
import { createBetterApps } from "better-apps"

export const app = createBetterApps({
  database,
  identity,
  subjects: {
    invoice: {
      getOrgId: ({ subjectId }) => invoices.orgOf(subjectId),
      canView: ({ actor, subjectId }) => invoices.canRead(actor, subjectId)
    }
  },
  features: [
    comments(commentOptions),
    attachments({
      storage: r2Storage({ bucket: env.FILES }),
      subjects: {
        invoice: {
          canUpload: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
          canModerate: ({ actor }) => actor.roles.includes("admin"),
          contentTypes: ["application/pdf", "image/*"],
          maxFiles: 10
        },
        [commentSubjectTypes.comment]: { contentTypes: ["image/*"], maxFiles: 4 }
      },
      standalone: {},
      secret: env.ATTACHMENTS_SECRET
    })
  ]
})
```

Call the sweep from a scheduled job, so uploads that never finish and drafts that are never attached are removed, and
deleted files' rows go once their upload address has closed. Give it its own cron trigger, apart from event delivery, so
a backlog of files never holds up events. A page removes up to 100 files. A backlog, such as many drafts expiring at
once, drains over the next runs.

```ts
// Each run sweeps a few pages, and the next one goes on.
async function sweepFiles() {
  for (let page = 0; page < 3; page += 1) {
    if ((await app.api.attachments.sweep()).done) {
      return
    }
  }
}

export default {
  fetch: (request, env, ctx) => app.handler(request, ctx),
  // Two cron triggers, such as "* * * * *" for events and "*/15 * * * *" for the sweep.
  scheduled: (event, env, ctx) =>
    ctx.waitUntil(
      event.cron === "*/15 * * * *"
        ? sweepFiles()
        : app.deliverEvents({ waitUntil: (promise) => ctx.waitUntil(promise) })
    )
}
```

- `storage` keeps the bytes. `memoryStorage()` from this package keeps them in memory, for tests and demos.
- `subjects` lists the subject types files can go on. `canUpload` says who adds files, reorders them and takes off their
  own: by default, everyone who can see the record, and for a public one, only its organization's people. `canModerate`
  says who takes anyone's off, nobody by default, and only ever people acting in the record's organization.
  `contentTypes` takes exact types or `image/*`, `maxSize` is in bytes, 25 MiB by default, and `maxFiles` is from 1 to
  30, 10 by default.
- `standalone` allows files on their own, owned by a person or an organization. `canManage` says who deletes an
  organization's files.
- `secret`, at least 32 characters, signs download URLs so they work without the request's sign-in for an hour, such as
  in `<img src>` with a bearer token. Each file's `urlExpiresAt` says until when,
  `attachmentsRepository.views.useAttachments` loads a record again before then, and past it the request's own sign-in
  still counts.
- `path` is where the upload and download routes are, `/api/apps/attachments` by default. `baseUrl` makes returned URLs
  absolute. `uploadTtl`, `draftTtl` and `downloadTtl` are in seconds. `maxDrafts` caps how many files one person can
  have uploading, waiting as drafts, or deleted while their upload address is open, 50 by default. `previews` makes
  image previews with the app's transform, such as Cloudflare's Images binding.

The routes, `PUT {path}/files/:fileId/content` and `GET {path}/files/:fileId/content`, are core routes, so `app.handler`
serves them besides actions, and an app's catch-all route for its base path reaches them.

## Uploads

1. `createUpload({ name, contentType, size, subjectType?, subjectId?, owner? })` checks the person and the limits and
   returns `{ file, upload: { url, method, headers } }`. With `subjectType` and `subjectId`, the file goes onto that
   record. With `subjectType` alone, it's a draft for a record that doesn't exist yet, such as a comment being written.
   With neither, it's a file on its own.
2. The browser sends the bytes: `PUT` to `upload.url` with `upload.headers`.
3. `completeUpload({ fileId })` checks what storage holds and marks the file ready, attaching it to its record. It
   returns `{ file, attachment }`, with where the file is on its record, and the same again when it's called again.

Attach drafts with `attach({ subjectType, subjectId, fileIds })` once the record exists. Drafts that aren't attached
expire after `draftTtl`, a day by default. A draft is in no organization until it's attached, then joins its record's,
so a person with no active organization, such as an anonymous guest, can upload before the record exists. Only its
uploader can attach it. [Trusted](../../core/better-apps/README.md#trusted-calls) server code can attach to a record the
person can't see yet, such as a booking it just created: call `attach` with `author: { type: "user", userId }`, and no
`actor` or `request`, so it attaches only that person's drafts. When a guest signs up and becomes another user, call
`moveUser({ userId, toUserId })` so their drafts and files go with them. A person's own files go on records in any
organization too, but anyone else's stay in the organization they're in.

The upload route counts a body that comes without a length, such as a chunked one, so it never stores more than the
declared size.

## Actions

Each action answers at [an address of its own](docs/spec.md#actions), such as `GET /api/apps/attachments/files/:fileId`.

- Reads: `listFiles({ subjectType, subjectIds })` for up to 20 records, which returns `{ files }`, each record's files
  in order by its id, or `null` for a record the caller can't see; `getFile({ fileId })`;
  `listOwnFiles({ owner: "user" | "org", cursor?, limit? })`; and `getSettings({ subjectType? })`. Signed-out visitors,
  and people whom only a share lets in, see files without the ids of users: `createdBy` and `attachedBy` are `null`, and
  so is an `owner` who is a user.
- Writes: `createUpload`, `completeUpload`, `attach`, `detach({ subjectType, subjectId, fileId })`,
  `reorder({ subjectType, subjectId, fileIds })` and `deleteFile({ fileId })`.
- Server only, through `app.api.attachments`: `sweep`, `removeSubject`, `moveSubject` and `removeUser`, which each do
  one page and return `done`, `moveUser`, and `toClientEvent` and `toClientEvents` for live updates.
- Errors are `AttachmentsError`s: `UNAUTHENTICATED`, `NOT_FOUND` for files and records the caller can't see and uploads
  that expired, `FORBIDDEN`, `INVALID_INPUT`, `PAYLOAD_TOO_LARGE` (413) past `maxSize`, `LIMIT_EXCEEDED` past `maxFiles`
  or `maxDrafts`, and `CONFLICT` for an upload whose bytes haven't arrived, a draft another record took first, or
  deleting a file a record keeps.

With files on comments' threads or comments, attachments follow comments' events: a deleted comment or thread loses its
files, and a moved thread takes them along. A move goes on only while the thread is still where it took it, so an older
move never undoes a newer one, and a deleted thread stops a move still running. Attachments also declares
`attachments.file` as a subject type, so other features can attach to a file.

## Events

`file.uploaded` and `file.deleted` carry the file, `attachment.added` and `attachment.removed` the record, the
attachment and the file, and `attachments.reordered` the record and its `fileIds` in order. A removal also has the
`reason`. See the [spec](docs/spec.md#events) for every event.

These say [which organization they're about](../../core/better-apps/README.md#which-organization-an-event-is-about), so
a feature that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets them, with everything in
them:

- **About**: the file, as `attachments.file`, and the record it's on for `attachment.added` and `attachment.removed`.
  `attachments.reordered` only names the record.
- **Restricted**: a file that isn't the organization's own, such as a draft, somebody's own file or one that a record
  keeps, whose `attachment.added` tells about it. A file on a record that's restricted, such as a comments' thread for
  staff. And what goes with a record or a person that's removed.
- **Stays inside**: `subject.changed`, `subject.moved`, `subject.removed`, `user.removed`, `user.moved` and attachments'
  own `cleanup.continued`.

`attachments.file` answers `isRestricted` for a file: only one that the organization keeps, or that's on a record there
that isn't restricted, is for everyone.

## Downloads

`GET {path}/files/:fileId/content` checks the file's records on every request, or a signed URL's token, and streams the
file with `ETag`, `Range` and `HEAD` support. It serves only the bytes confirmed when the upload finished, and answers
409 when storage holds others, such as bytes sent again through a signed upload address. Access the request carries,
such as a share link's grant, counts for downloads, `listFiles` and `getFile`, but never for changes. Files that could
run script, such as SVG and HTML, always download rather than open, and every response but a PDF's carries
`Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`. `download=true` asks for a download, and
`width`, in pixels, for a preview when `previews` is set. In the browser, `fileUrl(file.url, { download: true })` adds
them to a file's `url`.

## In the browser

A refused file list clears the affected records and their cached file order. A 401 on a list clears the session’s cached
records. A temporary outage keeps the last successful result.

`@better-apps/attachments/client` keeps records' files and uploads in a store:

```ts
import { createAttachmentsClient } from "@better-apps/attachments/client"
import { attachmentsHttp } from "@better-apps/attachments/http"
import { createBetterAppsClient } from "better-apps/client"

const client = createBetterAppsClient<App>({ http: { attachments: attachmentsHttp } })
const attachments = createAttachmentsClient(client)
```

`attachments.load(subjectType, subjectIds)` [batches requests](../../core/better-apps/README.md#batching-record-loads)
for up to 20 records at a time. Each call waits only for the pages containing its records.

`@better-apps/attachments/react` has hooks over it, with no UI:

```tsx
import { attachmentsRepository, useDraftAttachments, useUpload } from "@better-apps/attachments/react"

const { files, detach, reorder } = attachmentsRepository.views.useAttachments({ subjectType: "invoice", subjectId })
const { upload, uploads, cancel } = useUpload({ subjectType: "invoice", subjectId })
const drafts = useDraftAttachments("comments.comment")
// drafts.add(files) while writing, then drafts.attachTo(comment.id) once the comment is posted.
```

- Uploads report `loaded` bytes as they go, through `XMLHttpRequest`, and `state`: `uploading`, `finishing`, `done`,
  `error` or `cancelled`. Announce them in the app, such as in a polite live region.
- `prepareUpload(file, target)` and `finishUpload(prepared)` on the client are the steps around the bytes, for an engine
  that sends them itself. [`@better-apps/uploadcn`](../../integrations/uploadcn/README.md) uses them to upload with
  [UploadCN](https://uploadcn.dev)'s engine and blocks.
- `attachmentsRepository.useAttachmentSettings({ subjectType })` loads the limits, for a file input's `accept`. Once
  loaded, files they refuse fail at once, without a call.
- `detach` and `reorder` show at once and roll back when the server refuses. Removing a file that's already gone, such
  as in another tab, counts as done. `applyEvent` loads a record again for an event from `toClientEvent`. `dehydrate`,
  `hydrate` and `reset` work as in the other features.
- `attachmentsRepository.views.useAttachments` reports a `writeError` only if the most recent `detach` or `reorder` on
  the current record fails. Starting another change, switching records or resetting the client clears the error.

## Tables

Run `better-apps generate` from [`@better-apps/cli`](../../tooling/cli/README.md) to add these to your schema:

- `btap_attachments_file` holds each file.
- `btap_attachments_attachment` puts files on records, with a unique place per record so `maxFiles` holds even when
  uploads finish together.
- `btap_attachments_removal` remembers removals for an hour, so each is reported once.
- `btap_attachments_move` holds where attachments expect each comments' thread they follow to be, by the thread's id,
  with a new `claim` each time a move takes it, until no move or deletion has written it for 30 days.

## Query repository

Use `createAttachmentsRepository<typeof app>().endpoints` from `@better-apps/attachments/query` in loaders and
`createAttachmentsRepository<typeof app>()` from `@better-apps/attachments/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
