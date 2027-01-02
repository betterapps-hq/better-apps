# Collaboration

For the working single-server implementation, see the [package API](../../packages/features/collaboration/README.md),
[server routes](../../servers/collaboration/README.md) and [benchmark results](single-server.md).

**Design proposal for Better Apps.** This is a contract for implementation and review. The examples describe proposed
APIs. Build one new feature, one protocol and one document schema per configured subject. Start with empty storage. The
[implementation plan](implementation.md) replaces standalone Presence and the separate Better Pages text service in one
release. It includes no data import, compatibility aliases or support for earlier clients. The
[WebSocket experiments](benchmark.md) and [Linux measurements](self-hosting.md) support an Axum and Yrs prototype. The
[comparison with Velt and Liveblocks](coverage.md) records capability gaps and release boundaries.
[Scaling rooms](scaling.md) covers placement, ownership and recovery on each cloud.

## Scalability requirements

Collaboration must scale as customers add documents, open more rooms at once, bring more people into a room, edit larger
documents or generate more updates. These demands can grow independently or together. A busy room, a reconnect surge or
a single tenant must not exhaust the resources needed by other rooms. Keep the same feature declaration, client
protocol, permissions and save guarantees as capacity grows.

The [scaling plan](scaling.md) tests each dimension and mixed workloads. One scenario is a platform with millions of
documents and one to ten people working on each open document. Others include many readers following a few writers,
concurrent editing in a busy room and uneven demand across tenants. The [supported scale](#supported-scale) is defined
per room and for the deployment as a whole. A fleet can serve more people across rooms than any one room is designed to
handle.

## Room architecture

One room corresponds to one scoped record. A stored document has a stable identity and consumes no server task, socket
or timer while closed. Opening a list of documents reads the app's projections. It never joins every room.

Start with one portable Rust server using Axum, Tokio and Yrs. A client uses Yjs for shared fields. All subscribers in
one client session share one ordered WebSocket per room, including presence and document changes. A solo author can edit
and save without transmitting cursor movements. When another authorized viewer joins, send a fresh presence snapshot and
only the document state that viewer needs. Signal demand only from recipients whose presence may be disclosed to the
sender. A hidden viewer cannot trigger an observable demand change.

Each open room has one owner that serializes its decisions. Different rooms execute concurrently. The room keeps a map
of transient state per participant and, only when requested, a shared document. Business data stays with the feature
that validates it. See [the implementation plan](implementation.md) for the modules and test seams.

Ship a single process with durable storage first. One machine can use SQLite on a persistent volume. AWS and Azure can
use the same server image with PostgreSQL. A Cloudflare app can connect directly to an external room endpoint. A
deployment that needs failover or exceeds one instance's tested capacity requires the
[distributed design](scaling.md#distributing-open-rooms). Qualify multi-instance deployments with load and failover
tests before offering them.

Defer WebRTC, viewport subscriptions, general anchor dictionaries, per-message compression, managed relays, a second
native server implementation and cluster coordination in the single-process release. Keep compression of large snapshots
conditional on measured savings. Reject unavailable capabilities during planning.

## What an app enables

A developer registers one feature, `@better-apps/collaboration`. A subject type describes what people can do together.
Each record has a room. A space can show who is around, a page can let people write together, and an invoice can show
who is looking at a field while its amount still changes through a validated app action.

The first release covers per-subject presence, shared fields, headless client and server access, reconnect and durable
saves. The contract also reserves optional history, offline storage, broadcasts and locks. Ship each only when its tests
and provider support are in place. Reject unknown or unavailable options during setup and planning. Editor integrations
have their own workstream. This proposal introduces no editor extensions, UI, bindings, format converters or
editor-specific API.

```ts
import { collaboration } from "@better-apps/collaboration"
import { array, map, richText, text } from "@better-apps/collaboration/yjs"

const rooms = collaboration({
  subjects: {
    space: { presence: true },
    invoice: {
      presence: { cursors: true, typing: true, metadata: invoiceActivity }
    },
    page: {
      canJoinWhenShared: ({ share }) => share.metadata?.guests === true,
      presence: { cursors: true, selections: true, typing: true },
      sharedFields: {
        title: text(),
        content: richText(),
        properties: map(),
        blocks: array()
      },
      canEdit: ({ actor, subjectId }) => pages.canEdit(actor, subjectId)
    },
    draft: {
      sharedFields: { notes: text() },
      canEdit: ({ actor, subjectId }) => drafts.isOwner(actor, subjectId)
    }
  }
})

createBetterApps({ provider, database, identity, subjects, features: [rooms] })
```

`invoiceActivity` is an app-defined schema for transient values. The sample page above illustrates a fresh schema.
Better Pages uses a single rich-text `content` field for title and body. The app passes a provider or binds an adapter
explicitly. A room is created on demand. No subject declaration grants access to a record.

| Declaration            | Meaning                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Subject omitted        | No collaboration route for that type. Registering empty or unknown subject rules fails.                               |
| `presence: true`       | Roster and present/away status. No custom metadata, user IDs, pointer coordinates or selected text by default.        |
| `presence: { … }`      | Opt into signals, validated metadata, disclosure rules and activity thresholds.                                       |
| `sharedFields` only    | People can load and edit permitted fields without joining a visible roster. No implicit sharing of identities.        |
| Both                   | One logical room, one admission decision, independently authorized capabilities. Share one socket per client session. |
| `history` or `offline` | Requires shared fields. Both default off. Retention, offline expiry and quota are explicit deployment policy.         |

Presence-only builds must work without Yjs, a document store or an editor dependency. Use a separate `/yjs` entry and
optional peer dependency. Keep React in `/react`. The provider wires the transport. Do not expose a second feature
called Sync or ask an app to choose a CRDT wire protocol.

## Who owns each change

| Example                                                           | Owner                                                                           | Delivery and lifetime                                                                              |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Cursor, selected objects, active field, typing, live drag preview | Presence                                                                        | Latest value per sender. Expire, replace or clear when the participant leaves.                     |
| Document caret or selection                                       | Presence carries a relative position, the app resolves it against that document | Drop unresolved or stale positions. Never write a selection into shared content.                   |
| Viewport following or one-shot signals                            | Optional presence values or broadcast                                           | A follow target is session state. A broadcast is a bounded event, with no replay or saved effect.  |
| Paragraph, shared list, final shape position                      | Shared fields                                                                   | Merge concurrent changes, persist, reconcile on reconnect.                                         |
| Exclusive access to an invoice amount                             | Optional lease and the invoice action                                           | Server checks the current lease and business rules on every write. A cursor supplies no authority. |
| Comment thread and its anchor                                     | Comments and Anchors                                                            | Store the thread separately. Relative references stay tied to the source document.                 |
| Approval, payment or booking                                      | Owning feature                                                                  | Use validated server actions. An approval can reference an immutable document revision.            |

A viewer can be present and comment while the server rejects every document write. A background import can update a
document without showing a participant. Losing a cursor frame is harmless. Losing an accepted edit is a data-loss bug.

## Identity, isolation and access

1. Resolve the subject through the app's subject registry. Derive the organization from the record. Namespace rooms by
   deployment, organization (including a distinct unowned value), subject type and subject ID. Use an unambiguous tuple
   encoding. Bind stored state to a document generation so a deleted or transferred record cannot inherit old writes.
2. Authenticate through the app. Check `canView`, then any narrower `canJoin` restriction. Deny public records without
   explicit admission. For shared access resolve the actual visitor and valid share with `getVisitor`, require
   `canJoinWhenShared` and enforce guest limits. A share grants only the declared read capabilities. Require an
   authenticated actor and explicit `canEdit` for writes. Default writes to denied.
3. Return only permitted capabilities. Distinguish reading content, publishing presence, editing, broadcasting, managing
   locks, reading history and restoring. Enforce authorization on the server for each message and server operation. A
   transport subscription, CRDT client ID or a displayed role grants no permissions.
4. Issue an opaque, single-use ticket bound to the room, actor, tab, capabilities, access generation and expiry. Redeem
   it atomically within 60 seconds over a secure connection. Validate the allowed origin. Keep tickets, share URLs,
   document bytes and peer descriptions out of application logs. Refresh admission at most every 15 minutes by default.
5. On removal, role change, link revocation, record transfer or deletion, fence pending admissions and writers,
   invalidate outstanding tickets and require fresh authorization. Serialize the fence with commits. A stale writer must
   fail even if its socket remains open on another replica. Clear local participant state on sign-out.

One document has one read and write boundary. A binary update can touch multiple roots. Keep differently authorized data
in separate documents or ordinary app actions. Validate declared roots and types, resulting size, payload bounds and
schema before committing. Never trust a client's claim that it touched just one field.

## Supported scale

Design and qualify Collaboration for **up to 50,000 concurrent participants in a single room**. This is the upper bound
of our per-room performance work. Above that level service is best effort. We make no capacity or latency guarantee
there. The [capacity tests](scaling.md#capacity-and-release-checks) establish what each deployment actually supports.
Publish results with the document size, readers, writers, update rates, connections and hardware used. The target alone
provides no guarantee for an untested deployment.

**The app owns admission policy.** Crossing 50,000 by itself never rejects a join, evicts anyone, changes the protocol
or fails a deployment plan. An app that wants an attendance limit enforces it through its own admission rules. Continue
to authorize every operation, protect other rooms, bound queues and preserve acknowledged edits at any size. Ordinary
overload handling depends on actual resource pressure.

Count distinct admitted identities per room for capacity reporting. Include readers, guests and participants without a
visible roster entry. Count each person's tabs and devices separately as connections. The per-room target places no
limit on the number of records, rooms or participants across a deployment.

## Presence behavior

One person has one roster entry and may have several tabs. The active tab supplies cursor and selection. A disconnect
removes that tab, leaving the person while any tab qualifies. Clear stale typing, expired status, disallowed values and
failed connections. Enforce identity redaction and the app's guest, admission and disclosure policies. Never start a
second participant list through Yjs Awareness.

Budget socket resources independently from participant counts. Default to 60 presence messages per second per tab, 500
per room, 10 KiB per message, 4 KiB for metadata and 2 KiB per place. Coalesce updates and reduce rates as rooms fill.
Honor explicit application thresholds. Form and canvas activity use stable field or item IDs through a declared metadata
schema. Clear activity when focus leaves, the target disappears or access changes. Following a presenter is opt-in,
stops on local input and only proposes navigation through an app callback that checks access to the next record. Smooth
irregular motion, draw steady updates immediately and honor reduced motion.

Use the [compact cursor format](bandwidth.md#encoding-and-scheduling) on the ordered room connection. Send the target on
first use and whenever it changes, then absolute coordinates and timing while it stays the same. Send immediately when
the receiver can keep up. Under pressure replace an unsent position with the newest full position before encoding.
Preserve a final position or clear. Apply adaptive smoothing at the receiver. Never persist a cursor or wait for a batch
timer on an idle connection.

## The shared document

The [Collaborative Documents implementation spec](documents.md) defines the client and server interfaces,
[worked examples](documents.md#worked-examples), [binary protocol](document-protocol.md) and
[durable commits](document-storage.md). Use [Yjs shared types](https://docs.yjs.dev/api/shared-types) at the client
boundary. One shared document per record contains named roots with a server-owned schema.

| Declaration  | Yjs root        | Contract                                                                                                |
| ------------ | --------------- | ------------------------------------------------------------------------------------------------------- |
| `text()`     | `Y.Text`        | Plain text operations including simultaneous inserts and deletes.                                       |
| `richText()` | `Y.XmlFragment` | Opaque structured content. Its application owns the schema and rendering.                               |
| `map()`      | `Y.Map`         | Concurrent changes to different keys survive. Concurrent writes to one key have a deterministic winner. |
| `array()`    | `Y.Array`       | A sequence of independently mergeable entries. Use stable item IDs for references.                      |

Plain nested JSON is a value. Use separate map keys when entries need independent changes. A CRDT does not enforce
business invariants such as a unique booking or a positive invoice amount. Validate those through the owning action.
Declared roots share an authorization boundary and an atomic change set. Reject undeclared roots and refuse clients with
a mismatched schema before sending any content.

### Shared state, subscriptions and undo

Use a shared map for a durable room preference such as the filter everyone sees when they return. A key can be set,
observed or explicitly deleted. Use per-person metadata for a temporary filter and ordinary application state for a
private one. Subscribe to a key or path so unrelated changes do not redraw the whole page. Batching a mutation publishes
one consistent notification to each affected subscriber.

An undo group can span many local updates such as a drag. Each group belongs to the local author and session. Closing a
group creates one undo step. Remote writes do not enter it. Redo reapplies the local intent against the merged document.
Clearing undo on sign-out, restoration or a change of generation prevents accidental replay. For lists expose sequence
operations. If the app needs unique item moves, represent items by stable IDs in a map with independently ordered
position values and a deterministic tie-breaker. A pair of list delete and insert operations alone cannot guarantee a
unique item after concurrent moves.

### Write and recovery contract

- Resolve the record before initializing content. Create initial content once under a uniqueness constraint or one room
  owner. Reopening, racing tabs and new deployments cannot insert a second copy.
- Exchange [state vectors and missing updates](https://docs.yjs.dev/api/document-updates) on join and reconnect. Include
  deletions. Apply local edits immediately and tag incoming edits by origin to prevent echo. Keep local undo scoped to
  the author's own operations. The app decides whether to expose undo controls.
- Give each local batch a stable opaque writer ID, increasing sequence and document generation. Persist the mapping of
  accepted batches to revisions for replay. Reject conflicting reuse and out-of-order gaps with a resync request. Do not
  infer authorship from a Yjs client ID. Use the admitting identity for audit records.
- The owner checks access and limits, applies the proposed batch to an isolated candidate, validates the result, and
  atomically commits the update, revision and receipt. Only then publish the accepted delta and acknowledge the sender.
  Each receipt identifies one writer sequence and one revision. Failed writes leave the committed document intact. Bound
  unresolved dependencies and request missing state before accepting them.
- Retry an unacknowledged batch with its original identity. If the first attempt committed, return the recorded
  acknowledgment. Rebuild missing notifications from durable state after a crash. A state vector alone does not
  constitute a save receipt. A successful write can be visible before the remote UI next renders.
- Keep outstanding changes associated with the room when navigating within the app. Warn before losing volatile edits.
  If editing rights are withdrawn, stop uploading and isolate rejected changes from the authoritative copy. Never replay
  across users, generations or tenants. Allow recovery only under the app's permission policy.
- Save server-side edits through the same validation, merge, commit and fan-out path. Publish revision-tagged change
  events after commit for search or application projections. Consumers ignore older or repeated revisions.

### Durable records

These are logical records. An adapter may keep them in one transactional store. The app database need not be the
document store. Preserve the app's existing database choice and adapter.

| Record   | Key and minimum state                                                                                             |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| Document | Scoped record key, generation, schema, head revision, compacted bytes and revision, access fence, deletion marker |
| Update   | Scoped generation and revision, binary delta, actor reference, server time, writer ID and sequence                |
| Receipt  | Scoped generation, actor and writer, sequence, batch identity and assigned revision or compacted high-water mark  |
| Snapshot | Scoped generation, immutable revision, optional label, timestamp, actor and independently reconstructable bytes   |
| Lease    | Scoped key and resource, holder session, server expiry and monotonically increasing fencing token                 |

Append updates and compact them into a checkpoint under the same writer fence. Reopen a checkpoint plus the tail and
verify it before discarding covered rows. Keep receipts long enough for the full retry and offline window. After that
window force reconciliation before new writes. Compaction must preserve Yjs identities, deletion information, revision
references and any snapshots pinned by an application. A checkpoint is operational storage, distinct from user history.

Delete by invalidating the generation first, then close connections and remove materialized data, pending updates,
leases, snapshots and projections under the app's retention policy. Retain only the fence required to reject late
messages. Recreating a subject ID always starts a different generation. Define an explicit owner-authorized transfer for
organization moves and recheck every reader before the destination becomes visible.

## Headless client and server interface

```ts
const page = { subjectType: "page", subjectId: pageId } as const
const { connection, others, canEdit, saveState } = useCollaboration(page)
const cursors = useCursors(page, surface)
const title = useSharedText(page, "title")
const blocks = useSharedArray(page, "blocks")
```

The React hooks subscribe to the same client record as the framework-independent API. Mounting a hook acquires a
reference. Releasing the last reference leaves after pending writes are acknowledged or safely queued. Account changes
clear the client cache. The headless API exposes `record(ref)`, `open()` with a disposer, subscriptions, presence
updates, typed field handles, transactions and a document handle via `/yjs`. A presence-only subscription must never
download the document. A lazy field subscription may request it over the existing authorized connection. Hide inactive
features from inferred types and reject invalid dynamic calls.

| API                                                           | Meaning                                                                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useCollaboration`                                            | Snapshot of permissions, connection, current participant, roster if enabled, errors and independent save state                                                                           |
| `usePresence`, `useCursors`, `useTextSelections`, `useTyping` | Narrow subscriptions. Avoid re-rendering a roster for every cursor frame. Expose cursor smoothing and the active transport.                                                              |
| `useSharedText`, `useSharedMap`, `useSharedArray`             | Stable typed handles to snapshots and operations. Expose readiness separately from an empty value.                                                                                       |
| `useDocument` from the optional Yjs entry                     | Access the admitted document and revision for custom code. No editor dependency.                                                                                                         |
| Server actions                                                | Connect, list permitted participants, disconnect, invalidate access, read a consistent revision, apply a checked batch and delete. Restrict administrative calls to trusted server code. |

Connection states are `connecting`, `open`, `reconnecting` and `refused`. Document state is `disabled`, `loading`,
`saved`, `saving`, `offline` or `blocked`. Receiving peer changes cannot mark a pending local batch saved. During a
network outage show unsent work distinctly. Retry temporary failures with capped exponential backoff and jitter. Stop
blind retries for denial, deletion, schema mismatch, invalid updates or exhausted quota. Expose the reason, last
confirmed revision, pending batch count and whether recoverable local work remains. Delay visible connection-loss
warnings for brief outages. Emit a recovery signal only after a fresh roster and any requested document have caught up.

## Room and transport contract

Under the Collaboration feature path, `POST /subjects/:subjectType/:subjectId/tickets` issues a one-use ticket, opaque
route, expiry and granted capabilities. A transport redeems the ticket and negotiates the schema and supported message
types. Authenticate once per admission and reauthorize after changes. Use distinct message types and bounds for each
capability.

| Message family                         | Direction and required behavior                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Join, welcome, renew, leave            | Client to owner and back. Send room generation, effective permissions, limits, session ID and heartbeat settings.                            |
| Presence, clear, roster, demand        | Send changed values and demand transitions. Omit the sender's own cursor. Repair gaps with bounded pages from an authorized roster snapshot. |
| Document open, diff, chunk, ready      | Exchange schema, generation, vectors, baseline revision and bounded binary chunks. Require complete ordered assembly before applying.        |
| Change, commit, acknowledgment, resync | Carry writer identity and sequence, revision, receipt and delta as appropriate. A gap requests repair. Never silently drop a write.          |
| Error, invalidation, drain, heartbeat  | Prioritize access changes and control frames. Give draining clients a bounded window to reconnect.                                           |

Default document budget for the initial implementation is 8 MiB of encoded state per record and 64 KiB per binary chunk.
Negotiate lower frame limits when required. Limit total reassembly, chunk count, in-flight changes, decoded memory and
elapsed time. Reject excess work before allocating unbounded buffers. Test new documents at and beyond each limit.
Presence quotas do not consume the document queue.

Keep per-subscriber queues bounded. Prioritize access changes and receipts, replace queued cursor positions, and drop
expired one-shot events. Chunk snapshots so pointers stay responsive. A slow consumer that cannot catch up reconnects
from its last confirmed revision. Never hold a room lock while waiting for a recipient's network write. Measure time in
queue, fan-out, persist latency, dropped transient frames, bytes, reconnects and rejection counts without recording
content or personal data.

## Optional capabilities

- **Direct cursors.** Consider peer delivery only if server-routed latency misses the target after tuning. Require
  explicit opt-in, fresh pairing after a membership change and safe return to the server route. Limit peer traffic to
  cursors and clears. Keep edits, receipts and permission decisions on the room connection.
- **Offline.** Persist unconfirmed batches and their sequence atomically in IndexedDB under the deployment, tenant,
  actor, record and generation. Default to memory only, especially on guest or shared devices. Set a quota and expiry.
  Reauthorize before replay. Clear on sign-out, revocation or expiry. An offline device cannot observe revocation until
  it reconnects, so forbid offline copies where that delay is unacceptable. A failed local write must surface to the
  user.
- **History.** Support explicit and policy-triggered snapshots, list, read and restore with independent permissions.
  Retain actor and time on every named revision. Restore by committing a new head with a fresh generation under an
  expected-head check, retaining the old revision for audit. Reopen connected clients. Refuse stale offline changes from
  the replaced generation. Have the app review any references that no longer resolve.
- **Locks.** Acquire, renew, release, request and hand off expiring leases on a record or field. Grant atomically and
  check the token in the same transaction as the protected business action. Renewal cannot extend a revoked grant. A
  holder may grant or reject a queued request. Expire requests on timeout or departure, recheck eligibility on grant,
  and transfer the lease in one atomic step. A newer holder fences late saves. For a shared document, support only a
  whole-document lease unless independent enforcement boundaries exist. Presence can show the holder without granting a
  lock.
- **Broadcast.** Allow declared, schema-validated transient events with explicit send permissions and rate bounds. Both
  an authorized service and a participant may send them. A dropped event must not change durable state. Comments,
  reactions and approval actions retain their own persistence.

## Deployment model

Extend the [deployment capability model](../../packages/core/better-apps/src/deployment.ts). Use the `rooms` resource
role and plan the **union** of each subject's requirements. A provider advertises actual support for room hosting,
document changes, storage, leases and multi-instance coordination. Accept explicit external bindings. An offline plan
must describe resources, region, reuse keys, policies and unsupported combinations without credentials. A live plan
checks ownership, existing names and bindings. Never infer that enabling documents authorizes replacing the app
database, deleting a room namespace or adopting an unrelated resource.

| Need                | Proposed implementation choices                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Presence only       | Use the same room host without loading a shared document. No client CRDT bundle or document tables.                                    |
| Shared fields       | An authorized bidirectional route and a durable document adapter. Choose these separately from the app ORM.                            |
| Presence and fields | Use one room, one admission path, one roster and one server connection for both.                                                       |
| Offline storage     | An optional client capability with a bounded local store. No implicit background relay.                                                |
| Snapshots, locks    | Advertise retained storage and atomic lease support. Block unsupported policies or missing quotas rather than silently disabling them. |

An external endpoint satisfies the room requirement without additional provider room resources. The first server process
must have exclusive access to its documents, including rolling releases. Multiple processes require deterministic
routing or forwarding to a fenced owner and a durable handoff. Sticky connections alone give no such guarantee. Drain on
replacement, reject writes by expired owners, reload committed state and rebuild presence from returning participants.
Load balancer upgrades, idle timeouts, origin checks and graceful termination are release gates.

## Acceptance criteria

| Scenario                                                                         | Observable result                                                                                                                                  |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two organizations reuse a subject ID, including a public share                   | No roster, bytes, tickets or cache entries cross the boundary.                                                                                     |
| One viewer, commenter and writer                                                 | Only the writer can mutate. A forged update, replayed ticket or downgraded session fails on every path.                                            |
| Presence only, fields only, combined                                             | Bundle, plan and live connections match the declaration. Each hook shares its room. No second roster or unexpected storage.                        |
| Simultaneous inserts, deletes, list and map operations, duplicate uploads        | All replicas converge after reconciliation. Receipts count each accepted batch once. Compare content and deletion effects, not just state vectors. |
| Disconnect before commit, after commit but before receipt, and during compaction | No acknowledged edit is lost. Unconfirmed changes recover or show a concrete blocked state.                                                        |
| Page deletion, restore, sign-out and role change during offline edits            | No automatic upload into another account, generation or deleted room.                                                                              |
| Third tab, slow consumer, reconnect                                              | Server-routed presence stays usable, latest positions recover, edits remain ordered for commit, and queues stay bounded.                           |
| One reader opens a document alone, a second joins, then both leave               | Cursor traffic starts only when needed. The last close releases memory. A fresh join sees committed edits.                                         |
| More stored records and open rooms                                               | Opening or evicting a room never scans the catalog. Adding replicas redistributes load while preserving room identity and committed revisions.     |
| Admission policy at the performance target                                       | With available resources the decision depends on app policy. Crossing the performance target alone never rejects an authorized join.               |
| More participants and concurrent writers in one room                             | Eligible peers converge. Bound delivery queues and publish the tested participant and write limits separately.                                     |
| A busy tenant, large documents and a reconnect surge together                    | Unaffected tenants retain service at their stated latency targets. Overloaded clients receive explicit retry or recovery instructions.             |
| Two runtime instances during rollout                                             | At most one owner can commit a given head. Clients on different instances see the same revision.                                                   |
| History, locks and offline policies                                              | Verify expiry, takeover, quotas, revision pinning, restore races and stale tokens before enabling each capability.                                 |

Measure per-room delivery percentiles, CPU, memory and correctness separately for presence, edits and mixed traffic. The
initial performance goal is p95 under 30 ms from input to the other device's rendered update on an agreed nearby
network. Report persistence time separately. A loopback relay result alone cannot meet that release gate.
