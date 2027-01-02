# Durable document commits

**Implementation proposal for [Collaborative Documents](documents.md).** The room owner decides how to validate and
order edits. The storage adapter makes a conditional commit atomic. Run the same contract against a persistent SQLite
file or PostgreSQL. The app's own record database can be independent. Never send SAVED, APPLIED or a projection event
until the document transaction succeeds.

## Store layout

Use shared tables for the deployment. `K` expands to `(deployment, tenant, subject, record)`. Each component uses exact
case-sensitive bytes of UTF-8. Prefix tenant with byte 0 for unowned or 1 for an owned ID. Reserve the single zero byte
exclusively for unowned. Never join components by concatenating strings. `D` expands to `(K, generation)`. `W` expands
to `(D, writer)`. All columns are required except where marked nullable. Use binary equality for keys. Normalize IDs
once at subject resolution.

| Logical type                                    | SQLite                       | PostgreSQL    |
| ----------------------------------------------- | ---------------------------- | ------------- |
| Bytes, key components, schema, encoded update   | BLOB                         | bytea         |
| Generation, writer, claim token                 | 16-byte BLOB                 | 16-byte bytea |
| Revision, client ID, counter, expiry, timestamp | INTEGER                      | bigint        |
| Flag                                            | INTEGER restricted to 0 or 1 | boolean       |

Use full-width integer bindings. Times are UTC milliseconds from the store clock. Check nonnegative counters, nonzero
writer sequences, ID lengths, client IDs in 1 through 4,294,967,295 and encoded byte limits. Enforce the deployed
identifier length budget before allocating a record or indexing it. No textual copy of document contents belongs in a
key, log field or metric label.

| Table              | Primary key | Additional columns                                                                         |
| ------------------ | ----------- | ------------------------------------------------------------------------------------------ |
| `document_guard`   | K           | generation, accessEpoch, phase, nullable operation id                                      |
| `document`         | K           | generation, schema, head, checkpointRevision, checkpointBytes, checkpointDigest, tailBytes |
| `document_writer`  | W           | actor bytes, clientId, nextSequence, expiresAt, retired, singleUse                         |
| `document_update`  | D, revision | writer, sequence, actor bytes, acceptedAt, updateBytes, updateDigest                       |
| `document_receipt` | W, sequence | revision, actor bytes, requestDigest bytes, acceptedAt                                     |
| `document_event`   | D, revision | committedAt, nullable claimToken, nullable claimUntil                                      |

Use a unique index on `document_writer(D, clientId)` for active reservations and on `document_receipt(D, revision)`. Use
partial uniqueness for unretired writers or retire and remove an unused expired reservation under the document lock
before reuse. Never reuse a client ID already represented in the document. Index expiry by `expiresAt`, receipt cleanup
by `acceptedAt` and unclaimed events by `claimUntil, committedAt`. Each range read includes the complete scoped
generation. Writer and receipt retention are independent of trimming updates. Foreign keys or explicit transactional
deletes must preserve the lifecycle below. Do not cascade checkpoint cleanup into receipts.

