# Document protocol

**Implementation proposal for [Collaborative Documents](documents.md).** Reserve these binary message tags inside the
[room connection](spec.md#room-and-transport-contract). The authenticated session determines the room, tenant, actor,
permissions and ownership term. Never accept those from a change. Negotiate the declared schema and the room's document
generation before returning document data. One ordered, reliable WebSocket carries both presence and document messages.
A document transfer can yield to presence and control.

## Shared encoding

Use the standard [Yjs update encoding](https://docs.yjs.dev/api/document-updates) emitted by `doc.on("update")`,
`Y.encodeStateAsUpdate` and consumed by `Y.applyUpdate`. Pair it with Yrs `Update::decode_v1`,
`TransactionMut::apply_update` and [ReadTxn](https://docs.rs/yrs/latest/yrs/trait.ReadTxn.html)
`encode_state_as_update_v1` and `encode_diff_v1`. Use `Y.encodeStateVector` and Yrs `StateVector::decode_v1`. No
alternate update formats, text envelopes or auto-detection. Enable the Yrs `small-client` feature and set
[Options](https://docs.rs/yrs/latest/yrs/doc/struct.Options.html) to UTF-16 offsets. Verify these against the
[shared fixture](#shared-fixture) before implementing persistence.

All envelope integers are unsigned little-endian. Use `bigint` in JavaScript for 64-bit values. Limit persisted counters
to `2^63 - 1` for both stores. Never wrap. `id` means 16 opaque bytes, rendered as 32 lowercase hex digits at the
TypeScript interface. All-zero is reserved for absence. `rest` takes all remaining bytes of a reassembled body. Lengths
count bytes. Reject extra bytes, truncated fields, unknown tags or invalid enum values.

Each binary WebSocket message in this range is one chunk. The fixed header is 25 bytes.

| Byte offset | Field         | Rule                                                       |
| ----------- | ------------- | ---------------------------------------------------------- |
| 0           | tag u8        | One tag from the table below                               |
| 1           | generation id | Must match the admitted record generation                  |
| 17          | offset u32    | Zero first, then exactly the number of body bytes received |
| 21          | total u32     | Whole logical body length, identical for every chunk       |
| 25          | bytes         | A nonempty contiguous slice of that body                   |

Allow one logical document message in progress per direction per socket. Repeat its tag, generation and total. Complete
when offset plus slice length equals total. Use the negotiated frame limit, initially 65,536 bytes including the header.
Fill every nonfinal chunk to that limit. Reject a negotiated size below 1,024 bytes. Check lengths with overflow-safe
arithmetic before allocation. Cap each Yjs update, vector and encoded document at 8 MiB. The body limit is its declared
fixed fields plus the permitted variable lengths. Charge reassembly against both connection and host budgets. Abandon
incomplete transfers after 30 seconds from the first chunk. On timeout, invalid framing, interleaved document bodies or
disconnect, drop partial bytes, close the stream and require a new admission. Never apply a prefix. A stale stream
cannot complete on its replacement.

## Logical messages

Fields are in transmission order. A reply goes to the originating stream. `C` denotes the client and `O` the owner. A
socket may subscribe to the document after joining for presence.

| Tag          | Direction | Body                                                                                       | Meaning                                                                  |
| ------------ | --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `40` OPEN    | C → O     | mode u8, schemaLength u16, schema bytes, writer id, client u32, confirmed u64, vector rest | Request a snapshot or resume at an integrated revision.                  |
| `41` BASE    | O → C     | mode u8, head u64, writer id, validForMs u64, update rest                                  | Install a baseline through head. The complete body marks readiness.      |
| `42` CHANGE  | C → O     | writer id, sequence u64, update rest                                                       | Submit one frozen local batch.                                           |
| `43` APPLIED | O → C     | revision u64, update rest                                                                  | Integrate one committed change from another session.                     |
| `44` SAVED   | O → C     | writer id, sequence u64, revision u64                                                      | The matching change committed at this revision.                          |
| `45` FAULT   | O → C     | requestTag u8, code u8, sequence u64                                                       | Fail the indicated request. Use sequence zero outside CHANGE and RETIRE. |
| `46` RETIRE  | C → O     | writer id, sequence u64, digest 32 bytes                                                   | Fence the writer. Query at most one uncertain change.                    |
| `47` RETIRED | O → C     | writer id, sequence u64, result u8, revision u64                                           | Confirm retirement and the requested change's outcome.                   |
| `48` HEAD    | O → C     | head u64                                                                                   | Compare with confirmed progress on each negotiated room heartbeat.       |

Tags in the table are hexadecimal. Revisions start at zero. Writer sequences start at one. CHANGE and APPLIED require
nonempty updates. Send `HEAD` only to a document reader, after earlier document notifications. The enclosing room
handshake and heartbeat still own transport liveness.

### Opening a document

Encode the schema as the fields sorted by ascending ASCII name, each with a u8 name length, name bytes and a u8 kind.
Names match `[A-Za-z][A-Za-z0-9_]{0,63}`. Kinds 1 through 4 mean text, rich text, map and array respectively. Require 1
to 64 unique fields, no padding, and at most 4,224 schema bytes. The owner compares the complete canonical bytes to the
app and stored schema. Scope app-defined XML validation rules to a generation. An incompatible schema requires a new
generation. Refuse a mismatch before revealing data.

1. OPEN mode 0 requests a full baseline with zero confirmed, no vector and a zero writer. A caller requesting write
   access proposes the fresh document's nonzero client ID. Issue a writer only after checking edit rights. Zero always
   requests read-only access, even for an authorized writer. For a nonzero ID with insufficient write rights, return
   denied. A reader may open separately with zero. An ID already in the document vector or reserved by another grant
   causes `conflict`. Retry a fresh opening with a fresh Y.Doc before accepting input. Never rename structures in queued
   updates. Read-only BASE carries a zero writer and zero lifetime.
2. OPEN mode 1 resumes the same live document. Supply its vector, confirmed revision and original writer and client ID,
   or zeros for a reader. Check the grant and ensure confirmed is no higher than the durable head. A reconnecting writer
   can include unconfirmed local clocks in its vector. They cannot establish a save. The server accepts document content
   only in CHANGE. Never upload the whole local document as a repair.
3. At the owner, capture a committed head and register the subscriber for later revisions in one serialized step. Send
   BASE before the tail. Buffer the tail within the normal output budget. Restart on overflow. Mode 0 returns a full
   update from an empty vector. Mode 1 returns a diff including deletions. Mode 2 returns no update only for a resume
   with the same confirmed head. A vector match alone cannot select mode 2. A reader with a lost or inconsistent copy
   must open fresh. A writer with a damaged copy must resolve or explicitly discard pending work first.
4. Apply the full update to a fresh document or the diff to the resumed working copy. Preserve a valid queue. Publish
   one baseline notification. Mark the reported head integrated. Then send the original outstanding CHANGE even when the
   baseline includes its effects. The owner returns the existing receipt if it committed. The client measures grant
   lifetime conservatively from the start of OPEN. Refresh via readmission before expiry. The server's store clock
   decides whether a commit is allowed.

### Revision order

The writer receives SAVED in the position where peers receive APPLIED. A later change cannot overtake that notification.
Recheck access before every send. If a commit completes after a reconnect, the replacement subscriber receives it as
APPLIED unless it issued the matching in-flight request. A subsequently replayed receipt can still settle the pending
batch.

| Incoming result                                         | Client action                                                                                                                            |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| APPLIED at confirmed plus one                           | Apply with the remote origin, then advance confirmed. Preserve all pending batches.                                                      |
| APPLIED at or below confirmed                           | Ignore an already integrated revision. Conflicting data for a known revision is a protocol fault.                                        |
| SAVED for the pending head at confirmed plus one        | Its local effect is present. Advance confirmed, settle this batch and send the next.                                                     |
| Matching SAVED at or below confirmed                    | Settle that batch without reducing confirmed or reapplying data.                                                                         |
| Known repeated SAVED for a settled sequence             | Ignore it. A different writer or unexpected future sequence requires repair.                                                             |
| Gap, HEAD ahead, failed application or invalid response | Stop sending. Discard the partial stream. Readmit and resume from the last consistent revision. Rebuild if local integrity is uncertain. |

A receipt for a revision beyond a gap cannot advance the client. Replay the same request after repair. An unrecoverable
decode or pending dependency in the client marks the working copy untrusted. Block automatic uploads until recovery.
Keep the confirmed revision separate from the highest observed head.

Start a 30-second receipt deadline with the last chunk of every CHANGE, including a replay. Only its matching receipt or
a terminal response settles that request. A heartbeat or matching head never extends the deadline. On timeout abandon
the stream, back off with jitter, resume and resend the frozen request. Apply the same response deadline to OPEN and
RETIRE. Time out stalled outbound transfers as well. Retry transient faults while the session can be authorized. A
permanent fault or grant expiry triggers blocked recovery.

### Failure and reset

These stable FAULT codes use decimal numbers. Do not include raw Yjs data or internal diagnostics in errors.

| Code | Problem     | Action                                                                                                                |
| ---- | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| 1    | denied      | Stop sending. Reauthorize. Purge if read rights are gone.                                                             |
| 2    | deleted     | Purge. Refuse reattachment to this generation.                                                                        |
| 3    | generation  | Stop. Never forward existing edits into another generation.                                                           |
| 4    | schema      | Refuse this document. Require a compatible declaration.                                                               |
| 5    | invalid     | Block the offending writer and dependent queue.                                                                       |
| 6    | limit       | Stop blind retries. Expose the rejected work and applicable local limits.                                             |
| 7    | conflict    | Fresh client ID collision during initial open or conflicting reuse of a sequence. Block conflicting writes.           |
| 8    | expired     | The grant or receipt window ended. Never assign fresh IDs to the same unresolved batch.                               |
| 9    | unavailable | No reliable outcome. Reconnect with capped exponential backoff and jitter. Retry the same identity.                   |
| 10   | repair      | Missing dependency or sequence gap. Resume and replay the original head once. If it still fails, block with conflict. |

The client-only problem `local` covers callback errors and invalid local state. A permanent write fault terminates the
pending flush with the mapped problem. An uncertain outcome can survive expiry. Report that ambiguity to the app. Never
declare it saved or silently run the local operation again.

An actor with current read rights can send RETIRE for its own writer on a newly admitted stream before OPEN. Use the
sequence and SHA-256 digest of the frozen update when a send has an unknown outcome. Use sequence zero and 32 zero bytes
for retirement alone. The [storage transaction](document-storage.md#writers-and-retry-time) fences the writer before
answering. Echo the requested writer and sequence. Result codes are decimal.

| Result | Revision        | Meaning                                                              |
| ------ | --------------- | -------------------------------------------------------------------- |
| 0      | 0               | Retirement only. No outcome requested.                               |
| 1      | Stored revision | Committed. Receipt scope, actor, sequence and digest all match.      |
| 2      | 0               | Rejected. The fenced writer never reached that sequence.             |
| 3      | 0               | Unresolved. There is insufficient retained evidence for this change. |

A digest mismatch also yields result 3. Record the conflict only in the owner's diagnostics. The client always reports
`unresolved` for result 3 and cannot distinguish the causes. After RETIRED use a fresh OPEN with zero client and writer
IDs for a clean read-only copy. Ignore callbacks from the old stream. RETIRE does not reauthorize uploads. A different
actor cannot retire or query a known writer. A missing writer cannot commit. If the receipt is also gone, return 3 for a
queried outcome. Retry a dropped reply with the same request. The first confirmed result wins locally. A lost read grant
ends recovery without disclosing any further receipt or document data.

## Shared fixture

These hex strings come from Yjs 13.6.33 for the [paragraph examples](documents.md#worked-examples). Decode them as
bytes. Use a `content` XML fragment with one `paragraph` element containing one XML text node. The two first updates
depend on the seed. The two second updates start from the merged first pair.

```text
seed     01030100070107636f6e74656e7403097061726167726170680700010006040001010b5368697020746f6461792e00
Ada 1    01010b00c4010601070369742000
Ben 1    01011600c4010b010c08206174206e6f6f6e00
Ada 2    01010b0384010c03204f4b00
Ben 2    00021601000101010705
```

For Ada's first CHANGE use sixteen `11` bytes for generation and sixteen `22` bytes for the writer. Ben commits first.
The following unfragmented CHANGE and SAVED frames have 38 and 32 body bytes respectively.

```text
4211111111111111111111111111111111000000002600000022222222222222222222222222222222010000000000000001010b00c4010601070369742000
441111111111111111111111111111111100000000200000002222222222222222222222222222222201000000000000000200000000000000
```

Check envelope bytes exactly. Compare reconstructed state and subsequent editing behavior across CRDT implementations.
Re-encoding equivalent state can produce different bytes. A network retry always reuses the frozen original CHANGE.
Exercise wrong lengths, duplicate offsets, interrupted transfers, stale streams, unknown tags, 64-bit revisions above
JavaScript's safe integer range and exact size limits in both codecs.
