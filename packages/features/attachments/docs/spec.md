# Attachments spec

`@better-apps/attachments` stores files and attaches them to records. It covers four uses:

- **Files on their own**, such as a person's or an organization's uploads with no record.
- **Files on another feature's record**, such as a comment. A file can be uploaded while the comment is still a draft,
  and attached once the comment is posted.
- **Files on any record an app declares**, such as an invoice.
- **Several files per record**, in an order people can change.

The bytes live in a storage adapter, such as [`@better-apps/storage-r2`](../../../adapters/storage-r2/README.md). The
feature keeps what it knows about each file in two tables, checks every read and write through the app's subject types,
and serves uploads and downloads from `app.handler`.

## Decisions to review

- **The storage slot is the feature's `storage` option**, not a core slot. Attachments is the only feature that stores
  files, so the `StorageAdapter` contract lives in this package, and `storage-r2` imports its types. When a second
  feature needs files, the contract moves to core as a slot next to `database` and `identity`.
- **Uploads go to R2 directly when the adapter can sign URLs, and through the Worker otherwise.** Both finish the same
  way, so the browser client doesn't care which one it got. See [Uploads](#uploads).
- **No signing library.** The R2 adapter signs S3 URLs with SigV4 query signing on Web Crypto, about a hundred lines,
  checked against AWS's published example. `aws4fetch` would do the same, but adding it needs a discussion.
- **Downloads always go through the Worker**, so every download is checked against the record's access at that moment.
- **Image previews are the app's to plug in**, through a `previews` option, such as with Cloudflare's Images binding.
  Without it, the original image is served.
