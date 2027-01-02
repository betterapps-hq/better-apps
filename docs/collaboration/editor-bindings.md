# Editor integration design

An editor should join the document its page already has open. Today the
[headless client](../../packages/features/collaboration/README.md) offers transactions, snapshots and subscriptions. The
interfaces below are a proposal for a separate implementation. No editor package ships with Collaboration.

## Choose the boundary

Use one field binding per mounted view and a small adapter for each editor. The binding borrows the record's existing
document. The adapter translates the editor's native changes, selections and lifecycle. The app decides what a valid
page looks like and who may edit it.

This follows the separation between a
[room-scoped Yjs provider](https://liveblocks.io/docs/api-reference/liveblocks-yjs) and native integrations such as the
[Tiptap extension](https://liveblocks.io/docs/api-reference/liveblocks-react-tiptap) and
[Lexical plugin](https://liveblocks.io/docs/api-reference/liveblocks-react-lexical) in Liveblocks. Each editor keeps its
own public API. Only the field and session lifecycle need a shared contract.

| Owner                                   | Responsibilities                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Collaboration client                    | Admission, the shared WebSocket, participant roster, presence delivery, reconnects and the last visible cursor positions.               |
| Collaboration document                  | Live Yjs roots, transaction origins, bounded pending work, local undo, committed revisions, validation outcomes and recovery.           |
| Field binding in the optional Yjs entry | Acquire one record reference, check field type, attach the adapter after admission and invalidate it when the backing document changes. |
| Editor package                          | Native extension or plugin, rendering, editor schema, selection conversion and keyboard commands. Only this package imports the editor. |
| App                                     | Authorization, initialization, content validator, comment policy, search projection and which editor to mount.                          |

A presence-only consumer imports neither Yjs nor an editor. The Rust server and deployment providers know the field
schema and document protocol. They do not need to know which editor generated an allowed change.

## Proposed interface

Keep the app-facing call specific to each integration. For example, an app could pass `{ room, field: "content" }` to a
Tiptap extension. The extension would implement this narrower contract inside its package.

```ts
import type { Schema } from "@better-apps/collaboration"
import type { RecordHandle } from "@better-apps/collaboration/client"
import type { Status } from "@better-apps/collaboration/yjs"
import type * as Y from "yjs"

type Roots = { richText: Y.XmlFragment; text: Y.Text }
type Kind = keyof Roots
type FieldOf<S extends Schema, K extends Kind> = {
  [F in keyof S]: S[F] extends K ? F : never
}[keyof S] &
  string

interface EditorSession<K extends Kind> {
  readonly root: Roots[K]
  status(): Status
  edit(write: (root: Roots[K]) => void, group?: string): void
  endGroup(): void
  undo(): boolean
  redo(): boolean
}

interface EditorAdapter<K extends Kind> {
  readonly kind: K
  attach(session: EditorSession<K>): {
    setEditable(allowed: boolean): void
    destroy(): void
  }
}

declare function bindEditor<S extends Schema, K extends Kind>(
  room: RecordHandle<S>,
  field: FieldOf<S, NoInfer<K>>,
  adapter: EditorAdapter<K>
): () => void
```

Infer the kind from the adapter. Check it again against the admitted schema before passing out a root. A plain-text
adapter takes only a text field. A rich-text adapter takes only an XML fragment. A map or list needs its own UI. Editors
with a different root format require an explicit design for that format. Never reinterpret saved bytes based on the
installed plugin.

The root is a borrowed, mutable Yjs object for a trusted integration. TypeScript cannot enforce how a plugin uses it.
Keep it inside the adapter and out of application state. Do not hand out a second document, socket or save method.
Status and save controls outside the editor continue to use `documentOf(room)` and `useDocument`.

## Mount and release

1. Validate the field, acquire `room.open()` once and subscribe to the existing document handle. Use the same cached
   handle as the surrounding page. Return a disposer immediately so unmount during loading can cancel attachment.
2. Wait for an authorized baseline. Attach once to its live root and set initial editability before exposing the editor.
   Keep a private token for the backing document instance. A generation alone cannot identify a replacement after
   recovery. Ignore callbacks for old tokens, including a late async editor mount.
3. On a brief disconnect keep the view, selection and undo stack. Continue edits while document authorization permits
   them and the queue has capacity. Use the room's display grace period for warnings. Never show an unconfirmed edit as
   saved. Acknowledgment changes status without replacing the document.
4. On write revocation, immediately disable commands and follow the document's pending-change recovery. On lost read
   access, clear the view, selections and retained references immediately. A blocked or replaced document invalidates
   the binding before the old root is destroyed. Only attach again after the new authorized baseline is ready.
5. On release, invalidate the token, remove listeners, destroy this editor binding and release its record reference.
   Repeated release is safe. Closing one view must leave another view and any pending save intact. If setup throws,
   unwind the acquired resources. Only the document owner destroys shared Yjs state.

## One path for edits

- A local change runs synchronously inside `session.edit`. The document checks permissions, queue limits, binding
  identity and the selected root before publishing one captured update. Reuse the document's transaction engine, private
  origin and undo manager. A thrown callback, asynchronous mutation or write to a different root blocks the change and
  triggers recovery. Yjs transactions cannot roll back a partially applied mutation.
- Observe native plugin writes during the first integration spike. Verify the editor can place every write inside the
  controlled transaction, including paste, composition, normalization and undo. An unrecognized mutation outside that
  boundary must stop the binding and rebuild from authorized state. Do not treat every local Yjs update as an authorized
  edit. If a library cannot wrap its writes, implement a dedicated transaction bridge before enabling it.
- A remote commit renders through the existing root. It never becomes a local batch or undo entry. A native observer
  must not generate extra formatting deletes when reading a Yjs event. Check the complete formatting on every character
  after concurrent edits. The pinned Yjs behavior is covered by the
  [document tests](../../packages/features/collaboration/src/document.test.ts).
- Route undo and redo through the document's existing history and disable duplicate editor history. End typing groups at
  explicit boundaries such as a paste, selection jump or blur. A group changes undo granularity only.
- Keep the server's subject schema and content validator authoritative. A queued write may still be rejected during a
  role change. Show the document's recovery choices to an authorized author without broadcasting the rejected draft.

## Better Pages as the first consumer

Use a space room for activity and one page room for presence and a rich-text `content` field containing title and body.
Initialize sample content once through the document initializer. An editor mounting on an empty page must never insert
its own seed. Derive list titles and search text from committed revisions.

Map the native caret and selection endpoints to Yjs relative positions in the current fragment. Send through the room's
selection signal, clear on blur and ignore positions that cannot resolve in the active document. Use the same room
participant and palette color for carets, cursors and avatars. If a plugin expects Awareness, translate only the
required values into its local view. Keep a single presence transport. Hidden viewers publish nothing.

Store comment anchors through Comments with the record and generation. Resolve against the same fragment after edits. A
deleted range needs an explicit orphan state. Avoid silently moving a thread to an unrelated paragraph.

## Acceptance before shipping an adapter

Run the contract with an in-memory test adapter first, then exercise the same cases through the native editor.

| Scenario                                                                 | Required outcome                                                                                                                                |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Two views, one page, plus presence and save hooks                        | One socket and document. Each local action produces one saved batch. Closing either view leaves the other usable.                               |
| Rapid page switch, sign-out or unmount during load                       | No content, callbacks, selection or undo history reach the next record. No leaked subscription.                                                 |
| Two authors format and delete concurrently                               | Both views and a fresh reader agree on text, marks, attributes and surviving anchors. Local undo preserves the other author's independent edit. |
| Room moves during composition or paste                                   | Keep focus, selection and local input. A retry of the same batch has one durable effect.                                                        |
| Read-only user, write downgrade, invalid update or unauthorized mutation | Prevent uploads outside the contract. Discard dependent changes only on explicit recovery. Remove unreadable content immediately.               |
| Native integration absent                                                | The headless client and server, presence-only bundle and other editor packages work independently.                                              |

Keep Tiptap, Lexical and other editors as optional follow-up efforts. A successful first adapter proves only its own
root type and editing semantics.
