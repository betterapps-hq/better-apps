# Collaborative Documents

**Implementation proposal for [Collaboration](spec.md).** Build the headless document engine for browser and server
callers. A person types locally, sees the change immediately and learns separately when it has been saved. Two people
can change the same paragraph without taking turns. A reconnect must recover the committed document and give every
outstanding edit a definite outcome or an explicit unresolved state.

Start with the [worked examples](#worked-examples) to see the expected results. Use the
[document protocol](document-protocol.md) to implement either side of the WebSocket and the
[storage contract](document-storage.md) for Yrs validation, transactions, checkpoints and recovery. The
[room implementation](implementation.md#room-implementation) owns admission, presence and socket scheduling.

## What gets built

One scoped record has one document generation and one schema. All fields in that document share read and write
permissions. Put fields with different permissions in different records. A document can outlive every open connection. A
roster, cursor, selection or typing signal disappears with its session.

```text
app transaction  →  local Y.Doc  →  ordered pending edits  →  room socket
                          ↑                                     ↓
                     peer updates                        room owner
                          ↑                                     ↓
                   committed change  ←  durable receipt  ←  validated Yrs candidate
```

The client owns speculative changes. The owner advances its document only after a successful storage transaction. The
sender receives a receipt. Other authorized subscribers receive the accepted delta. Both messages describe the same
revision. A server job uses the same write path. The first implementation has one outstanding network write per writer
and one storage commit in flight per room. Different rooms can commit concurrently.

Use the [tested Yjs and Yrs pairing](self-hosting.md) as the starting point. Keep Yjs in the optional
`@better-apps/collaboration/yjs` entry. The presence entry, app actions, protocol codec and storage adapters must work
without importing a browser document. Keep editor bindings, rendering, toolbars, format conversion and editor-specific
undo out of this effort. Durable browser storage, user-facing version history and editing leases remain
[optional capabilities](spec.md#optional-capabilities). A disconnected tab in this proposal retains its queue in memory
only.

## Author interface

Register the subject through [the feature declaration](spec.md#what-an-app-enables). The following TypeScript describes
the proposed exports. The feature infers `S` from `sharedFields` for the record's subject. The four declaration helpers
carry literal field kinds. A subject without shared fields has no document handle.

```ts
type Value = null | boolean | number | string | readonly Value[] | { readonly [key: string]: Value }
type Schema = Readonly<Record<string, "text" | "richText" | "map" | "array">>

interface TextEdit {
  readonly length: number
  insert(index: number, text: string): void
  delete(index: number, length: number): void
}

type Attributes = Readonly<Record<string, Value>>
type XmlInput =
  | { kind: "text"; text: string }
  | { kind: "element"; name: string; attributes?: Attributes; children: readonly XmlInput[] }
interface XmlChildren {
  readonly length: number
  get(index: number): XmlChild | undefined
  insert(index: number, children: readonly XmlInput[]): void
  delete(index: number, length: number): void
}
type XmlChild =
  | (TextEdit & {
      readonly kind: "text"
      format(index: number, length: number, marks: Attributes): void
    })
  | (XmlChildren & {
      readonly kind: "element"
      readonly name: string
      setAttribute(name: string, value: Value): void
      removeAttribute(name: string): void
    })
type Roots = {
  text: TextEdit
  richText: XmlChildren
  map: {
    get(key: string): Value | undefined
    set(key: string, value: Value): void
    delete(key: string): void
  }
  array: {
    readonly length: number
    get(index: number): Value | undefined
    insert(index: number, values: readonly Value[]): void
    delete(index: number, length: number): void
  }
}
type Fields<S extends Schema> = { readonly [K in keyof S]: Roots[S[K]] }
type Revision = bigint
type Saved = { generation: string; revision: Revision }
type Problem =
  | "denied"
  | "deleted"
  | "generation"
  | "schema"
  | "invalid"
  | "limit"
  | "conflict"
  | "expired"
  | "unavailable"
  | "local"
type Outcome =
  | { kind: "none" }
  | { kind: "unresolved" | "rejected"; sequence: bigint }
  | { kind: "committed"; sequence: bigint; saved: Saved }

type Read<T> = { state: "loading" | "missing" } | { state: "present"; value: T }
type View = {
  text: string
  richText: Uint8Array
  map: Readonly<Record<string, Value>>
  array: readonly Value[]
}
type Status = {
  canRead: boolean
  canEdit: boolean
  state: "loading" | "saved" | "saving" | "offline" | "blocked"
  confirmed: Saved | null
  pending: number
  outcome: Outcome
  recoveryAvailable: boolean
  problem: Problem | null
}
type Dispose = () => void
type Watch<S extends Schema> = { field: keyof S & string; path?: readonly (string | number)[] }

interface DocumentHandle<S extends Schema> {
  ready(): Promise<Saved>
  status(): Status
  snapshot(): Uint8Array
  recoverySnapshot(): Uint8Array | null
  read<K extends keyof S & string>(key: K): Read<View[S[K]]>
  entry<K extends { [P in keyof S]: S[P] extends "map" ? P : never }[keyof S] & string>(
    key: K,
    entry: string
  ): Read<Value>
  subscribe(change: () => void, watch?: Watch<S>): Dispose
  transact(change: (fields: Fields<S>) => void, options?: { group?: string }): void
  endGroup(): void
  undo(): boolean
  redo(): boolean
  flush(): Promise<Saved>
  discardPending(): Promise<Saved>
}
```

`documentOf(record)` returns the memoized handle from the optional entry. Bind it to a live `record.open()` reference.
The [React hooks](spec.md#headless-client-and-server-interface) acquire the same references and delegate to this
interface. `disabled` belongs to the room before document acquisition. Never construct a document to answer a presence
query. `status().canRead` and `status().canEdit` report this handle's effective permissions from admission. Both start
false. Notify on each change, including expiry. Read-only opens and blocked recovery set `canEdit` false. During
disconnection honor the last authorization only until its expiry. Then lock reads and writes until fresh admission. Keep
offline memory private. Confirmed revocation purges it.

```ts
const record = client.record({ subjectType: "page", subjectId: pageId })
const close = record.open()
const doc = documentOf(record)
try {
  await doc.ready()
  doc.transact(({ title, properties, blocks }) => {
    title.insert(title.length, " for review")
    properties.set("stage", "draft")
    blocks.insert(0, [{ id: "summary" }])
  })
  const saved = await doc.flush()
  showSavedRevision(saved.revision)
} finally {
  close()
}
```

This example uses the multi-field page from the feature declaration. Better Pages declares only `content: richText()`.
Its title and paragraphs belong to the same fragment. Code that tries to edit `title` on that declaration must fail type
checking.

- `ready()` requests content once and resolves at the first fully installed baseline. During a reconnect it waits for
  the next baseline. Reject permanent failure or disposal with a typed problem. `status()` returns an immutable
  snapshot. `confirmed` names the last contiguous committed revision the client has integrated. A successful open can
  still have outstanding writes.
- `snapshot()` returns a detached full Yjs update of the working copy, including unsaved changes. A caller can load it
  into a private document for reading. Refuse before readiness and after loss of read access. A server read returns
  committed bytes only. `read(field)` returns a detached view. For XML it returns a copy of the document update so a
  caller can resolve that root and retain item identities. `entry(field, key)` is restricted to maps. Before a baseline
  either read returns `loading`. An absent key returns `missing`. An explicit null returns
  `{ state: "present", value: null }`. Empty roots have their typed empty value. Reject unauthorized reads. A stable
  field handle delegates to these reads, `subscribe` and `transact`.
- `transact` is synchronous. It groups mutations, captures the emitted delta and returns after local application. Reject
  nesting, thenables, disposed handles and unavailable write rights. The callback receives short-lived operations over
  the declared Yjs roots. Keep mutable Yjs objects private. Invalidate these operations and every child handle on
  callback exit, including a throw. All network input is validated independently. A no-op emits no batch. `flush()`
  waits for the edits already queued when called. Resolve with their last receipt or the confirmed position if idle.
  Later edits cannot delay it. Reject on a permanent error, explicit discard or disposal. A transient disconnect leaves
  the wait pending.
- Notify each affected subscriber once per transaction after observers finish. Without a watch, include status changes.
  With a watch, invalidate on changes at or below the path, replacement of any ancestor, or a sequence edit that shifts
  the requested index. Invalidate every watch on document replacement. A disposer is idempotent. Read the initial
  snapshot after subscribing. Report a failing listener separately from the save result.
- Use UTF-16 code units for [text offsets](https://docs.yjs.dev/api/shared-types/y.text), item indices for sequences and
  exact strings for map keys. Reject offsets that split surrogate pairs. A JSON value is replaced as a unit. Change
  separate map keys for independently edited values. The first typed interface accepts plain JSON in maps and arrays.
  Rich text is an application-defined tree of XML elements and XML text. Validate the permitted shapes and attributes
  without an editor runtime.

### Validate before mutating

Use the same operations in `transact` and server `prepare`. Bind each operation to the current transaction. Check all of
its arguments before calling the underlying Yjs method. Propagate errors through the
[local failure path](#rejecting-an-optimistic-edit) even if a callback catches them. In `prepare` discard the temporary
document on any failure.

- Check safe nonnegative integers and bounds against the current length at each call. An insertion at the end is valid.
  For a deletion or formatting check both endpoints. Reject lone surrogates in every string, including keys and
  attribute values. Reject splitting a pair before Yjs can change it. For `A😀B`, offsets 1 and 3 are valid and 2 must
  fail. Apply this to plain and XML text.
- Validate and deep-copy plain JSON on entry and exit, including nested attributes and marks. Reject cycles, sparse
  arrays, nonfinite numbers, unsafe integers, accessors and non-JSON values. Treat keys as data. Mutating an object
  after `set` or a returned object after `get` must leave all replicas unchanged.
- Construct fresh `Y.XmlElement` and `Y.XmlText` instances from validated inputs. Text inserts use the surrounding marks
  according to Yjs. A null formatting value removes that mark. An element's child list uses node indices. Detached or
  deleted handles cannot mutate the document.

## Client lifecycle

Key the client cache by deployment, tenant, authenticated session, subject type and record ID. Use the generation from
the authorized welcome. Every tab has a separate writer. Never persist or share a Yjs client ID across tabs. Use a
[fresh Y.Doc](https://docs.yjs.dev/api/faq) on replacement. The owner binds its proposed client ID to an opaque writer
grant. The grant supplies retry identity. Authorization always comes from the app.

1. Acquire the room, check effective permissions and issue `OPEN` on the existing socket. Create the declared typed
   roots before applying bytes. An empty root need not occur on the wire. Do not seed locally. Wait for a complete
   `BASE` at one revision before exposing content. Buffer later deltas in order within the receive budget.
2. Observe [document updates](https://docs.yjs.dev/api/document-updates) once per handle. Copy each local update into a
   FIFO with its generation, writer, increasing sequence and exact bytes. Mark `saving` before notifying subscribers.
   Send the head immediately when writable. Keep the bytes through any ambiguous response.
3. Advance confirmed state through [ordered receipts and peer updates](document-protocol.md#revision-order). Apply
   incoming data with a private origin. Remote delivery must not create outgoing edits. Only a matching receipt can
   remove the head. Present `saved` when caught up, online and empty.
4. On loss of transport, mark `offline` and retain the working document, queue and undo in that session. Allow bounded
   local edits only while the last grant and app authorization are valid. On expiry pause editing. Reauthenticate,
   reconcile the same generation, then retry the original head. A tab reload loses unsaved memory. Warn before leaving
   with volatile work. Do not promise background delivery.
5. On the last close, retain a draining record while writes remain. A same-session reopen can reclaim it. When idle,
   detach observers, destroy the undo manager and document, release timers and leave the room. Announce blocked work
   through the session even after views unmount. Bound draining records against the same client memory budget. Refuse
   new work when the budget is exhausted. Never silently evict unsaved edits.
6. Sign-out, deletion and read revocation cancel callbacks, clear references, queues and undo, and reject waiters. Close
   the old stream. A session epoch on every completion prevents a stale async result from reaching a different user or
   generation. The app owns policy for recovery before a voluntary sign-out.

### Origins and undo

Use private object identities for transaction origins. They carry no authority.

| Origin                                    | Queue the emitted update        | Include in local undo         |
| ----------------------------------------- | ------------------------------- | ----------------------------- |
| Local callback                            | Once after a successful return  | Yes                           |
| Local undo manager                        | Once if it changed the document | Let the manager maintain redo |
| Baseline, remote commit or reconstruction | Never                           | Never                         |
| Unknown mutation of a live root           | Never                           | Block the handle and rebuild  |

Scope a [Y.UndoManager](https://docs.yjs.dev/api/undo-manager) to all declared roots and track only the local callback
origin. Use explicit `stopCapturing()` boundaries. Set the capture timeout to infinity and close before and after each
ungrouped call. Adjacent calls with the same nonempty group share a step until `endGroup()`, a new group, undo or redo.
Remote changes stay outside it. Undo and redo return whether an operation applied. Their deltas follow the same save
checks as typing. Closing a group never delays the network. Preserve the manager across a same-document reconnect.
Destroy it on replacement or disposal.

### Rejecting an optimistic edit

A thrown Yjs transaction can leave changes in the document. Collect the update in a private slot and publish it only
after the callback succeeds. On a throw, invalid local operation or oversized result, suppress that slot, freeze further
mutation and surface `blocked`. Never send the partial transaction. Block before starting a transaction if the pending
budget is exhausted. A full receive queue triggers a reconnect from the confirmed state.

A permanent server rejection can invalidate later edits that refer to the rejected structures. Freeze the entire
affected queue. Keep only policy-permitted local recovery data. Disable automatic upload and undo. Do not merge a clean
snapshot into the dirty document to remove rejected changes. Instead use the following recovery.

- On a terminal fault, reject outstanding flushes immediately with the problem and last known outcome. An interrupted
  sent batch is `unresolved` until a receipt or definitive negative result arrives. A denial on reconnect cannot
  establish whether an earlier attempt committed. Use `none` before a send or for a local failure with no pending
  network request. A definitive refusal of the first attempt gives `rejected`. A flush on a blocked handle rejects
  immediately. Status changes never settle a promise twice.
- When reading is still allowed, freeze a detached recovery snapshot if policy permits. Expose it only through
  `recoverySnapshot()` with `recoveryAvailable` set. Otherwise return null. Detach the dirty copy from normal reads.
  Show `loading` for those reads until a fresh read-only BASE is available. The handle stays blocked for writes. Never
  overlay a rejected paragraph onto the clean version.
- Use [writer retirement](document-protocol.md#failure-and-reset) to resolve the one possibly committed sequence even
  after loss of edit rights. Update `outcome` from RETIRED. A positive receipt removes only that head. A definitive
  negative leaves the rejected work isolated. An expired record leaves the outcome unresolved. Notify status
  subscribers. Fetch a clean BASE after the fence. With no unresolved or rejected work left, return to a clean read-only
  view. Do not restore write access implicitly.
- `discardPending()` explicitly abandons remaining local intent, including any unresolved outcome the app chooses to
  abandon. Require a confirmed fence, or no issued writer, then fetch a fresh baseline with the permitted rights. Clear
  the recovery copy, pending queue and undo. Replace the document atomically and invalidate watchers. Never silently
  replay old changes. Refuse while the fence cannot be confirmed.
- A lost read grant immediately erases all content and rejects waiters. Expose an unresolved outcome on the rejection if
  a send was interrupted. Do not request a receipt or protected copy after access loss. A permitted manual recovery
  creates a new transaction against an authorized document.

## Initial content and validation

The app registers optional `document` rules alongside `sharedFields` on a subject. Both run on the trusted app server.
The feature infers S from the same declaration used for the client. A presence-only subject cannot register them.

```ts
type RecordKey = { subjectType: string; subjectId: string; organizationId: string | null }
type DocumentRules<S extends Schema> = {
  initialize?: (record: RecordKey, fields: Fields<S>) => void
  validate?: (record: RecordKey, candidate: Uint8Array) => boolean | Promise<boolean>
}
```

A Better Pages declaration can use these rules without importing an editor.

```ts
const page = {
  sharedFields: { content: richText() },
  document: {
    initialize(_record, { content }) {
      content.insert(0, [
        { kind: "element", name: "title", children: [] },
        { kind: "element", name: "paragraph", children: [{ kind: "text", text: "Ship today." }] }
      ])
    },
    validate(_record, candidate) {
      return acceptsPageTree(candidate)
    }
  }
} satisfies { sharedFields: { content: ReturnType<typeof richText> }; document: DocumentRules<{ content: "richText" }> }
```

The initializer receives empty fields on a fresh server Y.Doc and follows the synchronous transaction rules. It may run
more than once under contention. Make it free of external side effects. Only the winning seed can become visible.
Omission means typed empty roots. `validate` receives a detached full binary candidate after structural validation,
including for initialization. `acceptsPageTree` represents the app's schema check. It opens a private copy, checks the
title, body, allowed attributes and marks, and returns a boolean. A false result rejects the proposed edit. A failed or
timed-out check makes the request unavailable and leaves committed state intact. Omission applies only the built-in
shape and quota checks. Bind changes to these rules to the
[generation and access checks](document-storage.md#access-before-initialization). The example omits the app's
independent admission and edit rules.

## Headless server operations

Bind `documents` to the authenticated request or a scoped service principal and a resolved subject. It uses the room
owner without adding a roster entry. These signatures use the same inferred fields as the browser.

```ts
type Change = {
  generation: string
  writer: string
  sequence: bigint
  bytes: Uint8Array
}
interface ServerDocuments<S extends Schema> {
  read(): Promise<Saved & { bytes: Uint8Array }>
  prepare(change: (fields: Fields<S>) => void): Promise<Change | null>
  commit(change: Change): Promise<Saved>
}

const documents = server.documents(context, { subjectType: "page", subjectId: pageId })
const change = await documents.prepare(({ properties }) => properties.set("stage", "reviewed"))
if (change) await documents.commit(change)
```

Read a consistent committed snapshot after authorization. For `prepare`, acquire a one-use writer for a fresh client ID,
open that snapshot in a temporary Y.Doc and capture one synchronous transaction. Release temporary state on every path.
Return `null` for a no-op. `commit` rechecks the actor, subject, rights, generation, grant and bytes through the same
[owner operation](document-storage.md#commit-a-change). Return the assigned revision. Concurrent user edits merge under
the same rules. A compare-and-set business action belongs in the owning app. Retain the exact prepared value across a
timeout. A retryable job stores it under its job identity before the first commit. Rerunning an arbitrary callback after
a lost reply could insert the same paragraph twice.

## Worked examples

Use a single `content` fragment containing a paragraph with one XML text node. All replicas apply the same seed update.
Fixtures use Yjs client IDs 1 for the seed, 11 for Ada and 22 for Ben. These IDs are for reproducible tests only.
Revision zero is the seeded state. Each example uses one generation. In the tables, quotes around inserted text preserve
spaces. Each writer starts at sequence one.

### Two writers change the same paragraph

Both start at `Ship today.`. Ada inserts `"it "` at offset 5. Ben independently inserts `" at noon"` at offset 10. Both
offsets refer to their local text before either sees the other.

| Event                                          | Ada sees               | Ben sees               | Durable head |
| ---------------------------------------------- | ---------------------- | ---------------------- | ------------ |
| Both open                                      | Ship today.            | Ship today.            | 0            |
| Both type before delivery                      | Ship it today.         | Ship today at noon.    | 0            |
| Ben's first change commits and messages arrive | Ship it today at noon. | Ship today at noon.    | 1            |
| Ada's first change commits and messages arrive | Ship it today at noon. | Ship it today at noon. | 2            |

After revision one Ada still has one unsaved edit. The owner merges her original bytes into revision one without
recalculating her offset. At revision two both queues are empty. Repeat with reversed commit order and compare the final
paragraph and deletion information. A fresh reader must see the same paragraph.

The following calls reproduce the two operations. Start both clients from the same committed bytes and pause network
delivery while they type. `paragraphText` checks the expected fixture shape before editing.

```ts
function paragraphText(content: XmlChildren) {
  const paragraph = content.get(0)
  if (paragraph?.kind !== "element" || paragraph.name !== "paragraph") {
    throw new Error("Expected a paragraph")
  }
  const text = paragraph.get(0)
  if (text?.kind !== "text") throw new Error("Expected a text node")
  return text
}

ada.transact(({ content }) => paragraphText(content).insert(5, "it "))
ben.transact(({ content }) => paragraphText(content).insert(10, " at noon"))
```

This fixture contains only one paragraph. An actual Better Pages document has a title before its body.

### A delete during a disconnection

Continue at revision two. Ada loses the connection while her grant is valid. She appends `" OK"` to her local paragraph.
Her second edit is pending. Ben deletes six UTF-16 units starting at offset 8, the text `"today "`. His second change
commits at revision three. He sees `Ship it at noon.`

1. Ben's deletion introduces no new client clock in this fixture. His state vector is unchanged. The higher revision
   still requires repair. Ada reconnects with revision two, her vector and her writer grant.
2. The owner's diff includes deleted ranges. Ada applies it with the remote origin. She sees `Ship it at noon. OK` with
   one unconfirmed batch. Applying it creates no extra upload.
3. Ada sends the original second batch. The owner commits at revision four. Ben sees `Ship it at noon. OK`. Drop Ada's
   receipt and stop the server.
4. On restart recover revision four. Ada reopens, integrates the baseline and retries the identical second batch. The
   stored receipt resolves her flush at revision four. There is one `" OK"` and no revision five. Repeat after
   compacting through four. Repeat with the crash before the transaction commits and expect one successful retry
   instead. In a separate run drop the replayed receipt while HEAD still reports four. The receipt deadline must trigger
   another retry and resolve the pending save without a new revision.

### Concurrent inserts at the same offset and local undo

Reset to a fresh copy of the seed. Ada inserts `"red "` at offset 5 while Ben inserts `"blue "` there. With the fixture
IDs both replicas give `Ship red blue today.` in either delivery order. The application cannot promise that alphabetical
order or wall-clock time wins. Ada undoes her own insertion. Once committed and delivered, both see the text
`Ship blue today.` Ben's operation remains. Redo is another local change.

### Rejection with dependent changes

Ada inserts a paragraph and then adds text inside it before the first save returns. The owner rejects the first change
after an edit permission is revoked. The second update refers to an element absent from the committed document. Ada
enters `blocked` with two affected changes. Ben receives neither. With read access and explicit discard, fence the
writer, open the authoritative copy and clear undo. Revoking read access instead clears local state immediately.

In a second run, commit the first change and lose its receipt before revocation. The old flush rejects with an
unresolved outcome. RETIRED reports the first committed revision under read authorization. The clean copy includes the
paragraph. The dependent edit stays isolated. With both the grant and receipt collected, the fence still prevents a late
write and the result stays unresolved.

## Implementation and acceptance

Build in order. Keep executable tests on the behavior of the eventual implementation. The linked protocol includes bytes
for a shared fixture.

| Deliverable                            | Observable acceptance                                                                                                                                                                                                                     |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field inference and local transactions | Invalid fields fail type checking. Text, maps, arrays and XML notify once per transaction. Missing keys and null differ. An async callback or throw never uploads a partial edit.                                                         |
| Binary interoperability                | Decode and encode the [fixture](document-protocol.md#shared-fixture) in TypeScript and Rust. Test UTF-16, combining marks, split surrogate attempts, XML attributes, text formatting, delete-only changes, empty roots and nested values. |
| Transactional owner                    | Run the [storage cases](document-storage.md#failure-tests) against SQLite and PostgreSQL. Confirm no publication before commit.                                                                                                           |
| Headless browser and server clients    | Run all four examples across two independent clients and a fresh reader. Add duplicate server jobs, unrelated subscriptions, same-session remount and sign-out during a load. Verify one socket and one copy of each edit.                |
| Failure and isolation                  | Reorder deliveries in the harness, drop the last notification, interrupt chunks and expire a writer. Revoke access mid-commit. Share a local record ID across tenants. No data or stale tickets cross scope.                              |
| Deployment qualification               | Exercise [capacity and recovery](scaling.md#capacity-and-release-checks) with real commits. Record input-to-peer delivery separately from save time, queue age, checkpoint cost and bytes per recipient.                                  |

For randomized traces, generate concurrent insert, delete, format, map and array operations from several valid replicas.
Preserve each writer's dependencies, vary arrival order across writers and inject retries. Compare authorized readers, a
fresh Yjs reconstruction and the Yrs owner after quiescence. Compare typed content, attributes, deletions, surviving
relative anchors and a subsequent edit. Keep failing seeds and minimal traces. A matching state vector alone is
insufficient. Include same-key map conflicts, deletion against an insertion, two simultaneous initializations, a blocked
queue and reopening a compacted document. Run these checks through the headless interface without an editor.
