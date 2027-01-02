# Collaboration

`@better-apps/collaboration` gives each record a room for presence, a shared document, or both. The app owns record
access. The room owns revisions and receipts. Run the [Rust server](../../../servers/collaboration/README.md) with
SQLite for one process or PostgreSQL for [multiple replicas](../../../docs/collaboration/replicas.md). On Cloudflare,
bind a SQLite Durable Object per room with `@better-apps/collaboration/cloudflare`. See
[the Better Pages deployments](../../../demos/better-pages/hosted.md).

## Use a deployment provider

When the app sets a provider, omit `host` to let it supply the room service. A presence-only subject needs no shared
fields or Yjs client. The invoice app checks membership through its subject registry.

```ts
import { collaboration } from "@better-apps/collaboration"

const rooms = collaboration({ subjects: { invoice: { presence: true } } })
```

Add `rooms` to `createBetterApps({ name, provider, identity, subjects, features: [rooms] })`. Planning requires no
credentials. AWS and Azure run the room server alongside the app and use managed PostgreSQL for coordination. Cloudflare
binds a SQLite Durable Object per room and creates a Worker secret for participant identities. The public connection
route accepts same-origin WebSocket upgrades. The app issues tickets after checking record access.

## Supply a room host

```ts
import { collaboration, roomHost } from "@better-apps/collaboration"

const host = roomHost({
  origin: "http://127.0.0.1:8091",
  secret: process.env.COLLAB_SECRET!,
  deployment: "example",
  colors: ["rose", "teal", "orange", "blue", "plum", "olive", "slate"]
})

const rooms = collaboration({
  host,
  subjects: {
    invoice: { presence: true },
    page: {
      presence: { cursors: { maxConnections: 25 }, typing: { maxConnections: 50 } },
      sharedFields: { title: "text", content: "richText", properties: "map", blocks: "array" },
      canEdit: ({ actor, subjectId }) => pages.canEdit(actor, subjectId),
      document: {
        initialize(_record, fields) {
          fields.title.insert(0, "Ship today.")
        }
      }
    }
  }
})
```

Register `rooms` in `createBetterApps` with the app's identity and subjects. The app's `pages.canEdit` checks a write.
Joining checks subject visibility and any `canJoin` rule. Public subjects require explicit admission. Shared access
requires `canJoinWhenShared` and an identified visitor. Shared visitors only observe. The server resolves names from
identity. By default participant IDs are scoped to a room. Set `shareUserIds` only if every reader can see member IDs. A
tab ID carries no authority.

### Control who appears and what they send

Visitors watching a shared link stay hidden and cannot publish or edit. Anonymous members also stay hidden unless the
app explicitly returns true from `canPublish`. An admitted member still needs `canEdit` to write. A signed-in member
with `canPublish` set to return false stays visible. Their edit permission is independent. Direct users of the trusted
host can set `hidden: true` on admission for a private, read-only guest. A hidden viewer can cause a cursor stream to
start. The writer learns that a recipient exists, without a name or ID.

Supply an optional palette of color tokens or six-digit hex values to `roomHost`. Use the room snapshot's `color` for
yourself and each participant's `color` for their avatar and pointer. Both are null without a palette. The same
signed-in member gets the same color across rooms in an organization as long as the deployment, secret and ordered
palette stay the same. People can share colors. Use the room-scoped `person` value to distinguish them.

Set `cursors`, `typing`, `selections` or `metadata` to true to enable that signal at any size, or give it an inclusive
`maxConnections` limit. In this example, the 26th visible connection pauses cursors. Typing continues through 50. Each
visible tab counts once. Hidden viewers and document-only jobs do not count. All grants for a room must agree on its
signal settings. The owner clears paused values from the roster. The client keeps the latest local values and sends them
when the room shrinks, including a full cursor position. Edits and admission continue at every size.

### Initialize and validate records

The optional initializer runs when preparing a grant. Keep it synchronous and free of side effects. The store picks one
seed for each new document. All fields share the record's read permission. Use a separate record for restricted data.

`document.validate(record, bytes)` checks a candidate Yjs snapshot. `validateMetadata(record, value)` can enforce a
schema for custom presence metadata. When using either, open `host.validate(subjects)` with the same declarations on the
trusted app server. Wait for the socket to open before serving requests and supervise it on disconnect. Connect directly
to each replica. Each replica accepts one active validation stream. If unavailable, validation fails closed. Avoid
expensive callbacks.

## Open a record

For presence use `/client` and the corresponding signal declarations. Import `/yjs` for documents. Bring Yjs 13.6.33 for
documents and React 19 for the optional hooks. Keep the host secret and the admission rules on the app server.

