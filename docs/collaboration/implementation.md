# Implementing Collaboration and the demos

This is the build plan for [Collaboration](spec.md). The system has no users. Start with empty Collaboration storage and
new demo fixtures. Ship the package, clients, demos and provider definitions together. There is no requirement to read
prototype data, accept previous messages or serve earlier clients. This plan makes no changes to live resources.

## Current implementation

The [package](../../packages/features/collaboration/README.md) and [room server](../../servers/collaboration/README.md)
implement record admission, presence, Yjs document transactions and durable receipts. The app supplies an explicit host.
The current server uses SQLite or PostgreSQL and supports
[PostgreSQL replicas with configurable scaling targets](replicas.md). Each room has one owner.

The current boundary is the headless client and React subscriptions. The demos still use their existing services.
Provider wiring, [editor integration](editor-bindings.md) and demo changes are separate work.

## Build one feature

1. Create `@better-apps/collaboration` with typed subject declarations, an HTTP descriptor, a headless client, React
   subscriptions and an optional Yjs entry. Implement one admission path and room protocol. Keep the participant roster,
   ephemeral delivery and durable document logic separate inside the feature.
2. Resolve a record through the app's subject registry. Use server-side capabilities for reading, publishing presence
   and editing. Scope one-use tickets to a tenant, subject, generation, actor and tab. Enforce guest limits, quotas,
   disclosure rules and access revocation. Validate room metadata with the app schema.