- **The browser client has its own small upload queue and hooks**, and exposes the two steps around the bytes,
  `prepareUpload` and `finishUpload`, for an engine that sends the bytes itself, such as
  [UploadCN](https://uploadcn.dev)'s through [`@better-apps/uploadcn`](../../../integrations/uploadcn/README.md).
- **A signed upload address can't be revoked**, so attachments never trusts storage to hold what it confirmed. Downloads
  serve only bytes whose etag matches the one recorded when the upload finished, and a deleted file's row waits until
  its upload address has closed, so bytes that arrive late are deleted too.

## Core support

Uploads and downloads stream bytes, which JSON actions can't do. They're feature routes, declared with core's
`defineRoute`: a `path`, a `method` and a `handler` that receives the raw `request`, its parsed `url`, `params`, `db`,
`subjects`, `now`, `getActor()` and `waitUntil`.

- Attachments' routes live under the app's base path, beside the actions: `PUT` and `GET` of
  `/api/apps/attachments/files/:fileId/content`. An app's existing catch-all for the base path serves them.
- The upload route reads the request body itself, so `maxBodySize` doesn't apply.
- Responses pass through untouched, including streamed bodies, `206` and `304`.
- Reads pass the request to subject checks, so access a request carries, such as a share link's grant, reaches the
  record's files too: downloads, `listFiles` and `getFile`. Writes leave it out, so a grant never lets anyone add or
  remove files.

The routes emit no events: an upload finishes with the `completeUpload` action.

## Tables

In the database, each name starts with `btap_attachments_`, such as `btap_attachments_file`.

### `file`

One row per stored file.

| Field             | Type         | Holds                                                                                            |
| ----------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `orgId`           | string       | The organization the file belongs to, or `""` outside any.                                       |
| `owner`           | string, null | `user:{userId}` or `org:{orgId}` for a file kept on its own. `null` for a file kept by a record. |
| `createdBy`       | string       | The user who uploaded it.                                                                        |
| `name`            | string       | The file name, cleaned up: no folders or control characters, at most 255 characters.             |
| `contentType`     | string       | The media type, lowercased, such as `image/png`.                                                 |
| `size`            | number       | Bytes, stored as a bigint so files over 2 GB fit on every database.                              |
| `storageKey`      | string       | Where the bytes are in the storage adapter: `attachments/{id}`.                                  |
| `status`          | enum         | `pending` until its bytes are confirmed, `ready` after, `deleted` while its bytes are removed.   |
| `subjectType`     | string, null | For a file uploaded for records of one subject type: that type, whose limits it was checked by.  |
| `target`          | string, null | For a file uploaded straight onto a record: that record's id, linked once the upload finishes.   |
| `uploadTokenHash` | string, null | The SHA-256 of the token that lets the Worker route take its bytes. Cleared once it's uploaded.  |
| `expiresAt`       | date, null   | When an unfinished upload or an unattached draft is removed. `null` once something keeps it.     |
| `uploadClosesAt`  | date         | When its upload address stops taking bytes. A deleted file's row stays until an hour after this. |
| `etag`            | string, null | The stored bytes' etag when the upload finished. Downloads serve only bytes that still match it. |
| `createdAt`       | date         |                                                                                                  |
| `uploadedAt`      | date, null   | When its bytes were confirmed.                                                                   |

Indexes:

- `(owner, createdAt)` serves lists of a person's or an organization's own files, newest first.
- `(createdBy, status)` serves removing a person's drafts, and counting them against `maxDrafts`.
- `(status, expiresAt)` serves the sweep of expired files.
- `(status, uploadClosesAt)` serves the sweep of deleted files whose upload address has closed.

### `attachment`

One row per file on a record.

| Field         | Type   | Holds                                                                                           |
| ------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `fileId`      | string | The file, referencing `file.id`.                                                                |
| `orgId`       | string | The record's organization when the file was attached, or `""`.                                  |
| `subjectType` | string | The record, as a subject type, so a file follows its record's access.                           |
| `subjectId`   | string |                                                                                                 |
| `position`    | number | Its place in the record's order, from 0.                                                        |
| `slot`        | number | Which of the record's `maxFiles` places it takes. Unique per record, so the limit always holds. |
| `createdBy`   | string | Who attached it.                                                                                |
| `createdAt`   | date   |                                                                                                 |

Indexes:

- `(subjectType, subjectId, orgId, fileId)`, unique: a file is on a record once.
- `(subjectType, subjectId, orgId, slot)`, unique: no record holds more than `maxFiles`, even when two uploads finish at
  the same moment. This is how reactions hold `maxPerUser`.
- `(fileId)` serves a file's records.
- `(createdBy)` serves handing a person's attachments to another user.

`removal` remembers each attachment removed and each file deleted in the last hour, by its id. A second removal of the
same one, such as a person deleting a draft while the sweep removes it, fails with its events, so each is reported once.
Reactions does the same for its reactions.

`move` holds where attachments expect each comments' thread whose move or deletion they followed to be, keyed by the
thread's id: `toOrgId`, the organization of the move they're following, or `deleted`. `claim` is a new value each time a
move takes the row. `heldAt` is when a move or deletion last wrote it, and rows nothing has written for 30 days are
cleared as moves start or threads are deleted. See [Records that change](#records-that-change).

## Ownership

Every file is kept by something, or it expires:

- **A record keeps it** while it's attached there. A file uploaded for a record, or as a draft for one, is kept by one
  record at most, and its `orgId` is the record's organization: one uploaded onto a record takes the organization the
  record is in when the upload finishes, and a draft takes its record's when it's attached. When it leaves that record,
  it's deleted.
- **A person or an organization keeps it** when it was uploaded on its own: `owner` is `user:{userId}` or `org:{orgId}`.
  Without an `owner` in the upload, a file uploaded inside an organization belongs to it, and one outside any belongs to
  its uploader. Such a file stays until it's deleted, even when it's attached to records and taken off them again. It
  can be on several records at once, such as a logo on many invoices.
- **Nothing keeps it yet** while it's uploading, or while it's a draft waiting for its record. It has an `expiresAt`,
  and the sweep removes it after that. A draft's `orgId` is `""` until it's attached.

## Settings

```ts
attachments({
  storage: r2Storage({ bucket: env.FILES }),
  subjects: {
    invoice: {
      canUpload: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
      canModerate: ({ actor }) => actor.roles.includes("admin"),
      contentTypes: ["application/pdf", "image/*"],
      maxSize: 20 * 1024 * 1024,
      maxFiles: 10
    },
    [commentSubjectTypes.comment]: { contentTypes: ["image/*"], maxFiles: 4 }
  },
  standalone: {
    canUpload: ({ actor }) => actor.orgId !== null,
    canManage: ({ actor }) => actor.roles.includes("admin")
  },
  maxSize: 10 * 1024 * 1024,
  secret: env.ATTACHMENTS_SECRET
})
```

- `subjects` lists the subject types files can be attached to. The app or a feature must declare each one. For each:
  - `canUpload(args)` says who can add files to a record, reorder them, and take off the ones they attached. Everyone
    who can see it, by default, and for a public record, only people acting in its organization.
  - `canModerate(args)` says who can take anyone's files off a record. Nobody, by default, and only ever people acting
    in the record's organization, since a role from another one says nothing about it. Anyone who can see the record can
    take off the files they attached.
  - `contentTypes` lists the media types allowed, exactly or as `type/*`. Any, by default.
  - `maxSize` is the largest file in bytes. `maxFiles` is how many files one record holds, from 1 to 30: 10 by default.
- `standalone` allows files on their own, with no record. It's off without it.
  - `canUpload(actor)` says who can upload one. Everyone signed in, by default.
  - `canManage({ actor, orgId })` says who can delete an organization's files. Every member, by default. A person's own
    files are theirs alone.
  - `contentTypes` and `maxSize` work as above.
- `contentTypes` and `maxSize` at the top are the defaults for every subject type and for `standalone`. `maxSize` is 25
  MiB by default.
- `path` is where the routes are, `/api/apps/attachments` by default. Set it with the app's `basePath`.
- `baseUrl` is the origin of the URLs the actions return, such as for emails. Without it, they're paths on the same
  origin.
- `secret`, at least 32 characters, signs download URLs, so `<img src>` works for apps whose sign-in is a bearer token,
  and a link in an email works for a while. Without it, downloads need the request's own sign-in, such as a cookie.
- `uploadTtl` is how long an upload URL works, 15 minutes by default. `draftTtl` is how long a draft waits for its
  record, 24 hours by default. `downloadTtl` is how long a signed download URL works, an hour by default.
- `maxDrafts` is how many files one person can have uploading or waiting as drafts at once, from 1 to 1000: 50 by
  default. Deleted uploads count until their address closes, since it still takes bytes; files a record or an owner
  keeps don't count. The count comes after the new row is written, and an upload over the cap removes its row, so
  uploads started at once can't pass it together. At the cap, uploads that race can all be refused, and can be tried
  again.
- `previews` turns on image previews. See [Image previews](#image-previews).

Limits are checked when the upload starts, against what the browser declares, and again when it finishes, against what
storage holds. A file attached later is checked against its record's subject type again.

## Permissions

All of them go through subject types, so a file follows its record's access.

- **Seeing a file** needs one of:
  - a record it's on that the person can see, by `subjects.canViewMany`, in one call per subject type;
  - for a file kept on its own, being its owner, or a member of its owning organization;
  - for an unfinished upload or a draft, having uploaded it. Signed-out visitors see files on public records.
- **Seeing whose a file is** needs being signed in, and seeing the file without the request's own access. For visitors,
  and for people whom only a share lets in, `createdBy` and `attachedBy` are `null`, and so is an `owner` who is a user.
- **Uploading onto a record** needs someone who can see it and whom `canUpload` allows, when the upload starts and again
  when it finishes.
- **Uploading a draft** needs someone signed in. The draft is checked against its subject type's limits, but its record
  doesn't exist yet, so `canUpload` waits for the attach. `maxDrafts` bounds the bytes a person can store that way, one
  person at a time, so an app that lets anyone make accounts, such as anonymous guests, should limit how fast they're
  made.
- **Attaching** a draft needs its uploader. Attaching a file kept on its own needs someone who can see it. Either way
  the record must be one the person can see and `canUpload` allows, and the file must meet the record's limits, since a
  draft for one subject type can go on a record of another. A person's own files and drafts go on records in any
  organization, such as an anonymous guest's documents on a booking: a draft holds only its uploader's bytes, so
  attaching it moves no organization's data, and the person could upload the same bytes there directly. Anyone else's
  file, an organization's included, goes only on records in the organization it's in, and one in no organization only
  where its owner puts it.
- **Attaching from trusted server code** skips `canView` and `canUpload`, so it can attach to a record the person can't
  see yet, such as a booking it just created. Pass the person as `author: { type: "user", userId }` and it acts for
  them: only their drafts and the files they keep on their own, credited to them. Always do that when the file ids came
  from a browser, or anyone's draft id would do. Without an `author`, it attaches anyone's drafts, and files kept on
  their own only in their organization, credited to no one (`attachedBy: null`), so only `canModerate` takes them off.
  Attach when the person submits, not from a later job such as a payment webhook: a draft expires after `draftTtl`.
- **Taking a file off a record** needs the person who attached it, while `canUpload` allows them, or someone
  `canModerate` allows. So one rule says when a record's files can change: a locked record, such as a confirmed booking,
  keeps the files on it, even from the person who attached them, until a moderator takes them off. **Reordering** needs
  `canUpload` too.
- **Deleting a file kept on its own** needs its owner, or a member `canManage` allows. It comes off every record too.
- **Server code** that passes neither an actor nor a request is
  [trusted](../../../core/better-apps/README.md#trusted-calls): it reads and removes anything, and attaches as above. It
  can't upload, since a file is always someone's. With `actor: null`, it's a signed-out visitor, who sees only files on
  public records.
- A file someone can't see answers `NOT_FOUND`, as if it didn't exist.

Attachments declares a subject type for files, `attachments.file`, with these rules, so other features can attach to a
file, such as comments on a document. It [is restricted](../../../core/better-apps/README.md#subjects) unless its
organization keeps it, or it's on a record there that isn't restricted.

## Uploads

An upload takes three steps, the same for both ways of sending the bytes:

1. `createUpload({ name, contentType, size, ... })` checks the person and the limits, writes a `pending` row, and
   returns where to send the bytes: `{ file, upload: { url, method: "PUT", headers, expiresAt } }`.
2. The browser sends the bytes with that request.
3. `completeUpload({ fileId })` reads the stored object's size, type and etag from storage, checks them against the row
   and the limits, and marks the file `ready` with that etag. A file uploaded onto a record is attached in the same
   batch, after checking again that the person can see the record and `canUpload` allows them; if not, the upload is
   deleted. A mismatch deletes the bytes and answers `INVALID_INPUT`. Bytes that haven't arrived answer `CONFLICT`, and
   an upload that expired answers `NOT_FOUND`. It returns `{ file, attachment }`, `attachment` being where the file is
   on its record, or `null` for a draft or a file on its own. When two calls finish one file at once, one marks it ready
   and attaches it, and both return the same. So does finishing a ready file again, for someone who can still see it.

Where the upload is aimed:

- `subjectType` and `subjectId`: onto an existing record, such as an invoice.
- `subjectType` alone: a draft for a record of that type, such as a comment that isn't posted yet. Attach it with
  `attach({ subjectType, subjectId, fileIds })` once the record exists.
- Neither: a file on its own, with an optional `owner: "user" | "org"`. Needs `standalone`.

### Two ways to send the bytes

**Straight to R2, with a signed URL.** When the storage adapter can sign URLs, as `r2Storage` does with S3 credentials,
`upload.url` is a SigV4 presigned `PUT` to R2's S3 endpoint. The signature covers `content-type` and `content-length`,
so R2 refuses any other type or size. It works up to R2's single upload limit, about 5 GB, and the bytes never touch the
Worker. The bucket needs a CORS rule that allows `PUT` from the app's origin with those two headers. The S3 API works
only on the `r2.cloudflarestorage.com` endpoint, not on a bucket's custom domain.

**Through the Worker.** Without signing, as with Void's plain R2 binding, `upload.url` is the feature's own route,
`PUT {path}/files/{fileId}/content`, and `upload.headers` has an `Upload-Token`, which stays out of logs that keep
addresses. The token is random, and only its SHA-256 is stored, so the database never holds a working one. The route
checks the token, that the file is still `pending` and its URL hasn't expired, and that `content-type` and any
`content-length` match the row, then streams the body straight to storage. More bytes than the declared size answer
`PAYLOAD_TOO_LARGE`, and fewer answer `INVALID_INPUT`. A body without a length, such as a chunked one or one over
HTTP/2, is counted as it arrives, and stops at the declared size. Storage takes exactly the declared size too: the R2
adapter streams the body through a `FixedLengthStream`, which also gives the binding the known length it needs. It works
up to the Worker's request size limit: 100 MB on the Free and Pro plans.

Both ways send the same `PUT` with the same headers, so the browser client handles both alike and reports progress for
either. A file over those limits can't be uploaded.

## Downloads

`GET {path}/files/{fileId}/content` serves a file, and `HEAD` its headers. Its query takes `token` and `expires`, which
a signed URL has, `download` and `width`. A `download` that isn't `true` or `false`, or a `width` that isn't a number
above 0, answers `INVALID_INPUT`. Other fields are ignored, since what passes a link on may add its own. In the browser,
`fileUrl(url, { download, width })` adds them to a file's `url`, signed or not.

- **Who:** a `token` and `expires` in the query, signed with `secret` over the file's id and expiry, lets anyone with
  the URL download that one file until it expires. Without a valid token, or once it expired, the request's own sign-in
  is checked as for seeing a file, so a page left open past its URLs' expiry still works for someone signed in. A file
  that isn't `ready` answers 404, and so does one that someone can't see, or 401 when they aren't signed in.
- **Signed URLs:** `listFiles`, `getFile` and `completeUpload` return each file's `url`, signed when there's a `secret`,
  and `urlExpiresAt`, when it stops working without sign-in. Expiry is rounded up to the next `downloadTtl` boundary, so
  a page that loads twice gets the same URL, and the browser can cache it.
- **Bytes:** streamed from storage, with `ETag`, `Last-Modified`, `Content-Length` and `Accept-Ranges: bytes`. Storage
  is read on condition that its etag still matches the one recorded when the upload finished; bytes replaced since, such
  as through a signed upload address used again, answer 409 `CONFLICT` and aren't served. An `If-None-Match` with that
  etag answers 304 without reading storage. One `Range` answers 206; a range past the end answers 416. Several ranges
  are served as the whole file.
- **Safety:** `Content-Type` is the stored type, with `X-Content-Type-Options: nosniff`. Raster images, audio, video,
  PDF and plain text are served `inline`; everything else, including SVG and HTML, as `attachment`, so a file can't run
  script on the app's origin. `download=true` asks for `attachment` for any file. Every response but PDF's carries
  `Content-Security-Policy: sandbox`, so even an inline file has no access to the origin. The file name is sent in
  `Content-Disposition` as `filename*`, encoded per RFC 5987, with an ASCII `filename` fallback.
- **Caching:** `Cache-Control: private`, so shared caches never keep a file. A signed URL is kept until it expires.
  Without one, or past its expiry, the browser asks again each time with the etag, `no-cache`, so a file taken off a
  record, or one a person can't see after signing out, never comes from the cache; an unchanged file costs a `304`.

### Image previews

`width` asks for an image at a width in pixels. With a `previews` option, the route snaps the width up to one of
`widths`, by default 96, 256, 640, 1280 and 1920, and calls `transform({ file, object, width, request })` with the
stored object. The app returns a `Response`, such as from Cloudflare's Images binding:

```ts
previews: {
  transform: async ({ object, width }) =>
    (await env.IMAGES.input(object.body).transform({ width }).output({ format: "image/webp" })).response()
}
```

Only `image/png`, `image/jpeg`, `image/gif`, `image/webp` and `image/avif` get previews. Snapping keeps the number of
distinct transformations small, which matters for Images' pricing, billed by unique transformations. A preview's etag is
the file's etag and the width, so an `If-None-Match` answers 304 before storage is read or a preview made. `HEAD` checks
storage but makes no preview, so it leaves out `Content-Type` and `Content-Length`. Without `previews`, `width` changes
nothing and the original is served.

## Files that are never attached

- An upload that never finishes stays `pending` until its URL expires, after `uploadTtl`. It can't be finished after
  that, since it no longer counts toward `maxDrafts`.
- A draft that's never attached expires after `draftTtl`.
- A file that leaves its only record is marked `deleted` at once.

`app.api.attachments.sweep()` removes all of these, a page at a time: up to 100 files that are `deleted`, or whose
`expiresAt` passed over an hour ago, since an attach or a `completeUpload` that found one just in time may still be
under way. Each page marks the expired ones `deleted` in one batch with their `file.deleted` events, guarded by their
`expiresAt`, so a file is never deleted without its event. Then it deletes their bytes in one storage call, and their
rows and any attachments left pointing at them. A page that stops partway leaves nothing half done: either the batch
wrote the files and their events, and the next sweep deletes their bytes, or it wrote nothing. It returns `done`. Call
it a few pages a run from its own cron trigger, apart from `app.deliverEvents()`, since D1 allows 50 queries a Worker
invocation on the Free plan. A page takes up to about ten, not counting its events: when a feature subscribes to them,
such as to `file.deleted`, they're delivered in the same invocation, a few queries each, and any that don't fit stay in
the outbox for `deliverEvents`. A backlog, such as many drafts expiring at once, drains over the next runs.

A deleted file's bytes go at once, but its row stays `deleted` until an hour after `uploadClosesAt`, since a signed
upload address keeps working until it expires, and a slow upload that started in time may finish later still. The sweep
then deletes the bytes again, in case some arrived, and the row. Bytes that fail to delete are tried again the same way.

## Records that change

Attachments keep the organization of the record when they were attached. When a record moves to another organization,
its attachments stay hidden, and don't count toward its limit there, until server code calls
`app.api.attachments.moveSubject({ subjectType, subjectId, toOrgId })`, which moves the attachments and the files the
record keeps, in their order. Files kept on their own stay with their owner, and stay on the record.

`removeSubject({ subjectType, subjectId })` takes every file off a deleted record and deletes the files it kept.
`removeUser({ userId })` deletes a person's own files and drafts, and their uploads that haven't finished, including
ones for their organization. Files they attached to records stay with the records, including a draft an attach put on a
record while the removal was under way. These are server only. Each call does one page, removing up to 100 attachments
or moving up to 30, and returns `done`, so no request outgrows D1's limits of 100 bound parameters a statement and 50
queries a request; call again until `done` is `true`. A page whose batch fails, such as one that lost a race with
another removal, is read again.

`moveUser({ userId, toUserId })`, also server only, hands a person's files to another user: the files they keep on their
own, their drafts and unfinished uploads, and the attachments they made. Call it when one user becomes another, such as
from Better Auth's anonymous plugin `onLinkAccount`, so a guest who signs up mid-form can still attach their drafts. The
new user gets every right the old one had over those files: attaching, taking off and deleting them. So call it only
once the app knows both are the same person, and after the old session stops, since an attach the old user started after
the move fails rather than landing under them. It moves everything in one call, emitting `user.moved`, and returns
`{ files, attachments }`, how many files they uploaded and attachments they made.

With files on comments' threads or comments, attachments follow comments' events, as reactions do: a deleted comment or
thread loses its files, and a moved thread takes its and its comments' files along. Each delivery handles one page: up
to 100 attachments removed, reading at most ten lists of 90 ids to find them, or up to 20 moved in one batch, reading at
most five. A move's page is tried once, and one whose writes fail, such as on an attachment that landed meanwhile, waits
for the next run. A move's delivery stays under D1's 50 queries per request on its free plan, however big the thread.
What's left continues with attachments' own `cleanup.continued` event, emitted `{ later: true }` for the next
`app.deliverEvents()` run.

Attachments keep where they expect each thread they follow to be in `attachmentMove`: the organization of the move
they're following, or deleted. A move takes that place only when the thread is in its organization, since the move that
committed last is the one that put it there, whenever its event was emitted or arrives. So a move whose thread has moved
on, such as one whose delivery is retried after a newer move, never runs. Each claim writes the place again only while
it's still what the move read, so a move that read it before a newer move's claim, or the thread's deletion, fails, and
is refused when retried. A move continues only while it holds the place and the thread is still in its organization, so
an older move never undoes a newer one, and once a page of it runs while the thread is elsewhere, it stops for good.
Each page's batch also checks that its move still holds the place, so a newer move that lands while a page runs makes
the page's writes fail, and the older move stop, rather than undo the newer one's work. The batch carries everything the
page writes: the moved attachments, the files' new organization and the attachments withdrawn for want of a free place,
with their events. The thread's deletion takes the place, which stops a move even to no organization, since that move
can't tell a deleted thread from one without an organization, for as long as the row is kept. Two moves to the same
organization share the place, so when a thread moves away and back before the older move's next page runs, both run. A
comment deleted during a move doesn't stop it, since the comment's own removal takes its files. A comment deleted while
a file is attached to it can't keep the file: `attach` checks the record again after it's written and takes the file
back off when the record went away meanwhile.

## Events

- `file.uploaded` once a file's bytes are confirmed, with the file.
- `file.deleted` when a file is removed, with why: `deleted` by a person, `detached` from its only record, its record
  `subjectRemoved`, its uploader `userRemoved`, or `expired`.
- `attachment.added` and `attachment.removed`, with the record, its organization, the attachment and the file.
  `attachment.removed` says why: `detached`, `moderated`, `fileDeleted`, `subjectRemoved`, `userRemoved` or `withdrawn`.
  Removals of many at once are marked `bulk`.
- `attachments.reordered` when a record's order changes.
- `subject.changed` for each record a page of a bulk removal touched, `subject.moved` for each record a page of a move
  touched, and `subject.removed` and `user.removed` once those finish. `user.moved` when `moveUser` hands a person's
  files to another user.
- `cleanup.continued`, attachments' own, for cleanups that continue in the next run.

The file in an event has no `storageKey`, `etag` or `uploadTokenHash`, which only attachments and the storage use.

A draft's `file.uploaded` carries `orgId: ""`, and it joins an organization in its `attachment.added`, so count an
organization's files from attachment events rather than `file.uploaded`.

`toClientEvent({ event, viewer })` and `toClientEvents({ event, viewers })`, server only, turn an event into what a
browser may see: `{ id, type: "subject.changed", subjectType, subjectId }` for any change to a record's files that the
viewer can see the record of, so the browser loads the record again. Files change rarely, so one kind of client event is
enough.

## Actions

A file is one thing from the moment its upload starts, `pending` and then `ready`, so there's one collection, `/files`.
The feature's own address reads the files on many records at once, and each of those also says where it is on the record
and who put it there: `attachmentId`, `position`, `attachedBy` and `attachedAt`.

Paths start at `/api/apps/attachments`, so `/` is that address itself. Server code calls the same actions as
`app.api.attachments.<action>`. The [OpenAPI file](../../../../api-reports/better-apps-attachments.openapi.json) has
every field and answer.

| Action           | Address                                                  | Input                                                           | Returns                               |
| ---------------- | -------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------- |
| `listFiles`      | `GET /`                                                  | `{ subjectType, subjectIds }`, up to 20 ids                     | `{ files }`                           |
| `listOwnFiles`   | `GET /files`                                             | `{ owner: "user" \| "org", cursor?, limit? }`                   | `{ files, cursor }`                   |
| `createUpload`   | `POST /files`                                            | `{ name, contentType, size, subjectType?, subjectId?, owner? }` | `{ file, upload }`                    |
| `upload`         | `PUT /files/:fileId/content`                             | the bytes, with an `Upload-Token` header                        | nothing                               |
| `completeUpload` | `PUT /files/:fileId/completion`                          | `{ fileId }`                                                    | `{ file, attachment }`                |
| `getFile`        | `GET /files/:fileId`                                     | `{ fileId }`                                                    | `{ file }`                            |
| `download`       | `GET /files/:fileId/content`                             | `token`, `expires`, `download` and `width`                      | the bytes                             |
| `deleteFile`     | `DELETE /files/:fileId`                                  | `{ fileId }`                                                    | nothing                               |
| `attach`         | `POST /subjects/:subjectType/:subjectId/files`           | `{ subjectType, subjectId, fileIds }`                           | `{ files }`                           |
| `detach`         | `DELETE /subjects/:subjectType/:subjectId/files/:fileId` | `{ subjectType, subjectId, fileId }`                            | nothing                               |
| `reorder`        | `PUT /subjects/:subjectType/:subjectId/file-order`       | `{ subjectType, subjectId, fileIds }`                           | nothing                               |
| `getSettings`    | `GET /settings`                                          | `{ subjectType? }`                                              | `{ contentTypes, maxSize, maxFiles }` |

`upload` and `download` are the routes, at the `path` option. `sweep`, `removeSubject`, `moveSubject`, `removeUser`,
`moveUser`, `toClientEvent` and `toClientEvents` are server only.

- `listFiles` returns each record's files in order, by the record's id: a list, or `null` when the record doesn't exist
  or the caller can't see it.
- `listOwnFiles` pages a person's or an organization's own files, newest first. Pass a page's `cursor` for the next one;
  it's `null` on the last.
- `getSettings` returns the limits, for a picker's `accept` and checks before sending.
- A file's `owner` is `{ type: "user" | "org", id }`, or `null` for one a record keeps, and its `orgId` is `null` when
  it's in no organization.
- `attach` returns every file in `fileIds`, in that order. One that's on the record already stays where it is.
- `deleteFile` also cancels an upload or a draft of the caller's. It answers `CONFLICT` for a file a record keeps, to be
  detached instead, also when an attach or a finish put it there meanwhile: it takes an unfinished upload only while
  it's still pending.
- `reorder` writes every file's position in one batch, so when two people reorder a record at once, it ends in the order
  of whichever saves last.
- `detach` and `deleteFile` answer `NOT_FOUND` for a file that isn't there, such as the second time.

### Errors

Errors are `AttachmentsError`s:

| Code                | Status | When                                                                                                                                                                                                   |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `UNAUTHENTICATED`   | 401    | Nobody is signed in                                                                                                                                                                                    |
| `FORBIDDEN`         | 403    | `canUpload`, `canModerate` or `canManage` refuses, or `deleteFile` is about someone else's file                                                                                                        |
| `NOT_FOUND`         | 404    | The file or record doesn't exist, or the caller can't see it. The upload expired, or its token is wrong                                                                                                |
| `INVALID_INPUT`     | 400    | A type, name or file that doesn't fit, or a field the call doesn't take                                                                                                                                |
| `PAYLOAD_TOO_LARGE` | 413    | Past `maxSize`, or more bytes than `createUpload` was told                                                                                                                                             |
| `LIMIT_EXCEEDED`    | 400    | Past `maxFiles` or `maxDrafts`                                                                                                                                                                         |
| `CONFLICT`          | 409    | Bytes that haven't arrived, a draft that expired or another record took first, deleting a file a record keeps, `reorder` without every file on the record, or bytes replaced after they were confirmed |

## In the browser

`@better-apps/attachments/client` keeps each record's files and the uploads under way in a store, with no server code:

```ts
const client = createBetterAppsClient<App>({ http: { attachments: attachmentsHttp } })
const attachments = createAttachmentsClient(client)
await attachments.load("invoice", ["inv-1"])
const file = await attachments.upload(input.files[0], { subjectType: "invoice", subjectId: "inv-1" })
```

- `load(subjectType, subjectIds)` batches loads of the same tick, up to 20 records a call, or fewer when their ids are
  too long for one address.
- `prepareUpload(file, target)` checks the file against the loaded limits and calls `createUpload`, and
  `finishUpload(prepared)` calls `completeUpload` and adds the file to its record's list. They're the two steps around
  the bytes, for an engine that sends them itself, such as [UploadCN](https://uploadcn.dev)'s through
  [`@better-apps/uploadcn`](../../../integrations/uploadcn/README.md). `finishUpload` needs only the prepared file's id
  and target, which an engine can keep between attempts.
- `upload(file, target)` runs the three steps. It sends the bytes with `XMLHttpRequest`, for progress, or with `fetch`
  where there's none, and takes a `transport` for tests. `uploads[id]` holds
  `{ name, size, loaded, state, error, file }` while it runs, `state` being `uploading`, `finishing`, `done`, `error` or
  `cancelled`. `startUpload` does the same and returns the upload's id at once. `cancel(id)` stops one and deletes what
  the server knew of it. A file the limits from `loadSettings` refuse fails at once, without a call.
- Each record's list is what the server last said, in its order, with this tab's writes still under way on top. Loads
  replace what the server said. A saved write changes it as the server did: an upload that finishes goes in at the place
  the server saved it, so uploads that finish together keep the server's order whichever answer lands first; a saved
  `detach` or `deleteFile` takes the file out, and a saved `reorder` puts the list in that order. `attach` loads the
  record again once it's done.
- `detach` and `reorder` show at once, on top of the server's list, and a refused one leaves the server's list showing.
  A `detach` or `deleteFile` of a file that's already gone counts as done. A record's reorders go to the server one
  after another, so it keeps the last order asked for.
- Every write and event moves the record's version on, when it starts and when it settles, so an answer from a load that
  went out before is dropped and the record loads again.
- `applyEvent` takes events from `toClientEvent` and loads the record again. `dehydrate`, `hydrate` and `reset` work as
  in the other features. `reset` cancels calls under way, which reject with `ABORTED`, and a call it can't cancel, such
  as `finishUpload` with its own signal, changes nothing when it settles, so the previous person's files never come back
  into the store.

`@better-apps/attachments/react` has hooks, with no UI:

- `useAttachments(subject)`: `{ files, state, error, detach, reorder, isPending }`, loaded on first use. Records that
  mount together load in one call. A record with signed URLs loads again a minute before the first expires, while it's
  shown.
- `useUpload(target)`: `{ upload(files), uploads, cancel, dismiss }` for a record that exists, or files on their own.
- `useDraftAttachments(subjectType)`: for a composer. `add(files)` uploads drafts, `uploads` shows them, `remove(id)`
  cancels or deletes one, `attachTo(subjectId)` attaches the finished ones once the record is saved, and `clear()`
  empties the composer.
- `useAttachmentSettings(subjectType)`: the limits, for a picker's `accept`.

Apps announce progress and errors themselves, such as with a polite live region for progress and an alert for a failure.
The example app shows one way.

## Storage adapters

```ts
interface StorageAdapter {
  id: string
  put(key, body, { size, contentType }): Promise<StoredObject>
  get(key, { range?, etagMatches? }): Promise<StoredBody | StoredObject | null>
  head(key): Promise<StoredObject | null>
  delete(keys): Promise<void>
  /** Signs a direct upload. Adapters that can't leave it out, and uploads go through the Worker. */
  createUploadUrl?(key, { contentType, size, expiresIn }): Promise<{ url; headers }>
}
```

- `get` with an `etagMatches` that isn't the object's etag returns the object without a body, so bytes replaced after an
  upload finished are never served.
- `delete` takes many keys at once; R2 takes up to 1000 in one call.

Two adapters:

- **`r2Storage({ bucket, s3? })`** in `@better-apps/storage-r2` wraps an R2 binding, such as Void's `void/storage`. With
  `s3: { accountId, accessKeyId, secretAccessKey, bucketName }`, it also signs direct uploads. The keys need only object
  read and write on that bucket.
- **`memoryStorage()`**, exported from `@better-apps/attachments`, keeps objects in memory, for tests and demos. It
  implements `createUploadUrl` only when asked, `memoryStorage({ signedUploads: true })`, so tests cover both ways.