```ts
import { createCollaborationClient } from "@better-apps/collaboration/client"
import { documentOf, text, richText, map, array } from "@better-apps/collaboration/yjs"

const client = createCollaborationClient({
  subjects: {
    page: {
      presence: { cursors: true, typing: true },
      sharedFields: { title: text(), content: richText(), properties: map(), blocks: array() }
    }
  },
  async connect({ subjectType, subjectId, tab }) {
    const root = "/api/apps/collaboration/subjects"
    const url = root + "/" + encodeURIComponent(subjectType) + "/" + encodeURIComponent(subjectId) + "/tickets"
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tab })
    })
    if (!response.ok) throw new Error("Could not join this page.")
    return response.json()
  }
})

const room = client.record({ subjectType: "page", subjectId: "launch" })
const doc = documentOf(room)
const leave = room.open()
try {
  await doc.ready()
  if (doc.status().canEdit) {
    doc.transact(({ title, properties }) => {
      title.insert(title.length, " OK")
      properties.set("stage", "review")
    })
    const saved = await doc.flush()
    console.log(saved.revision)
  }
} finally {
  leave()
}
```

### Reconnecting without flicker

Both `room.snapshot()` and `useCollaboration(room)` expose the same state. Draw avatars and cursors from
`visibleOthers`, keyed by `person`. Show the reconnecting message only while `showReconnecting` is true.

```tsx
const { visibleOthers, showReconnecting } = useCollaboration(room)
return (
  <>
    {visibleOthers.map(({ person, name, cursor }) => (
      <Collaborator key={person} name={name} cursor={cursor} />
    ))}
    {showReconnecting && <span role="status">Reconnecting…</span>}
  </>
)
```

For up to two seconds after a disconnect the client keeps the last avatar names and cursor positions visible. Fresh
positions replace them immediately. If the connection is still down at two seconds the client clears those visuals and
signals the warning. Retries share the deadline. Leaving the record, losing access or receiving a different generation
clears retained positions.

Use `connection` and `others` for the actual socket and live roster. They change immediately. The grace period does not
delay document status updates or save receipts. The app supplies the avatar and cursor rendering.

`room.update` publishes activity. `room.move` accepts a normalized cursor or `null` to clear it. Pass incoming points to
`smoothCursor(draw)` for adaptive rendering. Cursor movement stops without another participant. Close each subscription
and call `client.dispose()` on sign-out.

A record shares a socket and document across simultaneous opens. `useCollaboration(room)` and `useDocument(room, doc)`
from `/react` acquire and release their own references. Keep handles stable while mounted. Reacquire the record from the
client after final release.

## Saving and recovery

`doc.read` distinguishes loading from a value. `doc.entry` also distinguishes a missing map key from null.
`doc.subscribe(listener, { field, path })` narrows updates. A rich-text read returns snapshot bytes. Decode those in a
separate Yjs document. After a rejected write, `ready()` resolves once the server supplies an authorized read-only copy.
Pending writes still fail `flush()`. For a live copy, pass a fresh Y.Doc to `doc.bind(copy)` after `ready()` and call
the returned function before destroying the copy. Bind one copy per record handle. Unsent updates from that copy can
share one batch behind an outstanding receipt. A flush sets a batch boundary. Editor-specific packages remain separate.

Transactions are synchronous. Text offsets use UTF-16. Inputs for map values and array elements must be JSON values. Use
`undo()` and `redo()` for local changes. A group label joins consecutive transactions until `endGroup()`. `flush()`
waits for the submitted batch. It returns the generation and a bigint revision. Connection state alone cannot tell you
that a change is saved.

Use Yjs 13.6.33 for document clients and trusted jobs. Its automatic formatting cleanup can delete marks outside a
submitted batch. The client suppresses that cleanup on incoming updates and tracks text changes at the text node. Run
the document and live convergence tests before changing the Yjs version.

The pending queue lives in memory. Reconnect retries the same bytes and writer identity. A rejected batch blocks
dependent edits. Inspect `status().outcome` and `recoverySnapshot()` while authorized. After a clean read and retirement
of the rejected writer, `discardPending()` explicitly drops the pending work. Closing the page can lose uncommitted
changes.

For a server job, use `serverDocuments({ fields, admit })` from `/server`. The trusted `admit` callback must recheck the
requesting actor and issue a document-only grant for that record. `read()` returns committed bytes. `prepare(run)`
returns a change or null. Retain the prepared change and retry `commit(change)` with that exact value. Treat an
uncertain outcome as unresolved until a receipt confirms it.

Before changing permissions, call `host.fence(record)` and retain its result. This blocks the current generation's
access and disconnects participants. Apply the app's change, then call `host.finish(pending)` to require fresh
admission. Use `host.finish(pending, true)` for permanent deletion. If the application stops between steps, inspect
`host.pendingFence(record)` and reconcile the app's change before finishing. The app must coordinate these operations
with its own database. A deleted room remains tombstoned.

See the [server routes and tests](../../../servers/collaboration/README.md) and
[single-server measurements](../../../docs/collaboration/single-server.md).