3. Implement server-routed presence, adaptive cursor smoothing and
   [compact cursor delivery](bandwidth.md#encoding-and-scheduling). Send a full position after reconnect. Stop cursor
   production when there is no eligible recipient.
4. Build [Collaborative Documents](documents.md) in the
   [implementation order](documents.md#implementation-and-acceptance). Start with the headless interface and
   [shared binary fixture](document-protocol.md#shared-fixture). Run the
   [durability cases](document-storage.md#failure-tests) against both stores. The client must distinguish a connected
   socket from a committed edit.
5. Remove the standalone Presence feature, its public imports, message handlers, adapter interfaces and package exports
   in the same change that updates their callers. Delete the app-owned text exchange, auxiliary tickets and polling
   routes. Do not publish aliases, parallel endpoints, format detection or conversion code. Update workspace manifests,
   type inference, API reports, tests, CLI planning, examples and docs to reference the single contract.

## Room implementation

Build one Rust binary. Use a Tokio task per open room as an actor. It receives typed commands on a
[bounded channel](https://docs.rs/tokio/latest/tokio/sync/mpsc/index.html) and owns all decisions about that room.
Workers run many tasks. A room never reserves a thread, database connection or container. Keep these modules inside one
program.

| Module     | Responsibility                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `server`   | Admit connections, check origin, run the socket reader and writer, and dispatch commands with authenticated session context. |
| `rooms`    | Coordinate simultaneous opens, enforce admission budgets, route to the owner and retire idle rooms.                          |
| `room`     | Serialize membership, permissions, revisions and pending writes. Produce targeted effects for storage and delivery.          |
| `presence` | Hold one latest value per participant and signal. Track active tabs, audience, expiry, smoothing inputs and clears.          |
| `document` | Own the optional Yrs document, validate changes, reconcile missing updates and prepare checkpoints.                          |
| `protocol` | Encode and decode bounded frames, including the last cursor target known to each ordered stream.                             |
| `storage`  | Load the checkpoint and later revisions, commit an update with its receipt, and compact safely through SQLite or PostgreSQL. |

### Data and command flow

Use a Rust enum and a matching TypeScript discriminated union for commands. Keep one set of binary fixtures shared by
the two implementations. Decode into named values before entering the room. Supply sender identity from admission. A
client cannot set its own authority by writing a sender ID in a frame.

- **Join and leave.** Keep sessions by connection ID and a roster by participant ID. Attach a new tab without
  duplicating the person. Enforce the app's admission policy. Keep the [performance target](spec.md#supported-scale) out
  of admission logic and deployment validation. Recompute delivery rights and cursor demand on membership or permission
  changes. Page roster snapshots and apply subsequent changes in revision order.
- **Presence.** For each sender and signal keep only the latest unsent value or explicit clear. Dirty entries are
  bounded by membership and declared fields. Schedule at most one pending wake for them. Deliver with no fixed delay
  when writable. Socket writers own their own output queues. One slow peer cannot block the room.
- **Edit.** A command carries a generation, batch identity and binary update. Prepare a candidate against the committed
  document. Submit a conditional commit. While one is in flight, keep serving presence and priority access changes.
  Serialize later edits behind that commit, bound pending bytes and explicitly reject overload. Only a successful
  storage result for the matching generation and ownership term advances the head. Recheck recipient access before
  publishing. A retry after an ambiguous result first resolves the original receipt.
- **Recovery.** Use explicit connection and save states. A connected socket can still have unsaved edits. Rebuild from
  one checkpoint plus its tail. A repeated committed batch returns its receipt without a second effect.

Keep the decision logic separate from I/O. A room takes a command and emits effects such as a targeted send, a commit
request or a deadline. Feed completion back as a command. Keep these types private. Test through the room interface with
controlled time and storage outcomes, then verify the same commit and recovery contract against both stores.
Cross-language fixtures cover a changed anchor replacing an unsent move, late join, clear, reconnect, denied access,
duplicate edit, and crash after commit but before acknowledgment.

## Configure the demos

```ts
collaboration({
  subjects: {
    space: { presence: spaceActivity },
    page: {
      presence: pageActivity,
      canJoinWhenShared: ({ share }) => share.metadata?.guests === true,
      canEdit: ({ actor, subjectId }) => pages.canEdit(actor, subjectId),
      sharedFields: { content: richText() }
    }
  }
})
```

**Better Invoices.** Declare `invoice: { presence: true }` in the invoice app. Verify multiple tabs yield one
participant, access changes disconnect the right person, and the deployment requests no document store. Inspect the
client build for accidental Yjs imports.

**Better Pages.** A space publishes activity. A page has a roster and one shared `content` field. Use a single
`Y.XmlFragment` so a title and its body can change together. Define initial sample content with the app's schema.
Initialize each new record exactly once, even with simultaneous first opens. Create comments against the new document,
test relative positions after concurrent edits and derive search results from the committed revision. Test with two
organizations that share a local ID, two writers, a commenter, a viewer, a guest and a revoked link.

Use a headless document handle to expose content, permissions, connection state, pending saves and confirmed revisions.
Keep the editor out of this scope. Exercise data changes through the headless client without adding editor extensions,
bindings, schema conversion or UI changes.

## Start each deployment cleanly

- Give the new feature its own schema, one room identity per record and one authority for accepted edits. Start with
  empty rooms. Insert fixtures through the feature's write path for a fresh demo. A redeploy never resets or re-seeds
  those rooms. Leave credentials and unrelated configuration alone.
- For a self-hosted installation, run the [portable server](self-hosting.md) with a persistent volume or a supported
  database. An external room endpoint satisfies the room requirement without provisioning a local room service.
- On Cloudflare, route the public WebSocket upgrade through the Worker and keep ticket issuance and administration on a
  private binding. Use one SQLite Durable Object per room. Keep search and list projections in D1.
- For AWS and Azure, plan the same server image with a durable store. Exclude WebRTC, managed message hubs and Redis
  from the single-server plan. Block multi-instance deployments until the distributed ownership tests pass. Derive
  requirements from declared capabilities. Check the offline plan, stable resource names, region and cost impact. Refuse
  unsupported combinations before building images.
- Resource removal is a separate deployment operation. Replacing the feature does not implicitly delete cloud resources.
  Test in an isolated environment and list any unused prototype resources separately.

## Verify the new contract

1. Open the same page as distinct users. Verify cursor visibility, tab deduplication, typing expiry, read-only access,
   role revocation, concurrent writes, deletion and comment anchors. Require independent rooms for unrelated records.
2. Interrupt a write before and after commit. Reconnect, retry the batch and check the receipt. Crash the owner, reopen
   from a fresh client and verify every acknowledged edit. Exercise malformed frames and expired tickets.
3. Deploy again with the same configuration. Confirm resource reuse, an unchanged document generation, intact page
   content, correct search results, working anchors and no duplicate fixtures. Run the [scaling checks](scaling.md)
   before enabling more than one owner process. Qualify concurrent room count and participants in a single room
   separately. Include mixed loads. Stop single-room performance testing at 50,000 participants.
4. Inspect exports, builds, routes and deployment plans for obsolete contracts. Require a single implementation of each
   public entry point. Reject an unsupported client at admission. Rebuild the client and server together when the
   contract changes.