A deployment with multiple owners also stores the [partition lease](scaling.md#ownership-and-failure) in the same
transactional store. A single exclusive instance needs no lease table. User-pinned snapshots and editing locks are
optional separate records. The checkpoint is required even when history is disabled.

### Integrity and scope

Store the checkpoint and each update with a separate 32-byte SHA-256 digest, independent of receipts. Use established
digest implementations. Hash the following ordered fields. Each byte string has a little-endian u32 length prefix. Use
little-endian u64 for integers.

- For a checkpoint, hash UTF-8 `checkpoint`, the four K components, generation, schema, checkpoint revision, checkpoint
  bytes.
- For an update, hash UTF-8 `update`, the four K components, generation, revision, writer, sequence, actor, acceptedAt,
  update bytes.

Compute the digest before insertion. Verify it on cold load, replay, transfer from stored bytes and compaction, before
decoding or trimming. Reject a mismatch, stop writes and surface an integrity fault. This detects accidental damage. A
malicious store able to change both bytes and digest is outside this model.

### Access before initialization

Use `document_guard` even when the document has no content row. Phase is an integer with values 0 live, 1 pending and 2
deleted. Under the partition fence when applicable, insert the guard if absent with a fresh generation, epoch zero and
phase live, then lock the winning row. Every admission and initializer captures that generation and epoch **before** its
final app authorization check. Run that check outside locks. Reacquire the guard and require the same live generation
and epoch before opening, issuing a grant, inserting a seed or committing a write. Only the live guard authorizes
delivery. A late initializer must discard its work when the guard changes.

A permission reduction or deletion must participate in this contract, even for an unopened record.

1. Insert or lock the same guard, advance the epoch, persist a unique operation ID and mark pending. Commit before
   changing app rights in a separate store. Invalidate old admissions, stop delivery and require owner and gateway
   invalidation or expiry before acknowledging the change. Reject new work while pending.
2. Make the application change idempotent by operation ID and durably record its outcome in that store. Lock the guard
   again. Require the same operation ID and epoch. On a confirmed reduction or confirmed abort, return to live at the
   advanced epoch, clear the operation ID and require fresh authorization. On confirmed deletion use the tombstone
   procedure below. Never use a stale authorization result.
3. Index pending guards by phase and operation ID. On restart reconcile pending entries with authoritative operation
   outcomes. An unknown outcome remains closed until reconciled. An app sharing a transactional store can perform both
   changes under the same guard in one transaction. Providers that cannot coordinate the operation must reject this
   configuration during planning.

### First open

Resolve the record, check read access and enter the shared per-record opening operation. The app's optional
[initializer](documents.md#initial-content-and-validation) fills the declared fields synchronously and returns void. The
app server encodes the resulting Y.Doc, including when all roots are empty. For
[Better Pages](implementation.md#configure-the-demos) build one `content` fragment with title and paragraph nodes. Never
derive new Yjs identities by rendering an existing document to JSON and importing it. Generate the seed against the
captured guard generation. Validate the seed against the same limits as a write.

Under the locked live guard insert `document` once under K with that generation, head and checkpoint revision zero,
checkpoint equal to the seed, its digest and zero tail bytes. Insert the initial projection event in the same
transaction if enabled. On a uniqueness conflict read the winner. Discard the losing seed. Never expose it or an anchor
created from it. Do not resurrect a tombstone on a read. A missing, corrupt or unauthorized checkpoint for an existing
document is a fault. Never replace it with sample content.

Load one checkpoint and its contiguous tail at a consistent head under one read snapshot. Release the read transaction
before decoding. Predeclare the schema roots, apply to a fresh Yrs document, verify integrity and register the loaded
head with the room. On a concurrent head change catch up before issuing BASE. Never hold a database connection for the
life of a socket.

### Writers and retry time

Issue opaque, unpredictable writer IDs only on an authorized fresh open. Store the actor, proposed client ID, next
sequence 1 and a 24-hour expiry. Serialize reservation with the document head and check its state vector and active
reservations. If the head changed during the check, retry from a current vector. A server job sets `singleUse`. Client
and server callers both require an issued grant. Writer IDs remain private to the holder. Use a fresh ID on replacement.
Never recreate a missing grant from a CHANGE.

Resume the same writer only for the same actor, generation and client ID before expiry. On authorized resume extend the
lifetime to 24 hours from that admission. Use store time for expiry and return the remaining duration in BASE. A
disconnected writer past expiry is blocked until it resolves or discards outstanding edits. A new grant cannot certify
an earlier save. On retirement take the document lock, wait for earlier commits, set retired and prevent any subsequent
use. A retried retirement is idempotent.

RETIRE uses the [same lock order](#atomic-write) and current **read** authorization. Compare the actor to the stored
grant and retained receipt when present. Refuse an actor mismatch. Mark a present writer retired even if expired. Under
the lock check the requested receipt and digest. A matching receipt proves commitment. A mismatched digest leaves the
result unresolved. Without a receipt a retained writer with `nextSequence` at or below the requested sequence proves it
was never accepted. Otherwise report unresolved. Persist retirement before replying with the
[retirement result](document-protocol.md#failure-and-reset). Serialize grant cleanup and expiry with these checks. An
already retired writer cannot commit again. A missing grant also prevents a late commit.

Retain receipts for at least 24 hours **after each acceptance**. An expired grant can be collected without deleting
receipts prematurely. Reject an old sequence whose receipt has expired. Never infer that it is a fresh change. Keep
`nextSequence` for the life of the writer even after old receipts are removed. If an optional offline policy allows a
longer replay interval, extend both windows and the capacity budget before enabling it.

## Commit a change

### Prepare outside the write transaction

1. Derive scope and actor from the authorized session. Compare generation, current write rights, access epoch and owner
   term. Validate the [frame](document-protocol.md) and locate the writer. Reject absent, retired, expired or mismatched
   grants. Compute SHA-256 over the exact raw update bytes using an established implementation. The receipt key already
   binds D, writer and sequence. The digest detects conflicting retries. It conveys no authority.
2. Resolve duplicates **before** checking CRDT clocks. On a matching receipt skip candidate construction and enter the
   locked duplicate path. No preliminary lookup can authorize an acknowledgment. Conflicting bytes for the same identity
   are a fault. A sequence below the expected one with no surviving receipt is expired. A higher one needs repair. A
   single-use writer accepts only sequence one, including retries. Repeat the decisive checks inside the transaction.
3. Capture the current committed head H. Make an isolated candidate by encoding the committed document, opening a fresh
   Yrs document and applying the encoded state. This correctness baseline copies one document per in-flight edit. Charge
   both copies, input and encoded output to bounded worker capacity. Run CPU work off the room loop. Measure large
   documents before optimizing. A rejected candidate is disposable.
4. Apply and validate the proposed update to the candidate. A valid concurrent change can leave rendered text unchanged.
   Persist it once with a receipt if the submitted operation is valid. Never interpret equal text as proof of
   duplication. The same accepted bytes must be safe to distribute to every authorized replica. Forbid implicit
   server-side rewrites of the edit.
5. Send the prepared result back to the room with its captured scope, H, access epoch and term. An intervening
   revocation, deletion, shutdown or change of owner invalidates stale work. One pending commit cannot block processing
   of presence or access changes. Queue subsequent edits in order with explicit limits.

### Candidate validation

Decode with checked lengths and bounded work before materializing large collections. Validate the complete
[update](https://docs.rs/yrs/latest/yrs/struct.Update.html), including nested values, paths inferred from previous items
and deletes. Allow new structs only for the reserved Yjs client ID, starting at the committed clock and covering a
contiguous range. A pure deletion may have no new structs. References and deletes may address another writer's items
within the same document. Reject clock reuse, gaps, out-of-range deletes, unresolved dependencies, malformed text and
unknown encodings. Reject a candidate with either a
[pending update or pending delete set](https://docs.rs/yrs/latest/yrs/struct.Store.html). A missing dependency requests
repair. Never commit half an update.

Check every root and operation against its declared kind. Root names alone cannot establish type. Use the declared roots
in both runtimes. Check item kinds and parent relationships as well as the resulting materialized document. Reject
undeclared roots, incompatible map and sequence operations, subdocuments, opaque embeds, nonfinite numbers, unsafe
integer values, malformed Unicode and unsupported nested types. For XML, apply the app's allowed element, attribute,
mark and tree rules to the resulting tree. Resolve any dynamic app checks through a scoped call outside the storage
transaction. Pin the policy to the checked access epoch. If the host cannot establish validity, reject the write. Never
treat read access as edit access or use the supplied client ID for audit identity.

Cap encoded state and any update at 8 MiB, nesting at 64 levels, a writer's unsent queue at 256 batches or 8 MiB, and
one room's waiting commits at 1,024 batches or 32 MiB, whichever comes first. Include in-flight data in the accounting.
Apply lower per-tenant and host ceilings on decoded memory, concurrent validations and output bytes. Reject work before
allocation when a declared size cannot fit. An exhausted transient room budget returns unavailable before committing. A
single change outside a permanent limit returns limit. No receipt exists for a rejected change.

### Atomic write

For PostgreSQL take the partition fence first when applicable, then lock the guard, document and writer rows in that
order for update. Read receipts under these locks. Use one transaction on one pooled connection. For SQLite take a short
`BEGIN IMMEDIATE` transaction on the exclusive host. All mutating operations use the same order. Keep expensive app
checks, CRDT work and socket delivery outside the transaction.

1. Check active ownership and expiry under the [partition fence](scaling.md#ownership-and-failure). Check the document
   is live and its generation and access epoch still match. Serialize access revocation against the guard. Deny when the
   authoritative access state cannot be verified. A revocation takes effect at its committed epoch change. An app using
   a separate store must fence affected documents before acknowledging a permission reduction and deny access during an
   incomplete transition.
2. Recheck the writer and receipt with store time. On a valid repeat compare actor and digest and return only its
   previous receipt after the locked checks, even if the head has advanced. If a preliminary duplicate no longer has a
   retained receipt, return expired. Confirm the expected sequence. If the head differs from H, discard the candidate,
   load the newer head and validate again. Never overwrite a concurrent revision.
3. At revision H + 1 insert the update with its integrity digest and the receipt with the actor and request digest,
   increment the writer sequence, advance head and add the update length to tailBytes. Insert a projection event if
   enabled. Check every conditional write affected exactly one row. Roll back the whole transaction on any failure.
4. After commit install the candidate under the matching room identity. Recheck each recipient's access before releasing
   SAVED and APPLIED. If activation fails, invalidate the loaded copy and recover from storage. An uncertain database
   reply suspends further commits. Reacquire the same locks on the primary in the same order in a new transaction. Read
   the receipt and head after any original transaction has finished. Use PostgreSQL READ COMMITTED or a fresh SQLite
   write transaction. A matching receipt proves success. Otherwise retry the exact change only if the locked grant,
   sequence, epoch and term still allow it. Block when evidence has expired. Never retry with a fresh sequence.

An app projection worker claims a bounded batch of events with a unique token and an expiry. Release the transaction
before calling app code. Deliver only the scoped key, generation and revision. Consumers can read a newer committed
revision and must apply their result conditionally on the same live generation and a strictly newer revision than their
projection. Acknowledge by deleting the matching claim only after success. Expired claims are retryable. Search indexing
failures cannot cause a committed edit to be sent twice.

## Checkpoint and recovery

Schedule a checkpoint once the tail reaches 256 revisions or 1 MiB of update bytes. Coalesce requests per document.
Include checkpoint work in the same tenant budgets. Closing a room never requires a full rewrite.

1. Read a consistent generation, checkpoint revision C, checkpoint and updates through a captured head H. Verify every
   revision C + 1 through H appears once. Build and encode a fresh Yrs state off the commit path. Preserve structure
   IDs, deletes, relevant relative positions and XML metadata. A rendered string is insufficient.
2. Reopen the proposed bytes in isolation. Compare the typed state, state vector, deletion coverage and retained
   anchors. Reject any mismatch or pending work. Keep the existing checkpoint and entire log on failure. Use bounded
   retries and alert on repeated failure. Backpressure writes when the configured storage budget cannot retain recovery
   data.
3. Under the same fence and document lock, require the same live generation, base C and head at least H. Verify the
   stored input digests still match the verified snapshot and replace checkpoint, digest and checkpoint revision
   together. Delete only rows through H and subtract their exact byte lengths. Commit atomically. A concurrently
   committed H + 1 stays in the tail. A competing checkpoint with a changed base abandons its result. Leave receipts and
   projection events intact.
4. On restart read the durable checkpoint and tail. A gap, bad checkpoint or failed validation makes the document
   unavailable. Restore from a verified backup under a fresh generation if repair is necessary. No room may reopen as
   blank after a read failure.

On confirmed deletion lock the pending guard and content row. Retain a deleted guard with a fresh generation and
advanced epoch. Clear its operation ID and remove the old content row in that transaction. The old generation can no
longer authorize a write. Stop dispatch before bounded cleanup of dependent rows by old generation. Only explicit
app-authorized recreation can set the guard live with a fresh generation and epoch. Delayed cleanup and projection
callbacks must never affect the replacement.

## Failure tests

Run the same acceptance suite through the production storage interface on both stores. Use real concurrent connections,
controlled crash points and a separate fresh reader. Verify the durable rows and emitted messages as well as final
content.

| Intervention                                                                                                | Required outcome                                                                                                         |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Revoke or delete while the first seed is being prepared. Restart between stores.                            | No stale initializer succeeds. An unresolved guard remains closed until the app operation is reconciled.                 |
| Replace a valid UTF-8 byte with another valid byte in a stored update or checkpoint after receipt expiry    | The independent digest fails before replay or trimming. The owner stops serving this document.                           |
| Lose the receipt before write revocation. Retry RETIRE with and without retained evidence.                  | A reader can distinguish committed, rejected and unresolved outcomes. No upload follows retirement.                      |
| Race two initializers and simultaneous first reads                                                          | One seed wins. Both readers see its identities. A failed read creates nothing.                                           |
| Submit identical bytes twice, then different bytes under the same key                                       | One revision and receipt. A valid retry receives that revision. A conflict cannot overwrite it.                          |
| Stop before commit, after commit before notification, and after only one recipient gets the change          | Roll back the first. Recover both committed cases through receipts and head comparison. No duplicate projection effects. |
| Send missing dependencies, invalid XML, root type confusion, huge declared lengths or a forged client clock | Fail closed. Leave no changes in the loaded or durable document. Other rooms remain available.                           |
| Revoke access, retire a writer or change the owner during validation                                        | A stale candidate cannot cross the committed fence. A prior committed change remains authoritative.                      |
| Insert during compaction, race two checkpoints, corrupt a proposed checkpoint, expire receipts              | Preserve the uncovered tail, retain the previous valid checkpoint on error and refuse expired retries.                   |
| Delete then reuse a subject ID while old messages and claims arrive                                         | Old generations cannot write, project, restore or reveal the replacement.                                                |
| Saturate the database or a slow recipient                                                                   | Bound queues and memory. Signal retry or reconnect. Keep revocation and unrelated rooms responsive.                      |
